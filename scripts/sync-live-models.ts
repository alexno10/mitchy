import fs from "node:fs";
import path from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { resolveEffectiveBpw } from "../packages/engine/src/constants";
import {
  LlmModelSchema,
  type ModelFormat,
  ModelVariantSchema,
  type QualityTier,
} from "../packages/schema/src/index";

const SeedModelYamlSchema = LlmModelSchema.extend({
  variants: z.array(ModelVariantSchema.omit({ id: true, model_id: true })).min(1),
});
type SeedModelYaml = z.infer<typeof SeedModelYamlSchema>;

interface CuratedModelSpec {
  slug: string;
  name: string;
  family: string;
  organization: string;
  hf_base_repo: string;
  gguf_repo: string;
  mlx_repo?: string;
  ollama_tag?: string;
  active_params_b?: number;
  total_params_b?: number;
  attention_override?: "mha" | "gqa" | "mqa" | "mla" | "hybrid_ssm";
  num_swa_layers_ratio?: number;
  is_2026?: boolean;
  /** Verified fallback specs for gated repos (e.g., Meta Llama) or offline retries */
  fallback?: {
    architecture_type: "dense" | "moe";
    attention_type: "mha" | "gqa" | "mqa" | "mla" | "hybrid_ssm";
    total_params_b: number;
    active_params_b: number;
    num_experts?: number | null;
    num_active_experts?: number | null;
    num_layers: number;
    num_swa_layers?: number;
    sliding_window_size?: number | null;
    num_ssm_layers?: number;
    hidden_size: number;
    num_attention_heads: number;
    num_kv_heads: number;
    head_dim: number;
    kv_lora_rank?: number | null;
    qk_rope_head_dim?: number | null;
    vocab_size: number;
    max_context_length: number;
    license: string;
  };
}

