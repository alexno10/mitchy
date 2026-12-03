import { GIB } from "@mitchy/engine";
import type {
  CatalogBootstrap,
  Cpu,
  Gpu,
  HardwareProfile,
  RuntimeParams,
  UnifiedSystem,
} from "@mitchy/schema";

const STORAGE_KEY = "mitchy:rig:v1";

export interface StoredRigState {
  profile: HardwareProfile;
  modelSlug: string;
  params: RuntimeParams;
}

export function profileFromGpu(
  gpu: Gpu,
  options?: { gpuCount?: number; secondGpu?: Gpu; ramGb?: number; cpu?: Cpu },
): HardwareProfile {
  const count = Math.max(1, Math.min(8, options?.gpuCount ?? 1));
  const ramGb = options?.ramGb ?? 64;
  const cpu = options?.cpu;

  const primaryDevice = {
    id: gpu.id,
    slug: gpu.slug,
    vendor: gpu.vendor,
    name: gpu.name,
    vram_bytes: gpu.vram_gb * GIB,
    memory_bandwidth_gbps: gpu.memory_bandwidth_gbps,
    fp16_tflops: gpu.fp16_tflops,
    backend: gpu.primary_backend,
    pcie_gen: gpu.pcie_gen,
    pcie_lanes: gpu.pcie_lanes,
    nvlink: false,
  };

  const gpusList = options?.secondGpu
    ? [
        primaryDevice,
        {
          id: options.secondGpu.id,
          slug: options.secondGpu.slug,
          vendor: options.secondGpu.vendor,
          name: options.secondGpu.name,
          vram_bytes: options.secondGpu.vram_gb * GIB,
          memory_bandwidth_gbps: options.secondGpu.memory_bandwidth_gbps,
          fp16_tflops: options.secondGpu.fp16_tflops,
          backend: options.secondGpu.primary_backend,
          pcie_gen: options.secondGpu.pcie_gen,
          pcie_lanes: options.secondGpu.pcie_lanes,
          nvlink: false,
        },
      ]
    : Array.from({ length: count }, () => ({ ...primaryDevice }));

  const label = options?.secondGpu
    ? `${gpu.name} + ${options.secondGpu.name}`
    : count > 1
      ? `${count}x ${gpu.name}`
      : gpu.name;

  return {
    mode: "discrete",
    label,
    slug: count === 1 && !options?.secondGpu ? gpu.slug : undefined,
    gpus: gpusList,
    system_ram_bytes: ramGb * GIB,
    ram_bandwidth_gbps: cpu?.default_ram_bandwidth_gbps ?? 89.6,
    cpu: cpu
      ? {
          name: cpu.name,
          physical_cores: cpu.physical_cores,
          logical_threads: cpu.logical_threads,
          simd_level: cpu.simd_level,
        }
      : undefined,
  };
}

export function profileFromUnified(sys: UnifiedSystem): HardwareProfile {
  return {
    mode: "unified",
    label: `${sys.chip_name} (${sys.tier_label})`,
    slug: sys.slug,
    gpus: [],
    unified: {
      id: sys.id,
      slug: sys.slug,
      vendor: sys.vendor,
      chip_name: sys.chip_name,
      total_memory_bytes: sys.total_memory_gb * GIB,
      memory_bandwidth_gbps: sys.memory_bandwidth_gbps,
      gpu_cores: sys.gpu_cores,
      fp16_tflops: sys.fp16_tflops,
      default_vram_ratio: sys.default_vram_ratio,
      max_override_vram_ratio: sys.max_override_vram_ratio,
    },
    system_ram_bytes: sys.total_memory_gb * GIB,
    ram_bandwidth_gbps: sys.memory_bandwidth_gbps,
    os: sys.vendor === "apple" ? "macos" : "linux",
  };
}

export function profileFromCpuOnly(cpu: Cpu, ramGb: number): HardwareProfile {
  return {
    mode: "cpu_only",
    label: `${cpu.name} (${ramGb} GB RAM)`,
    gpus: [],
    system_ram_bytes: ramGb * GIB,
    ram_bandwidth_gbps: cpu.default_ram_bandwidth_gbps,
    cpu: {
      name: cpu.name,
      physical_cores: cpu.physical_cores,
      logical_threads: cpu.logical_threads,
      simd_level: cpu.simd_level,
    },
  };
}

