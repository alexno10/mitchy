import { Hono } from "hono";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/v1/health", (c) => {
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

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
