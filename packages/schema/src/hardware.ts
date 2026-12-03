import { z } from "zod";
import { BackendEnum, CpuVendorEnum, EngineEnum, SimdLevelEnum, VendorEnum } from "./enums";

export const GpuSchema = z.object({
  id: z.string().min(1).max(128),
  slug: z.string().min(1).max(128),
  vendor: VendorEnum,
  name: z.string().min(1).max(160),
  architecture: z.string().min(1).max(80),
  vram_gb: z.number().positive().max(2048),
  memory_bandwidth_gbps: z.number().positive().max(20000),
  fp16_tflops: z.number().nonnegative().max(50000),
  primary_backend: BackendEnum,
  pcie_gen: z.number().int().min(1).max(7),
  pcie_lanes: z.number().int().min(1).max(32),
  is_mobile: z.boolean().default(false),
  is_datacenter: z.boolean().default(false),
  popularity_rank: z.number().int().min(1).max(100000),
});
export type Gpu = z.infer<typeof GpuSchema>;

export const UnifiedSystemSchema = z.object({
  id: z.string().min(1).max(128),
  slug: z.string().min(1).max(128),
  vendor: VendorEnum,
  chip_name: z.string().min(1).max(128),
  tier_label: z.string().min(1).max(128),
  total_memory_gb: z.number().positive().max(4096),
  memory_bandwidth_gbps: z.number().positive().max(20000),
  gpu_cores: z.number().int().min(1).max(65536),
  fp16_tflops: z.number().nonnegative().max(10000),
  default_vram_ratio: z.number().positive().max(1),
  max_override_vram_ratio: z.number().positive().max(1),
  supported_engines: z.array(EngineEnum).min(1),
  popularity_rank: z.number().int().min(1).max(100000),
});
export type UnifiedSystem = z.infer<typeof UnifiedSystemSchema>;

export const CpuSchema = z.object({
  id: z.string().min(1).max(128),
  slug: z.string().min(1).max(128),
  vendor: CpuVendorEnum,
  name: z.string().min(1).max(160),
  physical_cores: z.number().int().min(1).max(1024),
  logical_threads: z.number().int().min(1).max(2048),
  simd_level: SimdLevelEnum,
  memory_channels: z.number().int().min(1).max(32),
  ram_type: z.string().min(1).max(32),
  default_ram_bandwidth_gbps: z.number().positive().max(2000),
  popularity_rank: z.number().int().min(1).max(100000),
});
export type Cpu = z.infer<typeof CpuSchema>;

export const GpuAliasSchema = z.object({
  id: z.number().int().positive().optional(),
  target_type: z.enum(["gpu", "unified", "family"]),
  target_id: z.string().min(1).max(512),
  match_type: z.enum(["pci_id", "exact", "substring", "regex"]),
  pattern: z.string().min(1).max(256),
  priority: z.number().int().min(0).max(10000).default(100),
});
export type GpuAlias = z.infer<typeof GpuAliasSchema>;

export const HardwareGpuDeviceSchema = z.object({
  id: z.string().optional(),
  slug: z.string().optional(),
  vendor: VendorEnum,
  name: z.string().min(1),
  vram_bytes: z.number().nonnegative(),
  memory_bandwidth_gbps: z.number().positive(),
  fp16_tflops: z.number().nonnegative(),
  backend: BackendEnum,
  pcie_gen: z.number().int().min(1).max(7).default(4),
  pcie_lanes: z.number().int().min(1).max(32).default(16),
  nvlink: z.boolean().default(false),
});
export type HardwareGpuDevice = z.infer<typeof HardwareGpuDeviceSchema>;

export const HardwareUnifiedDeviceSchema = z.object({
  id: z.string().optional(),
  slug: z.string().optional(),
  vendor: VendorEnum,
  chip_name: z.string().min(1),
  total_memory_bytes: z.number().positive(),
  memory_bandwidth_gbps: z.number().positive(),
  gpu_cores: z.number().int().min(1),
  fp16_tflops: z.number().nonnegative(),
  default_vram_ratio: z.number().positive().max(1),
  max_override_vram_ratio: z.number().positive().max(1),
  macos_wired_limit_bytes: z.number().nonnegative().optional(),
});
export type HardwareUnifiedDevice = z.infer<typeof HardwareUnifiedDeviceSchema>;

export const HardwareProfileSchema = z.object({
  mode: z.enum(["discrete", "unified", "cpu_only"]),
  label: z.string().min(1).max(200),
  slug: z.string().optional(),
  gpus: z.array(HardwareGpuDeviceSchema).default([]),
  unified: HardwareUnifiedDeviceSchema.optional(),
  system_ram_bytes: z.number().positive(),
  available_ram_bytes: z.number().nonnegative().optional(),
  ram_bandwidth_gbps: z.number().positive(),
  cpu: z
    .object({
      name: z.string().min(1),
      physical_cores: z.number().int().min(1),
      logical_threads: z.number().int().min(1),
      simd_level: SimdLevelEnum,
    })
    .optional(),
  os: z.enum(["windows", "macos", "linux"]).optional(),
});
export type HardwareProfile = z.infer<typeof HardwareProfileSchema>;
