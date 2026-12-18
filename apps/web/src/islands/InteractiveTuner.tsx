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
  CheckGlyph,
  CopyGlyph,
  CrossGlyph,
  GaugeGlyph,
  TerminalGlyph,
  TickGlyph,
} from "../components/Icons";
import {
  applyRemediationPatch,
  findMatchingVariant,
  formatBytes,
  friendlySpeedLabel,
  getModelQuantOptions,
  modelCategoryInfo,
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

const SIMPLE_QUALITY_PRESETS: Array<{ label: string; quant: string; hint: string }> = [
  { label: "Smaller", quant: "IQ4_XS", hint: "Uses less memory" },
  { label: "Balanced", quant: "Q4_K_M", hint: "Best everyday choice" },
  { label: "Higher Quality", quant: "Q6_K", hint: "Sharper replies" },
];

const SIMPLE_APPS: Array<{ engine: Engine; label: string }> = [
  { engine: "ollama", label: "Ollama" },
  { engine: "llama.cpp", label: "llama.cpp" },
  { engine: "mlx", label: "MLX (Mac)" },
  { engine: "vllm", label: "vLLM" },
];

function VerdictIcon({ verdict }: { verdict: EvaluationResult["verdict"] }) {
  if (verdict === "FULL_GPU_OPTIMAL") {
    return <CheckGlyph className="w-5 h-5 text-[var(--verdict-great-fg)] shrink-0" />;
  }
  if (verdict === "HYBRID_USABLE") {
    return <GaugeGlyph className="w-5 h-5 text-[var(--verdict-slower-fg)] shrink-0" />;
  }
  return <CrossGlyph className="w-5 h-5 text-[var(--verdict-big-fg)] shrink-0" />;
}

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
  const catInfo = modelCategoryInfo(model);
  const shortSpeed = result.throughput.decode_short_ctx.tok_per_sec;
  const speedText = friendlySpeedLabel(shortSpeed, result.speed_tier);
  const speedCls = speedTierClass(shortSpeed >= 60 ? "Blazing" : result.speed_tier);

  const poolDenom = Math.max(
    result.memory.usable_vram_bytes,
    result.memory.total_required_bytes,
    1,
  );
  const weightsPct = (result.memory.weights_bytes / poolDenom) * 100;
  const chatMemBytes =
    result.memory.kv_cache_bytes +
    result.memory.ssm_state_bytes +
    result.memory.compute_overhead_bytes;
  const chatMemPct = (chatMemBytes / poolDenom) * 100;
  const vramMarkerPct = Math.min(100, (result.memory.usable_vram_bytes / poolDenom) * 100);
  const utilPct = Math.round(result.memory.vram_utilization_ratio * 100);

  const simpleChatLengths = useMemo(() => {
    const items: Array<{ label: string; tokens: number }> = [
      { label: "Normal (8K)", tokens: Math.min(8192, model.max_context_length) },
    ];
    if (model.max_context_length >= 16384) {
      items.push({ label: "Long (32K)", tokens: Math.min(32768, model.max_context_length) });
    }
    if (model.max_context_length >= 65536) {
      items.push({ label: "Huge (128K)", tokens: Math.min(131072, model.max_context_length) });
    }
    return items;
  }, [model.max_context_length]);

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
      aria-label="Model compatibility result and settings"
      className="mitchy-focal p-5 sm:p-7 space-y-6"
    >
      {savedRigProfile && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] pb-4 text-sm">
          <span>
            Saved computer found: <strong>{savedRigProfile.label}</strong>
          </span>
          <button
            type="button"
            onClick={() => setOverrideProfile(savedRigProfile)}
            className="min-h-[44px] px-4 py-2 rounded-[var(--radius-control)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] text-xs font-semibold hover:bg-[var(--color-accent-hover)] transition-colors"
          >
            Test on My Saved PC
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
        <div className="lg:col-span-7 min-w-0 space-y-5">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <VerdictIcon verdict={result.verdict} />
              <span className={`mitchy-tag px-2.5 py-1 text-xs font-bold ${vMeta.badgeClass}`}>
                {vMeta.label}
              </span>
              <span className="text-xs font-medium text-[var(--color-muted)]">
                {catInfo.category} · {model.organization}
              </span>
            </div>

            <div>
              <h3 className="text-2xl sm:text-[1.75rem] font-bold tracking-tight leading-snug">
                {model.name}{" "}
                <span className="text-sm font-normal text-[var(--color-muted)] block sm:inline sm:ml-1">
                  on {activeProfile.label}
                </span>
              </h3>
              <p className="text-sm text-[var(--color-muted)] mt-1.5">{vMeta.summary}</p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between text-xs text-[var(--color-muted)] tabular-nums">
              <span className="font-semibold text-[var(--color-text)]">Memory Fit Gauge</span>
              <span>
                {formatBytes(result.memory.total_required_bytes)} of{" "}
                {formatBytes(result.memory.usable_vram_bytes)} usable ({utilPct}%)
              </span>
            </div>

            <div className="mitchy-gauge-track h-4 w-full flex">
              <div
                style={{ width: `${weightsPct.toFixed(2)}%` }}
                className="h-full bg-[var(--color-accent)] transition-[width] duration-150"
                title={`Model size: ${formatBytes(result.memory.weights_bytes)}`}
              />
              <div
                style={{ width: `${chatMemPct.toFixed(2)}%` }}
                className="h-full bg-[var(--color-muted)] transition-[width] duration-150"
                title={`Chat memory & overhead: ${formatBytes(chatMemBytes)}`}
              />
              {result.memory.total_required_bytes > result.memory.usable_vram_bytes && (
                <div
                  style={{ left: `${vramMarkerPct.toFixed(2)}%` }}
                  title="GPU or unified memory limit"
                  className="absolute inset-y-0 w-0.5 bg-[var(--color-text)]"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted)] tabular-nums">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 mitchy-tag bg-[var(--color-accent)] inline-block" />
                  Model:{" "}
                  <strong className="text-[var(--color-text)]">
                    {formatBytes(result.memory.weights_bytes)}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 mitchy-tag bg-[var(--color-muted)] inline-block" />
                  Chat Memory:{" "}
                  <strong className="text-[var(--color-text)]">{formatBytes(chatMemBytes)}</strong>
                </span>
                {result.memory.ram_allocated_bytes > 0 && (
                  <span className="text-[var(--verdict-slower-fg)] font-semibold">
                    Spills {formatBytes(result.memory.ram_allocated_bytes)} to RAM
                  </span>
                )}
              </div>
              <a
                href={`/models/${model.slug}`}
                className="min-h-[44px] inline-flex items-center text-[var(--color-text)] underline decoration-[var(--color-border)] hover:decoration-[var(--color-accent)] font-medium"
              >
                Model specs
              </a>
            </div>
          </div>

          {result.sub_badges.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {result.sub_badges.map((badge) => (
                <span
                  key={badge}
                  title={SUB_BADGE_INFO[badge].tip}
                  className="mitchy-tag px-2.5 py-1 bg-[var(--color-surface-elevated)] text-xs font-medium text-[var(--color-text)]"
                >
                  {SUB_BADGE_INFO[badge].label}
                </span>
              ))}
            </div>
          )}

          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-muted)]">
                <TerminalGlyph className="w-4 h-4 text-[var(--color-text)]" />
                <span>Ready-to-Run Command ({params.engine})</span>
              </div>
              <button
                type="button"
                onClick={copyCli}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-text)] active:bg-[var(--color-surface-elevated)] text-xs font-semibold transition-colors"
              >
                {copiedCli ? (
                  <>
                    <TickGlyph className="w-3.5 h-3.5 text-[var(--verdict-great-fg)]" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <CopyGlyph className="w-3.5 h-3.5 text-[var(--color-muted)]" />
                    <span>Copy Command</span>
                  </>
                )}
              </button>
            </div>
            <pre className="mitchy-code-block p-4 text-xs sm:text-sm overflow-x-auto max-w-full">
              <code>{result.cli_command}</code>
            </pre>
            {result.cli_notes.length > 0 && (
              <ul className="text-xs text-[var(--color-muted)] space-y-1 list-disc list-inside">
                {result.cli_notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 min-w-0 lg:border-l border-t lg:border-t-0 border-[var(--color-border)] pt-5 lg:pt-0 lg:pl-7 space-y-5">
          <div className="grid grid-cols-2 gap-4 tabular-nums">
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-[var(--color-muted)]">Estimated Speed</div>
              <div className={`text-xl sm:text-2xl font-bold ${speedCls}`}>{speedText}</div>
              <div className="text-xs font-mono text-[var(--color-muted)]">
                ~{shortSpeed.toFixed(1)} tok/s
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-[var(--color-muted)]">Memory Needed</div>
              <div className="text-xl sm:text-2xl font-bold">
                {formatBytes(result.memory.total_required_bytes)}
              </div>
              <div className="text-xs font-mono text-[var(--color-muted)]">
                {params.quant_label} · {utilPct}% cap
              </div>
            </div>
          </div>

          <div className="border-t border-[var(--color-border)] pt-5 space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--color-muted)]">Quality / Size</div>
              <div className="grid grid-cols-3 gap-1.5">
                {SIMPLE_QUALITY_PRESETS.map((preset) => {
                  const active = params.quant_label.toUpperCase() === preset.quant.toUpperCase();
                  return (
                    <button
                      key={preset.quant}
                      type="button"
                      title={`${preset.hint} (${preset.quant})`}
                      onClick={() => {
                        const variant = findMatchingVariant(model, preset.quant);
                        updateParams(
                          normalizeRuntimeParams({
                            ...params,
                            quant_label: preset.quant,
                            format: variant?.format ?? params.format,
                          }),
                        );
                      }}
                      className={`min-h-[44px] px-2.5 py-2 rounded-[var(--radius-control)] border text-xs font-semibold transition-colors ${
                        active
                          ? "border-[var(--color-text)] bg-[var(--color-surface-elevated)] text-[var(--color-text)]"
                          : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-muted)] hover:border-[var(--color-text)] hover:text-[var(--color-text)]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--color-muted)]">Chat Length</div>
              <div className="flex flex-wrap gap-1.5">
                {simpleChatLengths.map((preset) => {
                  const active = params.context_length === preset.tokens;
                  return (
                    <button
                      key={preset.tokens}
                      type="button"
                      onClick={() =>
                        updateParams(
                          normalizeRuntimeParams({
                            ...params,
                            context_length: preset.tokens,
                          }),
                        )
                      }
                      className={`flex-1 min-h-[44px] px-3 py-2 rounded-[var(--radius-control)] border text-xs font-semibold transition-colors ${
                        active
                          ? "border-[var(--color-text)] bg-[var(--color-surface-elevated)] text-[var(--color-text)]"
                          : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-muted)] hover:border-[var(--color-text)] hover:text-[var(--color-text)]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--color-muted)]">App to Run With</div>
              <div className="grid grid-cols-2 gap-1.5">
                {SIMPLE_APPS.map((app) => {
                  const active = params.engine === app.engine;
                  return (
                    <button
                      key={app.engine}
                      type="button"
                      onClick={() =>
                        updateParams(
                          normalizeRuntimeParams({
                            ...params,
                            engine: app.engine,
                          }),
                        )
                      }
                      className={`min-h-[44px] px-3 py-2 rounded-[var(--radius-control)] border text-xs font-semibold transition-colors ${
                        active
                          ? "border-[var(--color-text)] bg-[var(--color-surface-elevated)] text-[var(--color-text)]"
                          : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-muted)] hover:border-[var(--color-text)] hover:text-[var(--color-text)]"
                      }`}
                    >
                      {app.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {result.remediations.length > 0 && (
            <div className="border-t border-[var(--color-border)] pt-4 space-y-2.5">
              <div className="text-xs font-semibold text-[var(--color-muted)]">
                One-Click Ways to Fit or Speed Up
              </div>
              <div className="flex flex-col gap-2">
                {result.remediations.map((rem) => (
                  <button
                    key={rem.id}
                    type="button"
                    onClick={() => updateParams(applyRemediationPatch(params, rem.patch))}
                    title={rem.description}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] hover:border-[var(--color-accent)] text-left text-xs transition-colors"
                  >
                    <span className="font-semibold text-[var(--color-text)]">{rem.title}</span>{" "}
                    <span className="text-[var(--color-muted)] tabular-nums">
                      ({verdictMeta(rem.resulting_verdict).label}, ~
                      {rem.resulting_tok_per_sec.toFixed(1)} tok/s)
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mitchy-accordion">
        <details>
          <summary className="text-sm text-[var(--color-muted)] hover:text-[var(--color-text)]">
            Advanced / Pro Settings (Exact Quantization, Context, KV Cache &amp; Technical Stats)
          </summary>
          <div className="pb-5 pt-3 space-y-5 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-[var(--radius-control)] bg-[var(--color-surface-elevated)] p-3.5 tabular-nums">
              <div>
                <div className="text-[var(--color-muted)]">Short Context</div>
                <div className="font-semibold text-sm font-mono">
                  {result.throughput.decode_short_ctx.tok_per_sec.toFixed(1)} tok/s
                </div>
                <div className="text-[11px] text-[var(--color-muted)]">
                  {result.throughput.decode_short_ctx.low_tok_per_sec.toFixed(1)} to{" "}
                  {result.throughput.decode_short_ctx.high_tok_per_sec.toFixed(1)} (±
                  {result.throughput.confidence_pct}%)
                </div>
              </div>
              <div>
                <div className="text-[var(--color-muted)]">
                  Full {params.context_length.toLocaleString()}t
                </div>
                <div className="font-semibold text-sm font-mono">
                  {result.throughput.decode_full_ctx.tok_per_sec.toFixed(1)} tok/s
                </div>
                <div className="text-[11px] text-[var(--color-muted)]">
                  TTFT 2K: {(result.throughput.ttft_2k_ms / 1000).toFixed(2)}s
                </div>
              </div>
              <div>
                <div className="text-[var(--color-muted)]">GPU Layers</div>
                <div className="font-semibold text-sm font-mono">
                  {result.offload.gpu_layers} / {result.offload.total_layers}
                </div>
                <div className="text-[11px] text-[var(--color-muted)]">
                  {result.offload.strategy}
                </div>
              </div>
              <div>
                <div className="text-[var(--color-muted)]">Bitrate &amp; KV</div>
                <div className="font-semibold text-sm font-mono">
                  {result.memory.effective_bpw.toFixed(2)} bpw
                </div>
                <div className="text-[11px] text-[var(--color-muted)]">
                  KV {formatBytes(result.memory.kv_cache_bytes)} · Overhead{" "}
                  {formatBytes(result.memory.compute_overhead_bytes)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <label className="block space-y-1.5">
                <span className="text-[var(--color-muted)] font-medium">
                  Quantization ({result.memory.weights_exact ? "exact file" : "estimated"})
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
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                >
                  {quantOptions.map((q) => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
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
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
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

              <label className="block space-y-1.5">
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
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                >
                  {ENGINES.map((eng) => (
                    <option key={eng} value={eng}>
                      {eng}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-[var(--color-muted)] font-medium">KV Cache K Quant</span>
                <select
                  value={params.kv_quant_k}
                  onChange={(e) =>
                    updateParams(
                      normalizeRuntimeParams({ ...params, kv_quant_k: e.target.value as KvQuant }),
                    )
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                >
                  {KV_QUANTS.map((k) => (
                    <option key={k} value={k}>
                      {k.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-[var(--color-muted)] font-medium">KV Cache V Quant</span>
                <select
                  value={params.kv_quant_v}
                  onChange={(e) =>
                    updateParams(
                      normalizeRuntimeParams({ ...params, kv_quant_v: e.target.value as KvQuant }),
                    )
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                >
                  {KV_QUANTS.map((v) => (
                    <option key={v} value={v}>
                      {v.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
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
                  className="w-full min-h-[44px] px-3 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="flex items-center gap-2.5 min-h-[44px]">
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

              <label className="flex items-center gap-2.5 min-h-[44px]">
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

              <label className="flex items-center gap-2.5 min-h-[44px]">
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

              <label className="flex items-center gap-2.5 min-h-[44px]">
                <input
                  type="checkbox"
                  checked={params.macos_sysctl_override}
                  onChange={(e) =>
                    updateParams(
                      normalizeRuntimeParams({
                        ...params,
                        macos_sysctl_override: e.target.checked,
                      }),
                    )
                  }
                />
                <span>macOS sysctl iogpu.wired_limit_mb override (~90% unified pool)</span>
              </label>
            </div>
          </div>
        </details>
      </div>
    </section>
  );
}
