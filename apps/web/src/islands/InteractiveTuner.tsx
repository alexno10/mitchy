import { evaluateCompatibility, normalizeRuntimeParams } from "@mitchy/engine";
import type {
  CatalogModelEntry,
  Engine,
  EvaluationResult,
  HardwareProfile,
  KvQuant,
  RuntimeParams,
  RuntimeParamsInput,
} from "@mitchy/schema";
import { useEffect, useMemo, useState } from "react";
import {
  applyRemediationPatch,
  findMatchingVariant,
  formatBytes,
  getModelQuantOptions,
  SUB_BADGE_INFO,
  speedTierClass,
  verdictMeta,
} from "../lib/format";
import { loadSavedRig } from "../lib/rig-store";

interface InteractiveTunerProps {
  profile: HardwareProfile;
  model: CatalogModelEntry;
  initialParams?: RuntimeParamsInput;
  params?: RuntimeParams;
  onParamsChange?: (next: RuntimeParams) => void;
  allowSavedRigButton?: boolean;
}

const CONTEXT_PRESETS = [2048, 4096, 8192, 16384, 32768, 65536, 131072];
const ENGINES: Engine[] = ["llama.cpp", "ollama", "vllm", "mlx", "exl2"];
const KV_QUANTS: KvQuant[] = ["fp16", "bf16", "fp8", "q8_0", "q4_0"];

