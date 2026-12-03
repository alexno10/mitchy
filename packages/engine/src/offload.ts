import type { HardwareProfile, LlmModel, OffloadPlan, RuntimeParams } from "@mitchy/schema";
import type { ComputedMemoryBudget } from "./memory-budget";

export interface OffloadOutcome {
  plan: OffloadPlan;
  vram_allocated_bytes: number;
  ram_allocated_bytes: number;
  fits_memory: boolean;
}

export function computeOffloadPlan(
  profile: HardwareProfile,
  model: LlmModel,
  weightBytes: number,
  kvTotalBytes: number,
  effectiveBpw: number,
  budget: ComputedMemoryBudget,
  params: RuntimeParams,
): OffloadOutcome {
  const L = model.num_layers;
  const fallbackNonLayer = 0.04 * weightBytes;
  const embBasedNonLayer =
    model.vocab_size > 0 && model.hidden_size > 0
      ? Math.min(
          0.18 * weightBytes,
          (2 * model.vocab_size * model.hidden_size * Math.min(16, Math.max(4, effectiveBpw))) / 8,
        )
      : fallbackNonLayer;
  const nonLayerBytes = Math.round(embBasedNonLayer);
  const layerWeightsTotal = Math.max(0, weightBytes - nonLayerBytes);
  const perLayerWeights = layerWeightsTotal / L;
  const perLayerKv = kvTotalBytes / L;

  const totalRequired = weightBytes + kvTotalBytes + budget.compute_overhead_bytes;

  // CPU-only hardware
  if (profile.mode === "cpu_only" || budget.usable_vram_bytes <= 0) {
    const ramReq = weightBytes + kvTotalBytes + budget.compute_overhead_bytes;
    const fitsCpu =
      (params.engine === "llama.cpp" || params.engine === "ollama") &&
      ramReq <= budget.usable_ram_bytes;
    return {
      plan: {
        strategy: "cpu_only",
        total_layers: L,
        gpu_layers: 0,
        cpu_layers: L,
        non_layer_bytes: nonLayerBytes,
        per_layer_weights_bytes: Math.round(perLayerWeights),
        per_layer_kv_bytes: Math.round(perLayerKv),
        gpu_weights_bytes: 0,
        cpu_weights_bytes: weightBytes,
        gpu_kv_bytes: 0,
        cpu_kv_bytes: kvTotalBytes,
      },
      vram_allocated_bytes: 0,
      ram_allocated_bytes: Math.round(ramReq),
      fits_memory: fitsCpu,
    };
  }

  // Unified memory: single pool, no GPU+CPU offload split
  if (profile.mode === "unified") {
    const fits = totalRequired <= budget.usable_vram_bytes;
    return {
      plan: {
        strategy: fits ? "unified" : "none",
        total_layers: L,
        gpu_layers: fits ? L : 0,
        cpu_layers: fits ? 0 : L,
        non_layer_bytes: nonLayerBytes,
        per_layer_weights_bytes: Math.round(perLayerWeights),
        per_layer_kv_bytes: Math.round(perLayerKv),
        gpu_weights_bytes: fits ? weightBytes : 0,
        cpu_weights_bytes: fits ? 0 : weightBytes,
        gpu_kv_bytes: fits ? kvTotalBytes : 0,
        cpu_kv_bytes: fits ? 0 : kvTotalBytes,
      },
      vram_allocated_bytes: Math.round(totalRequired),
      ram_allocated_bytes: 0,
      fits_memory: fits,
    };
  }

  // Full discrete GPU fit
  if (totalRequired <= budget.usable_vram_bytes) {
    return {
      plan: {
        strategy: "full_gpu",
        total_layers: L,
        gpu_layers: L,
        cpu_layers: 0,
        non_layer_bytes: nonLayerBytes,
        per_layer_weights_bytes: Math.round(perLayerWeights),
        per_layer_kv_bytes: Math.round(perLayerKv),
        gpu_weights_bytes: weightBytes,
        cpu_weights_bytes: 0,
        gpu_kv_bytes: kvTotalBytes,
        cpu_kv_bytes: 0,
      },
      vram_allocated_bytes: Math.round(totalRequired),
      ram_allocated_bytes: 0,
      fits_memory: true,
    };
  }

  // Engines without CPU spillover (vllm, exl2, mlx)
  const supportsCpuOffload = params.engine === "llama.cpp" || params.engine === "ollama";
  if (!supportsCpuOffload) {
    return {
      plan: {
        strategy: "none",
        total_layers: L,
        gpu_layers: 0,
        cpu_layers: L,
        non_layer_bytes: nonLayerBytes,
        per_layer_weights_bytes: Math.round(perLayerWeights),
        per_layer_kv_bytes: Math.round(perLayerKv),
        gpu_weights_bytes: 0,
        cpu_weights_bytes: weightBytes,
        gpu_kv_bytes: 0,
        cpu_kv_bytes: kvTotalBytes,
      },
      vram_allocated_bytes: Math.round(totalRequired),
      ram_allocated_bytes: 0,
      fits_memory: false,
    };
  }

  // Mode B: MoE Expert-Only Offload (keeps all attention + full KV cache in VRAM)
  if (params.moe_expert_offload && model.architecture_type === "moe") {
    const attnShare = Math.min(
      0.25,
      Math.max(0.08, (model.active_params_b / model.total_params_b) * 0.45),
    );
    const perLayerAttnBytes = perLayerWeights * attnShare;
    const perLayerExpertBytes = perLayerWeights - perLayerAttnBytes;
    const mandatoryGpuBytes =
      budget.vram_compute_bytes + 0.5 * nonLayerBytes + L * perLayerAttnBytes + kvTotalBytes;

    if (mandatoryGpuBytes <= budget.usable_vram_bytes) {
      const remainingVram = budget.usable_vram_bytes - mandatoryGpuBytes;
      const expertLayersOnGpu = Math.min(
        L,
        Math.floor(remainingVram / Math.max(1, perLayerExpertBytes)),
      );
      const expertLayersOnCpu = L - expertLayersOnGpu;
      const gpuWeights =
        0.5 * nonLayerBytes + L * perLayerAttnBytes + expertLayersOnGpu * perLayerExpertBytes;
      const cpuWeights = 0.5 * nonLayerBytes + expertLayersOnCpu * perLayerExpertBytes;
      const vramAllocated = gpuWeights + kvTotalBytes + budget.vram_compute_bytes;
      const ramAllocated = cpuWeights + budget.ram_compute_bytes;
      const fits = ramAllocated <= budget.usable_ram_bytes;
      return {
        plan: {
          strategy: "moe_expert_offload",
          total_layers: L,
          gpu_layers: expertLayersOnGpu,
          cpu_layers: expertLayersOnCpu,
          non_layer_bytes: nonLayerBytes,
          per_layer_weights_bytes: Math.round(perLayerWeights),
          per_layer_kv_bytes: Math.round(perLayerKv),
          gpu_weights_bytes: Math.round(gpuWeights),
          cpu_weights_bytes: Math.round(cpuWeights),
          gpu_kv_bytes: kvTotalBytes,
          cpu_kv_bytes: 0,
        },
        vram_allocated_bytes: Math.round(vramAllocated),
        ram_allocated_bytes: Math.round(ramAllocated),
        fits_memory: fits,
      };
    }
  }

  // Mode A: Contiguous Layer Offload
  const vramForLayers = Math.max(
    0,
    budget.usable_vram_bytes - budget.vram_compute_bytes - 0.5 * nonLayerBytes,
  );
  const perLayerTotal = Math.max(1, perLayerWeights + perLayerKv);
  const gpuLayers = Math.min(L, Math.floor(vramForLayers / perLayerTotal));
  const cpuLayers = L - gpuLayers;

  const gpuNonLayer = gpuLayers > 0 ? 0.5 * nonLayerBytes : 0;
  const cpuNonLayer = nonLayerBytes - gpuNonLayer;
  const gpuWeights = gpuNonLayer + gpuLayers * perLayerWeights;
  const cpuWeights = cpuNonLayer + cpuLayers * perLayerWeights;
  const gpuKv = gpuLayers * perLayerKv;
  const cpuKv = cpuLayers * perLayerKv;

  const vramAllocated = gpuLayers > 0 ? gpuWeights + gpuKv + budget.vram_compute_bytes : 0;
  const ramAllocated = cpuWeights + cpuKv + budget.ram_compute_bytes;
  const fits = ramAllocated <= budget.usable_ram_bytes;

  return {
    plan: {
      strategy: gpuLayers > 0 ? "contiguous_hybrid" : "cpu_only",
      total_layers: L,
      gpu_layers: gpuLayers,
      cpu_layers: cpuLayers,
      non_layer_bytes: nonLayerBytes,
      per_layer_weights_bytes: Math.round(perLayerWeights),
      per_layer_kv_bytes: Math.round(perLayerKv),
      gpu_weights_bytes: Math.round(gpuWeights),
      cpu_weights_bytes: Math.round(cpuWeights),
      gpu_kv_bytes: Math.round(gpuKv),
      cpu_kv_bytes: Math.round(cpuKv),
    },
    vram_allocated_bytes: Math.round(vramAllocated),
    ram_allocated_bytes: Math.round(ramAllocated),
    fits_memory: fits,
  };
}
