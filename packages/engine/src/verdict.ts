import type {
  EvaluationResult,
  HardwareProfile,
  LlmModel,
  ModelVariant,
  Remediation,
  RuntimeParams,
  RuntimeParamsInput,
  SpeedTier,
  SubBadge,
  VerdictCode,
} from "@mitchy/schema";
import { GIB, normalizeRuntimeParams } from "./constants";
import { estimateKvBreakdown } from "./kv-cache";
import { computeMemoryBudget } from "./memory-budget";
import { computeOffloadPlan } from "./offload";
import { estimateThroughput } from "./throughput";
import { estimateWeightBytes } from "./weights";

export function classifySpeedTier(tokPerSec: number): SpeedTier {
  if (tokPerSec >= 60) return "Blazing";
  if (tokPerSec >= 30) return "Fast";
  if (tokPerSec >= 15) return "Smooth";
  if (tokPerSec >= 5) return "Readable";
  if (tokPerSec >= 1.5) return "Sluggish";
  return "Impractical";
}

function generateCliCommand(
  profile: HardwareProfile,
  model: LlmModel,
  params: RuntimeParams,
  gpuLayers: number,
  suggestedWiredMb: number | null,
  variant?: ModelVariant,
): { command: string; notes: string[] } {
  const notes: string[] = [];
  const hfRepo = variant?.hf_repo ?? model.hf_base_repo;
  const filename = variant?.hf_filename ?? `${model.slug}-${params.quant_label}.gguf`;

  if (params.engine === "ollama") {
    const tag = variant?.ollama_tag ?? `${model.slug}:${params.quant_label.toLowerCase()}`;
    return {
      command: `OLLAMA_CONTEXT_LENGTH=${params.context_length} ollama run ${tag}`,
      notes: [
        params.kv_quant_k !== "fp16"
          ? `Set OLLAMA_FLASH_ATTENTION=1 and OLLAMA_KV_CACHE_TYPE=${params.kv_quant_k} for quantized KV cache.`
          : "Ollama uses llama.cpp under the hood; adjust context length via Modelfile num_ctx if needed.",
      ],
    };
  }

  if (params.engine === "mlx") {
    return {
      command: `mlx_lm.generate --model ${hfRepo} --max-kv-size ${params.context_length} --prompt "Explain local LLM inference"`,
      notes: ["Runs natively on Apple Silicon Unified Memory via Metal."],
    };
  }

  if (params.engine === "vllm") {
    const tp = Math.max(1, profile.gpus.length);
    const kvFlag = params.kv_quant_k === "fp8" ? " --kv-cache-dtype fp8" : "";
    const tpFlag = tp > 1 ? ` --tensor-parallel-size ${tp}` : "";
    return {
      command: `vllm serve ${model.hf_base_repo} --max-model-len ${params.context_length} --gpu-memory-utilization ${params.vllm_gpu_memory_utilization}${tpFlag}${kvFlag}`,
      notes: ["vLLM requires full GPU VRAM fit without CPU layer spillover."],
    };
  }

  if (params.engine === "exl2") {
    return {
      command: `python -m tabllamav2.server --model ${hfRepo} --max_seq_len ${params.context_length}${params.kv_quant_k === "fp8" ? " --cache_mode FP8" : ""}`,
      notes: ["ExLlamaV2 / TabbyAPI requires NVIDIA CUDA or AMD ROCm GPUs with full VRAM fit."],
    };
  }

  // Default: llama.cpp
  const parts = [
    "llama-server",
    `-hf ${hfRepo}:${params.quant_label}`,
    `-c ${params.context_length}`,
    `-ngl ${gpuLayers}`,
  ];
  if (params.flash_attention) parts.push("-fa on");
  if (params.kv_quant_k !== "fp16") parts.push(`-ctk ${params.kv_quant_k}`);
  if (params.kv_quant_v !== "fp16") parts.push(`-ctv ${params.kv_quant_v}`);
  if (params.num_parallel > 1) parts.push(`-np ${params.num_parallel}`);
  if (params.moe_expert_offload && model.architecture_type === "moe") {
    parts.push('-ot ".ffn_.*_exps.=CPU"');
    notes.push(
      "Using -ot regex to keep attention/KV in VRAM while offloading routed MoE experts to RAM.",
    );
  }
  if (suggestedWiredMb) {
    notes.push(
      `Run before launching on macOS: sudo sysctl iogpu.wired_limit_mb=${suggestedWiredMb}`,
    );
  }
  void filename;
  return { command: parts.join(" "), notes };
}

