import { GIB, MIB, normalizeRuntimeParams } from "@mitchy/engine";
import type {
  CatalogBootstrap,
  CatalogModelEntry,
  Engine,
  Gpu,
  KvQuant,
  ModelFormat,
  ModelVariant,
  RuntimeParams,
  SpeedTier,
  SubBadge,
  UnifiedSystem,
  VerdictCode,
} from "@mitchy/schema";
import type { CSSProperties } from "react";

export function cssVars(vars: Record<string, string>): CSSProperties {
  return Object.assign({} as CSSProperties, vars);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 GiB";
  if (bytes >= GIB) {
    const gib = bytes / GIB;
    return `${gib >= 100 ? gib.toFixed(0) : gib.toFixed(1)} GiB`;
  }
  return `${Math.round(bytes / MIB)} MiB`;
}

export function verdictMeta(verdict: VerdictCode): {
  label: string;
  badgeClass: string;
  panelClass: string;
  summary: string;
} {
  switch (verdict) {
    case "FULL_GPU_OPTIMAL":
      return {
        label: "Full GPU Optimal",
        badgeClass: "bg-emerald-500/15 text-emerald-400 border border-emerald-500/40",
        panelClass: "border-emerald-500/40 bg-emerald-500/5",
        summary: "Entire model and context fit cleanly in fast GPU/unified memory.",
      };
    case "HYBRID_USABLE":
      return {
        label: "Hybrid CPU+GPU",
        badgeClass: "bg-amber-500/15 text-amber-400 border border-amber-500/40",
        panelClass: "border-amber-500/40 bg-amber-500/5",
        summary: "Exceeds GPU VRAM; spills layers or experts to system RAM at reduced speed.",
      };
    case "INCOMPATIBLE_OOM":
      return {
        label: "Incompatible / OOM",
        badgeClass: "bg-rose-500/15 text-rose-400 border border-rose-500/40",
        panelClass: "border-rose-500/40 bg-rose-500/5",
        summary: "Does not fit available memory under the selected runtime settings.",
      };
  }
}

export function speedTierClass(tier: SpeedTier): string {
  switch (tier) {
    case "Blazing":
      return "text-emerald-400";
    case "Fast":
      return "text-sky-400";
    case "Smooth":
      return "text-teal-400";
    case "Readable":
      return "text-amber-400";
    case "Sluggish":
      return "text-orange-400";
    case "Impractical":
      return "text-rose-400";
  }
}

export const SUB_BADGE_INFO: Record<SubBadge, { label: string; tip: string }> = {
  TIGHT_HEADROOM: {
    label: "Tight Headroom",
    tip: "VRAM utilization is above 92% — minor OS/browser allocations may cause OOM spikes.",
  },
  SLOW_BANDWIDTH: {
    label: "Bandwidth Limited",
    tip: "System RAM offload throttles decode tokens/sec compared to pure VRAM execution.",
  },
  MACOS_SYSCTL_NEEDED: {
    label: "macOS sysctl Required",
    tip: "Allocation exceeds macOS default GPU wired memory cap (~67-75%); raise iogpu.wired_limit_mb.",
  },
  IMPRACTICALLY_SLOW: {
    label: "Very Slow (<1.5 tok/s)",
    tip: "Decode throughput is below interactive reading speed.",
  },
  LOW_AVAILABLE_RAM: {
    label: "Low System RAM",
    tip: "System RAM margin is narrow for large weight spills and OS processes.",
  },
  KV_REPLICATION_WARN: {
    label: "KV / Multi-GPU Warning",
    tip: "Long context or multi-GPU split increases memory pressure across devices.",
  },
};

const VALID_ENGINES = new Set<string>(["llama.cpp", "ollama", "vllm", "mlx", "exl2"]);
const VALID_KV_QUANTS = new Set<string>(["fp16", "bf16", "fp8", "q8_0", "q4_0"]);
const VALID_FORMATS = new Set<string>([
  "gguf",
  "mlx",
  "exl2",
  "exl3",
  "awq",
  "gptq",
  "safetensors",
]);

