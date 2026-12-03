import type {
  HardwareProfile,
  LlmModel,
  OffloadPlan,
  RuntimeParams,
  ThroughputBand,
  ThroughputEstimate,
} from "@mitchy/schema";
import {
  DECIMAL_GB,
  getBackendEfficiency,
  getComputeEfficiency,
  getCpuSimdSpec,
} from "./constants";
import { estimateKvCacheBytes } from "./kv-cache";
import type { ComputedMemoryBudget } from "./memory-budget";

function pcieBandwidthGbps(gen = 4, lanes = 16): number {
  const perLane =
    gen >= 6
      ? 7.877
      : gen === 5
        ? 3.938
        : gen === 4
          ? 1.969
          : gen === 3
            ? 0.985
            : gen === 2
              ? 0.5
              : 0.25;
  return perLane * lanes * 0.75;
}

function makeBand(tokPerSec: number, confidencePct: number): ThroughputBand {
  const clamped = Math.max(0, Math.round(tokPerSec * 10) / 10);
  const factor = confidencePct / 100;
  return {
    tok_per_sec: clamped,
    low_tok_per_sec: Math.max(0, Math.round(clamped * (1 - factor) * 10) / 10),
    high_tok_per_sec: Math.max(0, Math.round(clamped * (1 + factor) * 10) / 10),
  };
}

