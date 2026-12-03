import type {
  ArchitectureType,
  AttentionType,
  Backend,
  CatalogBootstrap,
  CatalogModelEntry,
  Cpu,
  CpuVendor,
  Engine,
  Gpu,
  GpuAlias,
  ModelFormat,
  ModelVariant,
  QualityTier,
  SeoIndex,
  SimdLevel,
  UnifiedSystem,
  Vendor,
} from "@mitchy/schema";
import { and, asc, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { type DrizzleD1Database, drizzle } from "drizzle-orm/d1";
import {
  cpus,
  ephemeralScans,
  gpuAliases,
  gpus,
  llmModels,
  modelVariants,
  schema,
  syncState,
  unifiedSystems,
  unknownGpuSightings,
} from "./schema";

export type MitchyDb = DrizzleD1Database<typeof schema>;

function sessionAsD1Client(d1: D1Database, session: D1DatabaseSession): D1Database {
  return {
    prepare: (query: string) => session.prepare(query),
    batch: <T = unknown>(statements: D1PreparedStatement[]) => session.batch<T>(statements),
    exec: (query: string) => d1.exec(query),
    withSession: (constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint) =>
      d1.withSession(constraintOrBookmark),
    dump: () => d1.dump(),
  };
}

export function getCatalogDb(d1: D1Database): MitchyDb {
  const session = d1.withSession("first-unconstrained");
  return drizzle(sessionAsD1Client(d1, session), { schema });
}

export function getPrimaryDb(d1: D1Database): MitchyDb {
  const session = d1.withSession("first-primary");
  return drizzle(sessionAsD1Client(d1, session), { schema });
}

export function mapGpuRow(row: typeof gpus.$inferSelect): Gpu {
  return {
    id: row.id,
    slug: row.slug,
    vendor: row.vendor as Vendor,
    name: row.name,
    architecture: row.architecture,
    vram_gb: row.vramGb,
    memory_bandwidth_gbps: row.memoryBandwidthGbps,
    fp16_tflops: row.fp16Tflops,
    primary_backend: row.primaryBackend as Backend,
    pcie_gen: row.pcieGen,
    pcie_lanes: row.pcieLanes,
    is_mobile: row.isMobile,
    is_datacenter: row.isDatacenter,
    popularity_rank: row.popularityRank,
  };
}

export function mapUnifiedRow(row: typeof unifiedSystems.$inferSelect): UnifiedSystem {
  return {
    id: row.id,
    slug: row.slug,
    vendor: row.vendor as Vendor,
    chip_name: row.chipName,
    tier_label: row.tierLabel,
    total_memory_gb: row.totalMemoryGb,
    memory_bandwidth_gbps: row.memoryBandwidthGbps,
    gpu_cores: row.gpuCores,
    fp16_tflops: row.fp16Tflops,
    default_vram_ratio: row.defaultVramRatio,
    max_override_vram_ratio: row.maxOverrideVramRatio,
    supported_engines: JSON.parse(row.supportedEnginesJson) as Engine[],
    popularity_rank: row.popularityRank,
  };
}

export function mapCpuRow(row: typeof cpus.$inferSelect): Cpu {
  return {
    id: row.id,
    slug: row.slug,
    vendor: row.vendor as CpuVendor,
    name: row.name,
    physical_cores: row.physicalCores,
    logical_threads: row.logicalThreads,
    simd_level: row.simdLevel as SimdLevel,
    memory_channels: row.memoryChannels,
    ram_type: row.ramType,
    default_ram_bandwidth_gbps: row.defaultRamBandwidthGbps,
    popularity_rank: row.popularityRank,
  };
}

export function mapAliasRow(row: typeof gpuAliases.$inferSelect): GpuAlias {
  return {
    id: row.id,
    target_type: row.targetType as GpuAlias["target_type"],
    target_id: row.targetId,
    match_type: row.matchType as GpuAlias["match_type"],
    pattern: row.pattern,
    priority: row.priority,
  };
}

export function mapVariantRow(row: typeof modelVariants.$inferSelect): ModelVariant {
  return {
    id: row.id,
    model_id: row.modelId,
    format: row.format as ModelFormat,
    quant_label: row.quantLabel,
    bits_per_weight: row.bitsPerWeight,
    file_size_bytes: row.fileSizeBytes,
    shard_count: row.shardCount,
    hf_repo: row.hfRepo,
    hf_filename: row.hfFilename,
    ollama_tag: row.ollamaTag,
    quality_tier: row.qualityTier as QualityTier,
    is_recommended: row.isRecommended,
  };
}

export function mapModelRow(
  row: typeof llmModels.$inferSelect,
  variants: ModelVariant[] = [],
): CatalogModelEntry {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    family: row.family,
    organization: row.organization,
    hf_base_repo: row.hfBaseRepo,
    architecture_type: row.architectureType as ArchitectureType,
    attention_type: row.attentionType as AttentionType,
    total_params_b: row.totalParamsB,
    active_params_b: row.activeParamsB,
    num_experts: row.numExperts,
    num_active_experts: row.numActiveExperts,
    num_layers: row.numLayers,
    num_swa_layers: row.numSwaLayers,
    sliding_window_size: row.slidingWindowSize,
    num_ssm_layers: row.numSsmLayers,
    hidden_size: row.hiddenSize,
    num_attention_heads: row.numAttentionHeads,
    num_kv_heads: row.numKvHeads,
    head_dim: row.headDim,
    kv_lora_rank: row.kvLoraRank,
    qk_rope_head_dim: row.qkRopeHeadDim,
    ssm_state_bytes_per_layer: row.ssmStateBytesPerLayer,
    vocab_size: row.vocabSize,
    max_context_length: row.maxContextLength,
    license: row.license,
    hf_downloads_30d: row.hfDownloads30d,
    hf_likes: row.hfLikes,
    popularity_rank: row.popularityRank,
    verified_specs: row.verifiedSpecs,
    variants,
  };
}

