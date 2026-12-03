import { evaluateCompatibility } from "@mitchy/engine";
import type {
  CatalogModelEntry,
  EvaluationResult,
  HardwareProfile,
  RuntimeParams,
  VerdictCode,
} from "@mitchy/schema";
import { useMemo, useState } from "react";
import { cssVars, formatBytes, speedTierClass, verdictMeta } from "../lib/format";

interface ModelExplorerProps {
  models: CatalogModelEntry[];
  profile: HardwareProfile;
  params: RuntimeParams;
  selectedModelSlug: string;
  onSelectModel: (modelSlug: string) => void;
}

type SortKey = "recommended" | "speed" | "params" | "downloads";

export default function ModelExplorer({
  models,
  profile,
  params,
  selectedModelSlug,
  onSelectModel,
}: ModelExplorerProps) {
  const [query, setQuery] = useState("");
  const [verdictFilter, setVerdictFilter] = useState<"ALL" | VerdictCode>("ALL");
  const [archFilter, setArchFilter] = useState<"ALL" | "dense" | "moe">("ALL");
  const [sortBy, setSortBy] = useState<SortKey>("recommended");
  const [useBestQuant, setUseBestQuant] = useState(true);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: Array<{
      model: CatalogModelEntry;
      quant: string;
      evalResult: EvaluationResult;
    }> = [];

    for (const model of models) {
      if (archFilter !== "ALL" && model.architecture_type !== archFilter) continue;
      if (
        q &&
        !model.name.toLowerCase().includes(q) &&
        !model.family.toLowerCase().includes(q) &&
        !model.organization.toLowerCase().includes(q)
      ) {
        continue;
      }

      const recVariant = model.variants.find((v) => v.is_recommended) ?? model.variants[0];
      const quant = useBestQuant
        ? (recVariant?.quant_label ?? params.quant_label)
        : params.quant_label;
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

      if (verdictFilter !== "ALL" && evalResult.verdict !== verdictFilter) continue;
      list.push({ model, quant, evalResult });
    }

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
  }, [models, profile, params, query, verdictFilter, archFilter, sortBy, useBestQuant]);

  const tableLabelStyle = cssVars({
    "--label-2": "'Arch / Params'",
    "--label-3": "'Quant & Footprint'",
    "--label-4": "'Verdict'",
    "--label-5": "'Speed'",
    "--label-6": "'Inspect'",
  });

  return (
    <section aria-labelledby="model-explorer-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="model-explorer-heading" className="text-lg font-semibold">
            Model Compatibility Explorer ({rows.length} of {models.length})
          </h2>
          <p className="text-xs text-[var(--color-muted)]">
            Evaluated live against <strong>{profile.label}</strong> at{" "}
            {params.context_length.toLocaleString()} context tokens.
          </p>
        </div>

        <label className="flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={useBestQuant}
            onChange={(e) => setUseBestQuant(e.target.checked)}
          />
          <span>Use each model&apos;s recommended quant (instead of {params.quant_label})</span>
        </label>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search DeepSeek, Qwen, Llama, Gemma, Mistral..."
          aria-label="Filter models"
          className="flex-1 min-w-52 px-3 py-1.5 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
        />
        <select
          aria-label="Filter by compatibility verdict"
          value={verdictFilter}
          onChange={(e) => setVerdictFilter(e.target.value as "ALL" | VerdictCode)}
          className="px-3 py-1.5 text-xs rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
        >
          <option value="ALL">All Verdicts</option>
          <option value="FULL_GPU_OPTIMAL">Full GPU Optimal Only</option>
          <option value="HYBRID_USABLE">Hybrid CPU+GPU</option>
          <option value="INCOMPATIBLE_OOM">Incompatible / OOM</option>
        </select>
        <select
          aria-label="Filter by architecture"
          value={archFilter}
          onChange={(e) => setArchFilter(e.target.value as "ALL" | "dense" | "moe")}
          className="px-3 py-1.5 text-xs rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
        >
          <option value="ALL">Dense + MoE</option>
          <option value="dense">Dense Only</option>
          <option value="moe">MoE Only</option>
        </select>
        <select
          aria-label="Sort models"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortKey)}
          className="px-3 py-1.5 text-xs rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
        >
          <option value="recommended">Sort: Best Fit + Popularity</option>
          <option value="speed">Sort: Fastest Tok/s</option>
          <option value="params">Sort: Parameter Count</option>
          <option value="downloads">Sort: HF Downloads</option>
        </select>
      </div>

      {/* Accessible Responsive Container-Queried Table */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable table region requires keyboard focus per responsive-table guidance */}
      <section className="table-wrapper" tabIndex={0} aria-labelledby="model-explorer-heading">
        <table className="responsive-table" style={tableLabelStyle}>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Arch / Params</th>
              <th scope="col">Quant & Footprint</th>
              <th scope="col">Verdict</th>
              <th scope="col">Speed (tok/s)</th>
              <th scope="col">Inspect</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ model, quant, evalResult }) => {
              const vMeta = verdictMeta(evalResult.verdict);
              const selected = model.slug === selectedModelSlug;
              const comboHref = profile.slug
                ? `/can-${profile.slug}-run-${model.slug}`
                : `/models/${model.slug}`;
              return (
                <tr
                  key={model.id}
                  className={
                    selected
                      ? "bg-[var(--color-accent)]/10"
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
                    <div className="text-[11px] font-normal text-[var(--color-muted)]">
                      {model.organization}
                    </div>
                  </th>
                  <td className="tabular-nums">
                    <span>{model.total_params_b}B</span>
                    {model.architecture_type === "moe" && (
                      <span className="text-[var(--color-muted)]">
                        {" "}
                        ({model.active_params_b}B active · MoE)
                      </span>
                    )}
                    {model.attention_type === "mla" && (
                      <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-400">
                        MLA
                      </span>
                    )}
                    {model.attention_type === "hybrid_ssm" && (
                      <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400">
                        SSM
                      </span>
                    )}
                  </td>
                  <td className="tabular-nums">
                    <code>{quant}</code> · {formatBytes(evalResult.memory.total_required_bytes)}
                  </td>
                  <td>
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-semibold ${vMeta.badgeClass}`}
                    >
                      {vMeta.label}
                    </span>
                  </td>
                  <td className="tabular-nums">
                    <span className={`font-semibold ${speedTierClass(evalResult.speed_tier)}`}>
                      {evalResult.throughput.decode_short_ctx.tok_per_sec.toFixed(1)} tok/s
                    </span>{" "}
                    <span className="text-[11px] text-[var(--color-muted)]">
                      ({evalResult.speed_tier})
                    </span>
                  </td>
                  <td>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectModel(model.slug)}
                        className="px-2 py-1 text-xs rounded border border-[var(--color-border)] hover:border-[var(--color-accent)] cursor-pointer"
                      >
                        {selected ? "Active" : "Tune"}
                      </button>
                      <a
                        href={comboHref}
                        className="text-xs text-[var(--color-accent)] hover:underline"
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
    </section>
  );
}
