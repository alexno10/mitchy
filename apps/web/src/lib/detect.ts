import { type AliasMatchResult, matchHardwareAlias } from "@mitchy/engine";
import type { GpuAlias } from "@mitchy/schema";

export interface BrowserDetectOutcome {
  source: "webgpu" | "webgl" | "none";
  renderer: string;
  pciId?: string;
  match: AliasMatchResult;
  isSoftwareRenderer: boolean;
  reportedDeviceMemoryGb?: number;
}

interface NavigatorGpu {
  requestAdapter?: () => Promise<{
    info?: {
      vendor?: string;
      architecture?: string;
      device?: string;
      description?: string;
    };
  } | null>;
}

const SOFTWARE_PATTERNS = ["swiftshader", "llvmpipe", "software", "microsoft basic render"];

export async function detectBrowserHardware(aliases: GpuAlias[]): Promise<BrowserDetectOutcome> {
  let renderer = "";
  let source: "webgpu" | "webgl" | "none" = "none";

  const nav = navigator as Navigator & { gpu?: NavigatorGpu; deviceMemory?: number };
  const reportedDeviceMemoryGb =
    typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined;

  if (nav.gpu?.requestAdapter) {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter?.info) {
        const parts = [adapter.info.description, adapter.info.device, adapter.info.vendor].filter(
          (x): x is string => Boolean(x && x.trim().length > 0),
        );
        if (parts.length > 0) {
          renderer = parts.join(" · ");
          source = "webgpu";
        }
      }
    } catch {
      // Fall back to WebGL2/WebGL
    }
  }

  if (!renderer) {
    try {
      const canvas = document.createElement("canvas");
      const gl =
        (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ??
        (canvas.getContext("webgl") as WebGLRenderingContext | null);
      if (gl) {
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        if (ext) {
          const unmasked = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
          if (typeof unmasked === "string" && unmasked.trim().length > 0) {
            renderer = unmasked.trim();
            source = "webgl";
          }
        }
      }
    } catch {
      // WebGL blocked or unavailable
    }
  }

  const lower = renderer.toLowerCase();
  const isSoftwareRenderer = !renderer || SOFTWARE_PATTERNS.some((p) => lower.includes(p));

  const match: AliasMatchResult = renderer
    ? matchHardwareAlias({ renderer }, aliases)
    : { status: "unmatched" };

  if (match.status === "unmatched" && renderer && !isSoftwareRenderer && source !== "none") {
    // Non-blocking, zero-PII unknown GPU sighting
    void fetch("/api/v1/telemetry/unknown-gpu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        renderer_string: renderer.slice(0, 256),
        source,
      }),
    }).catch(() => {});
  }

  return {
    source,
    renderer,
    match,
    isSoftwareRenderer,
    reportedDeviceMemoryGb,
  };
}
