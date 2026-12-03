import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  CatalogBootstrapSchema,
  EvaluationResultSchema,
  GpuSchema,
  LlmModelSchema,
  RuntimeParamsSchema,
  ScanPayloadSchema,
  UnknownGpuTelemetrySchema,
} from "../index";

const validScanPayload = {
  schema_version: 1 as const,
  scanner_version: "0.1.0",
  os: "windows" as const,
  arch: "x86_64" as const,
  cpu: {
    brand: "AMD Ryzen 9 7950X",
    physical_cores: 16,
    logical_threads: 32,
    simd: ["sse42", "avx", "avx2", "avx512"] as const,
  },
  memory: {
    total_ram_bytes: 64 * 1024 ** 3,
    available_ram_bytes: 52 * 1024 ** 3,
    is_unified: false,
    ram_speed_mts: 6000,
    ram_channels: 2,
  },
  storage: {
    free_disk_bytes: 500 * 1024 ** 3,
  },
  gpus: [
    {
      vendor: "nvidia" as const,
      name: "NVIDIA GeForce RTX 4090",
      pci_vendor_id: "10de",
      pci_device_id: "2684",
      vram_bytes: 24 * 1024 ** 3,
      backend: "cuda" as const,
      backend_version: "12.6",
      compute_capability: "8.9",
      pcie_gen: 4,
      pcie_lanes: 16,
      detection_source: "nvml" as const,
    },
  ],
};

describe("@mitchy/schema", () => {
  it("accepts a valid zero-PII ScanPayloadSchema v1 payload", () => {
    const parsed = ScanPayloadSchema.parse(validScanPayload);
    expect(parsed.gpus).toHaveLength(1);
    expect(parsed.cpu.physical_cores).toBe(16);
  });

  it("strictly rejects any extra or PII fields on ScanPayloadSchema and nested objects", () => {
    expect(() => ScanPayloadSchema.parse({ ...validScanPayload, hostname: "my-pc" })).toThrow(
      ZodError,
    );
    expect(() =>
      ScanPayloadSchema.parse({
        ...validScanPayload,
        cpu: { ...validScanPayload.cpu, serial: "ABC" },
      }),
    ).toThrow(ZodError);
    expect(() =>
      ScanPayloadSchema.parse({
        ...validScanPayload,
        memory: { ...validScanPayload.memory, swap_path: "C:\\pagefile.sys" },
      }),
    ).toThrow(ZodError);
    expect(() =>
      ScanPayloadSchema.parse({
        ...validScanPayload,
        gpus: [{ ...validScanPayload.gpus[0], uuid: "GPU-1234" }],
      }),
    ).toThrow(ZodError);
  });

  it("validates GPU, LLM model, RuntimeParams defaults, and EvaluationResult schemas", () => {
    const gpu = GpuSchema.parse({
      id: "nvidia-rtx-4090",
      slug: "rtx-4090",
      vendor: "nvidia",
      name: "NVIDIA GeForce RTX 4090",
      architecture: "Ada Lovelace",
      vram_gb: 24,
      memory_bandwidth_gbps: 1008,
      fp16_tflops: 165.2,
      primary_backend: "cuda",
      pcie_gen: 4,
      pcie_lanes: 16,
      is_mobile: false,
      is_datacenter: false,
      popularity_rank: 1,
    });
    expect(gpu.vram_gb).toBe(24);

    const model = LlmModelSchema.parse({
      id: "deepseek-ai--deepseek-r1",
      slug: "deepseek-r1-671b",
      name: "DeepSeek-R1 671B",
      family: "deepseek-v3",
      organization: "deepseek-ai",
      hf_base_repo: "deepseek-ai/DeepSeek-R1",
      architecture_type: "moe",
      attention_type: "mla",
      total_params_b: 671,
      active_params_b: 37,
      num_experts: 256,
      num_active_experts: 8,
      num_layers: 61,
      num_swa_layers: 0,
      sliding_window_size: null,
      num_ssm_layers: 0,
      hidden_size: 7168,
      num_attention_heads: 128,
      num_kv_heads: 128,
      head_dim: 128,
      kv_lora_rank: 512,
      qk_rope_head_dim: 64,
      ssm_state_bytes_per_layer: null,
      vocab_size: 129280,
      max_context_length: 163840,
      license: "mit",
      hf_downloads_30d: 1500000,
      hf_likes: 12000,
      popularity_rank: 1,
      verified_specs: true,
    });
    expect(model.kv_lora_rank).toBe(512);

    const params = RuntimeParamsSchema.parse({});
    expect(params.engine).toBe("llama.cpp");
    expect(params.context_length).toBe(8192);
    expect(params.flash_attention).toBe(true);

    expect(
      UnknownGpuTelemetrySchema.parse({
        renderer_string: "ANGLE (NVIDIA, NVIDIA GeForce RTX 5090)",
        pci_id: "10de:2b85",
        source: "webgpu",
      }).source,
    ).toBe("webgpu");

    expect(typeof EvaluationResultSchema.safeParse).toBe("function");
    expect(typeof CatalogBootstrapSchema.safeParse).toBe("function");
  });
});
