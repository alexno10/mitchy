import { z } from "zod";
import {
  EngineEnum,
  KvQuantEnum,
  ModelFormatEnum,
  SpeedTierEnum,
  SubBadgeEnum,
  VerdictCodeEnum,
} from "./enums";

export const RuntimeParamsSchema = z.object({
  quant_label: z.string().min(1).max(48).default("Q4_K_M"),
  format: ModelFormatEnum.optional(),
  context_length: z.number().int().min(512).max(2_000_000).default(8192),
  engine: EngineEnum.default("llama.cpp"),
  kv_quant_k: KvQuantEnum.default("fp16"),
  kv_quant_v: KvQuantEnum.default("fp16"),
  num_parallel: z.number().int().min(1).max(128).default(1),
  flash_attention: z.boolean().default(true),
  moe_expert_offload: z.boolean().default(false),
  headless_gpu: z.boolean().default(false),
  macos_sysctl_override: z.boolean().default(false),
  vllm_gpu_memory_utilization: z.number().min(0.1).max(0.98).default(0.9),
  u_batch: z.number().int().min(64).max(4096).default(512),
});
export type RuntimeParams = z.infer<typeof RuntimeParamsSchema>;
export type RuntimeParamsInput = z.input<typeof RuntimeParamsSchema>;

export const MemoryBreakdownSchema = z.object({
  weights_bytes: z.number().nonnegative(),
  weights_exact: z.boolean(),
  effective_bpw: z.number().positive(),
  kv_cache_bytes: z.number().nonnegative(),
  ssm_state_bytes: z.number().nonnegative(),
  compute_overhead_bytes: z.number().nonnegative(),
  total_required_bytes: z.number().nonnegative(),
  usable_vram_bytes: z.number().nonnegative(),
  usable_ram_bytes: z.number().nonnegative(),
  vram_allocated_bytes: z.number().nonnegative(),
  ram_allocated_bytes: z.number().nonnegative(),
  vram_utilization_ratio: z.number().nonnegative(),
  per_gpu_usable_bytes: z.array(z.number().nonnegative()),
  needs_macos_sysctl: z.boolean(),
  suggested_macos_wired_limit_mb: z.number().int().nonnegative().nullable(),
});
export type MemoryBreakdown = z.infer<typeof MemoryBreakdownSchema>;

export const OffloadPlanSchema = z.object({
  strategy: z.enum([
    "full_gpu",
    "unified",
    "contiguous_hybrid",
    "moe_expert_offload",
    "cpu_only",
    "none",
  ]),
  total_layers: z.number().int().min(1),
  gpu_layers: z.number().int().min(0),
  cpu_layers: z.number().int().min(0),
  non_layer_bytes: z.number().nonnegative(),
  per_layer_weights_bytes: z.number().nonnegative(),
  per_layer_kv_bytes: z.number().nonnegative(),
  gpu_weights_bytes: z.number().nonnegative(),
  cpu_weights_bytes: z.number().nonnegative(),
  gpu_kv_bytes: z.number().nonnegative(),
  cpu_kv_bytes: z.number().nonnegative(),
});
export type OffloadPlan = z.infer<typeof OffloadPlanSchema>;

export const ThroughputBandSchema = z.object({
  tok_per_sec: z.number().nonnegative(),
  low_tok_per_sec: z.number().nonnegative(),
  high_tok_per_sec: z.number().nonnegative(),
});
export type ThroughputBand = z.infer<typeof ThroughputBandSchema>;

export const ThroughputEstimateSchema = z.object({
  short_context_tokens: z.number().int().min(1),
  full_context_tokens: z.number().int().min(1),
  decode_short_ctx: ThroughputBandSchema,
  decode_full_ctx: ThroughputBandSchema,
  confidence_pct: z.number().int().min(1).max(50),
  prefill_tok_per_sec: z.number().nonnegative(),
  ttft_2k_ms: z.number().nonnegative(),
  ttft_8k_ms: z.number().nonnegative(),
});
export type ThroughputEstimate = z.infer<typeof ThroughputEstimateSchema>;

export const RemediationSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  patch: z.record(z.string(), z.unknown()),
  resulting_verdict: VerdictCodeEnum,
  resulting_tok_per_sec: z.number().nonnegative(),
});
export type Remediation = z.infer<typeof RemediationSchema>;

export const EvaluationResultSchema = z.object({
  verdict: VerdictCodeEnum,
  speed_tier: SpeedTierEnum,
  sub_badges: z.array(SubBadgeEnum),
  reasons: z.array(z.string()),
  memory: MemoryBreakdownSchema,
  offload: OffloadPlanSchema,
  throughput: ThroughputEstimateSchema,
  cli_command: z.string(),
  cli_notes: z.array(z.string()),
  remediations: z.array(RemediationSchema),
});
export type EvaluationResult = z.infer<typeof EvaluationResultSchema>;
