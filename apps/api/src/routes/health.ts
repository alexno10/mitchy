import { Hono } from "hono";

export const healthRoutes = new Hono<{ Bindings: Env }>();

healthRoutes.get("/api/v1/health", (c) => {
  return c.json(
    {
      status: "ok",
      version: c.env.APP_VERSION,
    },
    200,
    {
      "Cache-Control": "no-store",
    },
  );
});
