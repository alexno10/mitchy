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
import BrowserDetector from "./BrowserDetector";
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
  const [params, setParams] = useState<RuntimeParams>(() => normalizeRuntimeParams());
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
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8">
          <HardwareSelector
            catalog={catalog}
            profile={profile}
            onSelectProfile={setProfile}
            shareUrl={shareUrl}
          />
        </div>
        <div className="lg:col-span-4">
          <BrowserDetector catalog={catalog} profile={profile} onSelectProfile={setProfile} />
        </div>
      </div>

      {/* Model Switcher + Interactive Tuner */}
      <div id="tuner-anchor" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">3. Inspect Model & Tune Quantization / Context</h2>
          <label className="flex items-center gap-2 text-xs">
            <span className="text-[var(--color-muted)] font-medium">Active Model:</span>
            <select
              value={activeModel.slug}
              onChange={(e) => setModelSlug(e.target.value)}
              className="px-3 py-1.5 text-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
            >
              {catalog.models.map((m) => (
                <option key={m.id} value={m.slug}>
                  {m.name} ({m.total_params_b}B {m.architecture_type})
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

      <ModelExplorer
        models={catalog.models}
        profile={profile}
        params={params}
        selectedModelSlug={activeModel.slug}
        onSelectModel={(slug) => {
          setModelSlug(slug);
          const element = document.getElementById("tuner-anchor");
          element?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }}
      />
    </div>
  );
}