function runCoreEvaluation(
  profile: HardwareProfile,
  model: LlmModel,
  paramsInput?: RuntimeParamsInput,
  variant?: ModelVariant,
): EvaluationResult {
  const params = normalizeRuntimeParams(paramsInput);
  const weightEst = estimateWeightBytes(model, params, variant);
  const kvEst = estimateKvBreakdown(model, params);
  const budget = computeMemoryBudget(profile, model, weightEst.bytes, params);
  const offload = computeOffloadPlan(
    profile,
    model,
    weightEst.bytes,
    kvEst.total_context_bytes,
    weightEst.effective_bpw,
    budget,
    params,
  );
  const throughput = estimateThroughput(
    profile,
    model,
    weightEst.bytes,
    offload.plan,
    budget,
    params,
  );

  const reasons: string[] = [];
  const subBadges: SubBadge[] = [];

  const isAppleUnified = profile.mode === "unified" && profile.unified?.vendor === "apple";
  const isDiscrete = profile.mode === "discrete" && profile.gpus.length > 0;

  let platformCompatible = true;
  if (params.engine === "mlx" && !isAppleUnified) {
    platformCompatible = false;
    reasons.push("MLX engine requires Apple Silicon macOS hardware.");
  }
  if ((params.engine === "vllm" || params.engine === "exl2") && !isDiscrete) {
    platformCompatible = false;
    reasons.push(
      `${params.engine} requires discrete GPU(s) and does not support this hardware mode.`,
    );
  }
  if (params.engine === "vllm" && !budget.vllm_tp_valid && budget.vllm_tp_error) {
    platformCompatible = false;
    reasons.push(budget.vllm_tp_error);
  }
  if (params.context_length > model.max_context_length) {
    platformCompatible = false;
    reasons.push(
      `Configured context (${params.context_length.toLocaleString()}) exceeds model max context (${model.max_context_length.toLocaleString()}).`,
    );
  }

  let needsMacosSysctl = false;
  let suggestedWiredMb: number | null = null;
  if (isAppleUnified && profile.unified) {
    const totalRequired =
      weightEst.bytes + kvEst.total_context_bytes + budget.compute_overhead_bytes;
    const fitsDefault = totalRequired <= budget.default_unified_usable_bytes;
    const fitsOverride = totalRequired <= budget.override_unified_usable_bytes;
    if (!fitsDefault && fitsOverride) {
      needsMacosSysctl = true;
      subBadges.push("MACOS_SYSCTL_NEEDED");
      suggestedWiredMb = Math.ceil((totalRequired * 1.05) / (1024 * 1024));
    }
  }

  if (budget.low_available_ram) subBadges.push("LOW_AVAILABLE_RAM");
  if (budget.kv_replication_warn) subBadges.push("KV_REPLICATION_WARN");

  const decodeShort = throughput.decode_short_ctx.tok_per_sec;
  const speedTier = classifySpeedTier(decodeShort);

  let verdict: VerdictCode;
  if (!platformCompatible || !offload.fits_memory) {
    verdict = "INCOMPATIBLE_OOM";
    if (offload.plan.strategy === "none" && !offload.fits_memory) {
      reasons.push(
        `Model requires ${(offload.vram_allocated_bytes / GIB).toFixed(1)} GiB VRAM, exceeding ${(budget.usable_vram_bytes / GIB).toFixed(1)} GiB usable VRAM without CPU offload.`,
      );
    } else if (!offload.fits_memory) {
      reasons.push(
        `Combined VRAM + System RAM requirement exceeds available memory (${(budget.usable_ram_bytes / GIB).toFixed(1)} GiB usable RAM).`,
      );
    }
  } else if (decodeShort < 1.5) {
    verdict = "INCOMPATIBLE_OOM";
    subBadges.push("IMPRACTICALLY_SLOW");
    reasons.push(
      `Estimated decode speed (${decodeShort.toFixed(1)} tok/s) is below 1.5 tok/s threshold.`,
    );
  } else if (
    (offload.plan.strategy === "full_gpu" || offload.plan.strategy === "unified") &&
    decodeShort >= 5.0
  ) {
    verdict = "FULL_GPU_OPTIMAL";
    const util =
      budget.usable_vram_bytes > 0 ? offload.vram_allocated_bytes / budget.usable_vram_bytes : 0;
    if (util > 0.92) subBadges.push("TIGHT_HEADROOM");
    if (decodeShort < 15.0) subBadges.push("SLOW_BANDWIDTH");
    reasons.push(
      `Fits completely in ${profile.mode === "unified" ? "Unified Memory" : "GPU VRAM"} (${offload.plan.gpu_layers}/${offload.plan.total_layers} layers) at ~${decodeShort.toFixed(1)} tok/s.`,
    );
  } else {
    verdict = "HYBRID_USABLE";
    if (offload.plan.strategy === "cpu_only") {
      reasons.push(`CPU-only execution at ~${decodeShort.toFixed(1)} tok/s.`);
    } else if (offload.plan.cpu_layers > 0) {
      reasons.push(
        `Hybrid GPU+CPU offload (${offload.plan.gpu_layers}/${offload.plan.total_layers} GPU layers) at ~${decodeShort.toFixed(1)} tok/s.`,
      );
    } else {
      reasons.push(
        `Fits in GPU memory but memory bandwidth limits speed to ~${decodeShort.toFixed(1)} tok/s (< 5 tok/s optimal threshold).`,
      );
      subBadges.push("SLOW_BANDWIDTH");
    }
  }

  const vramUtilRatio =
    budget.usable_vram_bytes > 0 ? offload.vram_allocated_bytes / budget.usable_vram_bytes : 0;
  const cli = generateCliCommand(
    profile,
    model,
    params,
    offload.plan.gpu_layers,
    suggestedWiredMb,
    variant,
  );

  return {
    verdict,
    speed_tier: speedTier,
    sub_badges: Array.from(new Set(subBadges)),
    reasons,
    memory: {
      weights_bytes: weightEst.bytes,
      weights_exact: weightEst.exact,
      effective_bpw: weightEst.effective_bpw,
      kv_cache_bytes: kvEst.kv_cache_bytes,
      ssm_state_bytes: kvEst.ssm_state_bytes,
      compute_overhead_bytes: budget.compute_overhead_bytes,
      total_required_bytes:
        weightEst.bytes + kvEst.total_context_bytes + budget.compute_overhead_bytes,
      usable_vram_bytes: budget.usable_vram_bytes,
      usable_ram_bytes: budget.usable_ram_bytes,
      vram_allocated_bytes: offload.vram_allocated_bytes,
      ram_allocated_bytes: offload.ram_allocated_bytes,
      vram_utilization_ratio: Math.round(vramUtilRatio * 1000) / 1000,
      per_gpu_usable_bytes: budget.per_gpu_usable_bytes,
      needs_macos_sysctl: needsMacosSysctl,
      suggested_macos_wired_limit_mb: suggestedWiredMb,
    },
    offload: offload.plan,
    throughput,
    cli_command: cli.command,
    cli_notes: cli.notes,
    remediations: [],
  };
}