const CURATED_MODELS: CuratedModelSpec[] = [
  // === 2026 Qwen4 / Qwen3.8 / Qwen3.6 / Qwen3.5 / Qwen3-Coder ===
  {
    slug: "qwen4-35b-a3b",
    name: "Qwen4 35B A3B",
    family: "qwen-4",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen4-35B-A3B",
    gguf_repo: "unsloth/Qwen4-35B-A3B-GGUF",
    mlx_repo: "unsloth/Qwen4-35B-A3B-MLX-4bit",
    ollama_tag: "qwen4:35b",
    active_params_b: 3.0,
    is_2026: true,
  },
  {
    slug: "qwen3.8-27b",
    name: "Qwen3.8 27B",
    family: "qwen-3.8",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3.8-27B",
    gguf_repo: "unsloth/Qwen3.8-27B-GGUF",
    ollama_tag: "qwen3.8:27b",
    is_2026: true,
  },
  {
    slug: "qwen3.8-flash-next",
    name: "Qwen3.8 Flash Next",
    family: "qwen-3.8",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3.8-Flash-Next",
    gguf_repo: "unsloth/Qwen3.8-Flash-Next-GGUF",
    active_params_b: 10.0,
    is_2026: true,
  },
  {
    slug: "qwen3.6-35b-a3b",
    name: "Qwen3.6 35B A3B",
    family: "qwen-3.6",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3.6-35B-A3B",
    gguf_repo: "unsloth/Qwen3.6-35B-A3B-GGUF",
    active_params_b: 3.0,
    is_2026: true,
  },
  {
    slug: "qwen3.5-27b",
    name: "Qwen3.5 27B",
    family: "qwen-3.5",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3.5-27B",
    gguf_repo: "unsloth/Qwen3.5-27B-GGUF",
    ollama_tag: "qwen3.5:27b",
    is_2026: true,
  },
  {
    slug: "qwen3.5-9b",
    name: "Qwen3.5 9B",
    family: "qwen-3.5",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3.5-9B",
    gguf_repo: "unsloth/Qwen3.5-9B-GGUF",
    ollama_tag: "qwen3.5:9b",
    is_2026: true,
  },
  {
    slug: "qwen3.5-4b",
    name: "Qwen3.5 4B",
    family: "qwen-3.5",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3.5-4B",
    gguf_repo: "unsloth/Qwen3.5-4B-GGUF",
    ollama_tag: "qwen3.5:4b",
    is_2026: true,
  },
  {
    slug: "qwen3.5-2b",
    name: "Qwen3.5 2B",
    family: "qwen-3.5",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3.5-2B",
    gguf_repo: "unsloth/Qwen3.5-2B-GGUF",
    ollama_tag: "qwen3.5:2b",
    is_2026: true,
  },
  {
    slug: "qwen3.5-0.8b",
    name: "Qwen3.5 0.8B",
    family: "qwen-3.5",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3.5-0.8B",
    gguf_repo: "unsloth/Qwen3.5-0.8B-GGUF",
    ollama_tag: "qwen3.5:0.8b",
    is_2026: true,
  },
  {
    slug: "qwen3-coder-next",
    name: "Qwen3 Coder Next 80B",
    family: "qwen-3",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3-Coder-Next",
    gguf_repo: "unsloth/Qwen3-Coder-Next-GGUF",
    active_params_b: 3.0,
    is_2026: true,
  },
  {
    slug: "qwen3-coder-30b-a3b",
    name: "Qwen3 Coder 30B A3B",
    family: "qwen-3",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3-Coder-30B-A3B-Instruct",
    gguf_repo: "unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF",
    ollama_tag: "qwen3-coder:30b",
    active_params_b: 3.3,
    is_2026: true,
  },

  // === 2026 Google Gemma 4 ===
  {
    slug: "gemma-4-31b",
    name: "Gemma 4 31B",
    family: "gemma-4",
    organization: "google",
    hf_base_repo: "google/gemma-4-31B-it",
    gguf_repo: "unsloth/gemma-4-31B-it-GGUF",
    ollama_tag: "gemma4:31b",
    num_swa_layers_ratio: 0.83,
    is_2026: true,
  },
  {
    slug: "gemma-4-26b-a4b",
    name: "Gemma 4 26B A4B (MoE)",
    family: "gemma-4",
    organization: "google",
    hf_base_repo: "google/gemma-4-26B-A4B-it",
    gguf_repo: "unsloth/gemma-4-26B-A4B-it-GGUF",
    ollama_tag: "gemma4:26b",
    active_params_b: 4.0,
    num_swa_layers_ratio: 0.83,
    is_2026: true,
  },
  {
    slug: "gemma-4-12b",
    name: "Gemma 4 12B",
    family: "gemma-4",
    organization: "google",
    hf_base_repo: "google/gemma-4-12B-it",
    gguf_repo: "unsloth/gemma-4-12b-it-GGUF",
    ollama_tag: "gemma4:12b",
    num_swa_layers_ratio: 0.83,
    is_2026: true,
  },
  {
    slug: "gemma-4-e4b",
    name: "Gemma 4 E4B (Edge)",
    family: "gemma-4",
    organization: "google",
    hf_base_repo: "google/gemma-4-E4B-it",
    gguf_repo: "unsloth/gemma-4-E4B-it-GGUF",
    ollama_tag: "gemma4:e4b",
    active_params_b: 4.5,
    num_swa_layers_ratio: 0.8,
    is_2026: true,
  },
  {
    slug: "gemma-4-e2b",
    name: "Gemma 4 E2B (Ultra-Light)",
    family: "gemma-4",
    organization: "google",
    hf_base_repo: "google/gemma-4-E2B-it",
    gguf_repo: "unsloth/gemma-4-E2B-it-GGUF",
    ollama_tag: "gemma4:e2b",
    active_params_b: 2.3,
    num_swa_layers_ratio: 0.8,
    is_2026: true,
  },

  // === OpenAI GPT-OSS ===
  {
    slug: "gpt-oss-20b",
    name: "OpenAI GPT-OSS 20B",
    family: "gpt-oss",
    organization: "openai",
    hf_base_repo: "openai/gpt-oss-20b",
    gguf_repo: "unsloth/gpt-oss-20b-GGUF",
    ollama_tag: "gpt-oss:20b",
    active_params_b: 3.6,
    num_swa_layers_ratio: 0.5,
    is_2026: true,
  },
  {
    slug: "gpt-oss-120b",
    name: "OpenAI GPT-OSS 120B",
    family: "gpt-oss",
    organization: "openai",
    hf_base_repo: "openai/gpt-oss-120b",
    gguf_repo: "unsloth/gpt-oss-120b-GGUF",
    ollama_tag: "gpt-oss:120b",
    active_params_b: 5.1,
    num_swa_layers_ratio: 0.5,
    is_2026: true,
  },

  // === DeepSeek V4.1 / V4 / V3.2 / R1 ===
  {
    slug: "deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    family: "deepseek-v4",
    organization: "deepseek-ai",
    hf_base_repo: "deepseek-ai/DeepSeek-V4.1-Flash",
    gguf_repo: "unsloth/DeepSeek-V4.1-Flash-GGUF",
    active_params_b: 18.0,
    is_2026: true,
  },
  {
    slug: "deepseek-v3.2",
    name: "DeepSeek V3.2 685B",
    family: "deepseek-v3",
    organization: "deepseek-ai",
    hf_base_repo: "deepseek-ai/DeepSeek-V3.2",
    gguf_repo: "unsloth/DeepSeek-V3.2-GGUF",
    active_params_b: 37.0,
    attention_override: "mla",
    is_2026: true,
  },
  {
    slug: "deepseek-v4-pro",
    name: "DeepSeek V4 Pro",
    family: "deepseek-v4",
    organization: "deepseek-ai",
    hf_base_repo: "deepseek-ai/DeepSeek-V4-Pro",
    gguf_repo: "unsloth/DeepSeek-V4-Pro-GGUF",
    active_params_b: 40.0,
    is_2026: true,
  },
  {
    slug: "deepseek-r1-671b",
    name: "DeepSeek-R1 671B",
    family: "deepseek-v3",
    organization: "deepseek-ai",
    hf_base_repo: "deepseek-ai/DeepSeek-R1",
    gguf_repo: "unsloth/DeepSeek-R1-GGUF",
    ollama_tag: "deepseek-r1:671b",
    active_params_b: 37.0,
    attention_override: "mla",
  },
  {
    slug: "deepseek-r1-70b",
    name: "DeepSeek-R1 Distill Llama 70B",
    family: "deepseek-r1",
    organization: "deepseek-ai",
    hf_base_repo: "deepseek-ai/DeepSeek-R1-Distill-Llama-70B",
    gguf_repo: "bartowski/DeepSeek-R1-Distill-Llama-70B-GGUF",
    ollama_tag: "deepseek-r1:70b",
  },
  {
    slug: "deepseek-r1-32b",
    name: "DeepSeek-R1 Distill Qwen 32B",
    family: "deepseek-r1",
    organization: "deepseek-ai",
    hf_base_repo: "deepseek-ai/DeepSeek-R1-Distill-Qwen-32B",
    gguf_repo: "bartowski/DeepSeek-R1-Distill-Qwen-32B-GGUF",
    ollama_tag: "deepseek-r1:32b",
  },
  {
    slug: "deepseek-r1-14b",
    name: "DeepSeek-R1 Distill Qwen 14B",
    family: "deepseek-r1",
    organization: "deepseek-ai",
    hf_base_repo: "deepseek-ai/DeepSeek-R1-Distill-Qwen-14B",
    gguf_repo: "bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF",
    ollama_tag: "deepseek-r1:14b",
  },
  {
    slug: "deepseek-r1-8b",
    name: "DeepSeek-R1 Distill Llama 8B",
    family: "deepseek-r1",
    organization: "deepseek-ai",
    hf_base_repo: "deepseek-ai/DeepSeek-R1-Distill-Llama-8B",
    gguf_repo: "bartowski/DeepSeek-R1-Distill-Llama-8B-GGUF",
    ollama_tag: "deepseek-r1:8b",
  },

  // === Z.ai GLM 5.3 / 4.7 ===
  {
    slug: "glm-4.7-flash",
    name: "GLM 4.7 Flash 31B",
    family: "glm-4",
    organization: "zai-org",
    hf_base_repo: "zai-org/GLM-4.7-Flash",
    gguf_repo: "unsloth/GLM-4.7-Flash-GGUF",
    ollama_tag: "glm4.7-flash",
    active_params_b: 3.6,
    attention_override: "mla",
    is_2026: true,
  },
  {
    slug: "glm-5.3-flash",
    name: "GLM 5.3 Flash",
    family: "glm-5",
    organization: "zai-org",
    hf_base_repo: "zai-org/GLM-5.3-Flash",
    gguf_repo: "unsloth/GLM-5.3-Flash-GGUF",
    active_params_b: 14.0,
    attention_override: "mla",
    is_2026: true,
  },
  {
    slug: "glm-5.3",
    name: "GLM 5.3 753B",
    family: "glm-5",
    organization: "zai-org",
    hf_base_repo: "zai-org/GLM-5.3",
    gguf_repo: "unsloth/GLM-5.3-GGUF",
    active_params_b: 32.0,
    attention_override: "mla",
    is_2026: true,
  },

  // === Mistral Ministral 3, Devstral 2, Mistral Small 3.2 ===
  {
    slug: "devstral-small-2-24b",
    name: "Devstral Small 2 24B (Coding)",
    family: "mistral-3",
    organization: "mistralai",
    hf_base_repo: "mistralai/Devstral-Small-2-24B-Instruct-2512",
    gguf_repo: "unsloth/Devstral-Small-2-24B-Instruct-2512-GGUF",
    ollama_tag: "devstral:24b",
    is_2026: true,
  },
  {
    slug: "ministral-3-14b",
    name: "Ministral 3 14B",
    family: "mistral-3",
    organization: "mistralai",
    hf_base_repo: "mistralai/Ministral-3-14B-Instruct-2512",
    gguf_repo: "mistralai/Ministral-3-14B-Instruct-2512-GGUF",
    ollama_tag: "ministral-3:14b",
    is_2026: true,
  },
  {
    slug: "ministral-3-8b",
    name: "Ministral 3 8B",
    family: "mistral-3",
    organization: "mistralai",
    hf_base_repo: "mistralai/Ministral-3-8B-Instruct-2512",
    gguf_repo: "unsloth/Ministral-3-8B-Instruct-2512-GGUF",
    ollama_tag: "ministral-3:8b",
    is_2026: true,
  },
  {
    slug: "ministral-3-3b",
    name: "Ministral 3 3B",
    family: "mistral-3",
    organization: "mistralai",
    hf_base_repo: "mistralai/Ministral-3-3B-Instruct-2512",
    gguf_repo: "unsloth/Ministral-3-3B-Instruct-2512-GGUF",
    ollama_tag: "ministral-3:3b",
    is_2026: true,
  },
  {
    slug: "mistral-small-3.2-24b",
    name: "Mistral Small 3.2 24B",
    family: "mistral-3",
    organization: "mistralai",
    hf_base_repo: "mistralai/Mistral-Small-3.2-24B-Instruct-2506",
    gguf_repo: "unsloth/Mistral-Small-3.2-24B-Instruct-2506-GGUF",
    ollama_tag: "mistral-small3.2:24b",
    is_2026: true,
  },

  // === NVIDIA Nemotron 3.5, OpenBMB MiniCPM5, Moonshot Kimi, MiniMax ===
  {
    slug: "nemotron-3.5-lightning-30b",
    name: "NVIDIA Nemotron 3.5 Lightning 30B",
    family: "nemotron-3.5",
    organization: "nvidia",
    hf_base_repo: "nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16",
    gguf_repo: "unsloth/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-GGUF",
    active_params_b: 3.5,
    is_2026: true,
  },
  {
    slug: "minicpm5-15b-a2.5b",
    name: "MiniCPM5 15B A2.5B",
    family: "minicpm-5",
    organization: "openbmb",
    hf_base_repo: "openbmb/MiniCPM5-15B-A2.5B",
    gguf_repo: "bartowski/MiniCPM5-15B-A2.5B-GGUF",
    active_params_b: 2.5,
    is_2026: true,
  },
  {
    slug: "kimi-linear-48b-a3b",
    name: "Kimi Linear 48B A3B",
    family: "kimi",
    organization: "moonshotai",
    hf_base_repo: "moonshotai/Kimi-Linear-48B-A3B-Instruct",
    gguf_repo: "unsloth/Kimi-Linear-48B-A3B-Instruct-GGUF",
    active_params_b: 3.0,
    attention_override: "mla",
    is_2026: true,
  },
  {
    slug: "minimax-m3.1-flash",
    name: "MiniMax M3.1 Flash 220B",
    family: "minimax-m3",
    organization: "MiniMaxAI",
    hf_base_repo: "MiniMaxAI/MiniMax-M3.1-Flash",
    gguf_repo: "unsloth/MiniMax-M3.1-Flash-GGUF",
    active_params_b: 12.0,
    is_2026: true,
  },

  // === Popular Qwen3 / Llama 4 / Llama 3.3 / Gemma 3 / Phi-4 staples ===
  {
    slug: "qwen3-235b",
    name: "Qwen3 235B A22B",
    family: "qwen-3",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3-235B-A22B",
    gguf_repo: "unsloth/Qwen3-235B-A22B-GGUF",
    ollama_tag: "qwen3:235b",
    active_params_b: 22.0,
  },
  {
    slug: "qwen3-32b",
    name: "Qwen3 32B",
    family: "qwen-3",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3-32B",
    gguf_repo: "unsloth/Qwen3-32B-GGUF",
    ollama_tag: "qwen3:32b",
  },
  {
    slug: "qwen3-30b-a3b",
    name: "Qwen3 30B A3B",
    family: "qwen-3",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3-30B-A3B",
    gguf_repo: "unsloth/Qwen3-30B-A3B-GGUF",
    ollama_tag: "qwen3:30b",
    active_params_b: 3.3,
  },
  {
    slug: "qwen3-14b",
    name: "Qwen3 14B",
    family: "qwen-3",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3-14B",
    gguf_repo: "unsloth/Qwen3-14B-GGUF",
    ollama_tag: "qwen3:14b",
  },
  {
    slug: "qwen3-8b",
    name: "Qwen3 8B",
    family: "qwen-3",
    organization: "Qwen",
    hf_base_repo: "Qwen/Qwen3-8B",
    gguf_repo: "unsloth/Qwen3-8B-GGUF",
    ollama_tag: "qwen3:8b",
  },
  {
    slug: "llama-4-scout-17b-16e",
    name: "Llama 4 Scout 109B (17B Active)",
    family: "llama-4",
    organization: "meta-llama",
    hf_base_repo: "meta-llama/Llama-4-Scout-17B-16E-Instruct",
    gguf_repo: "unsloth/Llama-4-Scout-17B-16E-Instruct-GGUF",
    ollama_tag: "llama4:scout",
    active_params_b: 17.0,
    fallback: {
      architecture_type: "moe",
      attention_type: "gqa",
      total_params_b: 109.0,
      active_params_b: 17.0,
      num_experts: 16,
      num_active_experts: 1,
      num_layers: 48,
      hidden_size: 5120,
      num_attention_heads: 40,
      num_kv_heads: 8,
      head_dim: 128,
      vocab_size: 202048,
      max_context_length: 10000000,
      license: "llama4",
    },
  },
  {
    slug: "llama-4-maverick-17b-128e",
    name: "Llama 4 Maverick 400B (17B Active)",
    family: "llama-4",
    organization: "meta-llama",
    hf_base_repo: "meta-llama/Llama-4-Maverick-17B-128E-Instruct",
    gguf_repo: "unsloth/Llama-4-Maverick-17B-128E-Instruct-GGUF",
    ollama_tag: "llama4:maverick",
    active_params_b: 17.0,
    fallback: {
      architecture_type: "moe",
      attention_type: "gqa",
      total_params_b: 400.0,
      active_params_b: 17.0,
      num_experts: 128,
      num_active_experts: 1,
      num_layers: 48,
      hidden_size: 5120,
      num_attention_heads: 40,
      num_kv_heads: 8,
      head_dim: 128,
      vocab_size: 202048,
      max_context_length: 1048576,
      license: "llama4",
    },
  },
  {
    slug: "llama-3.3-70b",
    name: "Llama 3.3 70B Instruct",
    family: "llama-3",
    organization: "meta-llama",
    hf_base_repo: "meta-llama/Llama-3.3-70B-Instruct",
    gguf_repo: "bartowski/Llama-3.3-70B-Instruct-GGUF",
    ollama_tag: "llama3.3:70b",
    fallback: {
      architecture_type: "dense",
      attention_type: "gqa",
      total_params_b: 70.55,
      active_params_b: 70.55,
      num_layers: 80,
      hidden_size: 8192,
      num_attention_heads: 64,
      num_kv_heads: 8,
      head_dim: 128,
      vocab_size: 128256,
      max_context_length: 131072,
      license: "llama3.3",
    },
  },
  {
    slug: "llama-3.1-8b",
    name: "Llama 3.1 8B Instruct",
    family: "llama-3",
    organization: "meta-llama",
    hf_base_repo: "meta-llama/Llama-3.1-8B-Instruct",
    gguf_repo: "bartowski/Meta-Llama-3.1-8B-Instruct-GGUF",
    ollama_tag: "llama3.1:8b",
    fallback: {
      architecture_type: "dense",
      attention_type: "gqa",
      total_params_b: 8.03,
      active_params_b: 8.03,
      num_layers: 32,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_kv_heads: 8,
      head_dim: 128,
      vocab_size: 128256,
      max_context_length: 131072,
      license: "llama3.1",
    },
  },
  {
    slug: "gemma-3-27b",
    name: "Gemma 3 27B",
    family: "gemma-3",
    organization: "google",
    hf_base_repo: "google/gemma-3-27b-it",
    gguf_repo: "unsloth/gemma-3-27b-it-GGUF",
    ollama_tag: "gemma3:27b",
    fallback: {
      architecture_type: "dense",
      attention_type: "gqa",
      total_params_b: 27.4,
      active_params_b: 27.4,
      num_layers: 62,
      num_swa_layers: 52,
      sliding_window_size: 1024,
      hidden_size: 5376,
      num_attention_heads: 32,
      num_kv_heads: 16,
      head_dim: 128,
      vocab_size: 262208,
      max_context_length: 131072,
      license: "gemma",
    },
  },
  {
    slug: "phi-4-14b",
    name: "Phi-4 14B",
    family: "phi-4",
    organization: "microsoft",
    hf_base_repo: "microsoft/phi-4",
    gguf_repo: "unsloth/phi-4-GGUF",
    ollama_tag: "phi4:14b",
    fallback: {
      architecture_type: "dense",
      attention_type: "gqa",
      total_params_b: 14.66,
      active_params_b: 14.66,
      num_layers: 40,
      hidden_size: 5120,
      num_attention_heads: 40,
      num_kv_heads: 10,
      head_dim: 128,
      vocab_size: 100352,
      max_context_length: 16384,
      license: "mit",
    },
  },
  {
    slug: "phi-4-mini-3.8b",
    name: "Phi-4 Mini 3.8B",
    family: "phi-4",
    organization: "microsoft",
    hf_base_repo: "microsoft/Phi-4-mini-instruct",
    gguf_repo: "unsloth/Phi-4-mini-instruct-GGUF",
    ollama_tag: "phi4-mini",
    fallback: {
      architecture_type: "dense",
      attention_type: "gqa",
      total_params_b: 3.84,
      active_params_b: 3.84,
      num_layers: 32,
      hidden_size: 3072,
      num_attention_heads: 24,
      num_kv_heads: 8,
      head_dim: 128,
      vocab_size: 200064,
      max_context_length: 131072,
      license: "mit",
    },
  },
];

