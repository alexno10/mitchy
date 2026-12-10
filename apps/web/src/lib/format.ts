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
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 GB";
  if (bytes >= GIB) {
    const gib = bytes / GIB;
    return `${gib >= 100 ? gib.toFixed(0) : gib.toFixed(1)} GB`;
  }
  return `${Math.round(bytes / MIB)} MB`;
}

export function verdictMeta(verdict: VerdictCode): {
  label: string;
  technicalLabel: string;
  badgeClass: string;
  panelClass: string;
  summary: string;
} {
  switch (verdict) {
    case "FULL_GPU_OPTIMAL":
      return {
        label: "Runs Great",
        technicalLabel: "Full GPU Optimal",
        badgeClass:
          "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30",
        panelClass: "border-emerald-500/35 bg-emerald-500/5",
        summary: "Fits completely in fast graphics / unified memory for smooth, quick answers.",
      };
    case "HYBRID_USABLE":
      return {
        label: "Runs Slower",
        technicalLabel: "Hybrid CPU+GPU",
        badgeClass: "bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30",
        panelClass: "border-amber-500/35 bg-amber-500/5",
        summary: "Too large for GPU memory alone — spills into system RAM so replies take longer.",
      };
    case "INCOMPATIBLE_OOM":
      return {
        label: "Too Big",
        technicalLabel: "Incompatible / OOM",
        badgeClass: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30",
        panelClass: "border-rose-500/35 bg-rose-500/5",
        summary:
          "Needs more memory than this computer has. Try a smaller model or smaller quality setting.",
      };
  }
}

export function friendlySpeedLabel(tokPerSec: number, tier?: SpeedTier): string {
  if (tokPerSec >= 55 || tier === "Blazing") return "Instant feel";
  if (tokPerSec >= 25 || tier === "Fast") return "Very fast";
  if (tokPerSec >= 12 || tier === "Smooth") return "Smooth chat";
  if (tokPerSec >= 5 || tier === "Readable") return "Readable pace";
  if (tokPerSec >= 1.5 || tier === "Sluggish") return "Slow typing";
  return "Too slow to chat";
}

export function speedTierClass(tier: SpeedTier): string {
  switch (tier) {
    case "Blazing":
      return "text-emerald-600 dark:text-emerald-400";
    case "Fast":
      return "text-indigo-600 dark:text-indigo-400";
    case "Smooth":
      return "text-teal-600 dark:text-teal-400";
    case "Readable":
      return "text-amber-600 dark:text-amber-400";
    case "Sluggish":
      return "text-orange-600 dark:text-orange-400";
    case "Impractical":
      return "text-rose-600 dark:text-rose-400";
  }
}

const NEW_2026_PATTERNS = [
  "qwen4",
  "qwen3.8",
  "qwen3.6",
  "qwen3.5",
  "qwen3-coder",
  "gemma-4",
  "deepseek-v4",
  "deepseek-v3.2",
  "gpt-oss",
  "glm-5",
  "glm-4.7",
  "ministral-3",
  "devstral-small-2",
  "mistral-small-3.2",
  "kimi",
  "minimax",
  "nemotron-3.5",
  "minicpm5",
];

export function modelCategoryInfo(model: CatalogModelEntry): {
  isNew: boolean;
  category: string;
  isCoding: boolean;
} {
  const s = `${model.slug} ${model.name}`.toLowerCase();
  const isNew = NEW_2026_PATTERNS.some((p) => s.includes(p));
  const isCoding = s.includes("coder") || s.includes("devstral");

  let category = "All-Rounder";
  if (isCoding) {
    category = "Coding";
  } else if (s.includes("r1") || s.includes("v4") || s.includes("gpt-oss") || s.includes("glm-5")) {
    category = "Reasoning";
  } else if (model.total_params_b <= 5.5) {
    category = "Ultra-Light";
  } else if (model.total_params_b <= 15.5) {
    category = "Everyday Chat";
  } else if (model.total_params_b >= 100) {
    category = "Frontier";
  }

  return { isNew, category, isCoding };
}

export const SUB_BADGE_INFO: Record<SubBadge, { label: string; tip: string }> = {
  TIGHT_HEADROOM: {
    label: "Close to Memory Limit",
    tip: "Uses over 92% of available GPU memory — close heavy apps like games or extra browser tabs.",
  },
  SLOW_BANDWIDTH: {
    label: "Uses System RAM",
    tip: "Running parts of the model on regular RAM reduces reply speed compared to pure GPU memory.",
  },
  MACOS_SYSCTL_NEEDED: {
    label: "Mac Memory Unlock Needed",
    tip: "Exceeds macOS's default GPU memory cap (~75%); one Terminal command raises the limit.",
  },
  IMPRACTICALLY_SLOW: {
    label: "Very Slow (<1.5 tok/s)",
    tip: "Replies will generate slower than normal reading speed.",
  },
  LOW_AVAILABLE_RAM: {
    label: "Tight System RAM",
    tip: "Close background apps to leave enough free RAM.",
  },
  KV_REPLICATION_WARN: {
    label: "High Chat Memory",
    tip: "Very long chats use significantly more memory; shorten context length if needed.",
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
    models.find((m) => m.slug === "qwen3.8-27b") ??
    models.find((m) => m.slug === "gemma-4-26b-a4b") ??
    models.find((m) => m.slug === "qwen4-35b-a3b") ??
    models.find((m) => m.slug === "gpt-oss-20b") ??
    models[0]
  );
}
