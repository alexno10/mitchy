import { createMiddleware } from "hono/factory";
import { apiError } from "../lib/errors";

export const MAX_SCAN_BODY_BYTES = 16 * 1024; // 16 KiB

export interface BodyLimitVariables {
  parsedJsonBody: unknown;
}

export const bodyLimit16Kb = createMiddleware<{
  Bindings: Env;
  Variables: BodyLimitVariables;
}>(async (c, next) => {
  const clHeader = c.req.header("content-length");
  if (clHeader !== undefined) {
    const cl = Number.parseInt(clHeader, 10);
    if (Number.isFinite(cl) && cl > MAX_SCAN_BODY_BYTES) {
      return apiError(c, 413, "PAYLOAD_TOO_LARGE", "Request body exceeds 16 KiB limit.");
    }
  }

  const bodyStream = c.req.raw.body;
  if (!bodyStream) {
    return apiError(c, 400, "VALIDATION_ERROR", "Missing JSON request body.");
  }

  const reader = bodyStream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_SCAN_BODY_BYTES) {
        await reader.cancel("Payload exceeds 16 KiB cap");
        return apiError(c, 413, "PAYLOAD_TOO_LARGE", "Request body exceeds 16 KiB limit.");
      }
      chunks.push(value);
    }
  } catch {
    return apiError(c, 400, "VALIDATION_ERROR", "Failed to read request body stream.");
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(combined);
    parsed = JSON.parse(text);
  } catch {
    return apiError(c, 400, "VALIDATION_ERROR", "Malformed UTF-8 JSON body.");
  }

  c.set("parsedJsonBody", parsed);
  await next();
});