const VERDICT_RANK: Record<EvaluationResult["verdict"], number> = {
  INCOMPATIBLE_OOM: 0,
  HYBRID_USABLE: 1,
  FULL_GPU_OPTIMAL: 2,
};

function generateRemediations(
  profile: HardwareProfile,
  model: LlmModel,
  params: RuntimeParams,
  baseline: EvaluationResult,
  availableVariants?: ModelVariant[],
): Remediation[] {
  if (baseline.verdict === "FULL_GPU_OPTIMAL" && !baseline.sub_badges.includes("TIGHT_HEADROOM")) {
    return [];
  }

  const candidates: Array<{
    id: string;
    title: string;
    description: string;
    patch: Partial<RuntimeParams>;
  }> = [];

  if (params.engine !== "llama.cpp" && params.engine !== "ollama") {
    candidates.push({
      id: "switch-llamacpp",
      title: "Switch engine to llama.cpp",
      description: "Enable hybrid GPU + system RAM layer offloading via llama.cpp.",
      patch: { engine: "llama.cpp" },
    });
  }

  if (
    profile.mode === "unified" &&
    profile.unified?.vendor === "apple" &&
    !params.macos_sysctl_override
  ) {
    candidates.push({
      id: "macos-sysctl",
      title: "Enable macOS wired memory override",
      description: "Raise iogpu.wired_limit_mb up to 88% of Unified Memory via sysctl.",
      patch: { macos_sysctl_override: true },
    });
  }

  if (params.kv_quant_k === "fp16" || params.kv_quant_v === "fp16") {
    candidates.push({
      id: "kv-q8",
      title: "Quantize KV cache to Q8_0",
      description: "Cut KV cache VRAM footprint by ~47% with negligible perplexity impact.",
      patch: { kv_quant_k: "q8_0", kv_quant_v: "q8_0" },
    });
  }

  if (params.context_length > 4096) {
    const nextCtx = Math.max(4096, Math.floor(params.context_length / 2));
    candidates.push({
      id: "reduce-ctx",
      title: `Reduce context to ${(nextCtx / 1024).toFixed(0)}K`,
      description: "Halve context length to shrink KV cache and scratchpad memory.",
      patch: { context_length: nextCtx },
    });
  }

  const lowerQuants = ["Q4_K_S", "IQ4_XS", "Q3_K_M", "Q2_K"];
  for (const q of lowerQuants) {
    if (q !== params.quant_label) {
      candidates.push({
        id: `quant-${q.toLowerCase()}`,
        title: `Use ${q} quantization`,
        description: `Switch model weights to ${q} to reduce total memory footprint.`,
        patch: { quant_label: q },
      });
    }
  }

  if (
    model.architecture_type === "moe" &&
    !params.moe_expert_offload &&
    (params.engine === "llama.cpp" || params.engine === "ollama")
  ) {
    candidates.push({
      id: "moe-expert-offload",
      title: "Enable MoE Expert-Only Offload (-ot)",
      description:
        "Keep all attention layers and KV cache in VRAM while placing routed experts in RAM.",
      patch: { moe_expert_offload: true },
    });
  }

  const useful: Remediation[] = [];
  for (const cand of candidates) {
    const patchedParams: RuntimeParams = { ...params, ...cand.patch };
    const matchedVariant = availableVariants?.find(
      (v) => v.quant_label.toUpperCase() === patchedParams.quant_label.toUpperCase(),
    );
    const trial = runCoreEvaluation(profile, model, patchedParams, matchedVariant);
    const improvesVerdict = VERDICT_RANK[trial.verdict] > VERDICT_RANK[baseline.verdict];
    const improvesSpeed =
      VERDICT_RANK[trial.verdict] === VERDICT_RANK[baseline.verdict] &&
      trial.verdict !== "INCOMPATIBLE_OOM" &&
      trial.throughput.decode_full_ctx.tok_per_sec >
        baseline.throughput.decode_full_ctx.tok_per_sec * 1.15;

    if (improvesVerdict || improvesSpeed) {
      useful.push({
        id: cand.id,
        title: cand.title,
        description: cand.description,
        patch: cand.patch,
        resulting_verdict: trial.verdict,
        resulting_tok_per_sec: trial.throughput.decode_full_ctx.tok_per_sec,
      });
    }
    if (useful.length >= 3) break;
  }

  return useful;
}

export function evaluateCompatibility(
  profile: HardwareProfile,
  model: LlmModel,
  paramsInput?: RuntimeParamsInput,
  variant?: ModelVariant,
  availableVariants?: ModelVariant[],
): EvaluationResult {
  const params = normalizeRuntimeParams(paramsInput);
  const baseline = runCoreEvaluation(profile, model, params, variant);
  baseline.remediations = generateRemediations(
    profile,
    model,
    params,
    baseline,
    availableVariants ?? model.variants,
  );
  return baseline;
}
