import { getPrimaryDb, llmModels, modelVariants, pruneExpiredScans, syncState } from "@mitchy/db";
import { asc, eq } from "drizzle-orm";
import {
  BudgetedFetcher,
  fetchGgufHeaderMetadata,
  fetchModelConfig,
  fetchModelStats,
  fetchModelTree,
  type HfConfigSpecs,
} from "./hf-client";
import { rebuildCatalogSnapshots } from "./snapshot";

export interface SyncRunSummary {
  expiredScansPruned: number;
  modelsProcessed: number;
  nextCursor: number;
  subrequests: number;
  kvWrites: number;
}

export async function runIncrementalSync(
  env: Env,
  options?: {
    fetchImpl?: typeof fetch;
    batchSize?: number;
    nowUnix?: number;
  },
): Promise<SyncRunSummary> {
  const nowUnix = options?.nowUnix ?? Math.floor(Date.now() / 1000);
  const batchSize = Math.max(1, Math.min(12, options?.batchSize ?? 10));
  const fetcher = new BudgetedFetcher(options?.fetchImpl ?? fetch);

  // 1. Prune expired ephemeral_scans rows (single D1 DELETE query)
  const expiredScansPruned = await pruneExpiredScans(env.DB, nowUnix);

  const db = getPrimaryDb(env.DB);
  const stateRows = await db
    .select()
    .from(syncState)
    .where(eq(syncState.jobKey, "hf_incremental"))
    .limit(1)
    .all();

  const currentCursor = stateRows[0]?.cursorIndex ?? 0;
  const previousTotalUpserted = stateRows[0]?.modelsUpsertedTotal ?? 0;

  const allModels = await db.select().from(llmModels).orderBy(asc(llmModels.popularityRank)).all();

  let modelsProcessed = 0;
  let nextCursor = 0;

  if (allModels.length > 0) {
    const startIdx = currentCursor % allModels.length;
    const slice = allModels.slice(startIdx, startIdx + batchSize);

    for (const model of slice) {
      // Reserve at least 4 subrequests (stats + config + tree + optional GGUF Range) before starting
      if (fetcher.remaining < 4) break;

      const repo = model.hfBaseRepo;
      const stats = await fetchModelStats(fetcher, repo);
      let specs: HfConfigSpecs | null = await fetchModelConfig(fetcher, repo);
      const tree = await fetchModelTree(fetcher, repo);

      if (!specs && !model.verifiedSpecs && tree.firstGgufPath && fetcher.remaining >= 1) {
        specs = await fetchGgufHeaderMetadata(fetcher, repo, tree.firstGgufPath);
      }

      // Upsert discovered HF file variants
      for (const variant of tree.variants) {
        const variantId = `${model.id}__${variant.format}__${variant.quant_label}`;
        await db
          .insert(modelVariants)
          .values({
            id: variantId,
            modelId: model.id,
            format: variant.format,
            quantLabel: variant.quant_label,
            bitsPerWeight: variant.bits_per_weight,
            fileSizeBytes: variant.file_size_bytes,
            shardCount: variant.shard_count,
            hfRepo: repo,
            hfFilename: variant.hf_filename,
            ollamaTag: null,
            qualityTier: variant.quality_tier,
            isRecommended: variant.is_recommended,
            syncedAt: nowUnix,
          })
          .onConflictDoUpdate({
            target: modelVariants.id,
            set: {
              fileSizeBytes: variant.file_size_bytes,
              shardCount: variant.shard_count,
              hfFilename: variant.hf_filename,
              syncedAt: nowUnix,
            },
          })
          .run();
      }

      // Immutability guardrail: NEVER overwrite architectural columns when verified_specs === true
      const baseUpdate: Partial<typeof llmModels.$inferInsert> = {
        updatedAt: nowUnix,
        ...(stats
          ? {
              hfDownloads30d: stats.downloads,
              hfLikes: stats.likes,
            }
          : {}),
      };

      if (!model.verifiedSpecs && specs) {
        if (specs.num_layers) baseUpdate.numLayers = specs.num_layers;
        if (specs.num_attention_heads) baseUpdate.numAttentionHeads = specs.num_attention_heads;
        if (specs.num_kv_heads) baseUpdate.numKvHeads = specs.num_kv_heads;
        if (specs.hidden_size) baseUpdate.hiddenSize = specs.hidden_size;
        if (specs.max_context_length) baseUpdate.maxContextLength = specs.max_context_length;
        if (specs.num_experts) baseUpdate.numExperts = specs.num_experts;
        if (specs.num_active_experts) baseUpdate.numActiveExperts = specs.num_active_experts;
      }

      await db.update(llmModels).set(baseUpdate).where(eq(llmModels.id, model.id)).run();
      modelsProcessed += 1;
    }

    const endIdx = startIdx + modelsProcessed;
    nextCursor = endIdx >= allModels.length ? 0 : endIdx;
  }

  // Advance cursor in D1 sync_state
  await db
    .insert(syncState)
    .values({
      jobKey: "hf_incremental",
      cursorIndex: nextCursor,
      lastRunStatus: "ok",
      modelsUpsertedTotal: previousTotalUpserted + modelsProcessed,
      lastRunAt: nowUnix,
      lastError: null,
      poolJson: null,
    })
    .onConflictDoUpdate({
      target: syncState.jobKey,
      set: {
        cursorIndex: nextCursor,
        lastRunStatus: "ok",
        modelsUpsertedTotal: previousTotalUpserted + modelsProcessed,
        lastRunAt: nowUnix,
        lastError: null,
      },
    })
    .run();

  // Rebuild compact CATALOG_KV snapshots (2 KV writes per run)
  const snapshotStats = await rebuildCatalogSnapshots(env.DB, env.CATALOG_KV);

  console.log(
    JSON.stringify({
      level: "info",
      message: "cron sync complete",
      expired_scans_pruned: expiredScansPruned,
      models_processed: modelsProcessed,
      next_cursor: nextCursor,
      subrequests: fetcher.count,
      kv_writes: snapshotStats.kvWrites,
    }),
  );

  return {
    expiredScansPruned,
    modelsProcessed,
    nextCursor,
    subrequests: fetcher.count,
    kvWrites: snapshotStats.kvWrites,
  };
}
