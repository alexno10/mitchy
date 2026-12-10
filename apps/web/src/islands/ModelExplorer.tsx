import { evaluateCompatibility } from "@mitchy/engine";
import type {
  CatalogModelEntry,
  EvaluationResult,
  HardwareProfile,
  RuntimeParams,
} from "@mitchy/schema";
import { useMemo, useState } from "react";
import {
  CheckCircleIcon,
  CheckIcon,
  GaugeIcon,
  SearchIcon,
  XCircleIcon,
} from "../components/Icons";
import {
  cssVars,
  formatBytes,
  friendlySpeedLabel,
  modelCategoryInfo,
  speedTierClass,
  verdictMeta,
} from "../lib/format";

interface ModelExplorerProps {
  models: CatalogModelEntry[];
  profile: HardwareProfile;
  params: RuntimeParams;
  selectedModelSlug: string;
  onSelectModel: (modelSlug: string) => void;
}

type IntentFilter = "RUNNABLE" | "GREAT" | "CODING" | "SMALL" | "ALL";
type SortKey = "recommended" | "speed" | "downloads" | "params";
type ViewMode = "cards" | "table";

function SmallVerdictIcon({ verdict }: { verdict: EvaluationResult["verdict"] }) {
  if (verdict === "FULL_GPU_OPTIMAL") {
    return <CheckCircleIcon className="w-3.5 h-3.5 shrink-0" />;
  }
  if (verdict === "HYBRID_USABLE") {
    return <GaugeIcon className="w-3.5 h-3.5 shrink-0" />;
  }
  return <XCircleIcon className="w-3.5 h-3.5 shrink-0" />;
}

