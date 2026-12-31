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
    return <CheckGlyph className="w-4 h-4 status-text-great shrink-0" />;
  }
  if (verdict === "HYBRID_USABLE") {
    return <GaugeGlyph className="w-4 h-4 status-text-slower shrink-0" />;
  }
  return <CrossGlyph className="w-4 h-4 status-text-big shrink-0" />;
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
    "--label-3": "'Memory needed'",
    "--label-4": "'Compatibility'",
    "--label-5": "'Speed'",
    "--label-6": "'Action'",
  });

  const filterTabs: Array<{ id: IntentFilter; label: string }> = [
    { id: "RUNNABLE", label: `All that run (${runnableCount})` },
    { id: "GREAT", label: `Runs great (${greatCount})` },
    { id: "CODING", label: "Coding" },
    { id: "SMALL", label: "Small & fast" },
    { id: "ALL", label: `Show all (${models.length})` },
  ];

  return (
    <section aria-labelledby="model-explorer-heading" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 id="model-explorer-heading" className="type-heading">
            Models for your {profile.label}
          </h2>
          <p className="type-body text-[var(--color-muted)]">
            Showing <strong className="text-[var(--color-text)]">{rows.length}</strong> of{" "}
            {models.length} open models, with{" "}
            <strong className="status-text-great">{greatCount} running great</strong> on your
            hardware.
          </p>
        </div>

        <fieldset aria-label="Layout view" className="segmented-track self-start">
          <button
            type="button"
            aria-pressed={viewMode === "list"}
            onClick={() => setViewMode("list")}
            className="segmented-option min-h-[44px]"
          >
            Overview
          </button>
          <button
            type="button"
            aria-pressed={viewMode === "table"}
            onClick={() => setViewMode("table")}
            className="segmented-option min-h-[44px]"
          >
            Table
          </button>
        </fieldset>
      </div>

      <div className="space-y-4">
        <div role="tablist" aria-label="Filter models by fit or task" className="tab-strip">
          {filterTabs.map((tab) => {
            const active = intentFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setIntentFilter(tab.id)}
                className="tab-item"
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <SearchGlyph className="w-4 h-4 text-[var(--color-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Qwen 4, Gemma 4, DeepSeek, GPT-OSS, Llama, GLM..."
              aria-label="Filter models"
              className="w-full min-h-[44px] pl-10 pr-4 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
            />
          </div>

          <select
            aria-label="Sort models"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="min-h-[44px] px-3.5 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
          >
            <option value="recommended">Sort: Best for my PC</option>
            <option value="speed">Sort: Fastest replies</option>
            <option value="downloads">Sort: Most popular</option>
            <option value="params">Sort: Largest models</option>
          </select>
        </div>
      </div>

      {rows.length === 0 && (
        <div className="workbench-sheet p-8 text-center space-y-3">
          <p className="type-body font-semibold">No models match this filter right now</p>
          <p className="type-body text-[var(--color-muted)]">
            Try clearing your search or viewing all {models.length} models.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setIntentFilter("ALL");
            }}
            className="min-h-[44px] px-4 py-2 rounded-[var(--radius-control)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] type-sm font-semibold hover:bg-[var(--color-accent-hover)] transition-[background-color] duration-150"
          >
            Show all models
          </button>
        </div>
      )}

      {rows.length > 0 && viewMode === "list" && (
        <div className="space-y-8">
          {spotlightRows.length > 0 && (
            <div className="workbench-sheet overflow-hidden">
              <div className="px-5 py-3 bg-[var(--color-surface-subtle)]/55 border-b border-[var(--color-border)] type-sm font-semibold text-[var(--color-muted)]">
                Top picks for {profile.label}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--color-border)]">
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
                      className={`p-6 flex flex-col justify-between gap-5 ${
                        selected ? "bg-[var(--color-accent-tint)]/35" : ""
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-3 type-sm">
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold ${vMeta.textClass}`}
                          >
                            <SmallVerdictIcon verdict={evalResult.verdict} />
                            <span>{vMeta.label}</span>
                          </span>
                          <span className="text-[var(--color-muted)]">{catInfo.category}</span>
                        </div>

                        <div>
                          <h3 className="type-heading">{model.name}</h3>
                          <p className="type-sm text-[var(--color-muted)] mt-1">
                            {model.organization} · {model.total_params_b}B
                            {model.architecture_type === "moe"
                              ? ` (${model.active_params_b}B active)`
                              : ""}
                          </p>
                        </div>

                        <div className="space-y-2 tabular-nums">
                          <div className="flex items-baseline justify-between gap-2 type-sm">
                            <span
                              className={`font-semibold ${speedTierClass(evalResult.speed_tier)}`}
                            >
                              {friendlySpeedLabel(speed, evalResult.speed_tier)} ·{" "}
                              {speed.toFixed(1)} tok/s
                            </span>
                            <span className="text-[var(--color-muted)]">
                              {formatBytes(evalResult.memory.total_required_bytes)}
                            </span>
                          </div>
                          <div className="meter-track h-2 w-full">
                            <div
                              style={{ width: `${Math.max(4, fillPct)}%` }}
                              className={`h-full ${vMeta.barClass}`}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 pt-3 border-t border-[var(--color-border)]">
                        <button
                          type="button"
                          onClick={() => onSelectModel(model.slug)}
                          className={`inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-[var(--radius-control)] type-sm font-semibold transition-[background-color,color,border-color] duration-150 ${
                            selected
                              ? "border border-[var(--color-accent)] bg-[var(--color-accent-tint)] text-[var(--color-text)]"
                              : "bg-[var(--color-accent)] text-[var(--color-accent-contrast)] hover:bg-[var(--color-accent-hover)]"
                          }`}
                        >
                          {selected ? (
                            <>
                              <TickGlyph className="w-4 h-4" />
                              <span>Selected</span>
                            </>
                          ) : (
                            <span>Check &amp; run</span>
                          )}
                        </button>
                        <a
                          href={comboHref}
                          className="min-h-[44px] inline-flex items-center type-sm font-medium text-[var(--color-muted)] hover:text-[var(--color-text)] underline decoration-[var(--color-border)]"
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
            <div className="space-y-3">
              {spotlightRows.length > 0 && (
                <div className="type-sm font-semibold text-[var(--color-muted)]">
                  All compatible models ({listRows.length})
                </div>
              )}
              <ul className="workbench-sheet divide-y divide-[var(--color-border)]">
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
                      className={`px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-[background-color] duration-150 ${
                        selected
                          ? "bg-[var(--color-accent-tint)]/35"
                          : "hover:bg-[var(--color-surface-subtle)]/50"
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <span className="type-body font-semibold">{model.name}</span>
                          <span
                            className={`inline-flex items-center gap-1 type-sm font-semibold ${vMeta.textClass}`}
                          >
                            <SmallVerdictIcon verdict={evalResult.verdict} />
                            <span>{vMeta.label}</span>
                          </span>
                          <span className="type-sm text-[var(--color-muted)]">
                            {catInfo.category}
                          </span>
                        </div>
                        <div className="type-sm text-[var(--color-muted)] tabular-nums">
                          {model.organization} · {model.total_params_b}B
                          {model.architecture_type === "moe"
                            ? ` (${model.active_params_b}B active)`
                            : ""}{" "}
                          · {formatBytes(evalResult.memory.total_required_bytes)} ({quant})
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between md:justify-end gap-4 shrink-0 tabular-nums">
                        <div className="text-left md:text-right">
                          <div
                            className={`type-sm font-semibold ${speedTierClass(evalResult.speed_tier)}`}
                          >
                            {friendlySpeedLabel(speed, evalResult.speed_tier)}
                          </div>
                          <div className="type-sm text-[var(--color-muted)]">
                            {speed.toFixed(1)} tok/s
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onSelectModel(model.slug)}
                            className={`min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border type-sm font-semibold transition-[border-color,background-color] duration-150 ${
                              selected
                                ? "border-[var(--color-accent)] bg-[var(--color-accent-tint)] text-[var(--color-text)]"
                                : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-accent)]"
                            }`}
                          >
                            {selected ? "Selected" : "Check"}
                          </button>
                          <a
                            href={comboHref}
                            className="min-h-[44px] inline-flex items-center type-sm font-medium text-[var(--color-muted)] hover:text-[var(--color-text)] underline decoration-[var(--color-border)]"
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
                <th scope="col">Memory needed</th>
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
                        ? "bg-[var(--color-accent-tint)]/35"
                        : "hover:bg-[var(--color-surface-subtle)]/50"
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
                      <div className="type-sm font-normal text-[var(--color-muted)]">
                        {model.organization} · {catInfo.category}
                      </div>
                    </th>
                    <td className="tabular-nums">
                      <span>{model.total_params_b}B</span>
                      {model.architecture_type === "moe" && (
                        <span className="text-[var(--color-muted)] type-sm">
                          {" "}
                          ({model.active_params_b}B active)
                        </span>
                      )}
                    </td>
                    <td className="tabular-nums">
                      {formatBytes(evalResult.memory.total_required_bytes)}{" "}
                      <span className="type-sm text-[var(--color-muted)]">({quant})</span>
                    </td>
                    <td>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[4px] type-sm font-semibold ${vMeta.tableCellClass}`}
                      >
                        <span>{vMeta.label}</span>
                      </span>
                    </td>
                    <td className="tabular-nums">
                      <span className={`font-semibold ${speedTierClass(evalResult.speed_tier)}`}>
                        {speed.toFixed(1)} tok/s
                      </span>{" "}
                      <span className="type-sm text-[var(--color-muted)]">
                        ({friendlySpeedLabel(speed, evalResult.speed_tier)})
                      </span>
                    </td>
                    <td>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onSelectModel(model.slug)}
                          className="min-h-[44px] px-3.5 py-2 type-sm font-semibold rounded-[var(--radius-control)] border border-[var(--color-border)] hover:border-[var(--color-accent)]"
                        >
                          {selected ? "Selected" : "Check"}
                        </button>
                        <a
                          href={comboHref}
                          className="min-h-[44px] inline-flex items-center type-sm font-medium text-[var(--color-text)] underline decoration-[var(--color-border)]"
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
