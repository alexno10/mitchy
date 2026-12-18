import { GIB } from "@mitchy/engine";
import type { CatalogBootstrap, Cpu, Gpu, HardwareProfile, UnifiedSystem } from "@mitchy/schema";
import { useMemo, useState } from "react";
import { SearchGlyph, ShareGlyph, TickGlyph } from "../components/Icons";
import { profileFromCpuOnly, profileFromGpu, profileFromUnified } from "../lib/rig-store";
import BrowserDetector from "./BrowserDetector";

interface HardwareSelectorProps {
  catalog: CatalogBootstrap;
  profile: HardwareProfile;
  onSelectProfile: (profile: HardwareProfile) => void;
  shareUrl?: string;
}

const RAM_PRESETS = [16, 32, 64, 96, 128, 192, 256, 512];

const POPULAR_GPU_SLUGS: Array<{ slug: string; shortLabel: string }> = [
  { slug: "rtx-5090", shortLabel: "RTX 5090 (32 GB)" },
  { slug: "rtx-4090", shortLabel: "RTX 4090 (24 GB)" },
  { slug: "rtx-4070-super", shortLabel: "RTX 4070 Super (12 GB)" },
  { slug: "rtx-4060", shortLabel: "RTX 4060 (8 GB)" },
  { slug: "rtx-3060-12gb", shortLabel: "RTX 3060 (12 GB)" },
  { slug: "rx-7900-xtx", shortLabel: "RX 7900 XTX (24 GB)" },
];

const POPULAR_UNIFIED_SLUGS: Array<{ slug: string; shortLabel: string }> = [
  { slug: "m4-16gb", shortLabel: "Mac M4 (16 GB)" },
  { slug: "m4-pro-48gb", shortLabel: "Mac M4 Pro (48 GB)" },
  { slug: "m4-max-64gb", shortLabel: "Mac M4 Max (64 GB)" },
  { slug: "m4-max-128gb", shortLabel: "Mac M4 Max (128 GB)" },
  { slug: "m3-max-64gb", shortLabel: "Mac M3 Max (64 GB)" },
  { slug: "strix-halo-128gb", shortLabel: "Strix Halo (128 GB)" },
];

