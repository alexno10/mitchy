import { evaluateCompatibility, normalizeRuntimeParams } from "@mitchy/engine";
import type {
  CatalogBootstrap,
  CatalogModelEntry,
  EvaluationResult,
  HardwareProfile,
  RuntimeParams,
} from "@mitchy/schema";
import { formatBytes, getModelQuantOptions, speedTierClass, verdictMeta } from "./format";
import { profileFromGpu, profileFromUnified } from "./rig-store";

export interface SeoQuantRow {
  quantLabel: string;
  formatLabel: string;
  effectiveBpw: number;
  weightsExact: boolean;
  totalRequiredBytes: number;
  verdictLabel: string;
  verdictBadgeClass: string;
  tokPerSecShort: number;
  tokPerSecFull: number;
  speedTier: string;
  speedClass: string;
}

export interface SeoUpgradeLink {
  slug: string;
  label: string;
  vramLabel: string;
  verdictLabel: string;
  tokPerSec: number;
}

export interface SeoFaqItem {
  question: string;
  answer: string;
}

export interface SeoPageData {
  hwSlug: string;
  hwLabel: string;
  hwType: "gpu" | "unified";
  hwSpecs: string;
  profile: HardwareProfile;
  model: CatalogModelEntry;
  defaultParams: RuntimeParams;
  result: EvaluationResult;
  quantRows: SeoQuantRow[];
  upgradeLinks: SeoUpgradeLink[];
  faqItems: SeoFaqItem[];
  faqJsonLd: Record<string, unknown>;
  appJsonLd: Record<string, unknown>;
  canonicalPath: string;
  title: string;
  description: string;
}

