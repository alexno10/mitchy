import {
  getCatalogDb,
  gpus,
  llmModels,
  mapGpuRow,
  mapModelRow,
  mapUnifiedRow,
  mapVariantRow,
  modelVariants,
  unifiedSystems,
} from "@mitchy/db";
import { evaluateCompatibility, GIB } from "@mitchy/engine";
import { type HardwareProfile, RuntimeParamsSchema } from "@mitchy/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { apiError } from "../lib/errors";

export const evaluateRoutes = new Hono<{ Bindings: Env }>();

evaluateRoutes.get("/api/v1/evaluate", async (c) => {
  const hwSlug = c.req.query("hw")?.trim();
  const modelSlug = c.req.query("model")?.trim();
  if (!hwSlug || !modelSlug) {
    return apiError(c, 400, "VALIDATION_ERROR", "Both 'hw' and 'model' query params are required.");
  }

  const db = getCatalogDb(c.env.DB);
  const [gpuRows, unifiedRows, modelRows] = await Promise.all([
    db.select().from(gpus).where(eq(gpus.slug, hwSlug)).limit(1).all(),
    db.select().from(unifiedSystems).where(eq(unifiedSystems.slug, hwSlug)).limit(1).all(),
    db.select().from(llmModels).where(eq(llmModels.slug, modelSlug)).limit(1).all(),
  ]);

  const modelRow = modelRows[0];
  if (!modelRow) {
    return apiError(c, 404, "NOT_FOUND", `Model '${modelSlug}' not found.`);
  }

  const gpuRow = gpuRows[0];
  const unifiedRow = unifiedRows[0];
  if (!gpuRow && !unifiedRow) {
    return apiError(c, 404, "NOT_FOUND", `Hardware '${hwSlug}' not found.`);
  }

  const variantRows = await db
    .select()
    .from(modelVariants)
    .where(eq(modelVariants.modelId, modelRow.id))
    .all();
  const variants = variantRows.map(mapVariantRow);
  const model = mapModelRow(modelRow, variants);

  const gpuCountRaw = Number.parseInt(c.req.query("gpu_count") ?? "1", 10);
  const gpuCount = Number.isFinite(gpuCountRaw) ? Math.min(8, Math.max(1, gpuCountRaw)) : 1;
  const ramGbRaw = Number.parseFloat(c.req.query("ram_gb") ?? "64");
  const ramGb = Number.isFinite(ramGbRaw) && ramGbRaw > 0 ? ramGbRaw : 64;

  let profile: HardwareProfile;
  if (gpuRow) {
    const gpu = mapGpuRow(gpuRow);
    profile = {
      mode: "discrete",
      label: gpuCount > 1 ? `${gpuCount}x ${gpu.name}` : gpu.name,
      slug: gpu.slug,
      gpus: Array.from({ length: gpuCount }, () => ({
        id: gpu.id,
        slug: gpu.slug,
        vendor: gpu.vendor,
        name: gpu.name,
        vram_bytes: gpu.vram_gb * GIB,
        memory_bandwidth_gbps: gpu.memory_bandwidth_gbps,
        fp16_tflops: gpu.fp16_tflops,
        backend: gpu.primary_backend,
        pcie_gen: gpu.pcie_gen,
        pcie_lanes: gpu.pcie_lanes,
        nvlink: false,
      })),
      system_ram_bytes: ramGb * GIB,
      ram_bandwidth_gbps: 89.6,
    };
  } else {
    const unified = mapUnifiedRow(unifiedRow!);
    profile = {
      mode: "unified",
      label: `${unified.chip_name} (${unified.tier_label})`,
      slug: unified.slug,
      gpus: [],
      unified: {
        id: unified.id,
        slug: unified.slug,
        vendor: unified.vendor,
        chip_name: unified.chip_name,
        total_memory_bytes: unified.total_memory_gb * GIB,
        memory_bandwidth_gbps: unified.memory_bandwidth_gbps,
        gpu_cores: unified.gpu_cores,
        fp16_tflops: unified.fp16_tflops,
        default_vram_ratio: unified.default_vram_ratio,
        max_override_vram_ratio: unified.max_override_vram_ratio,
      },
      system_ram_bytes: unified.total_memory_gb * GIB,
      ram_bandwidth_gbps: unified.memory_bandwidth_gbps,
      os: unified.vendor === "apple" ? "macos" : "linux",
    };
  }

  const kvBoth = c.req.query("kv_quant");
  const rawParams = {
    quant_label: c.req.query("quant") ?? "Q4_K_M",
    context_length: c.req.query("ctx") ? Number.parseInt(c.req.query("ctx")!, 10) : undefined,
    engine: c.req.query("engine"),
    kv_quant_k: c.req.query("kv_quant_k") ?? kvBoth,
    kv_quant_v: c.req.query("kv_quant_v") ?? kvBoth,
    num_parallel: c.req.query("num_parallel")
      ? Number.parseInt(c.req.query("num_parallel")!, 10)
      : undefined,
    flash_attention: c.req.query("flash_attention")
      ? c.req.query("flash_attention") !== "false"
      : undefined,
    moe_expert_offload: c.req.query("moe_expert_offload") === "true",
    headless_gpu: c.req.query("headless_gpu") === "true",
    macos_sysctl_override: c.req.query("macos_sysctl_override") === "true",
  };

  const parsedParams = RuntimeParamsSchema.safeParse(
    Object.fromEntries(Object.entries(rawParams).filter(([, v]) => v !== undefined)),
  );
  if (!parsedParams.success) {
    return apiError(
      c,
      400,
      "VALIDATION_ERROR",
      "Invalid evaluation query parameters.",
      parsedParams.error.issues,
    );
  }

  const matchedVariant = variants.find(
    (v) =>
      v.quant_label.toUpperCase() === parsedParams.data.quant_label.toUpperCase() &&
      (!parsedParams.data.format || v.format === parsedParams.data.format),
  );

  const evaluation = evaluateCompatibility(
    profile,
    model,
    parsedParams.data,
    matchedVariant,
    variants,
  );

  return c.json(
    {
      hardware: profile,
      model: { slug: model.slug, name: model.name },
      params: parsedParams.data,
      ...evaluation,
    },
    200,
    {
      "Cache-Control": "public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400",
    },
  );
});