export default function HardwareSelector({
  catalog,
  profile,
  onSelectProfile,
  shareUrl,
}: HardwareSelectorProps) {
  const [filter, setFilter] = useState("");
  const [copied, setCopied] = useState(false);

  const initialGpu = useMemo(
    () =>
      catalog.gpus.find((g) => g.id === profile.gpus[0]?.id || g.slug === profile.slug) ??
      catalog.gpus[0],
    [catalog.gpus, profile.gpus, profile.slug],
  );
  const initialUnified = useMemo(
    () =>
      catalog.unified_systems.find(
        (u) => u.id === profile.unified?.id || u.slug === profile.slug,
      ) ?? catalog.unified_systems[0],
    [catalog.unified_systems, profile.unified?.id, profile.slug],
  );
  const initialCpu = useMemo(
    () => catalog.cpus.find((c) => c.name === profile.cpu?.name) ?? catalog.cpus[0],
    [catalog.cpus, profile.cpu?.name],
  );

  const [gpuCount, setGpuCount] = useState<number>(Math.max(1, profile.gpus.length));
  const [heterogeneous, setHeterogeneous] = useState<boolean>(
    profile.gpus.length === 2 && profile.gpus[0]?.id !== profile.gpus[1]?.id,
  );
  const [secondGpuId, setSecondGpuId] = useState<string>(
    profile.gpus[1]?.id ?? initialGpu?.id ?? "",
  );
  const [ramGb, setRamGb] = useState<number>(Math.round(profile.system_ram_bytes / GIB));
  const [selectedCpuId, setSelectedCpuId] = useState<string>(initialCpu?.id ?? "");

  const popularGpus = useMemo(
    () =>
      POPULAR_GPU_SLUGS.map((p) => {
        const gpu = catalog.gpus.find((g) => g.slug === p.slug);
        return gpu ? { gpu, shortLabel: p.shortLabel } : null;
      }).filter((x): x is { gpu: Gpu; shortLabel: string } => x !== null),
    [catalog.gpus],
  );

  const popularUnified = useMemo(
    () =>
      POPULAR_UNIFIED_SLUGS.map((p) => {
        const sys = catalog.unified_systems.find((u) => u.slug === p.slug);
        return sys ? { sys, shortLabel: p.shortLabel } : null;
      }).filter((x): x is { sys: UnifiedSystem; shortLabel: string } => x !== null),
    [catalog.unified_systems],
  );

  const filteredGpus = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return catalog.gpus;
    return catalog.gpus.filter(
      (g) => g.name.toLowerCase().includes(q) || g.vendor.toLowerCase().includes(q),
    );
  }, [catalog.gpus, filter]);

  const filteredUnified = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return catalog.unified_systems;
    return catalog.unified_systems.filter(
      (u) =>
        u.chip_name.toLowerCase().includes(q) ||
        u.tier_label.toLowerCase().includes(q) ||
        u.vendor.toLowerCase().includes(q),
    );
  }, [catalog.unified_systems, filter]);

  const activeCpu: Cpu | undefined = catalog.cpus.find((c) => c.id === selectedCpuId) ?? initialCpu;
  const activeRamGb = Math.round(profile.system_ram_bytes / GIB);

  function applyDiscrete(gpu: Gpu, count: number, isHetero: boolean, secId: string, ram: number) {
    const secondGpu = isHetero ? catalog.gpus.find((g) => g.id === secId) : undefined;
    onSelectProfile(
      profileFromGpu(gpu, {
        gpuCount: isHetero ? 2 : count,
        secondGpu,
        ramGb: ram,
        cpu: activeCpu,
      }),
    );
  }

  async function handleCopyShare() {
    if (!shareUrl || typeof navigator === "undefined") return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard access denied in insecure context
    }
  }

  return (
    <section
      aria-label="Choose your computer hardware"
      className="mitchy-panel p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-bold tracking-tight">Your Computer</h2>
          <p
            data-testid="active-rig-summary"
            className="text-sm text-[var(--color-muted)] flex flex-wrap items-center gap-1.5"
          >
            Your PC: <strong className="text-[var(--color-text)]">{profile.label}</strong>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{activeRamGb} GB RAM</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {shareUrl && (
            <button
              type="button"
              onClick={handleCopyShare}
              className="inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 text-sm font-medium rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-text)] active:bg-[var(--color-surface-elevated)] transition-colors"
            >
              {copied ? (
                <>
                  <TickGlyph className="w-4 h-4 text-[var(--verdict-great-fg)]" />
                  <span>Link Copied</span>
                </>
              ) : (
                <>
                  <ShareGlyph className="w-4 h-4 text-[var(--color-muted)]" />
                  <span>Share Setup</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <BrowserDetector
        catalog={catalog}
        profile={profile}
        onSelectProfile={onSelectProfile}
        compact={true}
      />

      <div className="border-t border-[var(--color-border)] pt-5 space-y-4">
        <fieldset
          aria-label="Computer type"
          className="inline-flex flex-wrap rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-1 gap-1"
        >
          <button
            type="button"
            onClick={() => {
              setFilter("");
              if (initialGpu)
                applyDiscrete(initialGpu, gpuCount, heterogeneous, secondGpuId, ramGb);
            }}
            className={`min-h-[44px] px-4 py-2 rounded-[6px] text-sm font-semibold transition-colors ${
              profile.mode === "discrete"
                ? "bg-[var(--color-surface)] text-[var(--color-text)] border border-[var(--color-border)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)] border border-transparent"
            }`}
          >
            PC with GPU
          </button>
          <button
            type="button"
            onClick={() => {
              setFilter("");
              if (initialUnified) onSelectProfile(profileFromUnified(initialUnified));
            }}
            className={`min-h-[44px] px-4 py-2 rounded-[6px] text-sm font-semibold transition-colors ${
              profile.mode === "unified"
                ? "bg-[var(--color-surface)] text-[var(--color-text)] border border-[var(--color-border)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)] border border-transparent"
            }`}
          >
            Mac (Apple Silicon)
          </button>
          <button
            type="button"
            onClick={() => {
              setFilter("");
              if (activeCpu) onSelectProfile(profileFromCpuOnly(activeCpu, ramGb));
            }}
            className={`min-h-[44px] px-4 py-2 rounded-[6px] text-sm font-semibold transition-colors ${
              profile.mode === "cpu_only"
                ? "bg-[var(--color-surface)] text-[var(--color-text)] border border-[var(--color-border)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)] border border-transparent"
            }`}
          >
            CPU Only
          </button>
        </fieldset>

        {profile.mode === "discrete" && popularGpus.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--color-muted)]">Popular GPUs</div>
            <div className="flex flex-wrap gap-2">
              {popularGpus.map(({ gpu, shortLabel }) => {
                const isSelected = profile.gpus.length === 1 && profile.gpus[0]?.id === gpu.id;
                return (
                  <button
                    key={gpu.id}
                    type="button"
                    onClick={() => {
                      setGpuCount(1);
                      setHeterogeneous(false);
                      applyDiscrete(gpu, 1, false, secondGpuId, ramGb);
                    }}
                    className={`min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border text-xs sm:text-sm transition-colors ${
                      isSelected
                        ? "border-[var(--color-text)] bg-[var(--color-surface-elevated)] text-[var(--color-text)] font-semibold"
                        : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-text)] font-medium"
                    }`}
                  >
                    {shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {profile.mode === "unified" && popularUnified.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--color-muted)]">
              Popular Macs &amp; Unified PCs
            </div>
            <div className="flex flex-wrap gap-2">
              {popularUnified.map(({ sys, shortLabel }) => {
                const isSelected = profile.unified?.id === sys.id;
                return (
                  <button
                    key={sys.id}
                    type="button"
                    onClick={() => onSelectProfile(profileFromUnified(sys))}
                    className={`min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border text-xs sm:text-sm transition-colors ${
                      isSelected
                        ? "border-[var(--color-text)] bg-[var(--color-surface-elevated)] text-[var(--color-text)] font-semibold"
                        : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-text)] font-medium"
                    }`}
                  >
                    {shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {profile.mode === "discrete" && initialGpu && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <label className="md:col-span-5 min-w-0 block">
              <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                Search GPU
              </span>
              <div className="relative">
                <SearchGlyph className="w-4 h-4 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Type e.g. 4060, 5090, 7900..."
                  aria-label="Filter hardware list"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                />
              </div>
            </label>

            <div className="md:col-span-7 min-w-0">
              {filteredGpus.length === 0 ? (
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[var(--color-muted)]">
                    Graphics Card (0 matches)
                  </span>
                  <div className="min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-[var(--color-muted)]">
                      No graphics cards matched &ldquo;{filter}&rdquo;.
                    </span>
                    <button
                      type="button"
                      onClick={() => setFilter("")}
                      className="min-h-[44px] px-2 font-semibold text-[var(--color-accent)] hover:underline"
                    >
                      Clear search
                    </button>
                  </div>
                </div>
              ) : (
                <label className="block">
                  <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                    Graphics Card ({filteredGpus.length} available)
                  </span>
                  <select
                    value={
                      filteredGpus.some((g) => g.id === initialGpu.id)
                        ? initialGpu.id
                        : filteredGpus[0]!.id
                    }
                    onChange={(e) => {
                      const picked = catalog.gpus.find((g) => g.id === e.target.value);
                      if (picked)
                        applyDiscrete(picked, gpuCount, heterogeneous, secondGpuId, ramGb);
                    }}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                  >
                    {filteredGpus.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.vram_gb} GB VRAM)
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        )}

        {profile.mode === "unified" && initialUnified && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <label className="md:col-span-5 min-w-0 block">
              <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                Search Mac or Unified Chip
              </span>
              <div className="relative">
                <SearchGlyph className="w-4 h-4 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Type e.g. M4 Max, M3, Strix Halo..."
                  aria-label="Filter hardware list"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                />
              </div>
            </label>

            <div className="md:col-span-7 min-w-0">
              {filteredUnified.length === 0 ? (
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[var(--color-muted)]">
                    Mac / Unified Memory System (0 matches)
                  </span>
                  <div className="min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface-elevated)] flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-[var(--color-muted)]">
                      No Macs or unified systems matched &ldquo;{filter}&rdquo;.
                    </span>
                    <button
                      type="button"
                      onClick={() => setFilter("")}
                      className="min-h-[44px] px-2 font-semibold text-[var(--color-accent)] hover:underline"
                    >
                      Clear search
                    </button>
                  </div>
                </div>
              ) : (
                <label className="block">
                  <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                    Mac / Unified Memory System ({filteredUnified.length} available)
                  </span>
                  <select
                    value={
                      filteredUnified.some((u) => u.id === initialUnified.id)
                        ? initialUnified.id
                        : filteredUnified[0]!.id
                    }
                    onChange={(e) => {
                      const picked: UnifiedSystem | undefined = catalog.unified_systems.find(
                        (u) => u.id === e.target.value,
                      );
                      if (picked) onSelectProfile(profileFromUnified(picked));
                    }}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                  >
                    {filteredUnified.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.chip_name} ({u.tier_label}, {u.total_memory_gb} GB Memory)
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        )}

        {profile.mode === "cpu_only" && activeCpu && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                Processor (CPU)
              </span>
              <select
                value={activeCpu.id}
                onChange={(e) => {
                  setSelectedCpuId(e.target.value);
                  const picked = catalog.cpus.find((c) => c.id === e.target.value);
                  if (picked) onSelectProfile(profileFromCpuOnly(picked, ramGb));
                }}
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
              >
                {catalog.cpus.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.physical_cores} cores)
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                System RAM (GB)
              </span>
              <input
                type="number"
                min={8}
                max={4096}
                step={8}
                value={ramGb}
                onChange={(e) => {
                  const nextRam = Math.max(8, Number.parseInt(e.target.value, 10) || 64);
                  setRamGb(nextRam);
                  onSelectProfile(profileFromCpuOnly(activeCpu, nextRam));
                }}
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
              />
            </label>
          </div>
        )}

        {profile.mode === "discrete" && initialGpu && (
          <div className="mitchy-accordion pt-1">
            <details>
              <summary className="text-sm text-[var(--color-muted)] hover:text-[var(--color-text)]">
                More hardware options (System RAM, Multi-GPU, Processor)
              </summary>
              <div className="pb-4 pt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                <label className="block space-y-1.5">
                  <span className="text-[var(--color-muted)] font-medium">System RAM (GB)</span>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={4}
                      max={4096}
                      step={8}
                      value={ramGb}
                      onChange={(e) => {
                        const nextRam = Math.max(4, Number.parseInt(e.target.value, 10) || 64);
                        setRamGb(nextRam);
                        applyDiscrete(initialGpu, gpuCount, heterogeneous, secondGpuId, nextRam);
                      }}
                      className="w-24 min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
                    />
                    <select
                      aria-label="RAM preset"
                      value={RAM_PRESETS.includes(ramGb) ? String(ramGb) : ""}
                      onChange={(e) => {
                        const nextRam = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(nextRam)) {
                          setRamGb(nextRam);
                          applyDiscrete(initialGpu, gpuCount, heterogeneous, secondGpuId, nextRam);
                        }
                      }}
                      className="flex-1 min-h-[44px] px-2.5 py-2 text-xs rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                    >
                      <option value="">Presets...</option>
                      {RAM_PRESETS.map((preset) => (
                        <option key={preset} value={preset}>
                          {preset} GB
                        </option>
                      ))}
                    </select>
                  </div>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-[var(--color-muted)] font-medium">Number of GPUs</span>
                  <select
                    value={heterogeneous ? "hetero" : String(gpuCount)}
                    onChange={(e) => {
                      if (e.target.value === "hetero") {
                        setHeterogeneous(true);
                        setGpuCount(2);
                        applyDiscrete(initialGpu, 2, true, secondGpuId || initialGpu.id, ramGb);
                      } else {
                        const nextCount = Number.parseInt(e.target.value, 10) || 1;
                        setHeterogeneous(false);
                        setGpuCount(nextCount);
                        applyDiscrete(initialGpu, nextCount, false, secondGpuId, ramGb);
                      }
                    }}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                  >
                    <option value="1">1x Single GPU</option>
                    <option value="2">2x Identical GPUs</option>
                    <option value="3">3x Identical GPUs</option>
                    <option value="4">4x Identical GPUs</option>
                    <option value="8">8x Server GPUs</option>
                    <option value="hetero">2x Different GPUs</option>
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-[var(--color-muted)] font-medium">
                    Host CPU (for hybrid offload)
                  </span>
                  <select
                    value={selectedCpuId}
                    onChange={(e) => {
                      setSelectedCpuId(e.target.value);
                      const nextCpu = catalog.cpus.find((c) => c.id === e.target.value);
                      const secondGpu = heterogeneous
                        ? catalog.gpus.find((g) => g.id === secondGpuId)
                        : undefined;
                      onSelectProfile(
                        profileFromGpu(initialGpu, {
                          gpuCount: heterogeneous ? 2 : gpuCount,
                          secondGpu,
                          ramGb,
                          cpu: nextCpu,
                        }),
                      );
                    }}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                  >
                    {catalog.cpus.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.default_ram_bandwidth_gbps} GB/s)
                      </option>
                    ))}
                  </select>
                </label>

                {heterogeneous && (
                  <label className="block space-y-1.5 sm:col-span-2">
                    <span className="text-[var(--color-muted)] font-medium">Secondary GPU</span>
                    <select
                      value={secondGpuId}
                      onChange={(e) => {
                        setSecondGpuId(e.target.value);
                        applyDiscrete(initialGpu, 2, true, e.target.value, ramGb);
                      }}
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                    >
                      {catalog.gpus.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.vram_gb} GB)
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </details>
          </div>
        )}
      </div>
    </section>
  );
}
