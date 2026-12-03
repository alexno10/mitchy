import type { LlmModel, ModelVariant, RuntimeParamsInput } from "@mitchy/schema";
import {
  DECIMAL_GB,
  normalizeRuntimeParams,
  resolveEffectiveBpw,
  WEIGHT_METADATA_OVERHEAD,
} from "./constants";

export interface WeightEstimate {
  bytes: number;
  exact: boolean;
  effective_bpw: number;
}

export function estimateWeightBytes(
  model: LlmModel,
  paramsInput?: RuntimeParamsInput,
  variant?: ModelVariant,
): WeightEstimate {
  const params = normalizeRuntimeParams(paramsInput);
  const bpw =
    variant?.bits_per_weight ??
    resolveEffectiveBpw(params.quant_label, params.format ?? variant?.format);

  if (variant && variant.file_size_bytes > 0) {
    return {
      bytes: variant.file_size_bytes,
      exact: true,
      effective_bpw: bpw,
    };
  }

  const totalParams = model.total_params_b * DECIMAL_GB;
  const rawBytes = (totalParams * bpw) / 8;
  return {
    bytes: Math.round(rawBytes * (1 + WEIGHT_METADATA_OVERHEAD)),
    exact: false,
    effective_bpw: bpw,
  };
}
