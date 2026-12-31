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
  verdictCellClass: string;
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
      verdictCellClass: meta.tableCellClass,
      tokPerSecShort: ev.throughput.decode_short_ctx.tok_per_sec,
      tokPerSecFull: ev.throughput.decode_full_ctx.tok_per_sec,
      speedTier: ev.speed_tier,
      speedClass: speedTierClass(ev.speed_tier),
    };
  });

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
  const vramMarkerPct = Math.min(100, (memory.usable_vram_bytes / denom) * 100).toFixed(2);
  const shortSpeed = throughput.decode_short_ctx.tok_per_sec;
  const speedText = friendlySpeedLabel(shortSpeed, data.result.speed_tier);

  const cssLinks = stylesheetHrefs
    .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
    .join("");

  const quantRowsHtml = data.quantRows
    .map(
      (q) => `<tr>
<th scope="row"><code>${escapeHtml(q.quantLabel)}</code> <span class="type-sm font-normal text-[var(--color-muted)]">(${escapeHtml(q.formatLabel)})</span></th>
<td class="tabular-nums">${q.effectiveBpw.toFixed(2)} bpw${q.weightsExact ? " (exact)" : ""}</td>
<td class="tabular-nums">${escapeHtml(formatBytes(q.totalRequiredBytes))}</td>
<td><span class="inline-flex px-2 py-0.5 rounded-[4px] type-sm font-semibold ${escapeHtml(q.verdictCellClass)}">${escapeHtml(q.verdictLabel)}</span></td>
<td class="tabular-nums"><span class="font-semibold ${escapeHtml(q.speedClass)}">${q.tokPerSecShort.toFixed(1)} tok/s</span> <span class="type-sm text-[var(--color-muted)]">(${escapeHtml(friendlySpeedLabel(q.tokPerSecShort))})</span></td>
<td class="tabular-nums">${q.tokPerSecFull.toFixed(1)} tok/s</td>
</tr>`,
    )
    .join("");

  const upgradeHtml =
    data.upgradeLinks.length > 0
      ? `<section class="space-y-4"><h2 class="type-heading">Compare higher-memory hardware</h2><div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4 border-t border-[var(--color-border)] pt-4">${data.upgradeLinks
          .map(
            (u) =>
              `<a href="/can-${escapeHtml(u.slug)}-run-${escapeHtml(data.model.slug)}" class="block py-2 hover:text-[var(--color-accent)] transition-[color] duration-150"><div class="type-body font-semibold">${escapeHtml(u.label)}</div><div class="type-sm text-[var(--color-muted)] mt-0.5 tabular-nums">${escapeHtml(u.vramLabel)} · ${escapeHtml(u.verdictLabel)} · ${u.tokPerSec.toFixed(1)} tok/s</div></a>`,
          )
          .join("")}</div></section>`
      : "";

  const faqHtml = `<section class="space-y-4"><h2 class="type-heading">Frequently asked questions</h2><div class="mitchy-accordion">${data.faqItems
    .map(
      (f, idx) =>
        `<details${idx === 0 ? " open" : ""}><summary>${escapeHtml(f.question)}</summary><div class="pb-4 pt-1 type-body text-[var(--color-muted)] max-w-[65ch]">${escapeHtml(f.answer)}</div></details>`,
    )
    .join("")}</div></section>`;

  const remHtml =
    data.result.remediations.length > 0
      ? `<section class="space-y-3"><h2 class="type-heading">Ways to improve fit or speed</h2><ul class="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">${data.result.remediations
          .map(
            (r) =>
              `<li class="py-3.5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2"><span class="type-body font-semibold">${escapeHtml(r.title)}</span><span class="type-sm text-[var(--color-muted)] tabular-nums">${escapeHtml(r.description)} (${r.resulting_tok_per_sec.toFixed(1)} tok/s)</span></li>`,
          )
          .join("")}</ul></section>`
      : "";

  const interactiveHref = `/?hw=${encodeURIComponent(data.hwSlug)}&model=${encodeURIComponent(data.model.slug)}&quant=${encodeURIComponent(data.defaultParams.quant_label)}&ctx=${data.defaultParams.context_length}&engine=${encodeURIComponent(data.defaultParams.engine)}`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<title>${escapeHtml(data.title)}</title>
