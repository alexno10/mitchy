import { evaluateCompatibility } from "@mitchy/engine";
import type {
  CatalogModelEntry,
  EvaluationResult,
  HardwareProfile,
  RuntimeParams,
} from "@mitchy/schema";
import { useMemo, useState } from "react";
import { CheckGlyph, CrossGlyph, GaugeGlyph, SearchGlyph, TickGlyph } from "../components/Icons";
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
type ViewMode = "list" | "table";

function SmallVerdictIcon({ verdict }: { verdict: EvaluationResult["verdict"] }) {
  if (verdict === "FULL_GPU_OPTIMAL") {
    return <CheckGlyph className="w-3.5 h-3.5 shrink-0" />;
  }
  if (verdict === "HYBRID_USABLE") {
    return <GaugeGlyph className="w-3.5 h-3.5 shrink-0" />;
  }
  return <CrossGlyph className="w-3.5 h-3.5 shrink-0" />;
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
  const [viewMode, setViewMode] = useState<ViewMode>("list");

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

  const showSpotlight =
    viewMode === "list" &&
    query.trim() === "" &&
    sortBy === "recommended" &&
    (intentFilter === "RUNNABLE" || intentFilter === "GREAT") &&
    rows.length >= 4;

  const spotlightRows = showSpotlight ? rows.slice(0, 2) : [];
  const listRows = showSpotlight ? rows.slice(2) : rows;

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
          <h2 id="model-explorer-heading" className="text-xl sm:text-2xl font-bold tracking-tight">
            Models for your {profile.label}
          </h2>
          <p className="text-sm text-[var(--color-muted)]">
            Showing <strong className="text-[var(--color-text)]">{rows.length}</strong> of{" "}
            {models.length} open-weight models, with{" "}
            <strong className="text-[var(--verdict-great-fg)]">{greatCount} running great</strong>{" "}
            on your hardware.
          </p>
        </div>

        <fieldset
          aria-label="Layout view"
          className="inline-flex self-start rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-1 text-xs font-semibold gap-1"
        >
          <button
            type="button"
            onClick={() => setViewMode("list")}
            className={`min-h-[44px] px-3.5 py-2 rounded-[6px] transition-colors ${
              viewMode === "list"
                ? "bg-[var(--color-surface)] text-[var(--color-text)] border border-[var(--color-border)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)] border border-transparent"
            }`}
          >
            Overview
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`min-h-[44px] px-3.5 py-2 rounded-[6px] transition-colors ${
              viewMode === "table"
                ? "bg-[var(--color-surface)] text-[var(--color-text)] border border-[var(--color-border)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)] border border-transparent"
            }`}
          >
            Table
          </button>
        </fieldset>
      </div>

      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <SearchGlyph className="w-4 h-4 text-[var(--color-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Qwen 4, Gemma 4, DeepSeek, GPT-OSS, Llama, GLM..."
              aria-label="Filter models"
              className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
            />
          </div>

          <select
            aria-label="Sort models"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="min-h-[44px] px-3.5 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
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
                className={`min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border text-xs sm:text-sm transition-colors ${
                  active
                    ? "border-[var(--color-text)] bg-[var(--color-text)] text-[var(--color-bg)] font-semibold"
                    : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-muted)] hover:text-[var(--color-text)] hover:border-[var(--color-text)] font-medium"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {rows.length === 0 && (
        <div className="mitchy-panel p-8 text-center space-y-3">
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
            className="min-h-[44px] px-4 py-2 rounded-[var(--radius-control)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] text-sm font-semibold hover:bg-[var(--color-accent-hover)] transition-colors"
          >
            Show All Models
          </button>
        </div>
      )}

      {rows.length > 0 && viewMode === "list" && (
        <div className="space-y-6">
          {spotlightRows.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[var(--color-muted)]">
                Top Picks for {profile.label}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {spotlightRows.map(({ model, quant, evalResult, catInfo }) => {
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

                  return (
                    <article
                      key={model.id}
                      className={`mitchy-panel p-5 flex flex-col justify-between gap-4 transition-colors ${
                        selected
                          ? "border-[var(--color-accent)]"
                          : "hover:border-[var(--color-text)]"
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`mitchy-tag inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-bold ${vMeta.badgeClass}`}
                          >
                            <SmallVerdictIcon verdict={evalResult.verdict} />
                            <span>{vMeta.label}</span>
                          </span>
                          <span className="text-xs text-[var(--color-muted)] font-medium">
                            {catInfo.category}
                          </span>
                        </div>

                        <div>
                          <h3 className="text-lg font-bold leading-snug">{model.name}</h3>
                          <p className="text-xs text-[var(--color-muted)] mt-0.5">
                            {model.organization} · {model.total_params_b}B
                            {model.architecture_type === "moe"
                              ? ` (${model.active_params_b}B active)`
                              : ""}
                          </p>
                        </div>

                        <div className="space-y-2 tabular-nums">
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span
                              className={`font-semibold ${speedTierClass(evalResult.speed_tier)}`}
                            >
                              {friendlySpeedLabel(speed, evalResult.speed_tier)} ·{" "}
                              <span className="font-mono">{speed.toFixed(1)} tok/s</span>
                            </span>
                            <span className="font-mono text-[var(--color-muted)]">
                              {formatBytes(evalResult.memory.total_required_bytes)}
                            </span>
                          </div>
                          <div className="mitchy-gauge-track h-2 w-full">
                            <div
                              style={{ width: `${Math.max(4, fillPct)}%` }}
                              className={`h-full ${vMeta.barClass}`}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--color-border)]">
                        <button
                          type="button"
                          onClick={() => onSelectModel(model.slug)}
                          className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-[var(--radius-control)] text-xs font-semibold transition-colors ${
                            selected
                              ? "border border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-text)]"
                              : "bg-[var(--color-accent)] text-[var(--color-accent-contrast)] hover:bg-[var(--color-accent-hover)]"
                          }`}
                        >
                          {selected ? (
                            <>
                              <TickGlyph className="w-3.5 h-3.5" />
                              <span>Selected</span>
                            </>
                          ) : (
                            <span>Check &amp; Run</span>
                          )}
                        </button>
                        <a
                          href={comboHref}
                          className="min-h-[44px] inline-flex items-center text-xs font-medium text-[var(--color-muted)] hover:text-[var(--color-text)] underline decoration-[var(--color-border)]"
                        >
                          Details ({quant})
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {listRows.length > 0 && (
            <div className="space-y-2.5">
              {spotlightRows.length > 0 && (
                <div className="text-xs font-semibold text-[var(--color-muted)]">
                  More Compatible Models ({listRows.length})
                </div>
              )}
              <ul className="mitchy-panel divide-y divide-[var(--color-border)]">
                {listRows.map(({ model, quant, evalResult, catInfo }) => {
                  const vMeta = verdictMeta(evalResult.verdict);
                  const selected = model.slug === selectedModelSlug;
                  const comboHref = profile.slug
                    ? `/can-${profile.slug}-run-${model.slug}`
                    : `/models/${model.slug}`;
                  const speed = evalResult.throughput.decode_short_ctx.tok_per_sec;

                  return (
                    <li
                      key={model.id}
                      className={`p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
                        selected
                          ? "bg-[var(--color-surface-elevated)]"
                          : "hover:bg-[var(--color-surface-elevated)]/50"
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm sm:text-base">{model.name}</span>
                          <span
                            className={`mitchy-tag inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold ${vMeta.badgeClass}`}
                          >
                            <SmallVerdictIcon verdict={evalResult.verdict} />
                            <span>{vMeta.label}</span>
                          </span>
                          <span className="text-xs text-[var(--color-muted)]">
                            {catInfo.category}
                          </span>
                        </div>
                        <div className="text-xs text-[var(--color-muted)] tabular-nums">
                          {model.organization} · {model.total_params_b}B
                          {model.architecture_type === "moe"
                            ? ` (${model.active_params_b}B active)`
                            : ""}{" "}
                          ·{" "}
                          <span className="font-mono">
                            {formatBytes(evalResult.memory.total_required_bytes)}
                          </span>{" "}
                          ({quant})
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between md:justify-end gap-3 shrink-0 tabular-nums">
                        <div className="text-left md:text-right">
                          <div
                            className={`text-xs font-semibold ${speedTierClass(evalResult.speed_tier)}`}
                          >
                            {friendlySpeedLabel(speed, evalResult.speed_tier)}
                          </div>
                          <div className="text-xs font-mono text-[var(--color-muted)]">
                            {speed.toFixed(1)} tok/s
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectModel(model.slug)}
                            className={`min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border text-xs font-semibold transition-colors ${
                              selected
                                ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-text)]"
                                : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-text)]"
                            }`}
                          >
                            {selected ? "Selected" : "Check"}
                          </button>
                          <a
                            href={comboHref}
                            className="min-h-[44px] px-2.5 inline-flex items-center text-xs font-medium text-[var(--color-muted)] hover:text-[var(--color-text)] underline decoration-[var(--color-border)]"
                          >
                            Report
                          </a>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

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
                        ? "bg-[var(--color-surface-elevated)]"
                        : "hover:bg-[var(--color-surface-elevated)]/50"
                    }
                  >
                    <th scope="row">
                      <button
                        type="button"
                        onClick={() => onSelectModel(model.slug)}
                        className="text-left min-h-[44px] hover:text-[var(--color-accent)] font-semibold"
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
                    <td className="tabular-nums font-mono text-xs sm:text-sm">
                      {formatBytes(evalResult.memory.total_required_bytes)}{" "}
                      <span className="text-xs text-[var(--color-muted)]">({quant})</span>
                    </td>
                    <td>
                      <span
                        className={`mitchy-tag inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold ${vMeta.badgeClass}`}
                      >
                        <SmallVerdictIcon verdict={evalResult.verdict} />
                        <span>{vMeta.label}</span>
                      </span>
                    </td>
                    <td className="tabular-nums">
                      <span
                        className={`font-semibold font-mono ${speedTierClass(evalResult.speed_tier)}`}
                      >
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
                          className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-[var(--radius-control)] border border-[var(--color-border)] hover:border-[var(--color-text)]"
                        >
                          {selected ? "Selected" : "Check"}
                        </button>
                        <a
                          href={comboHref}
                          className="min-h-[44px] inline-flex items-center text-xs font-medium text-[var(--color-text)] underline decoration-[var(--color-border)]"
                        >
                          Report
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