export default function InteractiveTuner({
  profile: initialProfile,
  model,
  initialParams,
  params: controlledParams,
  onParamsChange,
  allowSavedRigButton = false,
}: InteractiveTunerProps) {
  const [localParams, setLocalParams] = useState<RuntimeParams>(() =>
    normalizeRuntimeParams(initialParams),
  );
  const [overrideProfile, setOverrideProfile] = useState<HardwareProfile | null>(null);
  const [savedRigProfile, setSavedRigProfile] = useState<HardwareProfile | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const activeProfile = overrideProfile ?? initialProfile;
  const params = controlledParams ?? localParams;

  useEffect(() => {
    if (!allowSavedRigButton) return;
    const saved = loadSavedRig();
    if (saved?.profile && saved.profile.label !== initialProfile.label) {
      setSavedRigProfile(saved.profile);
    }
  }, [allowSavedRigButton, initialProfile.label]);

  function updateParams(next: RuntimeParams) {
    if (onParamsChange) {
      onParamsChange(next);
    } else {
      setLocalParams(next);
    }
  }

  const quantOptions = useMemo(() => getModelQuantOptions(model), [model]);
  const matchedVariant = useMemo(
    () => findMatchingVariant(model, params.quant_label, params.format),
    [model, params.quant_label, params.format],
  );

  const result: EvaluationResult = useMemo(
    () => evaluateCompatibility(activeProfile, model, params, matchedVariant, model.variants),
    [activeProfile, model, params, matchedVariant],
  );

  const vMeta = verdictMeta(result.verdict);
  const speedCls = speedTierClass(
    result.throughput.decode_short_ctx.tok_per_sec >= 60 ? "Blazing" : result.speed_tier,
  );

  const poolDenom = Math.max(
    result.memory.usable_vram_bytes,
    result.memory.total_required_bytes,
    1,
  );
  const weightsPct = (result.memory.weights_bytes / poolDenom) * 100;
  const kvPct = (result.memory.kv_cache_bytes / poolDenom) * 100;
  const ssmPct = (result.memory.ssm_state_bytes / poolDenom) * 100;
  const overheadPct = (result.memory.compute_overhead_bytes / poolDenom) * 100;
  const vramMarkerPct = Math.min(100, (result.memory.usable_vram_bytes / poolDenom) * 100);

  async function copyCli() {
    if (typeof navigator === "undefined") return;
    try {
      await navigator.clipboard.writeText(result.cli_command);
      setCopiedCli(true);
      setTimeout(() => setCopiedCli(false), 1800);
    } catch {
      // Clipboard denied
    }
  }

  return (
    <section
      aria-label="Interactive runtime and memory tuner"
      className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:p-6 space-y-5"
    >
      {savedRigProfile && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs">
          <span>
            Saved rig detected: <strong>{savedRigProfile.label}</strong>
          </span>
          <button
            type="button"
            onClick={() => setOverrideProfile(savedRigProfile)}
            className="px-2.5 py-1 rounded-md bg-[var(--color-accent)] text-[var(--color-accent-contrast)] font-semibold cursor-pointer"
          >
            Evaluate on My Saved Rig
          </button>
        </div>
      )}

      {/* Verdict & Headline Numbers */}
      <div className={`rounded-xl border p-4 space-y-3 ${vMeta.panelClass}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${vMeta.badgeClass}`}>
                {vMeta.label}
              </span>
              <span className={`text-sm font-bold ${speedCls}`}>{result.speed_tier}</span>
              <span className="text-xs text-[var(--color-muted)]">on {activeProfile.label}</span>
            </div>
            <p className="text-sm font-medium">{model.name}</p>
            <p className="text-xs text-[var(--color-muted)]">
              {result.reasons[0] ?? vMeta.summary}
            </p>
          </div>

          <div className="flex gap-5 text-right tabular-nums">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-[var(--color-muted)]">
                Short Ctx ({result.throughput.short_context_tokens}t)
              </div>
              <div className="text-2xl font-bold">
                {result.throughput.decode_short_ctx.tok_per_sec.toFixed(1)}
                <span className="text-xs font-normal text-[var(--color-muted)]"> tok/s</span>
              </div>
              <div className="text-[11px] text-[var(--color-muted)]">
                {result.throughput.decode_short_ctx.low_tok_per_sec.toFixed(1)}–
                {result.throughput.decode_short_ctx.high_tok_per_sec.toFixed(1)} range (±
                {result.throughput.confidence_pct}%)
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-[var(--color-muted)]">
                Full Ctx ({params.context_length.toLocaleString()}t)
              </div>
              <div className="text-2xl font-bold">
                {result.throughput.decode_full_ctx.tok_per_sec.toFixed(1)}
                <span className="text-xs font-normal text-[var(--color-muted)]"> tok/s</span>
              </div>
              <div className="text-[11px] text-[var(--color-muted)]">
                Prefill {Math.round(result.throughput.prefill_tok_per_sec)} tok/s · TTFT 2K:{" "}
                {(result.throughput.ttft_2k_ms / 1000).toFixed(2)}s
              </div>
            </div>
          </div>
        </div>

        {result.sub_badges.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {result.sub_badges.map((badge) => (
              <span
                key={badge}
                title={SUB_BADGE_INFO[badge].tip}
                className="px-2 py-0.5 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[11px] font-medium"
              >
                {SUB_BADGE_INFO[badge].label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Core Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="block text-xs space-y-1">
          <span className="text-[var(--color-muted)] font-medium">
            Quantization ({result.memory.weights_exact ? "exact shard" : "formula"} ·{" "}
            {result.memory.effective_bpw.toFixed(2)} bpw)
          </span>
          <select
            value={params.quant_label}
            onChange={(e) => {
              const quant_label = e.target.value;
              const variant = findMatchingVariant(model, quant_label);
              updateParams(
                normalizeRuntimeParams({
                  ...params,
                  quant_label,
                  format: variant?.format ?? params.format,
                }),
              );
            }}
            className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
          >
            {quantOptions.map((q) => (
              <option key={q} value={q}>
                {q}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[var(--color-muted)] font-medium">
            Context Length (max {model.max_context_length.toLocaleString()})
          </span>
          <select
            value={params.context_length}
            onChange={(e) =>
              updateParams(
                normalizeRuntimeParams({
                  ...params,
                  context_length: Number.parseInt(e.target.value, 10) || 8192,
                }),
              )
            }
            className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
          >
            {Array.from(
              new Set([
                ...CONTEXT_PRESETS.filter((c) => c <= model.max_context_length),
                params.context_length,
              ]),
            )
              .sort((a, b) => a - b)
              .map((ctx) => (
                <option key={ctx} value={ctx}>
                  {ctx.toLocaleString()} tokens
                </option>
              ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[var(--color-muted)] font-medium">Inference Engine</span>
          <select
            value={params.engine}
            onChange={(e) =>
              updateParams(
                normalizeRuntimeParams({
                  ...params,
                  engine: e.target.value as Engine,
                }),
              )
            }
            className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
          >
            {ENGINES.map((eng) => (
              <option key={eng} value={eng}>
                {eng}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Stacked Memory Allocation Bar */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between text-xs">
          <span className="font-semibold">Memory Breakdown</span>
          <span className="text-[var(--color-muted)] tabular-nums">
            Required:{" "}
            <strong className="text-[var(--color-text)]">
              {formatBytes(result.memory.total_required_bytes)}
            </strong>{" "}
            vs Usable GPU/Unified:{" "}
            <strong className="text-[var(--color-text)]">
              {formatBytes(result.memory.usable_vram_bytes)}
            </strong>{" "}
            ({Math.round(result.memory.vram_utilization_ratio * 100)}%)
          </span>
        </div>

        <div className="relative h-5 w-full rounded-md overflow-hidden border border-[var(--color-border)] bg-[var(--color-bg)] flex">
          <div
            style={{ width: `${weightsPct.toFixed(2)}%` }}
            className="h-full bg-sky-500"
            title={`Weights: ${formatBytes(result.memory.weights_bytes)}`}
          />
          <div
            style={{ width: `${kvPct.toFixed(2)}%` }}
            className="h-full bg-indigo-500"
            title={`KV Cache: ${formatBytes(result.memory.kv_cache_bytes)}`}
          />
          {result.memory.ssm_state_bytes > 0 && (
            <div
              style={{ width: `${ssmPct.toFixed(2)}%` }}
              className="h-full bg-purple-500"
              title={`SSM/Recurrent State: ${formatBytes(result.memory.ssm_state_bytes)}`}
            />
          )}
          <div
            style={{ width: `${overheadPct.toFixed(2)}%` }}
            className="h-full bg-slate-500"
            title={`Compute Overhead: ${formatBytes(result.memory.compute_overhead_bytes)}`}
          />
          {result.memory.total_required_bytes > result.memory.usable_vram_bytes && (
            <div
              style={{ left: `${vramMarkerPct.toFixed(2)}%` }}
              title="Usable VRAM boundary"
              className="absolute inset-y-0 w-0.5 bg-amber-400"
            />
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-sky-500 inline-block" />
            <span className="text-[var(--color-muted)]">Weights:</span>
            <strong>{formatBytes(result.memory.weights_bytes)}</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500 inline-block" />
            <span className="text-[var(--color-muted)]">KV Cache:</span>
            <strong>{formatBytes(result.memory.kv_cache_bytes)}</strong>
          </div>
          {result.memory.ssm_state_bytes > 0 && (
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-purple-500 inline-block" />
              <span className="text-[var(--color-muted)]">SSM State:</span>
              <strong>{formatBytes(result.memory.ssm_state_bytes)}</strong>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-500 inline-block" />
            <span className="text-[var(--color-muted)]">Overhead:</span>
            <strong>{formatBytes(result.memory.compute_overhead_bytes)}</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--color-muted)]">Layers:</span>
            <strong>
              {result.offload.gpu_layers}/{result.offload.total_layers} GPU (
              {result.offload.strategy})
            </strong>
          </div>
          {result.memory.ram_allocated_bytes > 0 && (
            <div className="flex items-center gap-1.5 text-amber-400">
              <span>RAM Spillover:</span>
              <strong>{formatBytes(result.memory.ram_allocated_bytes)}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Native <details> Accordion for Advanced Settings (No Headings inside <summary>) */}
      <div className="mitchy-accordion">
        <details>
          <summary className="text-xs sm:text-sm">
            Advanced Runtime & Memory Options (KV Cache Quant, Concurrency, MoE Offload, macOS
            sysctl)
          </summary>
          <div className="px-4 pb-4 pt-2 border-t border-[var(--color-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <label className="block space-y-1">
              <span className="text-[var(--color-muted)] font-medium">KV Cache K Quant</span>
              <select
                value={params.kv_quant_k}
                onChange={(e) =>
                  updateParams(
                    normalizeRuntimeParams({ ...params, kv_quant_k: e.target.value as KvQuant }),
                  )
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
              >
                {KV_QUANTS.map((k) => (
                  <option key={k} value={k}>
                    {k.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[var(--color-muted)] font-medium">KV Cache V Quant</span>
              <select
                value={params.kv_quant_v}
                onChange={(e) =>
                  updateParams(
                    normalizeRuntimeParams({ ...params, kv_quant_v: e.target.value as KvQuant }),
                  )
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
              >
                {KV_QUANTS.map((v) => (
                  <option key={v} value={v}>
                    {v.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[var(--color-muted)] font-medium">
                Concurrent Slots (num_parallel)
              </span>
              <input
                type="number"
                min={1}
                max={64}
                value={params.num_parallel}
                onChange={(e) =>
                  updateParams(
                    normalizeRuntimeParams({
                      ...params,
                      num_parallel: Math.max(1, Number.parseInt(e.target.value, 10) || 1),
                    }),
                  )
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
              />
            </label>

            <label className="flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={params.flash_attention}
                onChange={(e) =>
                  updateParams(
                    normalizeRuntimeParams({ ...params, flash_attention: e.target.checked }),
                  )
                }
              />
              <span>FlashAttention (-fa on)</span>
            </label>

            <label className="flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={params.moe_expert_offload}
                onChange={(e) =>
                  updateParams(
                    normalizeRuntimeParams({ ...params, moe_expert_offload: e.target.checked }),
                  )
                }
              />
              <span>
                MoE Expert Offload to RAM ({model.architecture_type === "moe" ? "MoE" : "dense"})
              </span>
            </label>

            <label className="flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={params.headless_gpu}
                onChange={(e) =>
                  updateParams(
                    normalizeRuntimeParams({ ...params, headless_gpu: e.target.checked }),
                  )
                }
              />
              <span>Headless / Compute GPU (0 desktop reserve)</span>
            </label>

            <label className="flex items-center gap-2 pt-1 cursor-pointer sm:col-span-2">
              <input
                type="checkbox"
                checked={params.macos_sysctl_override}
                onChange={(e) =>
                  updateParams(
                    normalizeRuntimeParams({ ...params, macos_sysctl_override: e.target.checked }),
                  )
                }
              />
              <span>macOS sysctl iogpu.wired_limit_mb override (~90% unified pool)</span>
            </label>
          </div>
        </details>
      </div>

      {/* Clickable Remediation Chips */}
      {result.remediations.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[var(--color-muted)]">
            Suggested Fixes & Optimizations (Click to Apply)
          </div>
          <div className="flex flex-wrap gap-2">
            {result.remediations.map((rem) => (
              <button
                key={rem.id}
                type="button"
                onClick={() => updateParams(applyRemediationPatch(params, rem.patch))}
                title={rem.description}
                className="px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-elevated)] hover:border-[var(--color-accent)] text-left text-xs transition-colors cursor-pointer"
              >
                <span className="font-semibold">{rem.title}</span>{" "}
                <span className="text-[var(--color-muted)] tabular-nums">
                  → {rem.resulting_tok_per_sec.toFixed(1)} tok/s (
                  {verdictMeta(rem.resulting_verdict).label})
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Copyable CLI Launch Command */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[var(--color-muted)]">
            Launch Command ({params.engine})
          </span>
          <button
            type="button"
            onClick={copyCli}
            className="px-2.5 py-1 rounded-md border border-[var(--color-border)] hover:border-[var(--color-accent)] font-medium cursor-pointer"
          >
            {copiedCli ? "Copied!" : "Copy Command"}
          </button>
        </div>
        <pre className="p-3 rounded-lg bg-[#050811] text-slate-100 text-xs overflow-x-auto border border-[var(--color-border)]">
          <code>{result.cli_command}</code>
        </pre>
        {result.cli_notes.length > 0 && (
          <ul className="text-xs text-[var(--color-muted)] space-y-0.5 list-disc list-inside">
            {result.cli_notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
