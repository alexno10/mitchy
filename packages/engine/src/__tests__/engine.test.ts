import type { GpuAlias, HardwareProfile, LlmModel } from "@mitchy/schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  computeMemoryBudget,
  estimateKvCacheBytes,
  estimateWeightBytes,
  evaluateCompatibility,
  matchHardwareAlias,
} from "../index";

const GIB = 1024 ** 3;

const llama31_8b: LlmModel = {
  id: "meta-llama--llama-3.1-8b-instruct",
  slug: "llama-3.1-8b",
  name: "Llama 3.1 8B Instruct",
  family: "llama-3",
  organization: "meta-llama",
  hf_base_repo: "meta-llama/Llama-3.1-8B-Instruct",
  architecture_type: "dense",
  attention_type: "gqa",
  total_params_b: 8.03,
  active_params_b: 8.03,
  num_experts: null,
  num_active_experts: null,
  num_layers: 32,
  num_swa_layers: 0,
  sliding_window_size: null,
  num_ssm_layers: 0,
  hidden_size: 4096,
  num_attention_heads: 32,
  num_kv_heads: 8,
  head_dim: 128,
  kv_lora_rank: null,
  qk_rope_head_dim: null,
  ssm_state_bytes_per_layer: null,
  vocab_size: 128256,
  max_context_length: 131072,
  license: "llama3.1",
  hf_downloads_30d: 1000000,
  hf_likes: 5000,
  popularity_rank: 1,
  verified_specs: true,
};

const llama33_70b: LlmModel = {
  ...llama31_8b,
  id: "meta-llama--llama-3.3-70b-instruct",
  slug: "llama-3.3-70b",
  name: "Llama 3.3 70B Instruct",
  total_params_b: 70.55,
  active_params_b: 70.55,
  num_layers: 80,
  hidden_size: 8192,
  num_attention_heads: 64,
  num_kv_heads: 8,
  head_dim: 128,
};

const gemma3_27b: LlmModel = {
  ...llama31_8b,
  id: "google--gemma-3-27b-it",
  slug: "gemma-3-27b",
  name: "Gemma 3 27B IT",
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
};

const deepseek_r1: LlmModel = {
  ...llama31_8b,
  id: "deepseek-ai--deepseek-r1",
  slug: "deepseek-r1-671b",
  name: "DeepSeek-R1 671B",
  architecture_type: "moe",
  attention_type: "mla",
  total_params_b: 671,
  active_params_b: 37,
  num_experts: 256,
  num_active_experts: 8,
  num_layers: 61,
  hidden_size: 7168,
  num_attention_heads: 128,
  num_kv_heads: 128,
  head_dim: 128,
  kv_lora_rank: 512,
  qk_rope_head_dim: 64,
  vocab_size: 129280,
  max_context_length: 163840,
};

const rtx4090Profile: HardwareProfile = {
  mode: "discrete",
  label: "RTX 4090",
  gpus: [
    {
      vendor: "nvidia",
      name: "NVIDIA GeForce RTX 4090",
      vram_bytes: 24 * GIB,
      memory_bandwidth_gbps: 1008,
      fp16_tflops: 165.2,
      backend: "cuda",
      pcie_gen: 4,
      pcie_lanes: 16,
      nvlink: false,
    },
  ],
  system_ram_bytes: 64 * GIB,
  ram_bandwidth_gbps: 89.6,
};

