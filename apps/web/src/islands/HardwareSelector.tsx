import { GIB } from "@mitchy/engine";
import type { CatalogBootstrap, Cpu, Gpu, HardwareProfile, UnifiedSystem } from "@mitchy/schema";
import { useMemo, useState } from "react";
import { CheckIcon, CpuIcon, SearchIcon, ShareIcon } from "../components/Icons";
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
      // Clipboard blocked
    }
  }

  return (
    <section
      aria-label="Choose your computer hardware"
      className="mitchy-card p-5 sm:p-7 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-accent-soft)] text-[var(--color-accent)] text-xs font-bold">
              1
            </span>
            <h2 className="text-lg sm:text-xl font-bold tracking-tight">Pick your computer</h2>
          </div>
          <p
            data-testid="active-rig-summary"
            className="text-sm text-[var(--color-muted)] flex flex-wrap items-center gap-1.5"
          >
            <CpuIcon className="w-4 h-4 shrink-0 text-[var(--color-accent)]" />
            Your PC: <strong className="text-[var(--color-text)]">{profile.label}</strong>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{activeRamGb} GB RAM</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {shareUrl && (
            <button
              type="button"
              onClick={handleCopyShare}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 text-sm font-medium rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-accent)] transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <CheckIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Link Copied</span>
                </>
              ) : (
                <>
                  <ShareIcon className="w-4 h-4 text-[var(--color-muted)]" />
                  <span>Share Setup</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Auto-Detect Bar */}
      <BrowserDetector
        catalog={catalog}
        profile={profile}
        onSelectProfile={onSelectProfile}
        compact={true}
      />

      {/* Simple 3-Mode Segmented Switcher */}
      <div className="space-y-4 pt-1">
        <fieldset
          aria-label="Computer type"
          className="inline-flex flex-wrap rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-1 gap-1"
        >
          <button
            type="button"
            onClick={() => {
              if (initialGpu)
                applyDiscrete(initialGpu, gpuCount, heterogeneous, secondGpuId, ramGb);
            }}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
              profile.mode === "discrete"
                ? "bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-sm"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            PC with GPU
          </button>
          <button
            type="button"
            onClick={() => {
              if (initialUnified) onSelectProfile(profileFromUnified(initialUnified));
            }}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
              profile.mode === "unified"
                ? "bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-sm"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            Mac (Apple Silicon)
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeCpu) onSelectProfile(profileFromCpuOnly(activeCpu, ramGb));
            }}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
              profile.mode === "cpu_only"
                ? "bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-sm"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            CPU Only
          </button>
        </fieldset>

        {/* Popular One-Click Presets */}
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
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent)] font-semibold"
                        : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-accent)]"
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
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent)] font-semibold"
                        : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-accent)]"
                    }`}
                  >
                    {shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Main Selector Row */}
        {profile.mode === "discrete" && initialGpu && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <label className="md:col-span-5 block">
              <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                Search GPU
              </span>
              <div className="relative">
                <SearchIcon className="w-4 h-4 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Type e.g. 4060, 5090, 7900..."
                  aria-label="Filter hardware list"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                />
              </div>
            </label>

            <label className="md:col-span-7 block">
              <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                Graphics Card ({filteredGpus.length} available)
              </span>
              <select
                value={initialGpu.id}
                onChange={(e) => {
                  const picked = catalog.gpus.find((g) => g.id === e.target.value);
                  if (picked) applyDiscrete(picked, gpuCount, heterogeneous, secondGpuId, ramGb);
                }}
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] cursor-pointer"
              >
                {filteredGpus.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} — {g.vram_gb} GB VRAM
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {profile.mode === "unified" && initialUnified && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <label className="md:col-span-5 block">
              <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                Search Mac or Unified Chip
              </span>
              <div className="relative">
                <SearchIcon className="w-4 h-4 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Type e.g. M4 Max, M3, Strix Halo..."
                  aria-label="Filter hardware list"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
                />
              </div>
            </label>

            <label className="md:col-span-7 block">
              <span className="block text-xs font-medium text-[var(--color-muted)] mb-1.5">
                Mac / Unified Memory System ({filteredUnified.length} available)
              </span>
              <select
                value={initialUnified.id}
                onChange={(e) => {
                  const picked: UnifiedSystem | undefined = catalog.unified_systems.find(
                    (u) => u.id === e.target.value,
                  );
                  if (picked) onSelectProfile(profileFromUnified(picked));
                }}
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] cursor-pointer"
              >
                {filteredUnified.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.chip_name} ({u.tier_label}) — {u.total_memory_gb} GB Memory
                  </option>
                ))}
              </select>
            </label>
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
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] cursor-pointer"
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
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
              />
            </label>
          </div>
        )}

        {/* Progressive Disclosure: Advanced Hardware Settings */}
        {profile.mode === "discrete" && initialGpu && (
          <div className="mitchy-accordion">
            <details>
              <summary className="text-sm text-[var(--color-muted)] hover:text-[var(--color-text)]">
                More hardware options (System RAM, Multi-GPU, Processor)
              </summary>
              <div className="px-4 pb-4 pt-3 border-t border-[var(--color-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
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
                      className="w-24 min-h-[40px] px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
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
                      className="flex-1 min-h-[40px] px-2.5 py-2 text-xs rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] cursor-pointer"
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
                    className="w-full min-h-[40px] px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] cursor-pointer"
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
                    className="w-full min-h-[40px] px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] cursor-pointer"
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
                      className="w-full min-h-[40px] px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] cursor-pointer"
                    >
                      {filteredGpus.map((g) => (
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