export function buildSeoPageData(
  catalog: CatalogBootstrap,
  hwSlug: string,
  modelSlug: string,
): SeoPageData | null {
  const gpu = catalog.gpus.find((g) => g.slug === hwSlug);
  const unified = catalog.unified_systems.find((u) => u.slug === hwSlug);
  const model = catalog.models.find((m) => m.slug === modelSlug);

  if ((!gpu && !unified) || !model) {
    return null;
  }

  const hwType: "gpu" | "unified" = gpu ? "gpu" : "unified";
  const hwLabel = gpu ? gpu.name : `${unified!.chip_name} (${unified!.tier_label})`;
  const hwSpecs = gpu
    ? `${gpu.vram_gb} GiB VRAM · ${gpu.memory_bandwidth_gbps} GB/s · ${gpu.fp16_tflops} FP16 TFLOPS · ${gpu.primary_backend.toUpperCase()} (assumed 64 GiB System RAM for hybrid spillover)`
    : `${unified!.total_memory_gb} GiB Unified Memory · ${unified!.memory_bandwidth_gbps} GB/s · ${unified!.gpu_cores} GPU cores`;

  const profile = gpu
    ? profileFromGpu(gpu, { ramGb: 64, cpu: catalog.cpus[0] })
    : profileFromUnified(unified!);

  const recVariant = model.variants.find((v) => v.is_recommended) ?? model.variants[0];
  const defaultParams = normalizeRuntimeParams({
    quant_label: recVariant?.quant_label ?? "Q4_K_M",
    format: recVariant?.format,
    context_length: Math.min(8192, model.max_context_length),
    engine: unified?.vendor === "apple" ? "mlx" : "llama.cpp",
  });

  const result = evaluateCompatibility(profile, model, defaultParams, recVariant, model.variants);

  const quantCandidates = getModelQuantOptions(model).slice(0, 7);
  const quantRows: SeoQuantRow[] = quantCandidates.map((q) => {
    const matched = model.variants.find((v) => v.quant_label.toUpperCase() === q.toUpperCase());
    const ev = evaluateCompatibility(
      profile,
      model,
      { ...defaultParams, quant_label: q, format: matched?.format ?? defaultParams.format },
      matched,
      model.variants,
    );
    const meta = verdictMeta(ev.verdict);
    return {
      quantLabel: q,
      formatLabel: (matched?.format ?? "gguf").toUpperCase(),
      effectiveBpw: ev.memory.effective_bpw,
      weightsExact: ev.memory.weights_exact,
      totalRequiredBytes: ev.memory.total_required_bytes,
      verdictLabel: meta.label,
      verdictBadgeClass: meta.badgeClass,
      tokPerSecShort: ev.throughput.decode_short_ctx.tok_per_sec,
      tokPerSecFull: ev.throughput.decode_full_ctx.tok_per_sec,
      speedTier: ev.speed_tier,
      speedClass: speedTierClass(ev.speed_tier),
    };
  });

  // Next-tier hardware upgrade options with strictly more memory
  const currentMemGb = gpu ? gpu.vram_gb : unified!.total_memory_gb;
  const candidateUpgrades = [
    ...catalog.gpus
      .filter((g) => g.vram_gb > currentMemGb && !g.is_mobile)
      .sort((a, b) => a.vram_gb - b.vram_gb || a.popularity_rank - b.popularity_rank)
      .slice(0, 3)
      .map((g) => ({
        slug: g.slug,
        label: g.name,
        vramLabel: `${g.vram_gb} GiB VRAM`,
        upProfile: profileFromGpu(g, { ramGb: 64, cpu: catalog.cpus[0] }),
      })),
    ...catalog.unified_systems
      .filter((u) => u.total_memory_gb > currentMemGb)
      .sort(
        (a, b) => a.total_memory_gb - b.total_memory_gb || a.popularity_rank - b.popularity_rank,
      )
      .slice(0, 2)
      .map((u) => ({
        slug: u.slug,
        label: `${u.chip_name} (${u.tier_label})`,
        vramLabel: `${u.total_memory_gb} GiB Unified`,
        upProfile: profileFromUnified(u),
      })),
  ];

  const upgradeLinks: SeoUpgradeLink[] = candidateUpgrades.map((u) => {
    const upEval = evaluateCompatibility(
      u.upProfile,
      model,
      defaultParams,
      recVariant,
      model.variants,
    );
    return {
      slug: u.slug,
      label: u.label,
      vramLabel: u.vramLabel,
      verdictLabel: verdictMeta(upEval.verdict).label,
      tokPerSec: upEval.throughput.decode_short_ctx.tok_per_sec,
    };
  });

  const vMeta = verdictMeta(result.verdict);
  const reqStr = formatBytes(result.memory.total_required_bytes);
  const usableStr = formatBytes(result.memory.usable_vram_bytes);
  const tokStr = result.throughput.decode_short_ctx.tok_per_sec.toFixed(1);

  const faqItems: SeoFaqItem[] = [
    {
      question: `Can ${hwLabel} run ${model.name}?`,
      answer: `${vMeta.label}: ${model.name} (${model.total_params_b}B ${model.architecture_type}) at ${defaultParams.quant_label} and ${defaultParams.context_length.toLocaleString()} context requires ${reqStr} total memory vs ${usableStr} usable GPU/unified memory on ${hwLabel}, delivering roughly ${tokStr} tok/s (${result.speed_tier}).`,
    },
    {
      question: `How much VRAM does ${model.name} need at ${defaultParams.quant_label}?`,
      answer: `Weights take ${formatBytes(result.memory.weights_bytes)}, KV cache adds ${formatBytes(result.memory.kv_cache_bytes)}${result.memory.ssm_state_bytes > 0 ? `, SSM recurrent state takes ${formatBytes(result.memory.ssm_state_bytes)}` : ""}, and compute overhead adds ${formatBytes(result.memory.compute_overhead_bytes)}, totaling ${reqStr}.`,
    },
    {
      question: `What command runs ${model.name} on ${hwLabel}?`,
      answer: `Recommended ${defaultParams.engine} launch command: ${result.cli_command}`,
    },
  ];

  const canonicalPath = `/can-${hwSlug}-run-${modelSlug}`;
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqItems.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };

  const appJsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `mitchy Compatibility Check: ${model.name} on ${hwLabel}`,
    applicationCategory: "DeveloperApplication",
    operatingSystem: unified?.vendor === "apple" ? "macOS" : "Windows, Linux",
    url: `https://mitchy.dev${canonicalPath}`,
  };

  return {
    hwSlug,
    hwLabel,
    hwType,
    hwSpecs,
    profile,
    model,
    defaultParams,
    result,
    quantRows,
    upgradeLinks,
    faqItems,
    faqJsonLd,
    appJsonLd,
    canonicalPath,
    title: `Can ${hwLabel} Run ${model.name}? (${reqStr}, ~${tokStr} tok/s) | mitchy`,
    description: `${vMeta.label}: ${model.name} on ${hwLabel} at ${defaultParams.quant_label} (${defaultParams.context_length.toLocaleString()} ctx) needs ${reqStr} vs ${usableStr} usable memory, ~${tokStr} tok/s (${result.speed_tier}).`,
  };
}

