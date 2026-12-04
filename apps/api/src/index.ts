import { Hono } from "hono";
import { cors } from "hono/cors";
import { apiError } from "./lib/errors";
import { catalogRoutes } from "./routes/catalog";
import { evaluateRoutes } from "./routes/evaluate";
import { healthRoutes } from "./routes/health";
import { scanRoutes } from "./routes/scan";
import { telemetryRoutes } from "./routes/telemetry";
import { runIncrementalSync } from "./sync/cron";

const app = new Hono<{ Bindings: Env }>();

app.use(
  "/api/*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type"],
    maxAge: 86400,
  }),
);

app.route("/", healthRoutes);
app.route("/", catalogRoutes);
app.route("/", evaluateRoutes);
app.route("/", scanRoutes);
app.route("/", telemetryRoutes);

app.notFound((c) => {
  return apiError(c, 404, "NOT_FOUND", `Route '${c.req.path}' not found.`);
});

app.onError((err, c) => {
  const message = err instanceof Error ? err.message : "Unexpected error";
  console.error(
    JSON.stringify({
      level: "error",
      message: "unhandled api error",
      path: c.req.path,
      method: c.req.method,
      error: message,
    }),
  );
  return apiError(c, 500, "INTERNAL_ERROR", "Internal server error.");
});

export default {
  fetch: app.fetch,
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runIncrementalSync(env));
  },
} satisfies ExportedHandler<Env>;
