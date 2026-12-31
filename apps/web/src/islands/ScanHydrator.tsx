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
      params: normalizeRuntimeParams({ engine: "ollama" }),
    });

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
        // Server record expires automatically within 15 minutes even if DELETE fails
      });
  }, [token, matchedHardware, defaultModelSlug]);

  return (
    <div className="workbench-sheet p-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="type-heading status-text-great">
            {status === "done" ? "Hardware Scan Imported to Browser" : "Importing hardware scan..."}
          </h2>
          <p className="type-sm text-[var(--color-muted)]">
            Saved <strong className="text-[var(--color-text)]">{matchedHardware.label}</strong> into
            your browser&apos;s <code>localStorage</code> and stripped the single-use URL token.
            {deletedRemote
              ? " Temporary server scan record purged."
              : " Server record auto-expires within 15 minutes."}
          </p>
        </div>

        <a
          href="/"
          className="inline-flex items-center min-h-[44px] px-4 py-2 rounded-[var(--radius-control)] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] type-sm font-semibold hover:bg-[var(--color-accent-hover)] transition-[background-color] duration-150"
        >
          Open compatibility checker
        </a>
      </div>
    </div>
  );
}
