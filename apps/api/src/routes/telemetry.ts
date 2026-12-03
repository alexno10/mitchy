import { recordUnknownGpuSighting } from "@mitchy/db";
import { UnknownGpuTelemetrySchema } from "@mitchy/schema";
import { Hono } from "hono";
import { apiError, sha256Hex } from "../lib/errors";
import { type BodyLimitVariables, bodyLimit16Kb } from "../middleware/body-limit";
import { rateLimitByIp } from "../middleware/rate-limit";

export const telemetryRoutes = new Hono<{ Bindings: Env; Variables: BodyLimitVariables }>();

function sanitizeRenderer(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[A-Za-z]:\\[^\s]+/g, "")
    .replace(/\/Users\/[^\s]+|\/home\/[^\s]+/g, "")
    .trim()
    .slice(0, 160);
}

telemetryRoutes.post(
  "/api/v1/telemetry/unknown-gpu",
  rateLimitByIp("TELEMETRY_LIMITER"),
  bodyLimit16Kb,
  async (c) => {
    const rawBody = c.get("parsedJsonBody");
    const parsed = UnknownGpuTelemetrySchema.safeParse(rawBody);
    if (!parsed.success) {
      return apiError(
        c,
        400,
        "VALIDATION_ERROR",
        "Invalid telemetry payload.",
        parsed.error.issues,
      );
    }

    const sanitizedName = sanitizeRenderer(parsed.data.renderer_string);
    if (!sanitizedName) {
      return apiError(c, 400, "VALIDATION_ERROR", "Empty renderer string after sanitization.");
    }

    const pciId = parsed.data.pci_id?.toLowerCase() ?? null;
    const fingerprint = await sha256Hex(`${pciId ?? ""}|${sanitizedName}`);
    const nowUnix = Math.floor(Date.now() / 1000);

    const outcome = await recordUnknownGpuSighting(c.env.DB, {
      fingerprint,
      pciId,
      sanitizedName,
      nowUnix,
    });

    return c.json(outcome, 202, {
      "Cache-Control": "no-store",
    });
  },
);
