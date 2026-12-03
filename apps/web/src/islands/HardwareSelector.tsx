import type { CatalogBootstrap, Cpu, Gpu, HardwareProfile, UnifiedSystem } from "@mitchy/schema";
import { useMemo, useState } from "react";
import { profileFromCpuOnly, profileFromGpu, profileFromUnified } from "../lib/rig-store";

interface HardwareSelectorProps {
  catalog: CatalogBootstrap;
  profile: HardwareProfile;
  onSelectProfile: (profile: HardwareProfile) => void;
  shareUrl?: string;
}

const RAM_PRESETS = [16, 32, 64, 96, 128, 192, 256, 512];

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
  const [ramGb, setRamGb] = useState<number>(Math.round(profile.system_ram_bytes / 1024 ** 3));
  const [selectedCpuId, setSelectedCpuId] = useState<string>(initialCpu?.id ?? "");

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
      aria-label="Manual hardware configuration"
      className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">1. Choose or Configure Your Hardware</h2>
          <p className="text-xs text-[var(--color-muted)]">
            Active rig: <strong className="text-[var(--color-text)]">{profile.label}</strong> ·{" "}
            {Math.round(profile.system_ram_bytes / 1024 ** 3)} GiB RAM
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {shareUrl && (
            <button
              type="button"
              onClick={handleCopyShare}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--color-border)] hover:border-[var(--color-accent)] transition-colors cursor-pointer"
            >
              {copied ? "Copied Link!" : "Copy Share URL"}
            </button>
          )}
          <a
            href="/scanner"
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--color-border)] hover:border-[var(--color-accent)] text-[var(--color-accent)] transition-colors"
          >
            Scan Exact Hardware CLI
          </a>
        </div>
      </div>

      {/* Mode Tabs + Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              if (initialGpu)
                applyDiscrete(initialGpu, gpuCount, heterogeneous, secondGpuId, ramGb);
            }}
            className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
              profile.mode === "discrete"
                ? "bg-[var(--color-accent)] text-[var(--color-accent-contrast)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            Discrete GPU(s)
          </button>
          <button
            type="button"
            onClick={() => {
              if (initialUnified) onSelectProfile(profileFromUnified(initialUnified));
            }}
            className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
              profile.mode === "unified"
                ? "bg-[var(--color-accent)] text-[var(--color-accent-contrast)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            Apple Silicon / Unified
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeCpu) onSelectProfile(profileFromCpuOnly(activeCpu, ramGb));
            }}
            className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
              profile.mode === "cpu_only"
                ? "bg-[var(--color-accent)] text-[var(--color-accent-contrast)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            CPU + RAM Only
          </button>
        </div>

        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter GPUs or chips (e.g. 4090, M4 Max, 7900)..."
          aria-label="Filter hardware list"
          className="w-full sm:w-64 px-3 py-1.5 text-xs rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
        />
      </div>

      {profile.mode === "discrete" && initialGpu && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="block text-xs space-y-1 sm:col-span-2">
            <span className="text-[var(--color-muted)] font-medium">Primary GPU</span>
            <select
              value={initialGpu.id}
              onChange={(e) => {
                const picked = catalog.gpus.find((g) => g.id === e.target.value);
                if (picked) applyDiscrete(picked, gpuCount, heterogeneous, secondGpuId, ramGb);
              }}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
            >
              {filteredGpus.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.vram_gb} GB · {g.memory_bandwidth_gbps} GB/s)
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs space-y-1">
            <span className="text-[var(--color-muted)] font-medium">GPU Topology</span>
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
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
            >
              <option value="1">1x Single GPU</option>
              <option value="2">2x Identical GPUs</option>
              <option value="3">3x Identical GPUs</option>
              <option value="4">4x Identical GPUs</option>
              <option value="8">8x Node GPUs</option>
              <option value="hetero">Mixed / 2nd Different GPU</option>
            </select>
          </label>

          <label className="block text-xs space-y-1">
            <span className="text-[var(--color-muted)] font-medium">System RAM (GiB)</span>
            <div className="flex gap-1.5">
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
                className="w-24 px-2.5 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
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
                className="flex-1 px-2 py-2 text-xs rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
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

          {heterogeneous && (
            <label className="block text-xs space-y-1 sm:col-span-2">
              <span className="text-[var(--color-muted)] font-medium">Secondary GPU</span>
              <select
                value={secondGpuId}
                onChange={(e) => {
                  setSecondGpuId(e.target.value);
                  applyDiscrete(initialGpu, 2, true, e.target.value, ramGb);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
              >
                {filteredGpus.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.vram_gb} GB)
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="block text-xs space-y-1 sm:col-span-2">
            <span className="text-[var(--color-muted)] font-medium">
              Host CPU (for Hybrid CPU+GPU Offload)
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
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
            >
              {catalog.cpus.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.default_ram_bandwidth_gbps} GB/s · {c.simd_level.toUpperCase()})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {profile.mode === "unified" && initialUnified && (
        <label className="block text-xs space-y-1">
          <span className="text-[var(--color-muted)] font-medium">
            Unified Memory System (Apple Silicon / AMD Strix Halo / NVIDIA DGX Spark)
          </span>
          <select
            value={initialUnified.id}
            onChange={(e) => {
              const picked: UnifiedSystem | undefined = catalog.unified_systems.find(
                (u) => u.id === e.target.value,
              );
              if (picked) onSelectProfile(profileFromUnified(picked));
            }}
            className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
          >
            {filteredUnified.map((u) => (
              <option key={u.id} value={u.id}>
                {u.chip_name} — {u.tier_label} ({u.total_memory_gb} GB · {u.memory_bandwidth_gbps}{" "}
                GB/s · {u.gpu_cores} GPU cores)
              </option>
            ))}
          </select>
        </label>
      )}

      {profile.mode === "cpu_only" && activeCpu && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-xs space-y-1">
            <span className="text-[var(--color-muted)] font-medium">CPU Model</span>
            <select
              value={activeCpu.id}
              onChange={(e) => {
                setSelectedCpuId(e.target.value);
                const picked = catalog.cpus.find((c) => c.id === e.target.value);
                if (picked) onSelectProfile(profileFromCpuOnly(picked, ramGb));
              }}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)]"
            >
              {catalog.cpus.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.physical_cores}C · {c.default_ram_bandwidth_gbps} GB/s ·{" "}
                  {c.simd_level.toUpperCase()})
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs space-y-1">
            <span className="text-[var(--color-muted)] font-medium">System RAM (GiB)</span>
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
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] tabular-nums"
            />
          </label>
        </div>
      )}
    </section>
  );
}