export default function ModelExplorer({
  models,
  profile,
  params,
  selectedModelSlug,
  onSelectModel,
}: ModelExplorerProps) {
  const [query, setQuery] = useState("");
  const [intentFilter, setIntentFilter] = useState<IntentFilter>("RUNNABLE");
  const [sortBy, setSortBy] = useState<SortKey>("recommended");
  const [viewMode, setViewMode] = useState<ViewMode>("cards");

  const evaluatedAll = useMemo(() => {
    return models.map((model) => {
      const recVariant = model.variants.find((v) => v.is_recommended) ?? model.variants[0];
      const quant = recVariant?.quant_label ?? params.quant_label;
      const variantForQuant = model.variants.find(
        (v) => v.quant_label.toUpperCase() === quant.toUpperCase(),
      );
      const evalResult = evaluateCompatibility(
        profile,
        model,
        { ...params, quant_label: quant },
        variantForQuant,
        model.variants,
      );
      const catInfo = modelCategoryInfo(model);
      return { model, quant, evalResult, catInfo };
    });
  }, [models, profile, params]);

  const runnableCount = useMemo(
    () => evaluatedAll.filter((r) => r.evalResult.verdict !== "INCOMPATIBLE_OOM").length,
    [evaluatedAll],
  );
  const greatCount = useMemo(
    () => evaluatedAll.filter((r) => r.evalResult.verdict === "FULL_GPU_OPTIMAL").length,
    [evaluatedAll],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = evaluatedAll.filter(({ model, evalResult, catInfo }) => {
      if (
        q &&
        !model.name.toLowerCase().includes(q) &&
        !model.family.toLowerCase().includes(q) &&
        !model.organization.toLowerCase().includes(q) &&
        !catInfo.category.toLowerCase().includes(q)
      ) {
        return false;
      }

      if (intentFilter === "RUNNABLE" && evalResult.verdict === "INCOMPATIBLE_OOM") return false;
      if (intentFilter === "GREAT" && evalResult.verdict !== "FULL_GPU_OPTIMAL") return false;
      if (intentFilter === "CODING" && !catInfo.isCoding) return false;
      if (intentFilter === "SMALL" && model.total_params_b > 16) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "speed") {
        return (
          b.evalResult.throughput.decode_short_ctx.tok_per_sec -
          a.evalResult.throughput.decode_short_ctx.tok_per_sec
        );
      }
      if (sortBy === "params") return b.model.total_params_b - a.model.total_params_b;
      if (sortBy === "downloads") return b.model.hf_downloads_30d - a.model.hf_downloads_30d;
      const verdictWeight = { FULL_GPU_OPTIMAL: 0, HYBRID_USABLE: 1, INCOMPATIBLE_OOM: 2 };
      const vw = verdictWeight[a.evalResult.verdict] - verdictWeight[b.evalResult.verdict];
      if (vw !== 0) return vw;
      return a.model.popularity_rank - b.model.popularity_rank;
    });

    return list;
  }, [evaluatedAll, query, intentFilter, sortBy]);

  const tableLabelStyle = cssVars({
    "--label-2": "'Size'",
    "--label-3": "'Memory Needed'",
    "--label-4": "'Compatibility'",
    "--label-5": "'Speed'",
    "--label-6": "'Action'",
  });

  const filterPills: Array<{ id: IntentFilter; label: string }> = [
    { id: "RUNNABLE", label: `All That Run (${runnableCount})` },
    { id: "GREAT", label: `Runs Great (${greatCount})` },
    { id: "CODING", label: "Coding" },
    { id: "SMALL", label: "Small & Fast" },
    { id: "ALL", label: `Show All (${models.length})` },
  ];

  return (
    <section aria-labelledby="model-explorer-heading" className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-accent-soft)] text-[var(--color-accent)] text-xs font-bold">
              3
            </span>
            <h2 id="model-explorer-heading" className="text-lg sm:text-xl font-bold tracking-tight">
              Models for your {profile.label}
            </h2>
          </div>
          <p className="text-sm text-[var(--color-muted)]">
            Showing <strong className="text-[var(--color-text)]">{rows.length}</strong> of{" "}
            {models.length} latest open-weight models —{" "}
            <strong className="text-emerald-700 dark:text-emerald-400">
              {greatCount} run great
            </strong>{" "}
            on your hardware.
          </p>
        </div>

        {/* Clean Cards / Table Switcher */}
        <fieldset
          aria-label="Layout view"
          className="inline-flex self-start rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-1 text-xs font-semibold"
        >
          <button
            type="button"
            onClick={() => setViewMode("cards")}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              viewMode === "cards"
                ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            Cards
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              viewMode === "table"
                ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            Table
          </button>
        </fieldset>
      </div>

      {/* Search + Friendly Filter Pills + Sort */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <SearchIcon className="w-4 h-4 text-[var(--color-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Qwen 4, Gemma 4, DeepSeek, GPT-OSS, Llama, GLM..."
              aria-label="Filter models"
              className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
            />
          </div>

          <select
            aria-label="Sort models"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] cursor-pointer"
          >
            <option value="recommended">Sort: Best for My PC</option>
            <option value="speed">Sort: Fastest Replies</option>
            <option value="downloads">Sort: Most Popular</option>
            <option value="params">Sort: Largest Models</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-2">
          {filterPills.map((pill) => {
            const active = intentFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setIntentFilter(pill.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-full border text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? "border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] font-semibold"
                    : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-muted)] hover:text-[var(--color-text)] hover:border-[var(--color-accent)]"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty State */}
      {rows.length === 0 && (
        <div className="mitchy-card p-8 text-center space-y-3">
          <p className="text-base font-semibold">No models match this filter right now</p>
          <p className="text-sm text-[var(--color-muted)]">
            Try clearing your search or viewing all {models.length} models.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setIntentFilter("ALL");
            }}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--color-accent)] text-[var(--color-accent-contrast)] text-sm font-semibold cursor-pointer"
          >
            Show All Models
          </button>
        </div>
      )}

      {/* Default Consumer Card Grid */}
      {rows.length > 0 && viewMode === "cards" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rows.map(({ model, quant, evalResult, catInfo }) => {
            const vMeta = verdictMeta(evalResult.verdict);
            const selected = model.slug === selectedModelSlug;
            const comboHref = profile.slug
              ? `/can-${profile.slug}-run-${model.slug}`
              : `/models/${model.slug}`;
            const speed = evalResult.throughput.decode_short_ctx.tok_per_sec;
            const fillPct = Math.min(
              100,
              Math.round(evalResult.memory.vram_utilization_ratio * 100),
            );
            const barColor =
              evalResult.verdict === "FULL_GPU_OPTIMAL"
                ? "bg-emerald-500"
                : evalResult.verdict === "HYBRID_USABLE"
                  ? "bg-amber-500"
                  : "bg-rose-500";

            return (
              <article
                key={model.id}
                className={`mitchy-card p-5 flex flex-col justify-between gap-4 transition-colors ${
                  selected
                    ? "border-[var(--color-accent)] ring-1 ring-[var(--color-accent)]"
                    : "hover:border-[var(--color-accent)]"
                }`}
              >
                <div className="space-y-3">
                  {/* Top Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${vMeta.badgeClass}`}
                    >
                      <SmallVerdictIcon verdict={evalResult.verdict} />
                      <span>{vMeta.label}</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {catInfo.isNew && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--color-accent-soft)] text-[var(--color-accent)]">
                          2026
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--color-surface-elevated)] text-[var(--color-muted)]">
                        {catInfo.category}
                      </span>
                    </div>
                  </div>

                  {/* Title & Subtitle */}
                  <div>
                    <h3 className="text-base font-bold leading-snug">{model.name}</h3>
                    <p className="text-xs text-[var(--color-muted)] mt-0.5">
                      {model.organization} · {model.total_params_b}B
                      {model.architecture_type === "moe"
                        ? ` (${model.active_params_b}B active)`
                        : ""}
                    </p>
                  </div>

                  {/* Clean 2-Metric Row + Memory Fill */}
                  <div className="space-y-2 pt-1 tabular-nums">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className={`font-semibold ${speedTierClass(evalResult.speed_tier)}`}>
                        {friendlySpeedLabel(speed, evalResult.speed_tier)} · {speed.toFixed(1)}{" "}
                        tok/s
                      </span>
                      <span className="text-[var(--color-muted)]">
                        {formatBytes(evalResult.memory.total_required_bytes)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[var(--color-surface-elevated)] overflow-hidden">
                      <div
                        style={{ width: `${Math.max(4, fillPct)}%` }}
                        className={`h-full rounded-full ${barColor}`}
                      />
                    </div>
                  </div>
                </div>

                {/* Card Actions */}
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--color-border)]">
                  <button
                    type="button"
                    onClick={() => onSelectModel(model.slug)}
                    className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                      selected
                        ? "bg-[var(--color-accent-soft)] text-[var(--color-accent)]"
                        : "bg-[var(--color-accent)] text-[var(--color-accent-contrast)] hover:bg-[var(--color-accent-hover)]"
                    }`}
                  >
                    {selected ? (
                      <>
                        <CheckIcon className="w-3.5 h-3.5" />
                        <span>Selected</span>
                      </>
                    ) : (
                      <span>Check &amp; Run</span>
                    )}
                  </button>
                  <a
                    href={comboHref}
                    className="text-xs font-medium text-[var(--color-muted)] hover:text-[var(--color-accent)] transition-colors"
                  >
                    Details ({quant}) →
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Optional Accessible Responsive Container-Queried Table */}
      {rows.length > 0 && viewMode === "table" && (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable table region requires keyboard focus per responsive-table guidance
        <section className="table-wrapper" tabIndex={0} aria-labelledby="model-explorer-heading">
          <table className="responsive-table" style={tableLabelStyle}>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Size</th>
                <th scope="col">Memory Needed</th>
                <th scope="col">Compatibility</th>
                <th scope="col">Speed</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ model, quant, evalResult, catInfo }) => {
                const vMeta = verdictMeta(evalResult.verdict);
                const selected = model.slug === selectedModelSlug;
                const comboHref = profile.slug
                  ? `/can-${profile.slug}-run-${model.slug}`
                  : `/models/${model.slug}`;
                const speed = evalResult.throughput.decode_short_ctx.tok_per_sec;
                return (
                  <tr
                    key={model.id}
                    className={
                      selected
                        ? "bg-[var(--color-accent-soft)]"
                        : "hover:bg-[var(--color-surface-elevated)]/60"
                    }
                  >
                    <th scope="row">
                      <button
                        type="button"
                        onClick={() => onSelectModel(model.slug)}
                        className="text-left hover:text-[var(--color-accent)] font-semibold cursor-pointer"
                      >
                        {model.name}
                      </button>
                      <div className="text-xs font-normal text-[var(--color-muted)]">
                        {model.organization} · {catInfo.category}
                      </div>
                    </th>
                    <td className="tabular-nums">
                      <span>{model.total_params_b}B</span>
                      {model.architecture_type === "moe" && (
                        <span className="text-[var(--color-muted)] text-xs">
                          {" "}
                          ({model.active_params_b}B active)
                        </span>
                      )}
                    </td>
                    <td className="tabular-nums">
                      {formatBytes(evalResult.memory.total_required_bytes)}{" "}
                      <span className="text-xs text-[var(--color-muted)]">({quant})</span>
                    </td>
                    <td>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${vMeta.badgeClass}`}
                      >
                        <SmallVerdictIcon verdict={evalResult.verdict} />
                        <span>{vMeta.label}</span>
                      </span>
                    </td>
                    <td className="tabular-nums">
                      <span className={`font-semibold ${speedTierClass(evalResult.speed_tier)}`}>
                        {speed.toFixed(1)} tok/s
                      </span>{" "}
                      <span className="text-xs text-[var(--color-muted)]">
                        ({friendlySpeedLabel(speed, evalResult.speed_tier)})
                      </span>
                    </td>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => onSelectModel(model.slug)}
                          className="min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg border border-[var(--color-border)] hover:border-[var(--color-accent)] cursor-pointer"
                        >
                          {selected ? "Selected" : "Check"}
                        </button>
                        <a
                          href={comboHref}
                          className="text-xs font-medium text-[var(--color-accent)] hover:underline"
                        >
                          Page →
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </section>
  );
}
