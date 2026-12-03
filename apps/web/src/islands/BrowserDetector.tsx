import { GIB } from "@mitchy/engine";
import type { CatalogBootstrap, HardwareProfile } from "@mitchy/schema";
import { useState } from "react";
import { type BrowserDetectOutcome, detectBrowserHardware } from "../lib/detect";
import { findCandidateById } from "../lib/format";
import { profileFromGpu, profileFromUnified } from "../lib/rig-store";

interface BrowserDetectorProps {
  catalog: CatalogBootstrap;
  profile: HardwareProfile;
  onSelectProfile: (profile: HardwareProfile) => void;
}

const RAM_QUICK_CHOICES = [16, 32, 64, 128, 256];

export default function BrowserDetector({
  catalog,
  profile,
  onSelectProfile,
}: BrowserDetectorProps) {
  const [detecting, setDetecting] = useState(false);
  const [outcome, setOutcome] = useState<BrowserDetectOutcome | null>(null);

  async function handleDetect() {
    setDetecting(true);
    try {
      const res = await detectBrowserHardware(catalog.aliases);
      setOutcome(res);
      if (res.match.status === "exact" && res.match.target_id) {
        const candidate = findCandidateById(catalog, res.match.target_id);
        if (candidate?.kind === "gpu") {
          const ramGb = Math.max(16, Math.round(profile.system_ram_bytes / GIB));
          onSelectProfile(profileFromGpu(candidate.item, { ramGb }));
        } else if (candidate?.kind === "unified") {
          onSelectProfile(profileFromUnified(candidate.item));
        }
      }
    } finally {
      setDetecting(false);
    }
  }

  function pickRamForDiscrete(ramGb: number) {
    if (profile.mode !== "discrete" || profile.gpus.length === 0) return;
    onSelectProfile({
      ...profile,
      system_ram_bytes: ramGb * GIB,
    });
  }

  return (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">2. Quick Browser Hardware Detect</h2>
          <p className="text-xs text-[var(--color-muted)]">
            Probes WebGPU / WebGL renderer locally in your browser (zero PII leaves your machine).
          </p>
        </div>
        <button
          type="button"
          onClick={handleDetect}
          disabled={detecting}
          className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--color-accent)] text-[var(--color-accent-contrast)] hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
        >
          {detecting ? "Probing GPU..." : "Auto-Detect My GPU"}
        </button>
      </div>

      {outcome && (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Source:</strong> {outcome.source.toUpperCase()}
              {outcome.renderer ? ` · Renderer: ` : ""}
              {outcome.renderer && <code>{outcome.renderer}</code>}
            </span>
          </div>

          {outcome.isSoftwareRenderer && (
            <p className="text-amber-400">
              Browser reported a masked or software renderer (common in Firefox/Brave
              anti-fingerprinting). Select your GPU manually above or run the native{" "}
              <a href="/scanner" className="underline">
                CLI Hardware Scanner
              </a>
              .
            </p>
          )}

          {!outcome.isSoftwareRenderer && outcome.match.status === "exact" && (
            <div className="space-y-2">
              <p className="text-emerald-400 font-medium">
                Matched hardware profile loaded: {profile.label}.
              </p>
              {profile.mode === "discrete" && (
                <div className="space-y-1.5">
                  <p className="text-[var(--color-muted)]">
                    Browsers cap <code>navigator.deviceMemory</code> at 8 GB
                    {outcome.reportedDeviceMemoryGb !== undefined
                      ? ` (reported: ${outcome.reportedDeviceMemoryGb} GB)`
                      : ""}
                    . Confirm your actual System RAM for hybrid offload accuracy:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {RAM_QUICK_CHOICES.map((gb) => {
                      const active = Math.round(profile.system_ram_bytes / GIB) === gb;
                      return (
                        <button
                          key={gb}
                          type="button"
                          onClick={() => pickRamForDiscrete(gb)}
                          className={`px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer ${
                            active
                              ? "border-[var(--color-accent)] bg-[var(--color-accent)]/15 text-[var(--color-accent)]"
                              : "border-[var(--color-border)] hover:border-[var(--color-accent)]"
                          }`}
                        >
                          {gb} GB RAM
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {!outcome.isSoftwareRenderer && outcome.match.status === "ambiguous" && (
            <div className="space-y-2">
              <p className="text-sky-400 font-medium">
                {outcome.renderer.toLowerCase().includes("apple")
                  ? "Safari/WebGPU hides the exact Apple Silicon chip and RAM tier. Pick your Mac configuration:"
                  : "Multiple VRAM variants share this renderer string. Pick your exact variant:"}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(outcome.match.candidate_ids ?? []).map((id) => {
                  const candidate = findCandidateById(catalog, id);
                  if (!candidate) return null;
                  const label =
                    candidate.kind === "gpu"
                      ? `${candidate.item.name} (${candidate.item.vram_gb} GB)`
                      : `${candidate.item.chip_name} ${candidate.item.tier_label}`;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        if (candidate.kind === "gpu") {
                          onSelectProfile(
                            profileFromGpu(candidate.item, {
                              ramGb: Math.max(16, Math.round(profile.system_ram_bytes / GIB)),
                            }),
                          );
                        } else {
                          onSelectProfile(profileFromUnified(candidate.item));
                        }
                      }}
                      className="px-2.5 py-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-accent)] text-xs font-medium cursor-pointer"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!outcome.isSoftwareRenderer && outcome.match.status === "unmatched" && (
            <p className="text-amber-400">
              Unrecognized GPU renderer string — logged anonymously (zero PII) so we can expand
              coverage. Pick your hardware manually above or run the{" "}
              <a href="/scanner" className="underline">
                CLI Hardware Scanner
              </a>
              .
            </p>
          )}
        </div>
      )}
    </div>
  );
}