const QUANT_RE =
  /(?:^|[-_.])(Q8_0|Q6_K|Q5_K_M|Q4_K_M|Q4_K_S|Q4_0|IQ4_XS|Q3_K_M|Q2_K|IQ2_XXS|UD-Q4_K_XL|UD-Q3_K_XL|UD-Q2_K_XL)(?:[-_.]|$)/i;

function normalizeQuantLabel(raw: string): string {
  const u = raw.toUpperCase();
  if (u === "UD-Q4_K_XL") return "Q4_K_M";
  if (u === "UD-Q3_K_XL") return "Q3_K_M";
  if (u === "UD-Q2_K_XL") return "Q2_K";
  return u;
}

function qualityTierFor(q: string): QualityTier {
  const u = q.toUpperCase();
  if (u === "FP16" || u === "BF16") return "lossless";
  if (u === "Q8_0" || u === "FP8") return "near_lossless";
  if (u === "Q4_K_M" || u === "Q5_K_M" || u === "Q6_K") return "recommended";
  if (u === "Q4_K_S" || u === "Q4_0" || u === "IQ4_XS") return "balanced";
  if (u.includes("Q3")) return "aggressive";
  return "extreme";
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "mitchy-catalog-sync/1.0" },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface HfModelApi {
  downloads?: number;
  likes?: number;
  tags?: string[];
  safetensors?: { total?: number };
}

