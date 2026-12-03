import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export type ApiErrorCode =
  | "RATE_LIMITED"
  | "PAYLOAD_TOO_LARGE"
  | "VALIDATION_ERROR"
  | "TOKEN_NOT_FOUND"
  | "NOT_FOUND"
  | "INTERNAL_ERROR";

export function apiError(
  c: Context,
  status: ContentfulStatusCode,
  code: ApiErrorCode,
  message: string,
  details: unknown[] = [],
): Response {
  return c.json(
    {
      error: {
        code,
        message,
        details,
      },
    },
    status,
  );
}

export async function hmacHex(secret: string, value: string, bytesOut = 16): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret || "fallback-local-salt"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
  let hex = "";
  for (let i = 0; i < Math.min(bytesOut, sig.length); i++) {
    hex += sig[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  let hex = "";
  for (const byte of digest) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}
