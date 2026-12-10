import { getPrimaryDb, llmModels, modelVariants, pruneExpiredScans, syncState } from "@mitchy/db";
import { asc, eq } from "drizzle-orm";
import {
  BudgetedFetcher,
  buildDiscoveredModelRecord,
  fetchGgufHeaderMetadata,
  fetchModelConfig,
  fetchModelStats,
  fetchModelTree,
  fetchTrendingCandidates,
  type HfConfigSpecs,
} from "./hf-client";
import { rebuildCatalogSnapshots } from "./snapshot";

export interface SyncRunSummary {
  expiredScansPruned: number;
  newModelsDiscovered: number;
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
    enableDiscovery?: boolean;
    maxDiscoveries?: number;
  },
): Promise<SyncRunSummary> {
  const nowUnix = options?.nowUnix ?? Math.floor(Date.now() / 1000);
  const batchSize = Math.max(1, Math.min(10, options?.batchSize ?? 8));
  const enableDiscovery = options?.enableDiscovery ?? true;
  const maxDiscoveries = Math.max(0, Math.min(4, options?.maxDiscoveries ?? 3));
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

  let allModels = await db.select().from(llmModels).orderBy(asc(llmModels.popularityRank)).all();

  let newModelsDiscovered = 0;

  // 2. Auto-discover brand-new trending local LLMs from Hugging Face on cursor cycle start
  if (enableDiscovery && currentCursor === 0 && maxDiscoveries > 0 && fetcher.remaining >= 10) {
    const existingRepos = new Set(allModels.map((m) => m.hfBaseRepo.toLowerCase()));
    const existingSlugs = new Set(allModels.map((m) => m.slug.toLowerCase()));

    const trending = await fetchTrendingCandidates(fetcher, 25);
    for (const candidate of trending) {
      if (newModelsDiscovered >= maxDiscoveries) break;
      if (fetcher.remaining < 6) break;
      if (
        existingRepos.has(candidate.repo.toLowerCase()) ||
        existingSlugs.has(candidate.slug.toLowerCase())
      ) {
        continue;
      }

      let specs = await fetchModelConfig(fetcher, candidate.repo);
      const tree = await fetchModelTree(fetcher, candidate.repo);
      if (!specs && tree.firstGgufPath && fetcher.remaining >= 1) {
        specs = await fetchGgufHeaderMetadata(fetcher, candidate.repo, tree.firstGgufPath);
      }
      if (!specs) continue;

      const row = buildDiscoveredModelRecord(candidate, specs, tree.variants, nowUnix);
      if (!row) continue;

      await db.insert(llmModels).values(row).onConflictDoNothing().run();
      for (const variant of tree.variants) {
        const variantId = `${row.id}__${variant.format}__${variant.quant_label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
        await db
          .insert(modelVariants)
          .values({
            id: variantId,
            modelId: row.id,
            format: variant.format,
            quantLabel: variant.quant_label,
            bitsPerWeight: variant.bits_per_weight,
            fileSizeBytes: variant.file_size_bytes,
            shardCount: variant.shard_count,
            hfRepo: candidate.repo,
            hfFilename: variant.hf_filename,
            ollamaTag: null,
            qualityTier: variant.quality_tier,
            isRecommended: variant.is_recommended,
            syncedAt: nowUnix,
          })
          .onConflictDoNothing()
          .run();
      }

      existingRepos.add(candidate.repo.toLowerCase());
      existingSlugs.add(candidate.slug.toLowerCase());
      newModelsDiscovered += 1;
    }

    if (newModelsDiscovered > 0) {
      allModels = await db.select().from(llmModels).orderBy(asc(llmModels.popularityRank)).all();
    }
  }

  // 3. Refresh current slice of existing models (strictly within <= 35 subrequests)
  let modelsProcessed = 0;
  let nextCursor = 0;

  if (allModels.length > 0) {
    const startIdx = currentCursor % allModels.length;
    const slice = allModels.slice(startIdx, startIdx + batchSize);

    for (const model of slice) {
      if (fetcher.remaining < 4) break;

      const repo = model.hfBaseRepo;
      const stats = await fetchModelStats(fetcher, repo);
      let specs: HfConfigSpecs | null = await fetchModelConfig(fetcher, repo);
      const tree = await fetchModelTree(fetcher, repo);

      if (!specs && !model.verifiedSpecs && tree.firstGgufPath && fetcher.remaining >= 1) {
        specs = await fetchGgufHeaderMetadata(fetcher, repo, tree.firstGgufPath);
      }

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

  // 4. Advance cursor in D1 sync_state
  await db
    .insert(syncState)
    .values({
      jobKey: "hf_incremental",
      cursorIndex: nextCursor,
      lastRunStatus: "ok",
      modelsUpsertedTotal: previousTotalUpserted + modelsProcessed + newModelsDiscovered,
      lastRunAt: nowUnix,
      lastError: null,
      poolJson: null,
    })
    .onConflictDoUpdate({
      target: syncState.jobKey,
      set: {
        cursorIndex: nextCursor,
        lastRunStatus: "ok",
        modelsUpsertedTotal: previousTotalUpserted + modelsProcessed + newModelsDiscovered,
        lastRunAt: nowUnix,
        lastError: null,
      },
    })
    .run();

  // 5. Rebuild compact CATALOG_KV snapshots (2 KV writes per run)
  const snapshotStats = await rebuildCatalogSnapshots(env.DB, env.CATALOG_KV);

  console.log(
    JSON.stringify({
      level: "info",
      message: "cron sync complete",
      expired_scans_pruned: expiredScansPruned,
      new_models_discovered: newModelsDiscovered,
      models_processed: modelsProcessed,
      next_cursor: nextCursor,
      subrequests: fetcher.count,
      kv_writes: snapshotStats.kvWrites,
    }),
  );

  return {
    expiredScansPruned,
    newModelsDiscovered,
    modelsProcessed,
    nextCursor,
    subrequests: fetcher.count,
    kvWrites: snapshotStats.kvWrites,
  };
}
