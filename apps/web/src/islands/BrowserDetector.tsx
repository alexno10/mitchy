import { GIB } from "@mitchy/engine";
import type { CatalogBootstrap, HardwareProfile } from "@mitchy/schema";
import { useState } from "react";
import { CheckGlyph, ProbeGlyph } from "../components/Icons";
import { type BrowserDetectOutcome, detectBrowserHardware } from "../lib/detect";
import { findCandidateById } from "../lib/format";
import { profileFromGpu, profileFromUnified } from "../lib/rig-store";

interface BrowserDetectorProps {
  catalog: CatalogBootstrap;
  profile: HardwareProfile;
  onSelectProfile: (profile: HardwareProfile) => void;
  compact?: boolean;
}

const RAM_QUICK_CHOICES = [16, 32, 64, 128, 256];

export default function BrowserDetector({
  catalog,
  profile,
  onSelectProfile,
  compact = false,
}: BrowserDetectorProps) {
  const [detecting, setDetecting] = useState(false);
  const [outcome, setOutcome] = useState<BrowserDetectOutcome | null>(null);
  const [detectError, setDetectError] = useState<string | null>(null);

  async function handleDetect() {
    setDetecting(true);
    setDetectError(null);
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
    } catch {
      setOutcome(null);
      setDetectError(
        "Could not read graphics card info from this browser. Pick your computer manually below or try the Auto-Scan App.",
      );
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
    <div className={compact ? "space-y-3" : "mitchy-panel p-5 space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!compact && (
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold">Auto-Detect Your Graphics Card</h2>
            <p className="text-sm text-[var(--color-muted)]">
              Checks your GPU locally in your browser. Nothing leaves your device.
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={handleDetect}
          disabled={detecting}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 text-sm font-semibold rounded-[var(--radius-control)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] hover:bg-[var(--color-accent-hover)] active:opacity-90 disabled:opacity-50 transition-colors"
        >
          <ProbeGlyph className="w-4 h-4 shrink-0" />
          <span>{detecting ? "Checking GPU..." : "Auto-Detect My GPU"}</span>
        </button>
      </div>

      {detectError && (
        <div role="alert" className="mitchy-tag verdict-big px-4 py-3 text-sm space-y-1">
          <p className="font-semibold">Browser detection failed</p>
          <p>{detectError}</p>
        </div>
      )}

      {outcome && (
        <div
          role="status"
          className="border-t border-[var(--color-border)] pt-3.5 text-sm space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted)]">
            <span>
              Checked via{" "}
              <strong className="text-[var(--color-text)]">{outcome.source.toUpperCase()}</strong>
              {outcome.renderer ? " · Found: " : ""}
              {outcome.renderer && (
                <code className="px-1.5 py-0.5 mitchy-tag bg-[var(--color-surface-elevated)] text-[var(--color-text)]">
                  {outcome.renderer}
                </code>
              )}
            </span>
          </div>

          {outcome.isSoftwareRenderer && (
            <p className="text-[var(--verdict-slower-fg)] text-sm">
              Your browser hides graphics card details for privacy (common in Firefox or Brave).
              Pick your GPU or Mac below, or use the{" "}
              <a href="/scanner" className="underline font-semibold">
                Auto-Scan App
              </a>
              .
            </p>
          )}

          {!outcome.isSoftwareRenderer && outcome.match.status === "exact" && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-[var(--verdict-great-fg)] font-semibold">
                <CheckGlyph className="w-4 h-4 shrink-0" />
                <span>Loaded your hardware: {profile.label}</span>
              </div>
              {profile.mode === "discrete" && (
                <div className="space-y-2">
                  <p className="text-xs text-[var(--color-muted)]">
                    Browsers hide total RAM above 8 GB
                    {outcome.reportedDeviceMemoryGb !== undefined
                      ? ` (browser reported ${outcome.reportedDeviceMemoryGb} GB)`
                      : ""}
                    . Pick your computer&apos;s actual RAM for best accuracy:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {RAM_QUICK_CHOICES.map((gb) => {
                      const active = Math.round(profile.system_ram_bytes / GIB) === gb;
                      return (
                        <button
                          key={gb}
                          type="button"
                          onClick={() => pickRamForDiscrete(gb)}
                          className={`min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border text-xs font-semibold transition-colors ${
                            active
                              ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-text)]"
                              : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-accent)]"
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
            <div className="space-y-2.5">
              <p className="text-[var(--color-text)] font-medium text-sm">
                {outcome.renderer.toLowerCase().includes("apple")
                  ? "Safari/WebGPU hides the exact Apple Silicon chip and RAM tier. Pick your Mac configuration:"
                  : "Multiple VRAM variants share this renderer string. Pick your exact variant:"}
              </p>
              <div className="flex flex-wrap gap-2">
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
                      className="min-h-[44px] px-3.5 py-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-accent)] active:bg-[var(--color-surface-elevated)] text-xs font-semibold transition-colors"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!outcome.isSoftwareRenderer && outcome.match.status === "unmatched" && (
            <p className="text-[var(--verdict-slower-fg)] text-sm">
              We did not recognize that exact graphics card name automatically. Pick your GPU below
              or run the{" "}
              <a href="/scanner" className="underline font-semibold">
                Auto-Scan App
              </a>
              .
            </p>
          )}
        </div>
      )}
    </div>
  );
}
