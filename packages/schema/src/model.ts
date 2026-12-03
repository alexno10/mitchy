import { z } from "zod";
import { ArchitectureTypeEnum, AttentionTypeEnum, ModelFormatEnum, QualityTierEnum } from "./enums";

export const ModelVariantSchema = z.object({
  id: z.string().min(1).max(192),
  model_id: z.string().min(1).max(160),
  format: ModelFormatEnum,
  quant_label: z.string().min(1).max(48),
  bits_per_weight: z.number().positive().max(32),
  file_size_bytes: z.number().int().positive(),
  shard_count: z.number().int().min(1).default(1),
  hf_repo: z.string().min(1).max(200),
  hf_filename: z.string().min(1).max(256),
  ollama_tag: z.string().nullable().default(null),
  quality_tier: QualityTierEnum,
  is_recommended: z.boolean().default(false),
});
export type ModelVariant = z.infer<typeof ModelVariantSchema>;

export const LlmModelSchema = z.object({
  id: z.string().min(1).max(160),
  slug: z.string().min(1).max(160),
  name: z.string().min(1).max(160),
  family: z.string().min(1).max(80),
  organization: z.string().min(1).max(80),
  hf_base_repo: z.string().min(1).max(200),
  architecture_type: ArchitectureTypeEnum,
  attention_type: AttentionTypeEnum,
  total_params_b: z.number().positive().max(10000),
  active_params_b: z.number().positive().max(10000),
  num_experts: z.number().int().min(1).nullable().default(null),
  num_active_experts: z.number().int().min(1).nullable().default(null),
  num_layers: z.number().int().min(1).max(512),
  num_swa_layers: z.number().int().min(0).max(512).default(0),
  sliding_window_size: z.number().int().min(1).nullable().default(null),
  num_ssm_layers: z.number().int().min(0).max(512).default(0),
  hidden_size: z.number().int().min(64).max(65536),
  num_attention_heads: z.number().int().min(1).max(512),
  num_kv_heads: z.number().int().min(1).max(512),
  head_dim: z.number().int().min(16).max(2048),
  kv_lora_rank: z.number().int().min(1).nullable().default(null),
  qk_rope_head_dim: z.number().int().min(1).nullable().default(null),
  ssm_state_bytes_per_layer: z.number().int().min(0).nullable().default(null),
  vocab_size: z.number().int().min(1000).max(2000000),
  max_context_length: z.number().int().min(512).max(10000000),
  license: z.string().min(1).max(80).default("unknown"),
  hf_downloads_30d: z.number().int().min(0).default(0),
  hf_likes: z.number().int().min(0).default(0),
  popularity_rank: z.number().int().min(1).max(100000).default(9999),
  verified_specs: z.boolean().default(false),
  variants: z.array(ModelVariantSchema).optional(),
});
export type LlmModel = z.infer<typeof LlmModelSchema>;