export async function buildCatalogBootstrap(d1: D1Database): Promise<CatalogBootstrap> {
  const db = getCatalogDb(d1);
  const [gpuRows, unifiedRows, cpuRows, aliasRows, modelRows] = await Promise.all([
    db.select().from(gpus).orderBy(asc(gpus.popularityRank)).all(),
    db.select().from(unifiedSystems).orderBy(asc(unifiedSystems.popularityRank)).all(),
    db.select().from(cpus).orderBy(asc(cpus.popularityRank)).limit(50).all(),
    db.select().from(gpuAliases).orderBy(asc(gpuAliases.priority)).all(),
    db.select().from(llmModels).orderBy(asc(llmModels.popularityRank)).limit(150).all(),
  ]);

  const modelIds = modelRows.map((m) => m.id);
  const variantRows =
    modelIds.length > 0
      ? await db.select().from(modelVariants).where(inArray(modelVariants.modelId, modelIds)).all()
      : [];

  const variantsByModel = new Map<string, ModelVariant[]>();
  for (const row of variantRows) {
    const list = variantsByModel.get(row.modelId) ?? [];
    list.push(mapVariantRow(row));
    variantsByModel.set(row.modelId, list);
  }

  return {
    version: 1,
    generated_at: Math.floor(Date.now() / 1000),
    gpus: gpuRows.map(mapGpuRow),
    unified_systems: unifiedRows.map(mapUnifiedRow),
    cpus: cpuRows.map(mapCpuRow),
    models: modelRows.map((m) => mapModelRow(m, variantsByModel.get(m.id) ?? [])),
    aliases: aliasRows.map(mapAliasRow),
  };
}

