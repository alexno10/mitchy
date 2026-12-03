import { z } from "zod";
import { HardwareProfileSchema } from "./hardware";

export const ScannedGpuSchema = z
  .object({
    vendor: z.enum(["nvidia", "amd", "intel", "apple", "unknown"]),
    name: z.string().min(1).max(128),
    pci_vendor_id: z
      .string()
      .regex(/^[0-9a-f]{4}$/)
      .optional(),
    pci_device_id: z
      .string()
      .regex(/^[0-9a-f]{4}$/)
      .optional(),
    vram_bytes: z
      .number()
      .int()
      .min(0)
      .max(2 * 1024 ** 4),
    shared_memory_bytes: z
      .number()
      .int()
      .min(0)
      .max(8 * 1024 ** 4)
      .optional(),
    backend: z.enum(["cuda", "rocm", "metal", "vulkan", "sycl", "none"]),
    backend_version: z.string().max(32).optional(),
    compute_capability: z.string().max(16).optional(),
    pcie_gen: z.number().int().min(1).max(7).optional(),
    pcie_lanes: z.number().int().min(1).max(32).optional(),
    gpu_cores: z.number().int().min(1).max(1024).optional(),
    detection_source: z.enum(["nvml", "dxgi", "metal", "sysfs", "vulkan", "cli"]),
  })
  .strict();
export type ScannedGpu = z.infer<typeof ScannedGpuSchema>;

export const ScanPayloadSchema = z
  .object({
    schema_version: z.literal(1),
    scanner_version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$/),
    os: z.enum(["windows", "macos", "linux"]),
    arch: z.enum(["x86_64", "aarch64"]),
    cpu: z
      .object({
        brand: z.string().min(1).max(128),
        physical_cores: z.number().int().min(1).max(1024),
        logical_threads: z.number().int().min(1).max(2048),
        simd: z
          .array(z.enum(["sse42", "avx", "avx2", "avx512", "amx", "neon", "dotprod", "i8mm"]))
          .max(8),
      })
      .strict(),
    memory: z
      .object({
        total_ram_bytes: z
          .number()
          .int()
          .min(256 * 1024 ** 2)
          .max(16 * 1024 ** 4),
        available_ram_bytes: z
          .number()
          .int()
          .min(0)
          .max(16 * 1024 ** 4),
        is_unified: z.boolean(),
        macos_wired_limit_bytes: z
          .number()
          .int()
          .min(0)
          .max(8 * 1024 ** 4)
          .optional(),
        ram_speed_mts: z.number().int().min(800).max(16000).optional(),
        ram_channels: z.number().int().min(1).max(24).optional(),
      })
      .strict(),
    storage: z
      .object({
        free_disk_bytes: z
          .number()
          .int()
          .min(0)
          .max(1024 ** 5),
      })
      .strict(),
    gpus: z.array(ScannedGpuSchema).max(16),
  })
  .strict();
export type ScanPayload = z.infer<typeof ScanPayloadSchema>;

export const ScanCreateResponseSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  redirect_url: z.string().url(),
  expires_at: z.number().int().positive(),
});
export type ScanCreateResponse = z.infer<typeof ScanCreateResponseSchema>;

export const ScanLookupResponseSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  scan_payload: ScanPayloadSchema,
  matched_hardware: HardwareProfileSchema,
  created_at: z.number().int().positive(),
  expires_at: z.number().int().positive(),
});
export type ScanLookupResponse = z.infer<typeof ScanLookupResponseSchema>;

export const UnknownGpuTelemetrySchema = z
  .object({
    renderer_string: z.string().min(1).max(256),
    pci_id: z
      .string()
      .regex(/^[0-9a-f]{4}:[0-9a-f]{4}$/i)
      .optional(),
    source: z.enum(["webgpu", "webgl", "scanner"]),
  })
  .strict();
export type UnknownGpuTelemetry = z.infer<typeof UnknownGpuTelemetrySchema>;