export function escapeHtml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderStaticSeoHtml(data: SeoPageData, stylesheetHrefs: string[]): string {
  const vMeta = verdictMeta(data.result.verdict);
  const { memory, offload, throughput } = data.result;
  const denom = Math.max(memory.usable_vram_bytes, memory.total_required_bytes, 1);
  const wPct = ((memory.weights_bytes / denom) * 100).toFixed(2);
  const kPct = ((memory.kv_cache_bytes / denom) * 100).toFixed(2);
  const sPct = ((memory.ssm_state_bytes / denom) * 100).toFixed(2);
  const oPct = ((memory.compute_overhead_bytes / denom) * 100).toFixed(2);

  const cssLinks = stylesheetHrefs
    .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
    .join("");

  const quantRowsHtml = data.quantRows
    .map(
      (q) => `<tr>
<th scope="row"><code>${escapeHtml(q.quantLabel)}</code> <span class="text-[11px] font-normal text-[var(--color-muted)]">(${escapeHtml(q.formatLabel)})</span></th>
<td class="tabular-nums">${q.effectiveBpw.toFixed(2)} bpw${q.weightsExact ? " (exact)" : ""}</td>
<td class="tabular-nums">${escapeHtml(formatBytes(q.totalRequiredBytes))}</td>
<td><span class="px-2 py-0.5 rounded-full text-xs font-semibold ${escapeHtml(q.verdictBadgeClass)}">${escapeHtml(q.verdictLabel)}</span></td>
<td class="tabular-nums"><span class="font-semibold ${escapeHtml(q.speedClass)}">${q.tokPerSecShort.toFixed(1)} tok/s</span> <span class="text-[11px] text-[var(--color-muted)]">(${escapeHtml(q.speedTier)})</span></td>
<td class="tabular-nums">${q.tokPerSecFull.toFixed(1)} tok/s</td>
</tr>`,
    )
    .join("");

  const upgradeHtml =
    data.upgradeLinks.length > 0
      ? `<section class="space-y-3"><h2 class="text-lg font-semibold">Compare Higher-Memory Hardware Upgrades</h2><div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">${data.upgradeLinks
          .map(
            (u) =>
              `<a href="/can-${escapeHtml(u.slug)}-run-${escapeHtml(data.model.slug)}" class="block rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3.5 hover:border-[var(--color-accent)] transition-colors"><div class="font-semibold">${escapeHtml(u.label)}</div><div class="text-[var(--color-muted)]">${escapeHtml(u.vramLabel)} · ${escapeHtml(u.verdictLabel)} · <span class="tabular-nums">${u.tokPerSec.toFixed(1)} tok/s</span></div></a>`,
          )
          .join("")}</div></section>`
      : "";

  const faqHtml = `<section class="space-y-3"><h2 class="text-lg font-semibold">Frequently Asked Questions</h2><div class="mitchy-accordion space-y-2">${data.faqItems
    .map(
      (f, idx) =>
        `<details${idx === 0 ? " open" : ""}><summary class="text-sm">${escapeHtml(f.question)}</summary><div class="px-4 pb-4 pt-2 border-t border-[var(--color-border)] text-xs sm:text-sm text-[var(--color-muted)]">${escapeHtml(f.answer)}</div></details>`,
    )
    .join("")}</div></section>`;

  const remHtml =
    data.result.remediations.length > 0
      ? `<section class="space-y-2"><h2 class="text-base font-semibold">Ways to Improve Fit or Speed</h2><ul class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">${data.result.remediations
          .map(
            (r) =>
              `<li class="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3"><div class="font-semibold">${escapeHtml(r.title)}</div><div class="text-[var(--color-muted)]">${escapeHtml(r.description)} → ${r.resulting_tok_per_sec.toFixed(1)} tok/s</div></li>`,
          )
          .join("")}</ul></section>`
      : "";

  const interactiveHref = `/?hw=${encodeURIComponent(data.hwSlug)}&model=${encodeURIComponent(data.model.slug)}&quant=${encodeURIComponent(data.defaultParams.quant_label)}&ctx=${data.defaultParams.context_length}&engine=${encodeURIComponent(data.defaultParams.engine)}`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(data.title)}</title>
