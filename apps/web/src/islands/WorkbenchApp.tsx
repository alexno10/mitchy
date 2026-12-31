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
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-10">
        <div className="workbench-sheet p-8 text-center space-y-3">
          <p className="type-body font-semibold">No models loaded yet</p>
          <p className="type-body text-[var(--color-muted)]">
            Retry loading the model catalog from the server.
          </p>
          <button
            type="button"
            onClick={() => void refreshLiveCatalog()}
            className="min-h-[44px] px-4 py-2 rounded-[var(--radius-control)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] type-sm font-semibold"
          >
            Retry
          </button>
        </div>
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
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-12">
        {syncState === "error" && (
          <div
            role="status"
            className="mb-4 px-4 py-3 rounded-[var(--radius-control)] status-cell-slower type-sm flex flex-wrap items-center justify-between gap-2"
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

        <div className="workbench-sheet overflow-hidden">
          <HardwareSelector
            catalog={catalog}
            profile={profile}
            onSelectProfile={setProfile}
            shareUrl={shareUrl}
            embedded={true}
          />

          <div id="tuner-anchor" className="scroll-mt-20">
            <InteractiveTuner
              profile={profile}
              model={activeModel}
              params={params}
              onParamsChange={setParams}
              embedded={true}
              models={catalog.models}
              onSelectModel={setModelSlug}
            />
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--color-border)] bg-[var(--color-bg)]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
          <ModelExplorer
            models={catalog.models}
            profile={profile}
            params={params}
            selectedModelSlug={activeModel.slug}
            onSelectModel={handlePickModel}
          />
        </div>
      </div>
    </div>
  );
}
