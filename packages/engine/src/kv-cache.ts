import type { LlmModel, RuntimeParamsInput } from "@mitchy/schema";
import { KV_BITS_TABLE, normalizeRuntimeParams } from "./constants";

export interface KvBreakdown {
  kv_cache_bytes: number;
  ssm_state_bytes: number;
  total_context_bytes: number;
}

export function estimateKvBreakdown(
  model: LlmModel,
  paramsInput?: RuntimeParamsInput,
  overrideContextLength?: number,
): KvBreakdown {
  const params = normalizeRuntimeParams(paramsInput);
  const ctx = overrideContextLength ?? params.context_length;
  const nBatch = params.num_parallel;
  const bK = KV_BITS_TABLE[params.kv_quant_k];
  const bV = KV_BITS_TABLE[params.kv_quant_v];

  const lSsm = model.num_ssm_layers ?? 0;
  const lAttn = Math.max(0, model.num_layers - lSsm);

  const ssmStateBytes =
    lSsm > 0 && model.ssm_state_bytes_per_layer
      ? nBatch * lSsm * model.ssm_state_bytes_per_layer
      : 0;

  let kvCacheBytes = 0;

  if (model.attention_type === "mla") {
    const kvLoraRank = model.kv_lora_rank ?? 512;
    const qkRopeDim = model.qk_rope_head_dim ?? 64;
    const bKv = (bK + bV) / 2;
    kvCacheBytes = nBatch * lAttn * ctx * (kvLoraRank + qkRopeDim) * (bKv / 8);
  } else {
    const lSwa = Math.min(lAttn, model.num_swa_layers ?? 0);
    const lFull = Math.max(0, lAttn - lSwa);
    const wSwa = model.sliding_window_size ?? ctx;
    const effectiveTokens = lFull * ctx + lSwa * Math.min(ctx, wSwa);
    kvCacheBytes = nBatch * effectiveTokens * model.num_kv_heads * model.head_dim * ((bK + bV) / 8);
  }

  return {
    kv_cache_bytes: Math.round(kvCacheBytes),
    ssm_state_bytes: Math.round(ssmStateBytes),
    total_context_bytes: Math.round(kvCacheBytes + ssmStateBytes),
  };
}

export function estimateKvCacheBytes(
  model: LlmModel,
  paramsInput?: RuntimeParamsInput,
  overrideContextLength?: number,
): number {
  return estimateKvBreakdown(model, paramsInput, overrideContextLength).total_context_bytes;
}