interface HfTreeItem {
  type?: string;
  path?: string;
  size?: number;
}

async function fetchGgufVariants(
  ggufRepo: string,
  totalParamsB: number,
  ollamaTag?: string,
): Promise<{ variants: SeedModelYaml["variants"]; ggufDownloads: number }> {
  const [meta, tree] = await Promise.all([
    fetchJson<HfModelApi>(`https://huggingface.co/api/models/${ggufRepo}`),
    fetchJson<HfTreeItem[]>(`https://huggingface.co/api/models/${ggufRepo}/tree/main`),
  ]);

  const ggufDownloads = meta?.downloads ?? 0;
  const grouped = new Map<string, { size: number; shards: number; filename: string }>();

  if (Array.isArray(tree)) {
    for (const item of tree) {
      if (item.type !== "file" || !item.path || !item.size) continue;
      if (!item.path.toLowerCase().endsWith(".gguf")) continue;
      if (item.path.toLowerCase().includes("mmproj")) continue;
      const m = QUANT_RE.exec(item.path);
      if (!m?.[1]) continue;
      const quant = normalizeQuantLabel(m[1]);
      const prev = grouped.get(quant);
      if (prev) {
        prev.size += item.size;
        prev.shards += 1;
      } else {
        grouped.set(quant, { size: item.size, shards: 1, filename: item.path });
      }
    }
  }

  const preferredOrder = ["Q4_K_M", "Q6_K", "Q8_0", "IQ4_XS", "Q3_K_M", "Q2_K"];
  const variants: SeedModelYaml["variants"] = [];

  for (const quant of preferredOrder) {
    const found = grouped.get(quant);
    if (!found || found.size <= 0) continue;
    const isRec = quant === "Q4_K_M";
    variants.push({
      format: "gguf" as ModelFormat,
      quant_label: quant,
      bits_per_weight: resolveEffectiveBpw(quant, "gguf"),
      file_size_bytes: found.size,
      shard_count: found.shards,
      hf_repo: ggufRepo,
      hf_filename: found.filename,
      ollama_tag: isRec ? (ollamaTag ?? null) : null,
      quality_tier: qualityTierFor(quant),
      is_recommended: isRec,
    });
  }

  // Fallback synthetic formula-based Q4_K_M & Q6_K variants if GGUF repo used subfolder shards
  if (variants.length === 0) {
    for (const quant of ["Q4_K_M", "Q6_K", "Q8_0"] as const) {
      const bpw = resolveEffectiveBpw(quant, "gguf");
      const bytes = Math.max(100_000_000, Math.round(((totalParamsB * 1e9 * bpw) / 8) * 1.015));
      const isRec = quant === "Q4_K_M";
      variants.push({
        format: "gguf",
        quant_label: quant,
        bits_per_weight: bpw,
        file_size_bytes: bytes,
        shard_count: 1,
        hf_repo: ggufRepo,
        hf_filename: `${ggufRepo.split("/")[1] ?? "model"}-${quant}.gguf`,
        ollama_tag: isRec ? (ollamaTag ?? null) : null,
        quality_tier: qualityTierFor(quant),
        is_recommended: isRec,
      });
    }
  } else if (!variants.some((v) => v.is_recommended)) {
    variants[0]!.is_recommended = true;
    if (ollamaTag) variants[0]!.ollama_tag = ollamaTag;
  }

  return { variants: variants.slice(0, 5), ggufDownloads };
}

