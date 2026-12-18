import { normalizeRuntimeParams } from "@mitchy/engine";
import type { CatalogBootstrap, HardwareProfile, RuntimeParams } from "@mitchy/schema";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchClientCatalog } from "../lib/catalog-client";
import { pickDefaultGpu, pickDefaultModel } from "../lib/format";
import {
  buildShareUrl,
  hydrateRigFromUrl,
  loadSavedRig,
  profileFromGpu,
  saveRigToStorage,
} from "../lib/rig-store";
import HardwareSelector from "./HardwareSelector";
import InteractiveTuner from "./InteractiveTuner";
import ModelExplorer from "./ModelExplorer";

interface WorkbenchAppProps {
  initialCatalog: CatalogBootstrap;
}

export default function WorkbenchApp({ initialCatalog }: WorkbenchAppProps) {
  const [catalog, setCatalog] = useState<CatalogBootstrap>(initialCatalog);
  const [syncState, setSyncState] = useState<"idle" | "loading" | "error">("idle");

  const defaultGpu = useMemo(() => pickDefaultGpu(catalog.gpus), [catalog.gpus]);
  const defaultModel = useMemo(() => pickDefaultModel(catalog.models), [catalog.models]);

  const [profile, setProfile] = useState<HardwareProfile>(() =>
    defaultGpu
      ? profileFromGpu(defaultGpu, { ramGb: 64, cpu: catalog.cpus[0] })
      : {
          mode: "cpu_only",
          label: "Generic Workstation (64 GB RAM)",
          gpus: [],
          system_ram_bytes: 64 * 1024 ** 3,
          ram_bandwidth_gbps: 89.6,
        },
  );
  const [modelSlug, setModelSlug] = useState<string>(defaultModel?.slug ?? "");
  const [params, setParams] = useState<RuntimeParams>(() =>
    normalizeRuntimeParams({ engine: "ollama" }),
  );
  const [shareUrl, setShareUrl] = useState<string>("");
  const [hydrated, setHydrated] = useState(false);

  const refreshLiveCatalog = useCallback(async () => {
    setSyncState("loading");
    try {
      const fresh = await fetchClientCatalog();
      if (fresh.models.length > 0) {
        setCatalog(fresh);
      }
      setSyncState("idle");
    } catch {
      setSyncState("error");
    }
  }, []);

  useEffect(() => {
    const saved = loadSavedRig();
    const fromUrl = hydrateRigFromUrl(catalog, window.location.search);

    if (fromUrl?.profile) {
      setProfile(fromUrl.profile);
    } else if (saved?.profile) {
      setProfile(saved.profile);
    }

    if (fromUrl?.modelSlug && catalog.models.some((m) => m.slug === fromUrl.modelSlug)) {
      setModelSlug(fromUrl.modelSlug);
    } else if (saved?.modelSlug && catalog.models.some((m) => m.slug === saved.modelSlug)) {
      setModelSlug(saved.modelSlug);
    }

    if (fromUrl?.params) {
      setParams(normalizeRuntimeParams(fromUrl.params));
    } else if (saved?.params) {
      setParams(normalizeRuntimeParams(saved.params));
    }

    setHydrated(true);
    void refreshLiveCatalog();
  }, []);

  useEffect(() => {
    if (!hydrated || !modelSlug) return;
    const state = { profile, modelSlug, params };
    saveRigToStorage(state);
    setShareUrl(buildShareUrl(state));
  }, [hydrated, profile, modelSlug, params]);

  const activeModel = useMemo(
    () => catalog.models.find((m) => m.slug === modelSlug) ?? catalog.models[0],
    [catalog.models, modelSlug],
  );

  if (!activeModel) {
    return (
      <div className="mitchy-panel p-8 text-center space-y-3">
        <p className="text-base font-semibold">No models loaded yet</p>
        <p className="text-sm text-[var(--color-muted)]">
          Retry loading the model catalog from the server.
        </p>
        <button
          type="button"
          onClick={() => void refreshLiveCatalog()}
          className="min-h-[44px] px-4 py-2 rounded-[var(--radius-control)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] text-sm font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  function handlePickModel(slug: string) {
    setModelSlug(slug);
    const element = document.getElementById("tuner-anchor");
    if (!element) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "start" });
  }

  return (
    <div>
      {syncState === "error" && (
        <div
          role="status"
          className="mb-5 px-4 py-3 mitchy-tag verdict-slower text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2"
        >
          <span>Showing bundled catalog snapshot. Live refresh could not reach the server.</span>
          <button
            type="button"
            onClick={() => void refreshLiveCatalog()}
            className="min-h-[44px] px-3 font-semibold underline"
          >
            Retry refresh
          </button>
        </div>
      )}

      <div className="space-y-6">
        <HardwareSelector
          catalog={catalog}
          profile={profile}
          onSelectProfile={setProfile}
          shareUrl={shareUrl}
        />

        <div id="tuner-anchor" className="space-y-3 scroll-mt-20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight">Compatibility Result</h2>

            <label className="flex items-center gap-2.5 text-sm min-w-0 w-full sm:w-auto">
              <span className="text-[var(--color-muted)] font-medium shrink-0">Model:</span>
              <select
                aria-label="Choose AI model"
                value={activeModel.slug}
                onChange={(e) => setModelSlug(e.target.value)}
                className="min-h-[44px] min-w-0 flex-1 sm:flex-initial px-3.5 py-2 text-sm rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] max-w-full"
              >
                {catalog.models.map((m) => (
                  <option key={m.id} value={m.slug}>
                    {m.name} ({m.total_params_b}B)
                  </option>
                ))}
              </select>
            </label>
          </div>

          <InteractiveTuner
            profile={profile}
            model={activeModel}
            params={params}
            onParamsChange={setParams}
          />
        </div>
      </div>

      <div className="mt-14 pt-10 border-t border-[var(--color-border)]">
        <ModelExplorer
          models={catalog.models}
          profile={profile}
          params={params}
          selectedModelSlug={activeModel.slug}
          onSelectModel={handlePickModel}
        />
      </div>
    </div>
  );
}
