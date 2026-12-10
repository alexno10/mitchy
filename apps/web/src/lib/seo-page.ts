import { evaluateCompatibility, normalizeRuntimeParams } from "@mitchy/engine";
import type {
  CatalogBootstrap,
  CatalogModelEntry,
  EvaluationResult,
  HardwareProfile,
  RuntimeParams,
} from "@mitchy/schema";
import {
  formatBytes,
  friendlySpeedLabel,
  getModelQuantOptions,
  speedTierClass,
  verdictMeta,
} from "./format";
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
    ? `${gpu.vram_gb} GB VRAM · ${gpu.memory_bandwidth_gbps} GB/s bandwidth · ${gpu.primary_backend.toUpperCase()} (assumes 64 GB System RAM for hybrid spillover)`
    : `${unified!.total_memory_gb} GB Unified Memory · ${unified!.memory_bandwidth_gbps} GB/s bandwidth · ${unified!.gpu_cores} GPU cores`;

  const profile = gpu
    ? profileFromGpu(gpu, { ramGb: 64, cpu: catalog.cpus[0] })
    : profileFromUnified(unified!);

  const recVariant = model.variants.find((v) => v.is_recommended) ?? model.variants[0];
  const defaultParams = normalizeRuntimeParams({
    quant_label: recVariant?.quant_label ?? "Q4_K_M",
    format: recVariant?.format,
    context_length: Math.min(8192, model.max_context_length),
    engine: unified?.vendor === "apple" ? "mlx" : "ollama",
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
        vramLabel: `${g.vram_gb} GB VRAM`,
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
        vramLabel: `${u.total_memory_gb} GB Unified`,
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
      answer: `${vMeta.label} (${vMeta.technicalLabel}): ${model.name} (${model.total_params_b}B ${model.architecture_type}) at ${defaultParams.quant_label} and ${defaultParams.context_length.toLocaleString()} context requires ${reqStr} total memory vs ${usableStr} usable GPU/unified memory on ${hwLabel}, delivering roughly ${tokStr} tok/s (${friendlySpeedLabel(result.throughput.decode_short_ctx.tok_per_sec, result.speed_tier)}).`,
    },
    {
      question: `How much memory does ${model.name} need at ${defaultParams.quant_label}?`,
      answer: `Model weights take ${formatBytes(result.memory.weights_bytes)}, chat context memory adds ${formatBytes(result.memory.kv_cache_bytes)}${result.memory.ssm_state_bytes > 0 ? `, recurrent state takes ${formatBytes(result.memory.ssm_state_bytes)}` : ""}, and compute overhead adds ${formatBytes(result.memory.compute_overhead_bytes)}, totaling ${reqStr}.`,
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
    applicationCategory: "UtilitiesApplication",
    operatingSystem: unified?.vendor === "apple" ? "macOS" : "Windows, Linux",
    url: `https://mitchy.qoderman.workers.dev${canonicalPath}`,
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
  const chatMemBytes =
    memory.kv_cache_bytes + memory.ssm_state_bytes + memory.compute_overhead_bytes;
  const chatPct = ((chatMemBytes / denom) * 100).toFixed(2);
  const shortSpeed = throughput.decode_short_ctx.tok_per_sec;
  const speedText = friendlySpeedLabel(shortSpeed, data.result.speed_tier);

  const cssLinks = stylesheetHrefs
    .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
    .join("");

  const quantRowsHtml = data.quantRows
    .map(
      (q) => `<tr>
<th scope="row"><code>${escapeHtml(q.quantLabel)}</code> <span class="text-xs font-normal text-[var(--color-muted)]">(${escapeHtml(q.formatLabel)})</span></th>
<td class="tabular-nums">${q.effectiveBpw.toFixed(2)} bpw${q.weightsExact ? " (exact)" : ""}</td>
<td class="tabular-nums">${escapeHtml(formatBytes(q.totalRequiredBytes))}</td>
<td><span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${escapeHtml(q.verdictBadgeClass)}">${escapeHtml(q.verdictLabel)}</span></td>
<td class="tabular-nums"><span class="font-semibold ${escapeHtml(q.speedClass)}">${q.tokPerSecShort.toFixed(1)} tok/s</span> <span class="text-xs text-[var(--color-muted)]">(${escapeHtml(friendlySpeedLabel(q.tokPerSecShort))})</span></td>
<td class="tabular-nums">${q.tokPerSecFull.toFixed(1)} tok/s</td>
</tr>`,
    )
    .join("");

  const upgradeHtml =
    data.upgradeLinks.length > 0
      ? `<section class="space-y-3"><h2 class="text-lg font-bold tracking-tight">Compare Higher-Memory Hardware</h2><div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">${data.upgradeLinks
          .map(
            (u) =>
              `<a href="/can-${escapeHtml(u.slug)}-run-${escapeHtml(data.model.slug)}" class="mitchy-card block p-4 hover:border-[var(--color-accent)] transition-colors"><div class="font-semibold">${escapeHtml(u.label)}</div><div class="text-xs text-[var(--color-muted)] mt-1">${escapeHtml(u.vramLabel)} · ${escapeHtml(u.verdictLabel)} · <span class="tabular-nums">${u.tokPerSec.toFixed(1)} tok/s</span></div></a>`,
          )
          .join("")}</div></section>`
      : "";

  const faqHtml = `<section class="space-y-3"><h2 class="text-lg font-bold tracking-tight">Frequently Asked Questions</h2><div class="mitchy-accordion space-y-2.5">${data.faqItems
    .map(
      (f, idx) =>
        `<details${idx === 0 ? " open" : ""}><summary class="text-sm">${escapeHtml(f.question)}</summary><div class="px-4 pb-4 pt-3 border-t border-[var(--color-border)] text-sm text-[var(--color-muted)]">${escapeHtml(f.answer)}</div></details>`,
    )
    .join("")}</div></section>`;

  const remHtml =
    data.result.remediations.length > 0
      ? `<section class="space-y-3"><h2 class="text-lg font-bold tracking-tight">Ways to Run Faster or Fit Better</h2><ul class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">${data.result.remediations
          .map(
            (r) =>
              `<li class="mitchy-card p-4"><div class="font-semibold">${escapeHtml(r.title)}</div><div class="text-xs text-[var(--color-muted)] mt-1">${escapeHtml(r.description)} → ${r.resulting_tok_per_sec.toFixed(1)} tok/s</div></li>`,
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
<link rel="canonical" href="https://mitchy.qoderman.workers.dev${escapeHtml(data.canonicalPath)}">
<script type="application/ld+json">${JSON.stringify([data.faqJsonLd, data.appJsonLd])}</script>
${cssLinks}
</head>
<body class="min-h-dvh flex flex-col">
<header class="border-b border-[var(--color-border)] bg-[var(--color-surface)]/90 backdrop-blur-md sticky top-0 z-30"><div class="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4"><a href="/" class="flex items-center gap-2.5 font-bold text-lg tracking-tight"><span class="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-sm" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"></rect><rect x="9" y="9" width="6" height="6" rx="1"></rect><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"></path></svg></span><span>mitchy</span></a><nav aria-label="Primary navigation" class="flex items-center gap-2 text-sm font-medium"><a href="/" class="px-3 py-2 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-text)] transition-colors">Check My PC</a><a href="/models" class="px-3 py-2 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-text)] transition-colors">Models</a><a href="/hardware" class="px-3 py-2 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-text)] transition-colors hidden sm:inline-flex">Hardware</a><a href="/scanner" class="px-3 py-2 rounded-lg border border-[var(--color-border)] hover:border-[var(--color-accent)] transition-colors hidden md:inline-flex">Auto-Scan App</a></nav></div></header>
<main class="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
<article class="space-y-8">
<header class="space-y-3">
<div class="text-sm text-[var(--color-muted)]"><a href="/hardware/${escapeHtml(data.hwSlug)}" class="hover:underline">${escapeHtml(data.hwLabel)}</a> × <a href="/models/${escapeHtml(data.model.slug)}" class="hover:underline">${escapeHtml(data.model.name)}</a></div>
<h1 class="text-2xl sm:text-4xl font-extrabold tracking-tight">Can ${escapeHtml(data.hwLabel)} Run ${escapeHtml(data.model.name)}?</h1>
<p class="text-sm sm:text-base text-[var(--color-muted)]">${escapeHtml(data.hwSpecs)}</p>
<div class="pt-1 flex flex-wrap gap-2"><a href="${escapeHtml(interactiveHref)}" class="inline-flex items-center min-h-[44px] px-4 py-2.5 rounded-xl bg-[var(--color-accent)] text-[var(--color-accent-contrast)] text-sm font-semibold hover:bg-[var(--color-accent-hover)] transition-colors">Customize Settings &amp; Test Your PC →</a></div>
</header>
<section class="rounded-2xl border p-6 space-y-5 ${escapeHtml(vMeta.panelClass)}">
<div class="flex flex-col md:flex-row md:items-start justify-between gap-5">
<div class="space-y-2">
<div class="flex flex-wrap items-center gap-2"><span class="px-3 py-1 rounded-full text-xs font-bold ${escapeHtml(vMeta.badgeClass)}">${escapeHtml(vMeta.label)}</span><span class="text-xs font-medium text-[var(--color-muted)]">${escapeHtml(vMeta.technicalLabel)}</span></div>
<p class="text-sm sm:text-base">${escapeHtml(vMeta.summary)}</p>
</div>
<div class="grid grid-cols-2 gap-6 shrink-0 tabular-nums">
<div><div class="text-xs text-[var(--color-muted)]">Estimated Speed</div><div class="text-2xl font-bold ${escapeHtml(speedTierClass(data.result.speed_tier))}">${escapeHtml(speedText)}</div><div class="text-xs text-[var(--color-muted)]">~${shortSpeed.toFixed(1)} tok/s</div></div>
<div><div class="text-xs text-[var(--color-muted)]">Memory Needed</div><div class="text-2xl font-bold">${escapeHtml(formatBytes(memory.total_required_bytes))}</div><div class="text-xs text-[var(--color-muted)]">of ${escapeHtml(formatBytes(memory.usable_vram_bytes))} usable</div></div>
</div>
</div>
<div class="space-y-2">
<div class="h-3 w-full rounded-full overflow-hidden border border-[var(--color-border)] bg-[var(--color-surface)] flex"><div style="width:${wPct}%" class="h-full bg-[var(--color-accent)]"></div><div style="width:${chatPct}%" class="h-full bg-sky-500"></div></div>
<div class="flex flex-wrap justify-between gap-2 text-xs text-[var(--color-muted)] tabular-nums"><span>Model: <strong class="text-[var(--color-text)]">${escapeHtml(formatBytes(memory.weights_bytes))}</strong> · Chat Memory: <strong class="text-[var(--color-text)]">${escapeHtml(formatBytes(chatMemBytes))}</strong></span><span>GPU Layers: <strong class="text-[var(--color-text)]">${offload.gpu_layers}/${offload.total_layers}</strong></span></div>
</div>
<div class="space-y-1.5"><div class="text-xs font-semibold text-[var(--color-muted)]">Ready-to-Run Command (${escapeHtml(data.defaultParams.engine)})</div><pre class="p-4 rounded-xl bg-[#0b1020] text-slate-100 text-xs sm:text-sm overflow-x-auto border border-[var(--color-border)]"><code>${escapeHtml(data.result.cli_command)}</code></pre></div>
</section>
${remHtml}
<section class="space-y-3"><h2 id="quant-table-heading" class="text-lg font-bold tracking-tight">Quality &amp; Memory Options on ${escapeHtml(data.hwLabel)}</h2><section class="table-wrapper" tabindex="0" aria-labelledby="quant-table-heading"><table class="responsive-table" style="--label-2: 'Bitrate'; --label-3: 'Total Memory'; --label-4: 'Verdict'; --label-5: 'Short Ctx Speed'; --label-6: 'Full Ctx Speed';"><thead><tr><th scope="col">Quant</th><th scope="col">Bitrate</th><th scope="col">Total Memory</th><th scope="col">Verdict</th><th scope="col">Short Ctx Speed</th><th scope="col">Full Ctx Speed</th></tr></thead><tbody>${quantRowsHtml}</tbody></table></section></section>
${upgradeHtml}
${faqHtml}
</article>
</main>
<footer class="border-t border-[var(--color-border)] bg-[var(--color-surface)] mt-16"><div class="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-sm text-[var(--color-muted)]"><p><strong class="text-[var(--color-text)]">mitchy</strong> — Simple local AI compatibility checker. Auto-synced with Hugging Face. Zero accounts, zero tracking.</p><div class="flex flex-wrap items-center gap-5"><a href="/models" class="hover:text-[var(--color-text)]">All Models</a><a href="/hardware" class="hover:text-[var(--color-text)]">GPUs &amp; Macs</a><a href="/scanner" class="hover:text-[var(--color-text)]">CLI Scanner</a></div></div></footer>
</body>
</html>`;
}