<meta name="description" content="${escapeHtml(data.description)}">
<link rel="canonical" href="https://mitchy.dev${escapeHtml(data.canonicalPath)}">
<script type="application/ld+json">${JSON.stringify([data.faqJsonLd, data.appJsonLd])}</script>
${cssLinks}
</head>
<body class="min-h-screen flex flex-col">
<header class="border-b border-[var(--color-border)] bg-[var(--color-surface)]/95 backdrop-blur sticky top-0 z-30"><div class="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4"><a href="/" class="flex items-center gap-2 font-bold text-lg tracking-tight"><span class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--color-accent)] text-[var(--color-accent-contrast)] font-mono text-sm">m</span><span>mitchy</span></a><nav aria-label="Primary navigation" class="flex items-center gap-5 text-sm font-medium"><a href="/" class="text-[var(--color-muted)] hover:text-[var(--color-accent)] transition-colors">Workbench</a><a href="/models" class="text-[var(--color-muted)] hover:text-[var(--color-accent)] transition-colors">Models</a><a href="/hardware" class="text-[var(--color-muted)] hover:text-[var(--color-accent)] transition-colors">Hardware</a><a href="/scanner" class="px-3 py-1.5 rounded-lg border border-[var(--color-border)] hover:border-[var(--color-accent)] transition-colors">CLI Scanner</a></nav></div></header>
<main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
<article class="space-y-8">
<header class="space-y-2">
<div class="text-xs text-[var(--color-muted)]"><a href="/hardware/${escapeHtml(data.hwSlug)}" class="hover:underline">${escapeHtml(data.hwLabel)}</a> × <a href="/models/${escapeHtml(data.model.slug)}" class="hover:underline">${escapeHtml(data.model.name)}</a></div>
<h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Can ${escapeHtml(data.hwLabel)} Run ${escapeHtml(data.model.name)}?</h1>
<p class="text-sm text-[var(--color-muted)]">${escapeHtml(data.hwSpecs)}</p>
<div class="pt-1 flex flex-wrap gap-2 text-xs"><a href="${escapeHtml(interactiveHref)}" class="px-3.5 py-2 rounded-lg bg-[var(--color-accent)] text-[var(--color-accent-contrast)] font-semibold hover:opacity-90 transition-opacity">Tune Quant &amp; Context Interactively →</a></div>
</header>
<section class="rounded-xl border p-5 space-y-4 ${escapeHtml(vMeta.panelClass)}">
<div class="flex flex-wrap items-start justify-between gap-4">
<div class="space-y-1">
<div class="flex flex-wrap items-center gap-2"><span class="px-2.5 py-1 rounded-full text-xs font-bold ${escapeHtml(vMeta.badgeClass)}">${escapeHtml(vMeta.label)}</span><span class="text-sm font-bold ${escapeHtml(speedTierClass(data.result.speed_tier))}">${escapeHtml(data.result.speed_tier)}</span></div>
<p class="text-sm">${escapeHtml(data.result.reasons[0] ?? vMeta.summary)}</p>
</div>
<div class="flex gap-5 text-right tabular-nums">
<div><div class="text-[11px] uppercase text-[var(--color-muted)]">Short Ctx</div><div class="text-2xl font-bold">${throughput.decode_short_ctx.tok_per_sec.toFixed(1)} tok/s</div><div class="text-[11px] text-[var(--color-muted)]">${throughput.decode_short_ctx.low_tok_per_sec.toFixed(1)}–${throughput.decode_short_ctx.high_tok_per_sec.toFixed(1)} (±${throughput.confidence_pct}%)</div></div>
<div><div class="text-[11px] uppercase text-[var(--color-muted)]">Full ${data.defaultParams.context_length.toLocaleString()}t</div><div class="text-2xl font-bold">${throughput.decode_full_ctx.tok_per_sec.toFixed(1)} tok/s</div><div class="text-[11px] text-[var(--color-muted)]">TTFT 2K: ${(throughput.ttft_2k_ms / 1000).toFixed(2)}s</div></div>
</div>
</div>
<div class="space-y-2">
<div class="flex flex-wrap justify-between text-xs tabular-nums"><span>Total Memory Required: <strong>${escapeHtml(formatBytes(memory.total_required_bytes))}</strong></span><span>Usable VRAM/Unified: <strong>${escapeHtml(formatBytes(memory.usable_vram_bytes))}</strong> · Offload: <strong>${offload.gpu_layers}/${offload.total_layers} layers</strong></span></div>
<div class="h-4 w-full rounded-md overflow-hidden border border-[var(--color-border)] bg-[var(--color-bg)] flex"><div style="width:${wPct}%" class="h-full bg-sky-500"></div><div style="width:${kPct}%" class="h-full bg-indigo-500"></div><div style="width:${sPct}%" class="h-full bg-purple-500"></div><div style="width:${oPct}%" class="h-full bg-slate-500"></div></div>
</div>
<div class="space-y-1.5"><div class="text-xs font-semibold text-[var(--color-muted)]">Recommended Launch Command (${escapeHtml(data.defaultParams.engine)})</div><pre class="p-3 rounded-lg bg-[#050811] text-slate-100 text-xs overflow-x-auto border border-[var(--color-border)]"><code>${escapeHtml(data.result.cli_command)}</code></pre></div>
</section>
${remHtml}
<section class="space-y-3"><h2 id="quant-table-heading" class="text-lg font-semibold">Quantization Comparison on ${escapeHtml(data.hwLabel)} (@ ${data.defaultParams.context_length.toLocaleString()} ctx)</h2><section class="table-wrapper" tabindex="0" aria-labelledby="quant-table-heading"><table class="responsive-table" style="--label-2: 'Bitrate'; --label-3: 'Total Memory'; --label-4: 'Verdict'; --label-5: 'Short Ctx Speed'; --label-6: 'Full Ctx Speed';"><thead><tr><th scope="col">Quant</th><th scope="col">Bitrate</th><th scope="col">Total Memory</th><th scope="col">Verdict</th><th scope="col">Short Ctx Speed</th><th scope="col">Full Ctx Speed</th></tr></thead><tbody>${quantRowsHtml}</tbody></table></section></section>
${upgradeHtml}
${faqHtml}
</article>
</main>
<footer class="border-t border-[var(--color-border)] bg-[var(--color-surface)] mt-12"><div class="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[var(--color-muted)]"><p><strong>mitchy</strong> — Physics-calibrated local LLM VRAM &amp; tokens/sec estimator. Zero accounts, zero tracking, zero PII.</p><div class="flex items-center gap-4"><a href="/scanner" class="hover:text-[var(--color-text)]">mitchy-scan</a><a href="/models" class="hover:text-[var(--color-text)]">Model Catalog</a><a href="/hardware" class="hover:text-[var(--color-text)]">GPU Index</a></div></div></footer>
</body>
</html>`;
}
