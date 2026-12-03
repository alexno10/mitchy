import { normalizeRuntimeParams } from "@mitchy/engine";
import type { HardwareProfile } from "@mitchy/schema";
import { useEffect, useState } from "react";
import { saveRigToStorage } from "../lib/rig-store";

interface ScanHydratorProps {
  token: string;
  matchedHardware: HardwareProfile;
  defaultModelSlug: string;
}

export default function ScanHydrator({
  token,
  matchedHardware,
  defaultModelSlug,
}: ScanHydratorProps) {
  const [status, setStatus] = useState<"saving" | "done">("saving");
  const [deletedRemote, setDeletedRemote] = useState<boolean>(false);

  useEffect(() => {
    saveRigToStorage({
      profile: matchedHardware,
      modelSlug: defaultModelSlug,
      params: normalizeRuntimeParams(),
    });

    // Strip ephemeral token from browser address bar & history immediately
    if (window.location.pathname.startsWith("/scan/")) {
      window.history.replaceState({}, "", "/");
    }

    setStatus("done");

    void fetch(`/api/v1/scan/${encodeURIComponent(token)}`, {
      method: "DELETE",
    })
      .then((res) => {
        if (res.ok) setDeletedRemote(true);
      })
      .catch(() => {
        // Row automatically expires in D1 within 15 minutes even if DELETE fails
      });
  }, [token, matchedHardware, defaultModelSlug]);

  return (
    <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-emerald-400">
            {status === "done" ? "Hardware Scan Imported to Browser" : "Importing Hardware Scan..."}
          </h2>
          <p className="text-xs text-[var(--color-muted)]">
            Saved <strong>{matchedHardware.label}</strong> into your browser&apos;s{" "}
            <code>localStorage</code> and stripped the single-use URL token.
            {deletedRemote
              ? " Temporary server scan record purged."
              : " Server record auto-expires within 15 minutes."}
          </p>
        </div>

        <a
          href="/"
          className="px-4 py-2 rounded-lg bg-[var(--color-accent)] text-[var(--color-accent-contrast)] text-xs font-semibold hover:opacity-90 transition-opacity"
        >
          Open Interactive Workbench →
        </a>
      </div>
    </div>
  );
}
