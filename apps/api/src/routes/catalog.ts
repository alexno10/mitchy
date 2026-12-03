import {
  buildCatalogBootstrap,
  cpus,
  getCatalogDb,
  gpus,
  llmModels,
  mapCpuRow,
  mapGpuRow,
  mapModelRow,
  mapUnifiedRow,
  mapVariantRow,
  modelVariants,
  unifiedSystems,
} from "@mitchy/db";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, gt, inArray, like, lte, or } from "drizzle-orm";
import { Hono } from "hono";
import { apiError } from "../lib/errors";

export const catalogRoutes = new Hono<{ Bindings: Env }>();

const BOOTSTRAP_CACHE_CONTROL = "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400";

catalogRoutes.get("/api/v1/catalog/bootstrap", async (c) => {
  const cached = await c.env.CATALOG_KV.get("catalog:v1:bootstrap", {
    type: "text",
    cacheTtl: 3600,
  });
  if (cached !== null) {
    return new Response(cached, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": BOOTSTRAP_CACHE_CONTROL,
      },
    });
  }

  const snapshot = await buildCatalogBootstrap(c.env.DB);
  const serialized = JSON.stringify(snapshot);
  try {
    c.executionCtx.waitUntil(c.env.CATALOG_KV.put("catalog:v1:bootstrap", serialized));
  } catch {
    // Ignore when called outside an ExecutionContext
  }

  return new Response(serialized, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": BOOTSTRAP_CACHE_CONTROL,
    },
  });
});

catalogRoutes.get("/api/v1/hardware", async (c) => {
  const type = c.req.query("type");
  const vendor = c.req.query("vendor")?.toLowerCase();
  const q = c.req.query("q")?.trim();
  const db = getCatalogDb(c.env.DB);

  const includeGpu = !type || type === "gpu";
  const includeUnified = !type || type === "unified";
  const includeCpu = !type || type === "cpu";

  const [gpuRows, unifiedRows, cpuRows] = await Promise.all([
    includeGpu
      ? db
          .select()
          .from(gpus)
          .where(
            and(
              vendor ? eq(gpus.vendor, vendor) : undefined,
              q ? or(like(gpus.name, `%${q}%`), like(gpus.slug, `%${q}%`)) : undefined,
            ),
          )
          .orderBy(asc(gpus.popularityRank))
          .all()
      : Promise.resolve([]),
    includeUnified
      ? db
          .select()
          .from(unifiedSystems)
          .where(
            and(
              vendor ? eq(unifiedSystems.vendor, vendor) : undefined,
              q
                ? or(like(unifiedSystems.chipName, `%${q}%`), like(unifiedSystems.slug, `%${q}%`))
                : undefined,
            ),
          )
          .orderBy(asc(unifiedSystems.popularityRank))
          .all()
      : Promise.resolve([]),
    includeCpu
      ? db
          .select()
          .from(cpus)
          .where(
            and(
              vendor ? eq(cpus.vendor, vendor) : undefined,
              q ? or(like(cpus.name, `%${q}%`), like(cpus.slug, `%${q}%`)) : undefined,
            ),
          )
          .orderBy(asc(cpus.popularityRank))
          .all()
      : Promise.resolve([]),
  ]);

  return c.json(
    {
      gpus: gpuRows.map(mapGpuRow),
      unified_systems: unifiedRows.map(mapUnifiedRow),
      cpus: cpuRows.map(mapCpuRow),
    },
    200,
    {
      "Cache-Control": "public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400",
    },
  );
});

catalogRoutes.get("/api/v1/models", async (c) => {
  const q = c.req.query("q")?.trim();
  const arch = c.req.query("arch");
  const format = c.req.query("format");
  const maxParamsRaw = c.req.query("max_params");
  const cursorRaw = c.req.query("cursor");
  const limitRaw = Number.parseInt(c.req.query("limit") ?? "30", 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, limitRaw)) : 30;

  const db = getCatalogDb(c.env.DB);
  const conditions: SQL[] = [];

  if (q) {
    const cond = or(
      like(llmModels.name, `%${q}%`),
      like(llmModels.slug, `%${q}%`),
      like(llmModels.family, `%${q}%`),
    );
    if (cond) conditions.push(cond);
  }
  if (arch === "dense" || arch === "moe") {
    conditions.push(eq(llmModels.architectureType, arch));
  }
  if (maxParamsRaw) {
    const maxParams = Number.parseFloat(maxParamsRaw);
    if (Number.isFinite(maxParams) && maxParams > 0) {
      conditions.push(lte(llmModels.totalParamsB, maxParams));
    }
  }
  if (cursorRaw) {
    const cursorRank = Number.parseInt(cursorRaw, 10);
    if (Number.isFinite(cursorRank) && cursorRank > 0) {
      conditions.push(gt(llmModels.popularityRank, cursorRank));
    }
  }
  if (format) {
    const matchingModelRows = await db
      .selectDistinct({ modelId: modelVariants.modelId })
      .from(modelVariants)
      .where(eq(modelVariants.format, format))
      .all();
    const ids = matchingModelRows.map((r) => r.modelId);
    if (ids.length === 0) {
      return c.json({ items: [], next_cursor: null }, 200);
    }
    conditions.push(inArray(llmModels.id, ids));
  }

  const rows = await db
    .select()
    .from(llmModels)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(llmModels.popularityRank))
    .limit(limit + 1)
    .all();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const modelIds = pageRows.map((r) => r.id);

  const variants =
    modelIds.length > 0
      ? await db.select().from(modelVariants).where(inArray(modelVariants.modelId, modelIds)).all()
      : [];
  const variantMap = new Map<string, ReturnType<typeof mapVariantRow>[]>();
  for (const v of variants) {
    const arr = variantMap.get(v.modelId) ?? [];
    arr.push(mapVariantRow(v));
    variantMap.set(v.modelId, arr);
  }

  const lastRow = pageRows[pageRows.length - 1];
  return c.json(
    {
      items: pageRows.map((r) => mapModelRow(r, variantMap.get(r.id) ?? [])),
      next_cursor: hasMore && lastRow ? String(lastRow.popularityRank) : null,
    },
    200,
    {
      "Cache-Control": "public, max-age=900, s-maxage=1800, stale-while-revalidate=86400",
    },
  );
});

catalogRoutes.get("/api/v1/models/:slug", async (c) => {
  const slug = c.req.param("slug");
  const db = getCatalogDb(c.env.DB);

  const row = await db.select().from(llmModels).where(eq(llmModels.slug, slug)).limit(1).all();
  const modelRow = row[0];
  if (!modelRow) {
    return apiError(c, 404, "NOT_FOUND", `Model '${slug}' not found.`);
  }

  const variantRows = await db
    .select()
    .from(modelVariants)
    .where(eq(modelVariants.modelId, modelRow.id))
    .all();

  return c.json(mapModelRow(modelRow, variantRows.map(mapVariantRow)), 200, {
    "Cache-Control": "public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400",
  });
});