export function applyRemediationPatch(
  current: RuntimeParams,
  patch: Record<string, unknown>,
): RuntimeParams {
  const next = { ...current };
  if (typeof patch.quant_label === "string" && patch.quant_label.length > 0) {
    next.quant_label = patch.quant_label;
  }
  if (typeof patch.format === "string" && VALID_FORMATS.has(patch.format)) {
    next.format = patch.format as ModelFormat;
  }
  if (typeof patch.context_length === "number" && Number.isFinite(patch.context_length)) {
    next.context_length = Math.max(512, Math.round(patch.context_length));
  }
  if (typeof patch.engine === "string" && VALID_ENGINES.has(patch.engine)) {
    next.engine = patch.engine as Engine;
  }
  if (typeof patch.kv_quant_k === "string" && VALID_KV_QUANTS.has(patch.kv_quant_k)) {
    next.kv_quant_k = patch.kv_quant_k as KvQuant;
  }
  if (typeof patch.kv_quant_v === "string" && VALID_KV_QUANTS.has(patch.kv_quant_v)) {
    next.kv_quant_v = patch.kv_quant_v as KvQuant;
  }
  if (typeof patch.num_parallel === "number" && Number.isFinite(patch.num_parallel)) {
    next.num_parallel = Math.max(1, Math.min(128, Math.round(patch.num_parallel)));
  }
  if (typeof patch.flash_attention === "boolean") next.flash_attention = patch.flash_attention;
  if (typeof patch.moe_expert_offload === "boolean") {
    next.moe_expert_offload = patch.moe_expert_offload;
  }
  if (typeof patch.headless_gpu === "boolean") next.headless_gpu = patch.headless_gpu;
  if (typeof patch.macos_sysctl_override === "boolean") {
    next.macos_sysctl_override = patch.macos_sysctl_override;
  }
  return normalizeRuntimeParams(next);
}

const FALLBACK_QUANTS = ["Q4_K_M", "Q5_K_M", "Q6_K", "Q8_0", "IQ4_XS", "Q3_K_M", "Q2_K", "FP16"];

export function getModelQuantOptions(model: CatalogModelEntry): string[] {
  const seen = new Set<string>();
  for (const v of model.variants) {
    seen.add(v.quant_label);
  }
  for (const q of FALLBACK_QUANTS) {
    seen.add(q);
  }
  return Array.from(seen);
}

export function findMatchingVariant(
  model: CatalogModelEntry,
  quantLabel: string,
  format?: ModelFormat,
): ModelVariant | undefined {
  const norm = quantLabel.trim().toUpperCase();
  return model.variants.find((v) => {
    const sameQuant = v.quant_label.trim().toUpperCase() === norm;
    if (!sameQuant) return false;
    return format ? v.format === format : true;
  });
}

export function findCandidateById(
  catalog: CatalogBootstrap,
  id: string,
): { kind: "gpu"; item: Gpu } | { kind: "unified"; item: UnifiedSystem } | null {
  const gpu = catalog.gpus.find((g) => g.id === id || g.slug === id);
  if (gpu) return { kind: "gpu", item: gpu };
  const unified = catalog.unified_systems.find((u) => u.id === id || u.slug === id);
  if (unified) return { kind: "unified", item: unified };
  return null;
}

export function pickDefaultGpu(gpus: Gpu[]): Gpu | undefined {
  return (
    gpus.find((g) => g.slug === "rtx-4090") ??
    gpus.find((g) => g.slug === "nvidia-rtx-4090") ??
    gpus[0]
  );
}

export function pickDefaultModel(models: CatalogModelEntry[]): CatalogModelEntry | undefined {
  return (
    models.find((m) => m.slug.includes("qwen3-32b")) ??
    models.find((m) => m.slug.includes("llama-3.3-70b")) ??
    models.find((m) => m.slug.includes("deepseek-r1-distill")) ??
    models[0]
  );
}
