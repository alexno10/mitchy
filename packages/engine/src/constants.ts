import type {
  Backend,
  Engine,
  KvQuant,
  ModelFormat,
  RuntimeParams,
  RuntimeParamsInput,
  SimdLevel,
} from "@mitchy/schema";

export const GIB = 1024 ** 3;
export const MIB = 1024 ** 2;
export const DECIMAL_GB = 1_000_000_000;

export const WEIGHT_METADATA_OVERHEAD = 0.015;

export const BPW_TABLE: Record<string, number> = {
  FP32: 32.0,
  FP16: 16.0,
  BF16: 16.0,
  FP8: 8.08,
  FP8_E4M3: 8.08,
  E4M3: 8.08,
  Q8_0: 8.5,
  Q6_K: 6.57,
  Q5_K_M: 5.68,
  Q5_K_S: 5.54,
  Q5_0: 5.5,
  Q4_K_M: 4.85,
  Q4_K_S: 4.58,
  Q4_0: 4.5,
  IQ4_XS: 4.25,
  IQ4_NL: 4.5,
  Q3_K_L: 4.22,
  Q3_K_M: 3.91,
  Q3_K_S: 3.5,
  IQ3_M: 3.66,
  IQ3_XS: 3.3,
  Q2_K: 3.35,
  Q2_K_S: 3.0,
  IQ2_XS: 2.31,
  IQ2_XXS: 2.06,
  IQ1_M: 1.75,
  "MLX 8-BIT": 8.5,
  "8-BIT": 8.5,
  "MLX 6-BIT": 6.5,
  "6-BIT": 6.5,
  "MLX 4-BIT": 4.5,
  "4-BIT": 4.5,
  "4-BIT (G64)": 4.5,
  "4-BIT (G128)": 4.25,
  "MLX 4-BIT-G128": 4.25,
  "3-BIT": 3.5,
  AWQ: 4.5,
  "AWQ INT4": 4.5,
  GPTQ: 4.5,
  "GPTQ INT4": 4.5,
  INT4: 4.5,
};

export function resolveEffectiveBpw(quantLabel: string, format?: ModelFormat): number {
  const normalized = quantLabel.trim().toUpperCase();
  const direct = BPW_TABLE[normalized];
  if (direct !== undefined) {
    return direct;
  }

  const bpwMatch = /(\d+(?:\.\d+)?)\s*BPW/i.exec(quantLabel);
  if (bpwMatch?.[1]) {
    return Number.parseFloat(bpwMatch[1]) + 0.15;
  }

  if (format === "mlx") {
    if (normalized.includes("8")) return 8.5;
    if (normalized.includes("6")) return 6.5;
    if (normalized.includes("3")) return 3.5;
    return 4.5;
  }
  if (format === "awq" || format === "gptq") {
    return 4.5;
  }

  return 4.85;
}

export const KV_BITS_TABLE: Record<KvQuant, number> = {
  fp16: 16.0,
  bf16: 16.0,
  fp8: 8.0,
  q8_0: 8.5,
  q4_0: 4.5,
};

export function getBackendEfficiency(backend: Backend, engine: Engine, quantLabel: string): number {
  const upperQuant = quantLabel.toUpperCase();
  const isHeavyDequant =
    upperQuant.includes("IQ2") ||
    upperQuant.includes("IQ3") ||
    upperQuant.includes("Q2_") ||
    upperQuant.includes("Q3_");

  if (backend === "cuda") {
    if (engine === "exl2" || engine === "vllm") return 0.82;
    return isHeavyDequant ? 0.72 : 0.78;
  }
  if (backend === "metal") {
    if (engine === "mlx") return 0.78;
    return isHeavyDequant ? 0.68 : 0.73;
  }
  if (backend === "rocm") return 0.7;
  if (backend === "vulkan" || backend === "sycl") return 0.58;
  return 0.55;
}

export function getComputeEfficiency(backend: Backend): number {
  switch (backend) {
    case "cuda":
      return 0.45;
    case "metal":
    case "rocm":
      return 0.35;
    case "vulkan":
    case "sycl":
      return 0.2;
    default:
      return 0.12;
  }
}

export function getCpuSimdSpec(simd: SimdLevel): { eff: number; perCoreCapGbps: number } {
  switch (simd) {
    case "avx512":
    case "amx":
    case "i8mm":
      return { eff: 0.65, perCoreCapGbps: 22 };
    case "avx2":
    case "neon":
    case "dotprod":
      return { eff: 0.55, perCoreCapGbps: 14 };
    default:
      return { eff: 0.3, perCoreCapGbps: 6 };
  }
}

export function getEngineInitBytes(engine: Engine, backend: Backend, weightBytes: number): number {
  switch (engine) {
    case "mlx":
      return 0.25 * GIB + 0.05 * weightBytes;
    case "exl2":
      return 0.5 * GIB;
    case "vllm":
      return 1.4 * GIB;
    default:
      switch (backend) {
        case "cuda":
          return 0.45 * GIB;
        case "rocm":
          return 0.5 * GIB;
        case "metal":
          return 0.3 * GIB;
        case "vulkan":
        case "sycl":
          return 0.4 * GIB;
        default:
          return 0.2 * GIB;
      }
  }
}

export function normalizeRuntimeParams(input?: RuntimeParamsInput): RuntimeParams {
  return {
    quant_label: input?.quant_label ?? "Q4_K_M",
    format: input?.format,
    context_length: input?.context_length ?? 8192,
    engine: input?.engine ?? "llama.cpp",
    kv_quant_k: input?.kv_quant_k ?? "fp16",
    kv_quant_v: input?.kv_quant_v ?? "fp16",
    num_parallel: input?.num_parallel ?? 1,
    flash_attention: input?.flash_attention ?? true,
    moe_expert_offload: input?.moe_expert_offload ?? false,
    headless_gpu: input?.headless_gpu ?? false,
    macos_sysctl_override: input?.macos_sysctl_override ?? false,
    vllm_gpu_memory_utilization: input?.vllm_gpu_memory_utilization ?? 0.9,
    u_batch: input?.u_batch ?? 512,
  };
}