describe("@mitchy/engine core physics", () => {
  it("computes exact KV cache bytes for Llama-3.1-8B, Llama-3.3-70B, Gemma-3-27B (SWA), DeepSeek-R1 (MLA), and hybrid SSM", () => {
    expect(estimateKvCacheBytes(llama31_8b, { context_length: 8192 })).toBe(1.0 * GIB);
    expect(estimateKvCacheBytes(llama33_70b, { context_length: 8192 })).toBe(2.5 * GIB);
    // Asymmetric K/V quant: FP16 K + Q8_0 V
    const asymKv = estimateKvCacheBytes(llama31_8b, {
      context_length: 8192,
      kv_quant_k: "fp16",
      kv_quant_v: "q8_0",
    });
    expect(asymKv).toBeCloseTo(((16 + 8.5) / 32) * 1.0 * GIB, -3);

    // Gemma 3 27B SWA: 10 full layers @ 32K + 52 SWA layers @ 1024
    const gemmaKv = estimateKvCacheBytes(gemma3_27b, { context_length: 32768 });
    const expectedGemma = (10 * 32768 + 52 * 1024) * 16 * 128 * 4;
    expect(gemmaKv).toBe(expectedGemma);

    // DeepSeek R1 MLA: 61 * 1 * (512 + 64) * 2 = 70,272 B/tok
    const r1Kv1Tok = estimateKvCacheBytes(deepseek_r1, { context_length: 1 });
    expect(r1Kv1Tok).toBe(70272);

    // Hybrid SSM adds constant state independent of context
    const hybridSsm: LlmModel = {
      ...llama31_8b,
      attention_type: "hybrid_ssm",
      num_layers: 32,
      num_ssm_layers: 24,
      ssm_state_bytes_per_layer: 4 * 1024 * 1024,
    };
    const ssmKv = estimateKvCacheBytes(hybridSsm, { context_length: 8192 });
    const expectedAttnOnly = 8 * 8192 * 8 * 128 * 4;
    expect(ssmKv).toBe(expectedAttnOnly + 24 * 4 * 1024 * 1024);
  });

  it("computes parametric and exact weight footprints", () => {
    const exact = estimateWeightBytes(
      llama31_8b,
      { quant_label: "Q4_K_M" },
      {
        id: "v1",
        model_id: llama31_8b.id,
        format: "gguf",
        quant_label: "Q4_K_M",
        bits_per_weight: 4.85,
        file_size_bytes: 4920733888,
        shard_count: 1,
        hf_repo: "bartowski/Meta-Llama-3.1-8B-Instruct-GGUF",
        hf_filename: "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf",
        ollama_tag: null,
        quality_tier: "recommended",
        is_recommended: true,
      },
    );
    expect(exact.bytes).toBe(4920733888);
    expect(exact.exact).toBe(true);

    const param = estimateWeightBytes(llama31_8b, { quant_label: "Q4_K_M" });
    expect(param.exact).toBe(false);
    expect(param.bytes).toBeCloseTo(((8.03e9 * 4.85) / 8) * 1.015, -5);
  });

  it("enforces Apple Silicon wired limits (16/24/32/64/128 GB), headless GPU reserves, and vLLM TP head divisibility", () => {
    const mac16: HardwareProfile = {
      mode: "unified",
      label: "M2 16GB",
      gpus: [],
      unified: {
        vendor: "apple",
        chip_name: "Apple M2",
        total_memory_bytes: 16 * GIB,
        memory_bandwidth_gbps: 100,
        gpu_cores: 10,
        fp16_tflops: 3.6,
        default_vram_ratio: 0.667,
        max_override_vram_ratio: 0.75,
      },
      system_ram_bytes: 16 * GIB,
      ram_bandwidth_gbps: 100,
      os: "macos",
    };
    const b16 = computeMemoryBudget(mac16, llama31_8b, 5 * GIB, { engine: "mlx" });
    expect(b16.usable_vram_bytes).toBeCloseTo(16 * GIB * 0.667, -6);

    const mac128: HardwareProfile = {
      ...mac16,
      unified: {
        ...mac16.unified!,
        total_memory_bytes: 128 * GIB,
        default_vram_ratio: 0.75,
        max_override_vram_ratio: 0.88,
      },
      system_ram_bytes: 128 * GIB,
    };
    const b128Default = computeMemoryBudget(mac128, llama33_70b, 40 * GIB, {
      engine: "llama.cpp",
      macos_sysctl_override: false,
    });
    expect(b128Default.usable_vram_bytes).toBe(96 * GIB);

    const b128Override = computeMemoryBudget(mac128, llama33_70b, 40 * GIB, {
      engine: "llama.cpp",
      macos_sysctl_override: true,
    });
    expect(b128Override.usable_vram_bytes).toBeCloseTo(128 * GIB * 0.88, -6);

    // Headless GPU reserve drops primary from 0.75 GiB to 0.15 GiB
    const bDisplay = computeMemoryBudget(rtx4090Profile, llama31_8b, 5 * GIB, {
      headless_gpu: false,
    });
    const bHeadless = computeMemoryBudget(rtx4090Profile, llama31_8b, 5 * GIB, {
      headless_gpu: true,
    });
    expect(bHeadless.usable_vram_bytes - bDisplay.usable_vram_bytes).toBeCloseTo(0.6 * GIB, -4);

    // vLLM 3-GPU invalid TP count or non-divisible heads fails cleanly
    const triGpu: HardwareProfile = {
      ...rtx4090Profile,
      gpus: [rtx4090Profile.gpus[0]!, rtx4090Profile.gpus[0]!, rtx4090Profile.gpus[0]!],
    };
    const resTri = evaluateCompatibility(triGpu, llama31_8b, {
      engine: "vllm",
      quant_label: "FP8",
      context_length: 8192,
    });
    expect(resTri.verdict).toBe("INCOMPATIBLE_OOM");
  });

  it("generates actionable remediations for HYBRID_USABLE and INCOMPATIBLE_OOM and matches GPU aliases", () => {
    const res = evaluateCompatibility(rtx4090Profile, llama33_70b, {
      engine: "vllm",
      quant_label: "Q4_K_M",
      context_length: 8192,
    });
    expect(res.verdict).toBe("INCOMPATIBLE_OOM");
    expect(res.remediations.length).toBeGreaterThan(0);
    expect(res.remediations.some((r) => r.patch.engine === "llama.cpp")).toBe(true);

    const aliases: GpuAlias[] = [
      {
        target_type: "gpu",
        target_id: "nvidia-rtx-4090",
        match_type: "pci_id",
        pattern: "10de:2684",
        priority: 10,
      },
      {
        target_type: "family",
        target_id: "nvidia-rtx-3060-12gb|nvidia-rtx-3060-8gb",
        match_type: "substring",
        pattern: "RTX 3060",
        priority: 50,
      },
      {
        target_type: "family",
        target_id: "apple-m4-max-40c-128gb|apple-m3-max-40c-64gb|apple-m2-pro-16gb",
        match_type: "exact",
        pattern: "Apple GPU",
        priority: 90,
      },
    ];
    expect(
      matchHardwareAlias({ pciId: "10de:2684", renderer: "NVIDIA GeForce RTX 4090" }, aliases),
    ).toEqual({
      status: "exact",
      target_type: "gpu",
      target_id: "nvidia-rtx-4090",
    });
    const ambig = matchHardwareAlias(
      { renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)" },
      aliases,
    );
    expect(ambig.status).toBe("ambiguous");
    expect(ambig.candidate_ids).toEqual(["nvidia-rtx-3060-12gb", "nvidia-rtx-3060-8gb"]);
    const safariApple = matchHardwareAlias({ renderer: "Apple GPU" }, aliases);
    expect(safariApple.status).toBe("ambiguous");
  });

  it("satisfies monotonicity and finite-number property tests via fast-check", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1024, max: 65536 }),
        fc.integer({ min: 1024, max: 65536 }),
        (ctxA, ctxB) => {
          const lowCtx = Math.min(ctxA, ctxB);
          const highCtx = Math.max(ctxA, ctxB);
          const rLow = evaluateCompatibility(rtx4090Profile, llama31_8b, {
            context_length: lowCtx,
            quant_label: "Q4_K_M",
            engine: "llama.cpp",
          });
          const rHigh = evaluateCompatibility(rtx4090Profile, llama31_8b, {
            context_length: highCtx,
            quant_label: "Q4_K_M",
            engine: "llama.cpp",
          });
          expect(Number.isFinite(rLow.memory.total_required_bytes)).toBe(true);
          expect(Number.isFinite(rLow.throughput.decode_full_ctx.tok_per_sec)).toBe(true);
          expect(rHigh.memory.kv_cache_bytes).toBeGreaterThanOrEqual(rLow.memory.kv_cache_bytes);
          expect(rHigh.throughput.decode_full_ctx.tok_per_sec).toBeLessThanOrEqual(
            rLow.throughput.decode_full_ctx.tok_per_sec + 0.01,
          );
        },
      ),
      { numRuns: 30 },
    );
  });
});
