import type { HardwareProfile, LlmModel, ModelVariant, RuntimeParamsInput } from "@mitchy/schema";
import { describe, expect, it } from "vitest";
import calibrationCases from "../../../../data/benchmarks/calibration.json";
import { evaluateCompatibility } from "../index";

interface CalibrationCase {
  id: string;
  description: string;
  hardware: HardwareProfile;
  model: LlmModel;
  variant_size_bytes?: number;
  params: RuntimeParamsInput;
  expected: {
    verdict: "FULL_GPU_OPTIMAL" | "HYBRID_USABLE" | "INCOMPATIBLE_OOM";
    vram_allocated_gib?: number;
    vram_tolerance_pct?: number;
    tok_per_sec_short?: number;
    tok_per_sec_full?: number;
    tok_tolerance_pct?: number;
    max_kv_cache_gib?: number;
    required_sub_badges?: string[];
    remediation_includes_engine?: string;
  };
}

const GIB = 1024 ** 3;

describe("@mitchy/engine calibration suite", () => {
  const cases = calibrationCases as unknown as CalibrationCase[];

  it("includes at least 20 verified real-world calibration benchmarks", () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
  });

  for (const c of cases) {
    it(`calibrates: ${c.id}`, () => {
      const variant: ModelVariant | undefined = c.variant_size_bytes
        ? {
            id: `${c.model.id}__${c.params.format ?? "gguf"}__${c.params.quant_label ?? "Q4_K_M"}`,
            model_id: c.model.id,
            format: c.params.format ?? "gguf",
            quant_label: c.params.quant_label ?? "Q4_K_M",
            bits_per_weight: 4.85,
            file_size_bytes: c.variant_size_bytes,
            shard_count: 1,
            hf_repo: c.model.hf_base_repo,
            hf_filename: "model.gguf",
            ollama_tag: null,
            quality_tier: "recommended",
            is_recommended: true,
          }
        : undefined;

      const result = evaluateCompatibility(c.hardware, c.model, c.params, variant);

      expect(result.verdict).toBe(c.expected.verdict);

      if (c.expected.vram_allocated_gib !== undefined) {
        const tol = (c.expected.vram_tolerance_pct ?? 5) / 100;
        const actualGib = result.memory.vram_allocated_bytes / GIB;
        expect(actualGib).toBeGreaterThanOrEqual(c.expected.vram_allocated_gib * (1 - tol));
        expect(actualGib).toBeLessThanOrEqual(c.expected.vram_allocated_gib * (1 + tol));
      }

      if (c.expected.tok_per_sec_short !== undefined) {
        const tol = (c.expected.tok_tolerance_pct ?? 20) / 100;
        const actual = result.throughput.decode_short_ctx.tok_per_sec;
        expect(actual).toBeGreaterThanOrEqual(c.expected.tok_per_sec_short * (1 - tol));
        expect(actual).toBeLessThanOrEqual(c.expected.tok_per_sec_short * (1 + tol));
      }

      if (c.expected.tok_per_sec_full !== undefined) {
        const tol = (c.expected.tok_tolerance_pct ?? 20) / 100;
        const actual = result.throughput.decode_full_ctx.tok_per_sec;
        expect(actual).toBeGreaterThanOrEqual(c.expected.tok_per_sec_full * (1 - tol));
        expect(actual).toBeLessThanOrEqual(c.expected.tok_per_sec_full * (1 + tol));
      }

      if (c.expected.max_kv_cache_gib !== undefined) {
        expect(result.memory.kv_cache_bytes / GIB).toBeLessThanOrEqual(c.expected.max_kv_cache_gib);
      }

      if (c.expected.required_sub_badges) {
        for (const badge of c.expected.required_sub_badges) {
          expect(result.sub_badges).toContain(badge);
        }
      }

      if (c.expected.remediation_includes_engine) {
        expect(
          result.remediations.some(
            (r) => r.patch.engine === c.expected.remediation_includes_engine,
          ),
        ).toBe(true);
      }
    });
  }
});