<meta name="description" content="${escapeHtml(data.description)}">
<link rel="canonical" href="https://mitchy.qoderman.workers.dev${escapeHtml(data.canonicalPath)}">
<script>(()=>{try{const s=localStorage.getItem("mitchy:theme");if(s==="light"||s==="dark")document.documentElement.dataset.theme=s;}catch{}})();</script>
<script type="application/ld+json">${JSON.stringify([data.faqJsonLd, data.appJsonLd])}</script>
${cssLinks}
</head>
<body class="min-h-dvh flex flex-col">
<a href="#main-content" class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:min-h-[44px] focus:inline-flex focus:items-center focus:px-4 focus:py-2 focus:rounded-[var(--radius-control)] focus:bg-[var(--color-accent)] focus:text-[var(--color-accent-contrast)] focus:type-sm focus:font-semibold">Skip to main content</a>
<header id="site-header" class="site-header"><div class="max-w-6xl mx-auto px-4 sm:px-6 h-[68px] flex items-center justify-between gap-6"><a href="/" class="inline-flex items-center min-h-[44px] text-[1.5rem] font-bold tracking-[-0.04em] text-[var(--color-text)] hover:text-[var(--color-accent)] transition-[color] duration-150">mitchy</a><div class="flex items-center gap-2 sm:gap-3"><nav aria-label="Primary navigation" class="hidden md:flex items-center gap-1"><a href="/" class="inline-flex items-center min-h-[44px] px-3.5 type-sm text-[var(--color-muted)] hover:text-[var(--color-text)] font-medium transition-[color] duration-150">Check my PC</a><a href="/models" class="inline-flex items-center min-h-[44px] px-3.5 type-sm text-[var(--color-muted)] hover:text-[var(--color-text)] font-medium transition-[color] duration-150">Models</a><a href="/hardware" class="inline-flex items-center min-h-[44px] px-3.5 type-sm text-[var(--color-muted)] hover:text-[var(--color-text)] font-medium transition-[color] duration-150">Hardware</a><a href="/scanner" class="inline-flex items-center min-h-[44px] px-3.5 type-sm text-[var(--color-muted)] hover:text-[var(--color-text)] font-medium transition-[color] duration-150">Auto-scan app</a></nav><button id="theme-toggle-btn" type="button" aria-label="Toggle light or dark appearance" aria-pressed="false" class="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-accent)] transition-[border-color] duration-150"><svg id="theme-icon-sun" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true" class="hidden"><circle cx="10" cy="10" r="3.5"></circle><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M15.7 4.3l-1.4 1.4M5.7 14.3l-1.4 1.4"></path></svg><svg id="theme-icon-moon" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true"><path d="M15.5 12.2A6 6 0 0 1 7.8 4.5a6.2 6.2 0 1 0 7.7 7.7Z"></path></svg></button><button id="mobile-menu-btn" type="button" aria-label="Open navigation menu" aria-expanded="false" aria-controls="mobile-nav-drawer" class="md:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-accent)] transition-[border-color] duration-150"><svg id="mobile-icon-open" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="square" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"></path></svg><svg id="mobile-icon-close" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="square" aria-hidden="true" class="hidden"><path d="M4.5 4.5 15.5 15.5M15.5 4.5 4.5 15.5"></path></svg></button></div></div><nav id="mobile-nav-drawer" aria-label="Mobile navigation" hidden class="md:hidden border-t border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3"><div class="flex flex-col gap-1"><a href="/" class="flex items-center min-h-[44px] px-3 rounded-[var(--radius-control)] type-sm font-medium text-[var(--color-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]">Check my PC</a><a href="/models" class="flex items-center min-h-[44px] px-3 rounded-[var(--radius-control)] type-sm font-medium text-[var(--color-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]">Models</a><a href="/hardware" class="flex items-center min-h-[44px] px-3 rounded-[var(--radius-control)] type-sm font-medium text-[var(--color-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]">Hardware</a><a href="/scanner" class="flex items-center min-h-[44px] px-3 rounded-[var(--radius-control)] type-sm font-medium text-[var(--color-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]">Auto-scan app</a></div></nav></header>
<main id="main-content" class="flex-1 w-full">
<div class="opening-band pb-10 border-b border-[var(--color-border)]">
<div class="max-w-6xl mx-auto px-4 sm:px-6 space-y-6">
<header class="space-y-3">
<h1 class="type-display">Can ${escapeHtml(data.hwLabel)} Run ${escapeHtml(data.model.name)}?</h1>
<p class="type-body text-[var(--color-muted)] max-w-[65ch]">${escapeHtml(data.hwSpecs)}</p>
<div class="pt-1 flex flex-wrap items-center gap-5"><a href="${escapeHtml(interactiveHref)}" class="inline-flex items-center min-h-[44px] px-5 py-2.5 rounded-[var(--radius-control)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] type-sm font-semibold hover:bg-[var(--color-accent-hover)] transition-[background-color] duration-150">Customize settings for your PC</a><span class="type-sm text-[var(--color-muted)]"><a href="/hardware/${escapeHtml(data.hwSlug)}" class="hover:text-[var(--color-text)] underline decoration-[var(--color-border)]">${escapeHtml(data.hwLabel)}</a> · <a href="/models/${escapeHtml(data.model.slug)}" class="hover:text-[var(--color-text)] underline decoration-[var(--color-border)]">${escapeHtml(data.model.name)}</a></span></div>
</header>
<section class="workbench-sheet p-6 space-y-6">
<div class="flex flex-col md:flex-row md:items-start justify-between gap-6">
<div class="space-y-2 max-w-[60ch]">
<div class="type-heading ${escapeHtml(vMeta.textClass)}">${escapeHtml(vMeta.label)} <span class="type-sm font-medium text-[var(--color-muted)] ml-1.5">${escapeHtml(vMeta.technicalLabel)}</span></div>
<p class="type-body text-[var(--color-muted)]">${escapeHtml(vMeta.summary)}</p>
</div>
<div class="grid grid-cols-2 gap-8 shrink-0 tabular-nums">
<div><div class="type-sm text-[var(--color-muted)]">Estimated speed</div><div class="type-heading ${escapeHtml(speedTierClass(data.result.speed_tier))}">${escapeHtml(speedText)}</div><div class="type-sm text-[var(--color-muted)]">~${shortSpeed.toFixed(1)} tok/s</div></div>
<div><div class="type-sm text-[var(--color-muted)]">Memory needed</div><div class="type-heading">${escapeHtml(formatBytes(memory.total_required_bytes))}</div><div class="type-sm text-[var(--color-muted)]">of ${escapeHtml(formatBytes(memory.usable_vram_bytes))} usable</div></div>
</div>
</div>
<div class="space-y-2">
<div class="meter-track h-3 w-full flex"><div style="width:${wPct}%" class="h-full bg-[var(--color-accent)]"></div><div style="width:${chatPct}%" class="h-full bg-[var(--color-muted)]"></div>${memory.total_required_bytes > memory.usable_vram_bytes ? `<div style="left:${vramMarkerPct}%" class="absolute inset-y-0 w-0.5 bg-[var(--color-text)]"></div>` : ""}</div>
<div class="flex flex-wrap justify-between gap-2 type-sm text-[var(--color-muted)] tabular-nums"><span>Model: <strong class="text-[var(--color-text)]">${escapeHtml(formatBytes(memory.weights_bytes))}</strong> · Chat memory: <strong class="text-[var(--color-text)]">${escapeHtml(formatBytes(chatMemBytes))}</strong></span><span>GPU layers: <strong class="text-[var(--color-text)]">${offload.gpu_layers}/${offload.total_layers}</strong></span></div>
</div>
<div class="space-y-1.5"><div class="type-sm font-semibold text-[var(--color-muted)]">Ready-to-run command (${escapeHtml(data.defaultParams.engine)})</div><pre class="command-sheet p-4 type-sm overflow-x-auto"><code>${escapeHtml(data.result.cli_command)}</code></pre></div>
</section>
</div>
</div>
<article class="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-12">
${remHtml}
<section class="space-y-4"><h2 id="quant-table-heading" class="type-heading">Quality and memory options on ${escapeHtml(data.hwLabel)}</h2><section class="table-wrapper" tabindex="0" aria-labelledby="quant-table-heading"><table class="responsive-table" style="--label-2: 'Bitrate'; --label-3: 'Total memory'; --label-4: 'Verdict'; --label-5: 'Short context speed'; --label-6: 'Full context speed';"><thead><tr><th scope="col">Quant</th><th scope="col">Bitrate</th><th scope="col">Total memory</th><th scope="col">Verdict</th><th scope="col">Short context speed</th><th scope="col">Full context speed</th></tr></thead><tbody>${quantRowsHtml}</tbody></table></section></section>
${upgradeHtml}
${faqHtml}
</article>
</main>
<footer class="border-t border-[var(--color-border)] bg-[var(--color-surface)] mt-16"><div class="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 type-sm text-[var(--color-muted)]"><p><strong class="text-[var(--color-text)]">mitchy</strong>: local AI compatibility checker, auto-synced with Hugging Face. Zero accounts, zero tracking.</p><div class="flex flex-wrap items-center gap-6"><a href="/models" class="min-h-[44px] inline-flex items-center hover:text-[var(--color-text)]">All models</a><a href="/hardware" class="min-h-[44px] inline-flex items-center hover:text-[var(--color-text)]">GPUs &amp; Macs</a><a href="/scanner" class="min-h-[44px] inline-flex items-center hover:text-[var(--color-text)]">Auto-scan app</a></div></div></footer>
<script>(()=>{const r=document.documentElement,hd=document.getElementById("site-header"),syH=()=>{if(hd)hd.classList.toggle("is-scrolled",window.scrollY>12);};syH();window.addEventListener("scroll",syH,{passive:true});const tb=document.getElementById("theme-toggle-btn"),su=document.getElementById("theme-icon-sun"),mo=document.getElementById("theme-icon-moon");const rt=()=>r.dataset.theme==="dark"||r.dataset.theme==="light"?r.dataset.theme:window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";const sy=()=>{if(!tb)return;const d=rt()==="dark";tb.setAttribute("aria-pressed",String(d));tb.setAttribute("aria-label",d?"Switch to light appearance":"Switch to dark appearance");if(su)su.classList.toggle("hidden",!d);if(mo)mo.classList.toggle("hidden",d);};sy();if(tb)tb.addEventListener("click",()=>{const n=rt()==="dark"?"light":"dark";r.dataset.theme=n;try{localStorage.setItem("mitchy:theme",n);}catch{}sy();});const mb=document.getElementById("mobile-menu-btn"),dr=document.getElementById("mobile-nav-drawer"),io=document.getElementById("mobile-icon-open"),ic=document.getElementById("mobile-icon-close");if(mb&&dr){const sm=(o)=>{dr.hidden=!o;if(hd)hd.classList.toggle("is-scrolled",o||window.scrollY>12);mb.setAttribute("aria-expanded",String(o));mb.setAttribute("aria-label",o?"Close navigation menu":"Open navigation menu");if(io)io.classList.toggle("hidden",o);if(ic)ic.classList.toggle("hidden",!o);};mb.addEventListener("click",()=>sm(dr.hidden));document.addEventListener("keydown",(e)=>{if(e.key==="Escape"&&!dr.hidden){sm(false);mb.focus();}});}})();</script>
</body>
</html>`;
}
