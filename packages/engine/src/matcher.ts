import type { GpuAlias } from "@mitchy/schema";

export interface AliasMatchInput {
  pciId?: string;
  pciVendorId?: string;
  pciDeviceId?: string;
  renderer?: string;
}

export interface AliasMatchResult {
  status: "exact" | "ambiguous" | "unmatched";
  target_type?: "gpu" | "unified" | "family";
  target_id?: string;
  candidate_ids?: string[];
  matched_pattern?: string;
}

export function matchHardwareAlias(input: AliasMatchInput, aliases: GpuAlias[]): AliasMatchResult {
  const sorted = [...aliases].sort((a, b) => a.priority - b.priority);
  const pciNormalized = (
    input.pciId ??
    (input.pciVendorId && input.pciDeviceId ? `${input.pciVendorId}:${input.pciDeviceId}` : "")
  )
    .trim()
    .toLowerCase();
  const rendererRaw = (input.renderer ?? "").trim();
  const rendererLower = rendererRaw.toLowerCase();

  for (const rule of sorted) {
    const patternLower = rule.pattern.trim().toLowerCase();
    let matched = false;

    if (rule.match_type === "pci_id") {
      matched = pciNormalized.length > 0 && pciNormalized === patternLower;
    } else if (rule.match_type === "exact") {
      matched = rendererLower.length > 0 && rendererLower === patternLower;
    } else if (rule.match_type === "substring") {
      matched = rendererLower.length > 0 && rendererLower.includes(patternLower);
    } else if (rule.match_type === "regex") {
      try {
        const re = new RegExp(rule.pattern, "i");
        matched = rendererRaw.length > 0 && re.test(rendererRaw);
      } catch {
        matched = false;
      }
    }

    if (!matched) continue;

    if (rule.target_type === "family") {
      const candidateIds = rule.target_id
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        status: "ambiguous",
        target_type: "family",
        target_id: rule.target_id,
        candidate_ids: candidateIds,
        matched_pattern: rule.pattern,
      };
    }

    return {
      status: "exact",
      target_type: rule.target_type,
      target_id: rule.target_id,
    };
  }

  return { status: "unmatched" };
}
