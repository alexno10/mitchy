import { normalizeRuntimeParams } from "@mitchy/engine";
import type { CatalogBootstrap, HardwareProfile, RuntimeParams } from "@mitchy/schema";
import { useEffect, useMemo, useState } from "react";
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

  // Hydrate URL search params first, else saved localStorage rig; also refresh catalog in background
  useEffect(() => {
    let active = true;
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

    void fetchClientCatalog()
      .then((fresh) => {
        if (active && fresh.models.length > 0) {
          setCatalog(fresh);
        }
      })
      .catch(() => {
        // Keep initial SSR bootstrap snapshot when offline or API disabled
      });

    return () => {
      active = false;
    };
  }, []);

  // Persist user rig & update share link after hydration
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

  if (!activeModel) return null;

  return (
    <div className="space-y-8 sm:space-y-10">
      {/* Step 1: Pick Your Computer (with integrated 1-click Auto-Detect) */}
      <HardwareSelector
        catalog={catalog}
        profile={profile}
        onSelectProfile={setProfile}
        shareUrl={shareUrl}
      />

      {/* Step 2: Instant Plain-English Compatibility Answer & Copyable Command */}
      <div id="tuner-anchor" className="space-y-4 scroll-mt-20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-accent-soft)] text-[var(--color-accent)] text-xs font-bold">
              2
            </span>
            <h2 className="text-lg sm:text-xl font-bold tracking-tight">
              Can your PC run this model?
            </h2>
          </div>

          <label className="flex items-center gap-2.5 text-sm">
            <span className="text-[var(--color-muted)] font-medium shrink-0">Switch model:</span>
            <select
              aria-label="Choose AI model"
              value={activeModel.slug}
              onChange={(e) => setModelSlug(e.target.value)}
              className="min-h-[42px] px-3.5 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] cursor-pointer max-w-full"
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

      {/* Step 3: Visual Explorer of All 50 Latest Models */}
      <ModelExplorer
        models={catalog.models}
        profile={profile}
        params={params}
        selectedModelSlug={activeModel.slug}
        onSelectModel={(slug) => {
          setModelSlug(slug);
          const element = document.getElementById("tuner-anchor");
          element?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
      />
    </div>
  );
}
