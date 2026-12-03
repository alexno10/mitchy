import { createMiddleware } from "hono/factory";
import { apiError, hmacHex } from "../lib/errors";

type LimiterBindingName =
  | "SCAN_WRITE_LIMITER"
  | "SCAN_GLOBAL_LIMITER"
  | "SCAN_READ_LIMITER"
  | "TELEMETRY_LIMITER";

export function rateLimitByIp(bindingName: LimiterBindingName) {
  return createMiddleware<{ Bindings: Env }>(async (c, next) => {
    const ip = c.req.header("cf-connecting-ip") ?? "127.0.0.1";
    const key = await hmacHex(c.env.RATE_LIMIT_SALT, `${bindingName}:${ip}`, 16);
    const limiter = c.env[bindingName];
    const result = await limiter.limit({ key });
    if (!result.success) {
      return apiError(c, 429, "RATE_LIMITED", "Too many requests. Please slow down.");
    }
    await next();
  });
}

export function rateLimitGlobal(bindingName: LimiterBindingName, key: string) {
  return createMiddleware<{ Bindings: Env }>(async (c, next) => {
    const limiter = c.env[bindingName];
    const result = await limiter.limit({ key });
    if (!result.success) {
      return apiError(c, 429, "RATE_LIMITED", "Service busy. Please retry shortly.");
    }
    await next();
  });
}
