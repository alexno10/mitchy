import { z } from "zod";

export const VendorEnum = z.enum(["nvidia", "amd", "intel", "apple", "unknown"]);
export type Vendor = z.infer<typeof VendorEnum>;

export const CpuVendorEnum = z.enum(["amd", "intel", "apple", "arm", "unknown"]);
export type CpuVendor = z.infer<typeof CpuVendorEnum>;

export const BackendEnum = z.enum(["cuda", "rocm", "metal", "vulkan", "sycl", "none"]);
export type Backend = z.infer<typeof BackendEnum>;

export const SimdLevelEnum = z.enum([
  "sse42",
  "avx",
  "avx2",
  "avx512",
  "amx",
  "neon",
  "dotprod",
  "i8mm",
]);
export type SimdLevel = z.infer<typeof SimdLevelEnum>;

export const EngineEnum = z.enum(["llama.cpp", "ollama", "vllm", "mlx", "exl2"]);
export type Engine = z.infer<typeof EngineEnum>;

export const ArchitectureTypeEnum = z.enum(["dense", "moe"]);
export type ArchitectureType = z.infer<typeof ArchitectureTypeEnum>;

export const AttentionTypeEnum = z.enum(["mha", "gqa", "mqa", "mla", "hybrid_ssm"]);
export type AttentionType = z.infer<typeof AttentionTypeEnum>;

export const ModelFormatEnum = z.enum([
  "gguf",
  "mlx",
  "exl2",
  "exl3",
  "awq",
  "gptq",
  "safetensors",
]);
export type ModelFormat = z.infer<typeof ModelFormatEnum>;

export const QualityTierEnum = z.enum([
  "lossless",
  "near_lossless",
  "recommended",
  "balanced",
  "aggressive",
  "extreme",
]);
export type QualityTier = z.infer<typeof QualityTierEnum>;

export const KvQuantEnum = z.enum(["fp16", "bf16", "fp8", "q8_0", "q4_0"]);
export type KvQuant = z.infer<typeof KvQuantEnum>;

export const VerdictCodeEnum = z.enum(["FULL_GPU_OPTIMAL", "HYBRID_USABLE", "INCOMPATIBLE_OOM"]);
export type VerdictCode = z.infer<typeof VerdictCodeEnum>;

export const SpeedTierEnum = z.enum([
  "Blazing",
  "Fast",
  "Smooth",
  "Readable",
  "Sluggish",
  "Impractical",
]);
export type SpeedTier = z.infer<typeof SpeedTierEnum>;

export const SubBadgeEnum = z.enum([
  "TIGHT_HEADROOM",
  "SLOW_BANDWIDTH",
  "MACOS_SYSCTL_NEEDED",
  "IMPRACTICALLY_SLOW",
  "LOW_AVAILABLE_RAM",
  "KV_REPLICATION_WARN",
]);
export type SubBadge = z.infer<typeof SubBadgeEnum>;