export function estimateThroughput(
  profile: HardwareProfile,
  model: LlmModel,
  weightBytes: number,
  plan: OffloadPlan,
  budget: ComputedMemoryBudget,
  params: RuntimeParams,
): ThroughputEstimate {
  const shortCtx = Math.min(512, params.context_length);
  const fullCtx = params.context_length;

  const isMoe = model.architecture_type === "moe";
  const activeRatio = isMoe
    ? Math.min(1, model.active_params_b / Math.max(0.001, model.total_params_b))
    : 1;
  const dWeightsTok = weightBytes * activeRatio;

  const moeBwFactor = isMoe
    ? budget.primary_backend === "metal" ||
      budget.primary_backend === "vulkan" ||
      budget.primary_backend === "sycl"
      ? 0.72
      : 0.85
    : 1.0;

  const perLayerOverheadSec = isMoe
    ? budget.primary_backend === "metal" ||
      budget.primary_backend === "vulkan" ||
      budget.primary_backend === "sycl"
      ? 0.00008
      : 0.00002
    : 0.000015;

  const cpuSpec = getCpuSimdSpec(profile.cpu?.simd_level ?? "avx2");
  const physCores = profile.cpu?.physical_cores ?? 8;
  const bwCpuEff = Math.max(
    1,
    Math.min(profile.ram_bandwidth_gbps * cpuSpec.eff, physCores * cpuSpec.perCoreCapGbps),
  );

  const isFullOrUnified = plan.strategy === "full_gpu" || plan.strategy === "unified";
  const confidencePct = isFullOrUnified ? 15 : 25;

  const totalKvPlan = plan.gpu_kv_bytes + plan.cpu_kv_bytes;
  const gpuKvShare =
    totalKvPlan > 0 ? plan.gpu_kv_bytes / totalKvPlan : plan.gpu_layers / model.num_layers;
  const gpuWeightShare = weightBytes > 0 ? plan.gpu_weights_bytes / weightBytes : 0;

  const computeDecodeTokPerSec = (ctxTokens: number): number => {
    const kvTok = estimateKvCacheBytes(model, params, ctxTokens) / params.num_parallel;

    if (profile.mode === "cpu_only" || plan.strategy === "cpu_only") {
      const tSec = (dWeightsTok + kvTok) / (DECIMAL_GB * bwCpuEff) + model.num_layers * 0.000015;
      return tSec > 0 ? 1 / tSec : 0;
    }

    if (profile.mode === "unified" && profile.unified) {
      const eta = getBackendEfficiency(budget.primary_backend, params.engine, params.quant_label);
      const bwEff = Math.max(1, profile.unified.memory_bandwidth_gbps * eta * moeBwFactor);
      const tSec =
        (dWeightsTok + kvTok) / (DECIMAL_GB * bwEff) + model.num_layers * perLayerOverheadSec;
      return tSec > 0 ? 1 / tSec : 0;
    }

    const gpus = profile.gpus;
    if (gpus.length === 0) {
      const tSec = (dWeightsTok + kvTok) / (DECIMAL_GB * bwCpuEff);
      return tSec > 0 ? 1 / tSec : 0;
    }

    const dGpuTok = dWeightsTok * gpuWeightShare + kvTok * gpuKvShare;
    const dCpuTok = dWeightsTok * (1 - gpuWeightShare) + kvTok * (1 - gpuKvShare);

    let tGpuSec = 0;
    const useTp =
      gpus.length > 1 &&
      plan.strategy === "full_gpu" &&
      (params.engine === "vllm" || (params.engine === "exl2" && gpus.every((g) => g.nvlink)));

    if (useTp) {
      const n = gpus.length;
      const effBws = gpus.map(
        (g) =>
          g.memory_bandwidth_gbps *
          getBackendEfficiency(g.backend, params.engine, params.quant_label) *
          moeBwFactor,
      );
      const minBw = Math.max(1, Math.min(...effBws));
      const tpScale = params.engine === "exl2" ? 0.85 : 0.92;
      const tAllReduce = gpus.every((g) => g.nvlink) ? 0.000012 : 0.000065;
      tGpuSec =
        dGpuTok / (DECIMAL_GB * n * minBw * tpScale) +
        2 * model.num_layers * tAllReduce +
        model.num_layers * perLayerOverheadSec;
    } else {
      const totalUsable = budget.per_gpu_usable_bytes.reduce((a, b) => a + b, 0) || 1;
      for (let i = 0; i < gpus.length; i++) {
        const gpu = gpus[i]!;
        const share = (budget.per_gpu_usable_bytes[i] ?? 0) / totalUsable;
        const eta = getBackendEfficiency(gpu.backend, params.engine, params.quant_label);
        const bwEff = Math.max(1, gpu.memory_bandwidth_gbps * eta * moeBwFactor);
        tGpuSec += (dGpuTok * share) / (DECIMAL_GB * bwEff);
      }
      tGpuSec += Math.max(0, gpus.length - 1) * 0.00025 + model.num_layers * perLayerOverheadSec;
    }

    let tCpuSec = 0;
    let tBusSync = 0;
    if (dCpuTok > 0) {
      tCpuSec = dCpuTok / (DECIMAL_GB * bwCpuEff);
      const gpu0 = gpus[0]!;
      const pcieBw = pcieBandwidthGbps(gpu0.pcie_gen, gpu0.pcie_lanes);
      const activationTransfer = (2 * model.hidden_size * 4) / (DECIMAL_GB * pcieBw);
      if (plan.strategy === "moe_expert_offload") {
        tBusSync = plan.cpu_layers * (activationTransfer + 0.00018);
      } else {
        tBusSync = activationTransfer + 0.0025;
      }
    }

    const totalSec = tGpuSec + tCpuSec + tBusSync;
    return totalSec > 0 ? 1 / totalSec : 0;
  };

  const shortTok = computeDecodeTokPerSec(shortCtx);
  const fullTok = computeDecodeTokPerSec(fullCtx);

  // Compute-bound prefill tok/s
  let totalTflops = 0;
  if (profile.mode === "unified" && profile.unified) {
    totalTflops = profile.unified.fp16_tflops;
  } else if (profile.mode === "discrete") {
    totalTflops = profile.gpus.reduce((sum, g) => sum + g.fp16_tflops, 0);
  }
  const activeParams = Math.max(0.1, model.active_params_b) * 1e9;
  const gpuShare = plan.total_layers > 0 ? plan.gpu_layers / plan.total_layers : 0;
  const cpuPrefillTflops = physCores * 0.15;
  const effectiveTflops = totalTflops * gpuShare + cpuPrefillTflops * (1 - gpuShare);
  const etaCompute = getComputeEfficiency(budget.primary_backend);
  const prefillTokPerSec = Math.max(
    1,
    Math.round(((etaCompute * effectiveTflops * 1e12) / (2 * activeParams)) * 10) / 10,
  );

  return {
    short_context_tokens: shortCtx,
    full_context_tokens: fullCtx,
    decode_short_ctx: makeBand(shortTok, confidencePct),
    decode_full_ctx: makeBand(fullTok, confidencePct),
    confidence_pct: confidencePct,
    prefill_tok_per_sec: prefillTokPerSec,
    ttft_2k_ms: Math.round((2048 / prefillTokPerSec) * 1000),
    ttft_8k_ms: Math.round((8192 / prefillTokPerSec) * 1000),
  };
}
