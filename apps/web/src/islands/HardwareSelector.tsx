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
  embedded?: boolean;
}

const RAM_PRESETS = [16, 32, 64, 96, 128, 192, 256, 512];

const POPULAR_GPU_SLUGS: Array<{ slug: string; shortLabel: string }> = [
  { slug: "rtx-5090", shortLabel: "RTX 5090" },
  { slug: "rtx-4090", shortLabel: "RTX 4090" },
  { slug: "rtx-4070-super", shortLabel: "RTX 4070 Super" },
  { slug: "rtx-4060", shortLabel: "RTX 4060" },
  { slug: "rtx-3060-12gb", shortLabel: "RTX 3060 12GB" },
  { slug: "rx-7900-xtx", shortLabel: "RX 7900 XTX" },
];

const POPULAR_UNIFIED_SLUGS: Array<{ slug: string; shortLabel: string }> = [
  { slug: "m4-16gb", shortLabel: "Mac M4 16GB" },
  { slug: "m4-pro-48gb", shortLabel: "M4 Pro 48GB" },
  { slug: "m4-max-64gb", shortLabel: "M4 Max 64GB" },
  { slug: "m4-max-128gb", shortLabel: "M4 Max 128GB" },
  { slug: "m3-max-64gb", shortLabel: "M3 Max 64GB" },
  { slug: "strix-halo-128gb", shortLabel: "Strix Halo 128GB" },
];