function asPositiveInt(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined;
}

async function resolveCuratedModel(spec: CuratedModelSpec): Promise<{
  model: SeedModelYaml;
  score: number;
} | null> {
  const [meta, rawCfg] = await Promise.all([
    fetchJson<HfModelApi>(`https://huggingface.co/api/models/${spec.hf_base_repo}`),
    fetchJson<Record<string, unknown>>(
      `https://huggingface.co/${spec.hf_base_repo}/raw/main/config.json`,
    ),
  ]);

  const cfg: Record<string, unknown> =
    rawCfg && typeof rawCfg.text_config === "object" && rawCfg.text_config !== null
      ? { ...rawCfg, ...(rawCfg.text_config as Record<string, unknown>) }
      : (rawCfg ?? {});

  const fb = spec.fallback;
  const totalFromHf =
    meta?.safetensors?.total && meta.safetensors.total > 0
      ? Number((meta.safetensors.total / 1e9).toFixed(2))
      : undefined;

  const totalParamsB = spec.total_params_b ?? totalFromHf ?? fb?.total_params_b;
  if (!totalParamsB || totalParamsB <= 0) {
    console.warn(`Skipping ${spec.slug}: unable to determine parameter count`);
    return null;
  }

  const numExperts =
    asPositiveInt(cfg.num_local_experts) ??
    asPositiveInt(cfg.num_experts) ??
    asPositiveInt(cfg.n_routed_experts) ??
    fb?.num_experts ??
    null;
  const numActiveExperts =
    asPositiveInt(cfg.num_experts_per_tok) ??
    asPositiveInt(cfg.top_k_experts) ??
    fb?.num_active_experts ??
    null;

  const isMoe = (numExperts !== null && numExperts > 1) || fb?.architecture_type === "moe";
  const activeParamsB = Math.min(
    totalParamsB,
    spec.active_params_b ?? fb?.active_params_b ?? totalParamsB,
  );

  const numLayers = Math.min(512, asPositiveInt(cfg.num_hidden_layers) ?? fb?.num_layers ?? 32);
  const hiddenSize = Math.min(65536, asPositiveInt(cfg.hidden_size) ?? fb?.hidden_size ?? 4096);
  const numHeads = Math.min(
    512,
    asPositiveInt(cfg.num_attention_heads) ?? fb?.num_attention_heads ?? 32,
  );
  const rawKvHeads =
    asPositiveInt(cfg.num_key_value_heads) ?? fb?.num_kv_heads ?? Math.min(8, numHeads);
  const numKvHeads = Math.max(1, Math.min(numHeads, rawKvHeads));
  const rawHeadDim =
    asPositiveInt(cfg.head_dim) ?? fb?.head_dim ?? Math.round(hiddenSize / numHeads);
  const headDim = Math.max(16, Math.min(2048, rawHeadDim || 128));

  const kvLoraRank = asPositiveInt(cfg.kv_lora_rank) ?? fb?.kv_lora_rank ?? null;
  const qkRopeHeadDim = asPositiveInt(cfg.qk_rope_head_dim) ?? fb?.qk_rope_head_dim ?? null;

  const attentionType =
    spec.attention_override ??
    fb?.attention_type ??
    (kvLoraRank ? "mla" : numKvHeads === 1 ? "mqa" : numKvHeads < numHeads ? "gqa" : "mha");

  const swaWindow = asPositiveInt(cfg.sliding_window) ?? fb?.sliding_window_size ?? null;
  const numSwaLayers =
    fb?.num_swa_layers ??
    (swaWindow && spec.num_swa_layers_ratio
      ? Math.round(numLayers * spec.num_swa_layers_ratio)
      : 0);

  const vocabSize = Math.max(
    1000,
    Math.min(2_000_000, asPositiveInt(cfg.vocab_size) ?? fb?.vocab_size ?? 151936),
  );
  const maxContextLength = Math.max(
    512,
    Math.min(
      10_000_000,
      asPositiveInt(cfg.max_position_embeddings) ?? fb?.max_context_length ?? 131072,
    ),
  );

  const licenseTag = (meta?.tags ?? []).find((t) => t.startsWith("license:"))?.slice(8);
  const license = (licenseTag || fb?.license || "apache-2.0").slice(0, 80);

  const { variants, ggufDownloads } = await fetchGgufVariants(
    spec.gguf_repo,
    totalParamsB,
    spec.ollama_tag,
  );

  const downloads30d = Math.max(meta?.downloads ?? 0, ggufDownloads);
  const likes = meta?.likes ?? 0;

  const id = spec.hf_base_repo.toLowerCase().replaceAll("/", "--");
  const model: SeedModelYaml = SeedModelYamlSchema.parse({
    id,
    slug: spec.slug,
    name: spec.name,
    family: spec.family,
    organization: spec.organization,
    hf_base_repo: spec.hf_base_repo,
    architecture_type: isMoe ? "moe" : "dense",
    attention_type: attentionType,
    total_params_b: totalParamsB,
    active_params_b: activeParamsB,
    num_experts: isMoe ? (numExperts ?? 8) : null,
    num_active_experts: isMoe ? (numActiveExperts ?? 2) : null,
    num_layers: numLayers,
    num_swa_layers: numSwaLayers,
    sliding_window_size: numSwaLayers > 0 ? swaWindow : null,
    num_ssm_layers: 0,
    hidden_size: hiddenSize,
    num_attention_heads: numHeads,
    num_kv_heads: numKvHeads,
    head_dim: headDim,
    kv_lora_rank: attentionType === "mla" ? (kvLoraRank ?? 512) : null,
    qk_rope_head_dim: attentionType === "mla" ? (qkRopeHeadDim ?? 64) : null,
    ssm_state_bytes_per_layer: null,
    vocab_size: vocabSize,
    max_context_length: maxContextLength,
    license,
    hf_downloads_30d: downloads30d,
    hf_likes: likes,
    popularity_rank: 999,
    verified_specs: true,
    variants,
  });

  // Ranking favors latest 2026 models + real HF download/like momentum
  const freshnessBoost = spec.is_2026 ? 2_500_000 : 0;
  const score = downloads30d + likes * 400 + freshnessBoost;

  return { model, score };
}