export function loadSavedRig(): StoredRigState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredRigState;
  } catch {
    return null;
  }
}

export function saveRigToStorage(state: StoredRigState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildShareUrl(state: StoredRigState): string {
  const url = new URL(window.location.href);
  url.search = "";
  if (state.profile.slug) {
    url.searchParams.set("hw", state.profile.slug);
  } else if (state.profile.mode === "discrete" && state.profile.gpus[0]?.slug) {
    url.searchParams.set("hw", state.profile.gpus[0].slug);
    if (state.profile.gpus.length > 1) {
      url.searchParams.set("gpu_count", String(state.profile.gpus.length));
    }
  }
  if (state.profile.mode === "discrete") {
    url.searchParams.set("ram", String(Math.round(state.profile.system_ram_bytes / GIB)));
  }
  url.searchParams.set("model", state.modelSlug);
  url.searchParams.set("quant", state.params.quant_label);
  url.searchParams.set("ctx", String(state.params.context_length));
  url.searchParams.set("engine", state.params.engine);
  if (state.params.kv_quant_k !== "fp16") url.searchParams.set("kv_k", state.params.kv_quant_k);
  if (state.params.kv_quant_v !== "fp16") url.searchParams.set("kv_v", state.params.kv_quant_v);
  if (state.params.moe_expert_offload) url.searchParams.set("moe", "1");
  if (state.params.macos_sysctl_override) url.searchParams.set("sysctl", "1");
  return url.toString();
}

export function hydrateRigFromUrl(
  catalog: CatalogBootstrap,
  search: string,
): Partial<StoredRigState> | null {
  const q = new URLSearchParams(search);
  const hwSlug = q.get("hw");
  const modelSlug = q.get("model");
  if (!hwSlug && !modelSlug && !q.get("quant") && !q.get("ctx") && !q.get("engine")) {
    return null;
  }

  let profile: HardwareProfile | undefined;
  if (hwSlug) {
    const gpu = catalog.gpus.find((g) => g.slug === hwSlug);
    const unified = catalog.unified_systems.find((u) => u.slug === hwSlug);
    if (gpu) {
      const gpuCount = Number.parseInt(q.get("gpu_count") ?? "1", 10) || 1;
      const ramGb = Number.parseInt(q.get("ram") ?? "64", 10) || 64;
      profile = profileFromGpu(gpu, { gpuCount, ramGb });
    } else if (unified) {
      profile = profileFromUnified(unified);
    }
  }

  const paramsPatch: Partial<RuntimeParams> = {};
  const quant = q.get("quant");
  if (quant) paramsPatch.quant_label = quant;
  const ctx = q.get("ctx");
  if (ctx && Number.isFinite(Number(ctx))) paramsPatch.context_length = Number(ctx);
  const engine = q.get("engine");
  if (engine && ["llama.cpp", "ollama", "vllm", "mlx", "exl2"].includes(engine)) {
    paramsPatch.engine = engine as RuntimeParams["engine"];
  }
  const kvK = q.get("kv_k");
  if (kvK && ["fp16", "bf16", "fp8", "q8_0", "q4_0"].includes(kvK)) {
    paramsPatch.kv_quant_k = kvK as RuntimeParams["kv_quant_k"];
  }
  const kvV = q.get("kv_v");
  if (kvV && ["fp16", "bf16", "fp8", "q8_0", "q4_0"].includes(kvV)) {
    paramsPatch.kv_quant_v = kvV as RuntimeParams["kv_quant_v"];
  }
  if (q.get("moe") === "1") paramsPatch.moe_expert_offload = true;
  if (q.get("sysctl") === "1") paramsPatch.macos_sysctl_override = true;

  return {
    profile,
    modelSlug: modelSlug ?? undefined,
    params: Object.keys(paramsPatch).length > 0 ? (paramsPatch as RuntimeParams) : undefined,
  };
}
