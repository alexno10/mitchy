import type { Backend, HardwareProfile, LlmModel, RuntimeParamsInput } from "@mitchy/schema";
import { GIB, getEngineInitBytes, MIB, normalizeRuntimeParams } from "./constants";

export interface ComputedMemoryBudget {
  usable_vram_bytes: number;
  usable_ram_bytes: number;
  per_gpu_usable_bytes: number[];
  compute_overhead_bytes: number;
  vram_compute_bytes: number;
  ram_compute_bytes: number;
  primary_backend: Backend;
  vllm_tp_valid: boolean;
  vllm_tp_error?: string;
  kv_replication_warn: boolean;
  low_available_ram: boolean;
  default_unified_usable_bytes: number;
  override_unified_usable_bytes: number;
}

export function computeMemoryBudget(
  profile: HardwareProfile,
  model: LlmModel,
  weightBytes: number,
  paramsInput?: RuntimeParamsInput,
): ComputedMemoryBudget {
  const params = normalizeRuntimeParams(paramsInput);

  let primaryBackend: Backend = "none";
  if (profile.mode === "unified" && profile.unified) {
    primaryBackend =
      profile.unified.vendor === "apple"
        ? "metal"
        : profile.unified.vendor === "amd"
          ? "rocm"
          : profile.unified.vendor === "nvidia"
            ? "cuda"
            : "vulkan";
  } else if (profile.mode === "discrete" && profile.gpus.length > 0) {
    primaryBackend = profile.gpus[0]!.backend;
  }

  const uBatch = params.u_batch;
  const scratchBase = uBatch * 4 * model.hidden_size * 4 + 64 * model.vocab_size * 4 + 208 * MIB;
  const nonFaPenalty = params.flash_attention
    ? 0
    : model.num_attention_heads * uBatch * params.context_length * 4;
  const scratchBytes = scratchBase + nonFaPenalty;

  let usableVramBytes = 0;
  let perGpuUsable: number[] = [];
  let vllmTpValid = true;
  let vllmTpError: string | undefined;
  let kvReplicationWarn = false;
  let defaultUnifiedUsable = 0;
  let overrideUnifiedUsable = 0;

  const nGpuUsed =
    profile.mode === "cpu_only"
      ? 0
      : profile.mode === "unified"
        ? 1
        : Math.max(0, profile.gpus.length);

  if (profile.mode === "unified" && profile.unified) {
    const total = profile.unified.total_memory_bytes;
    const totalGb = total / GIB;
    const defaultRatio =
      profile.unified.vendor === "apple"
        ? totalGb <= 24.5
          ? 0.667
          : 0.75
        : profile.unified.default_vram_ratio;

    defaultUnifiedUsable = Math.floor(total * defaultRatio);
    const maxSafeAppleCap =
      profile.unified.vendor === "apple"
        ? Math.max(0, Math.min(0.88 * total, total - 4 * GIB))
        : total * profile.unified.max_override_vram_ratio;
    overrideUnifiedUsable = Math.floor(
      Math.min(total * profile.unified.max_override_vram_ratio, maxSafeAppleCap),
    );

    if (
      profile.unified.macos_wired_limit_bytes !== undefined &&
      profile.unified.macos_wired_limit_bytes > 0
    ) {
      usableVramBytes = Math.min(profile.unified.macos_wired_limit_bytes, maxSafeAppleCap);
    } else if (params.macos_sysctl_override) {
      usableVramBytes = overrideUnifiedUsable;
    } else {
      usableVramBytes = defaultUnifiedUsable;
    }
    perGpuUsable = [usableVramBytes];
  } else if (profile.mode === "discrete" && profile.gpus.length > 0) {
    perGpuUsable = profile.gpus.map((gpu, idx) => {
      const reserve = idx === 0 && !params.headless_gpu ? 0.75 * GIB : 0.15 * GIB;
      const afterOs = Math.max(0, gpu.vram_bytes - reserve);
      if (params.engine === "vllm") {
        return Math.min(afterOs, gpu.vram_bytes * params.vllm_gpu_memory_utilization);
      }
      return afterOs;
    });

    if (params.engine === "vllm") {
      const n = profile.gpus.length;
      if (n !== 1 && n !== 2 && n !== 4 && n !== 8) {
        vllmTpValid = false;
        vllmTpError = `vLLM Tensor Parallel requires 1, 2, 4, or 8 GPUs (found ${n}).`;
      } else if (n > 1) {
        if (model.num_kv_heads % n !== 0) {
          if (model.num_attention_heads % n === 0) {
            kvReplicationWarn = true;
          } else {
            vllmTpValid = false;
            vllmTpError = `Attention heads (${model.num_attention_heads}) not divisible by TP=${n}.`;
          }
        }
      }
      const minPerRank = Math.min(...perGpuUsable);
      usableVramBytes = minPerRank * n;
    } else {
      usableVramBytes = perGpuUsable.reduce((acc, v) => acc + v, 0);
    }
  }

  let lowAvailableRam = false;
  let usableRamBytes: number;
  if (profile.mode === "unified") {
    usableRamBytes = usableVramBytes;
  } else if (profile.available_ram_bytes !== undefined) {
    const floor70 = 0.7 * profile.system_ram_bytes;
    lowAvailableRam = profile.available_ram_bytes < floor70;
    usableRamBytes = Math.max(profile.available_ram_bytes, floor70);
  } else {
    const osRamReserve = Math.min(6.0 * GIB, Math.max(3.5 * GIB, 0.12 * profile.system_ram_bytes));
    usableRamBytes = Math.max(0, profile.system_ram_bytes - osRamReserve);
  }

  const perGpuInit = getEngineInitBytes(params.engine, primaryBackend, weightBytes);
  const computeOverheadBytes =
    profile.mode === "cpu_only"
      ? Math.round(perGpuInit + scratchBytes)
      : Math.round(nGpuUsed * perGpuInit + scratchBytes);

  return {
    usable_vram_bytes: Math.round(usableVramBytes),
    usable_ram_bytes: Math.round(usableRamBytes),
    per_gpu_usable_bytes: perGpuUsable.map((v) => Math.round(v)),
    compute_overhead_bytes: computeOverheadBytes,
    vram_compute_bytes: profile.mode === "cpu_only" ? 0 : computeOverheadBytes,
    ram_compute_bytes: profile.mode === "cpu_only" ? computeOverheadBytes : Math.round(0.2 * GIB),
    primary_backend: primaryBackend,
    vllm_tp_valid: vllmTpValid,
    vllm_tp_error: vllmTpError,
    kv_replication_warn: kvReplicationWarn,
    low_available_ram: lowAvailableRam,
    default_unified_usable_bytes: defaultUnifiedUsable,
    override_unified_usable_bytes: overrideUnifiedUsable,
  };
}