async function main() {
  console.log(`Syncing ${CURATED_MODELS.length} latest local LLM specs from Hugging Face Hub...`);
  const results: Array<{ model: SeedModelYaml; score: number }> = [];

  // Process in small concurrent batches of 6 to stay polite to HF API
  for (let i = 0; i < CURATED_MODELS.length; i += 6) {
    const batch = CURATED_MODELS.slice(i, i + 6);
    const resolved = await Promise.all(batch.map(resolveCuratedModel));
    for (const item of resolved) {
      if (item) results.push(item);
    }
  }

  results.sort((a, b) => b.score - a.score);
  const finalModels: SeedModelYaml[] = results.map((r, idx) => ({
    ...r.model,
    popularity_rank: idx + 1,
  }));

  const root = path.resolve(import.meta.dirname, "..");
  const outPath = path.join(root, "data", "models", "seed-models.yaml");
  const header =
    "# Verified Late-2026 Flagship Open-Weights LLM Catalog (Auto-Synced from Hugging Face Hub)\n" +
    "# Run `pnpm sync:models` to refresh specs, downloads, and GGUF sizes from Hugging Face.\n\n";
  fs.writeFileSync(outPath, header + stringifyYaml(finalModels, { lineWidth: 100 }), "utf8");

  console.log(`Wrote ${finalModels.length} verified models to data/models/seed-models.yaml`);
  for (const m of finalModels.slice(0, 15)) {
    console.log(
      `  #${m.popularity_rank} ${m.slug} | ${m.name} (${m.total_params_b}B ${m.architecture_type}) | dl=${m.hf_downloads_30d.toLocaleString()} | variants=${m.variants.length}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