export async function buildSeoIndex(d1: D1Database, maxPairs = 5000): Promise<SeoIndex> {
  const db = getCatalogDb(d1);
  const [gpuRows, unifiedRows, modelRows] = await Promise.all([
    db.select().from(gpus).orderBy(asc(gpus.popularityRank)).limit(80).all(),
    db.select().from(unifiedSystems).orderBy(asc(unifiedSystems.popularityRank)).limit(45).all(),
    db.select().from(llmModels).orderBy(asc(llmModels.popularityRank)).limit(80).all(),
  ]);

  const hwEntries = [
    ...gpuRows.map((g) => ({
      slug: g.slug,
      type: "gpu" as const,
      rank: g.popularityRank,
    })),
    ...unifiedRows.map((u) => ({
      slug: u.slug,
      type: "unified" as const,
      rank: u.popularityRank,
    })),
  ];

  const pairs: SeoIndex["pairs"] = [];
  for (const hw of hwEntries) {
    for (const model of modelRows) {
      pairs.push({
        hw_slug: hw.slug,
        hw_type: hw.type,
        model_slug: model.slug,
        score: 1 / (hw.rank * 0.6 + model.popularityRank * 0.4),
      });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  return {
    version: 1,
    generated_at: Math.floor(Date.now() / 1000),
    pairs: pairs.slice(0, maxPairs),
  };
}

export async function insertEphemeralScan(
  d1: D1Database,
  record: {
    token: string;
    payloadJson: string;
    matchedHardwareJson: string;
    createdAt: number;
    expiresAt: number;
  },
): Promise<void> {
  const db = getPrimaryDb(d1);
  await db.insert(ephemeralScans).values(record).run();
}

export async function getEphemeralScan(
  d1: D1Database,
  token: string,
  nowUnix: number,
  consume = false,
): Promise<typeof ephemeralScans.$inferSelect | null> {
  const db = getPrimaryDb(d1);
  if (consume) {
    const deleted = await db
      .delete(ephemeralScans)
      .where(and(eq(ephemeralScans.token, token), gt(ephemeralScans.expiresAt, nowUnix)))
      .returning()
      .all();
    return deleted[0] ?? null;
  }
  const found = await db
    .select()
    .from(ephemeralScans)
    .where(and(eq(ephemeralScans.token, token), gt(ephemeralScans.expiresAt, nowUnix)))
    .limit(1)
    .all();
  return found[0] ?? null;
}

export async function deleteEphemeralScan(d1: D1Database, token: string): Promise<boolean> {
  const db = getPrimaryDb(d1);
  const deleted = await db
    .delete(ephemeralScans)
    .where(eq(ephemeralScans.token, token))
    .returning({ token: ephemeralScans.token })
    .all();
  return deleted.length > 0;
}

export async function pruneExpiredScans(d1: D1Database, nowUnix: number): Promise<number> {
  const db = getPrimaryDb(d1);
  const deleted = await db
    .delete(ephemeralScans)
    .where(lte(ephemeralScans.expiresAt, nowUnix))
    .returning({ token: ephemeralScans.token })
    .all();
  return deleted.length;
}

const MAX_UNKNOWN_SIGHTINGS = 500;

export async function recordUnknownGpuSighting(
  d1: D1Database,
  input: {
    fingerprint: string;
    pciId?: string | null;
    sanitizedName: string;
    nowUnix: number;
  },
): Promise<{ recorded: boolean; capped: boolean }> {
  const db = getPrimaryDb(d1);
  const existing = await db
    .select({ fingerprint: unknownGpuSightings.fingerprint })
    .from(unknownGpuSightings)
    .where(eq(unknownGpuSightings.fingerprint, input.fingerprint))
    .limit(1)
    .all();

  if (existing.length > 0) {
    await db
      .update(unknownGpuSightings)
      .set({
        sightingsCount: sql`${unknownGpuSightings.sightingsCount} + 1`,
        lastSeenAt: input.nowUnix,
      })
      .where(eq(unknownGpuSightings.fingerprint, input.fingerprint))
      .run();
    return { recorded: true, capped: false };
  }

  const countRes = await db
    .select({ count: sql<number>`count(*)` })
    .from(unknownGpuSightings)
    .all();
  const totalRows = Number(countRes[0]?.count ?? 0);
  if (totalRows >= MAX_UNKNOWN_SIGHTINGS) {
    return { recorded: false, capped: true };
  }

  await db
    .insert(unknownGpuSightings)
    .values({
      fingerprint: input.fingerprint,
      pciId: input.pciId ?? null,
      sanitizedName: input.sanitizedName,
      sightingsCount: 1,
      lastSeenAt: input.nowUnix,
    })
    .onConflictDoNothing()
    .run();

  return { recorded: true, capped: false };
}

export async function listTopUnknownSightings(d1: D1Database, limit = 20) {
  const db = getCatalogDb(d1);
  return db
    .select()
    .from(unknownGpuSightings)
    .orderBy(desc(unknownGpuSightings.sightingsCount))
    .limit(limit)
    .all();
}

export {
  cpus,
  ephemeralScans,
  gpuAliases,
  gpus,
  llmModels,
  modelVariants,
  schema,
  syncState,
  unifiedSystems,
  unknownGpuSightings,
};