export default function HardwareSelector({
  catalog,
  profile,
  onSelectProfile,
  shareUrl,
  embedded = false,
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
      // Clipboard blocked in insecure context
    }
  }

  return (
    <section
      aria-label="Choose your computer hardware"
      className={
        embedded
          ? "bg-[var(--color-surface-subtle)]/55 border-b border-[var(--color-border)] p-5 sm:px-6 sm:py-5 space-y-4"
          : "workbench-sheet p-5 sm:p-6 space-y-5"
      }
    >
      <BrowserDetector
        catalog={catalog}
        profile={profile}
        onSelectProfile={onSelectProfile}
        compact={true}
        headerLeft={
          <div className="space-y-0.5">
            <h2 className="type-heading">Your computer</h2>
            <p
              data-testid="active-rig-summary"
              className="type-sm text-[var(--color-muted)] flex flex-wrap items-center gap-1.5"
            >
              Your PC: <strong className="text-[var(--color-text)]">{profile.label}</strong>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{activeRamGb} GB RAM</span>
            </p>
          </div>
        }
        secondaryAction={
          shareUrl ? (
            <button
              type="button"
              onClick={handleCopyShare}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-2 type-sm font-medium text-[var(--color-muted)] hover:text-[var(--color-text)] transition-[color] duration-150"
            >
              {copied ? (
                <>
                  <TickGlyph className="w-4 h-4 status-text-great" />
                  <span className="status-text-great font-semibold">Link copied</span>
                </>
              ) : (
                <>
                  <ShareGlyph className="w-4 h-4" />
                  <span>Share setup</span>
                </>
              )}
            </button>
          ) : null
        }
      />

      <div className="space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <fieldset
            aria-label="Computer type"
            className="segmented-track grid grid-cols-3 sm:inline-flex w-full sm:w-auto"
          >
            <button
              type="button"
              aria-pressed={profile.mode === "discrete"}
              onClick={() => {
                setFilter("");
                if (initialGpu)
                  applyDiscrete(initialGpu, gpuCount, heterogeneous, secondGpuId, ramGb);
              }}
              className="segmented-option min-h-[44px] px-2 sm:px-3.5 text-center leading-tight"
            >
              PC with GPU
            </button>
            <button
              type="button"
              aria-pressed={profile.mode === "unified"}
              onClick={() => {
                setFilter("");
                if (initialUnified) onSelectProfile(profileFromUnified(initialUnified));
              }}
              className="segmented-option min-h-[44px] px-2 sm:px-3.5 text-center leading-tight"
            >
              Mac (Apple Silicon)
            </button>
            <button
              type="button"
              aria-pressed={profile.mode === "cpu_only"}
              onClick={() => {
                setFilter("");
                if (activeCpu) onSelectProfile(profileFromCpuOnly(activeCpu, ramGb));
              }}
              className="segmented-option min-h-[44px] px-2 sm:px-3.5 text-center leading-tight"
            >
              CPU only
            </button>
          </fieldset>

          {profile.mode === "discrete" && popularGpus.length > 0 && (
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-x-4 gap-y-1 overflow-x-auto type-sm">
              <span className="text-[var(--color-muted)] shrink-0">Popular:</span>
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
                    className={`min-h-[44px] py-2 border-b-2 whitespace-nowrap shrink-0 transition-[color,border-color] duration-150 ${
                      isSelected
                        ? "border-[var(--color-accent)] text-[var(--color-text)] font-semibold"
                        : "border-transparent text-[var(--color-muted)] hover:text-[var(--color-text)]"
                    }`}
                  >
                    {shortLabel}
                  </button>
                );
              })}
            </div>
          )}

          {profile.mode === "unified" && popularUnified.length > 0 && (
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-x-4 gap-y-1 overflow-x-auto type-sm">
              <span className="text-[var(--color-muted)] shrink-0">Popular:</span>
              {popularUnified.map(({ sys, shortLabel }) => {
                const isSelected = profile.unified?.id === sys.id;
                return (
                  <button
                    key={sys.id}
                    type="button"
                    onClick={() => onSelectProfile(profileFromUnified(sys))}
                    className={`min-h-[44px] py-2 border-b-2 whitespace-nowrap shrink-0 transition-[color,border-color] duration-150 ${
                      isSelected
                        ? "border-[var(--color-accent)] text-[var(--color-text)] font-semibold"
                        : "border-transparent text-[var(--color-muted)] hover:text-[var(--color-text)]"
                    }`}
                  >
                    {shortLabel}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {profile.mode === "discrete" && initialGpu && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <label className="md:col-span-5 min-w-0 block">
              <span className="block type-sm font-medium text-[var(--color-muted)] mb-1">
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
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
                />
              </div>
            </label>

            <div className="md:col-span-7 min-w-0">
              {filteredGpus.length === 0 ? (
                <div className="space-y-1">
                  <span className="block type-sm font-medium text-[var(--color-muted)]">
                    Graphics card (0 matches)
                  </span>
                  <div className="min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] flex flex-wrap items-center justify-between gap-2 type-sm">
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
                  <span className="block type-sm font-medium text-[var(--color-muted)] mb-1">
                    Graphics card ({filteredGpus.length} available)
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
                    className="w-full min-h-[44px] px-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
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
              <span className="block type-sm font-medium text-[var(--color-muted)] mb-1">
                Search Mac or unified chip
              </span>
              <div className="relative">
                <SearchGlyph className="w-4 h-4 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Type e.g. M4 Max, M3, Strix Halo..."
                  aria-label="Filter hardware list"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
                />
              </div>
            </label>

            <div className="md:col-span-7 min-w-0">
              {filteredUnified.length === 0 ? (
                <div className="space-y-1">
                  <span className="block type-sm font-medium text-[var(--color-muted)]">
                    Mac / unified system (0 matches)
                  </span>
                  <div className="min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] flex flex-wrap items-center justify-between gap-2 type-sm">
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
                  <span className="block type-sm font-medium text-[var(--color-muted)] mb-1">
                    Mac / unified system ({filteredUnified.length} available)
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
                    className="w-full min-h-[44px] px-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
                  >
                    {filteredUnified.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.chip_name} ({u.tier_label}, {u.total_memory_gb} GB memory)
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
              <span className="block type-sm font-medium text-[var(--color-muted)] mb-1">
                Processor (CPU)
              </span>
              <select
                value={activeCpu.id}
                onChange={(e) => {
                  setSelectedCpuId(e.target.value);
                  const picked = catalog.cpus.find((c) => c.id === e.target.value);
                  if (picked) onSelectProfile(profileFromCpuOnly(picked, ramGb));
                }}
                className="w-full min-h-[44px] px-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
              >
                {catalog.cpus.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.physical_cores} cores)
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block type-sm font-medium text-[var(--color-muted)] mb-1">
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
                className="w-full min-h-[44px] px-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] tabular-nums"
              />
            </label>
          </div>
        )}

        {profile.mode === "discrete" && initialGpu && (
          <div className="mitchy-accordion">
            <details>
              <summary className="text-[var(--color-muted)] hover:text-[var(--color-text)]">
                More hardware options (System RAM, Multi-GPU, Processor)
              </summary>
              <div className="pb-4 pt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 type-sm">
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
                      className="w-24 min-h-[44px] px-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] tabular-nums"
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
                      className="flex-1 min-h-[44px] px-2.5 py-2 type-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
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
                    className="w-full min-h-[44px] px-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
                  >
                    <option value="1">1x single GPU</option>
                    <option value="2">2x identical GPUs</option>
                    <option value="3">3x identical GPUs</option>
                    <option value="4">4x identical GPUs</option>
                    <option value="8">8x server GPUs</option>
                    <option value="hetero">2x different GPUs</option>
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
                    className="w-full min-h-[44px] px-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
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
                      className="w-full min-h-[44px] px-3 py-2 type-body rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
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
