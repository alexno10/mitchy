import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const gpus = sqliteTable(
  "gpus",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    vendor: text("vendor").notNull(),
    name: text("name").notNull(),
    architecture: text("architecture").notNull(),
    vramGb: real("vram_gb").notNull(),
    memoryBandwidthGbps: real("memory_bandwidth_gbps").notNull(),
    fp16Tflops: real("fp16_tflops").notNull(),
    primaryBackend: text("primary_backend").notNull(),
    pcieGen: integer("pcie_gen").notNull(),
    pcieLanes: integer("pcie_lanes").notNull(),
    isMobile: integer("is_mobile", { mode: "boolean" }).notNull().default(false),
    isDatacenter: integer("is_datacenter", { mode: "boolean" }).notNull().default(false),
    popularityRank: integer("popularity_rank").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_gpus_vendor_rank").on(table.vendor, table.popularityRank),
    index("idx_gpus_vram").on(table.vramGb),
  ],
);

export const unifiedSystems = sqliteTable(
  "unified_systems",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    vendor: text("vendor").notNull(),
    chipName: text("chip_name").notNull(),
    tierLabel: text("tier_label").notNull(),
    totalMemoryGb: real("total_memory_gb").notNull(),
    memoryBandwidthGbps: real("memory_bandwidth_gbps").notNull(),
    gpuCores: integer("gpu_cores").notNull(),
    fp16Tflops: real("fp16_tflops").notNull(),
    defaultVramRatio: real("default_vram_ratio").notNull(),
    maxOverrideVramRatio: real("max_override_vram_ratio").notNull(),
    supportedEnginesJson: text("supported_engines_json").notNull(),
    popularityRank: integer("popularity_rank").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_unified_vendor_rank").on(table.vendor, table.popularityRank),
    index("idx_unified_chip").on(table.chipName),
  ],
);

export const cpus = sqliteTable(
  "cpus",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    vendor: text("vendor").notNull(),
    name: text("name").notNull(),
    physicalCores: integer("physical_cores").notNull(),
    logicalThreads: integer("logical_threads").notNull(),
    simdLevel: text("simd_level").notNull(),
    memoryChannels: integer("memory_channels").notNull(),
    ramType: text("ram_type").notNull(),
    defaultRamBandwidthGbps: real("default_ram_bandwidth_gbps").notNull(),
    popularityRank: integer("popularity_rank").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("idx_cpus_vendor_rank").on(table.vendor, table.popularityRank)],
);

export const gpuAliases = sqliteTable(
  "gpu_aliases",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    matchType: text("match_type").notNull(),
    pattern: text("pattern").notNull(),
    priority: integer("priority").notNull().default(100),
  },
  (table) => [
    index("idx_aliases_type_pattern").on(table.matchType, table.pattern),
    index("idx_aliases_target").on(table.targetType, table.targetId),
  ],
);

export const llmModels = sqliteTable(
  "llm_models",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    family: text("family").notNull(),
    organization: text("organization").notNull(),
    hfBaseRepo: text("hf_base_repo").notNull().unique(),
    architectureType: text("architecture_type").notNull(),
    attentionType: text("attention_type").notNull(),
    totalParamsB: real("total_params_b").notNull(),
    activeParamsB: real("active_params_b").notNull(),
    numExperts: integer("num_experts"),
    numActiveExperts: integer("num_active_experts"),
    numLayers: integer("num_layers").notNull(),
    numSwaLayers: integer("num_swa_layers").notNull().default(0),
    slidingWindowSize: integer("sliding_window_size"),
    numSsmLayers: integer("num_ssm_layers").notNull().default(0),
    hiddenSize: integer("hidden_size").notNull(),
    numAttentionHeads: integer("num_attention_heads").notNull(),
    numKvHeads: integer("num_kv_heads").notNull(),
    headDim: integer("head_dim").notNull(),
    kvLoraRank: integer("kv_lora_rank"),
    qkRopeHeadDim: integer("qk_rope_head_dim"),
    ssmStateBytesPerLayer: integer("ssm_state_bytes_per_layer"),
    vocabSize: integer("vocab_size").notNull(),
    maxContextLength: integer("max_context_length").notNull(),
    license: text("license").notNull(),
    hfDownloads30d: integer("hf_downloads_30d").notNull().default(0),
    hfLikes: integer("hf_likes").notNull().default(0),
    popularityRank: integer("popularity_rank").notNull(),
    verifiedSpecs: integer("verified_specs", { mode: "boolean" }).notNull().default(false),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_models_pop").on(table.popularityRank),
    index("idx_models_family_arch").on(table.family, table.architectureType),
    index("idx_models_params").on(table.totalParamsB),
  ],
);

export const modelVariants = sqliteTable(
  "model_variants",
  {
    id: text("id").primaryKey(),
    modelId: text("model_id")
      .notNull()
      .references(() => llmModels.id, { onDelete: "cascade" }),
    format: text("format").notNull(),
    quantLabel: text("quant_label").notNull(),
    bitsPerWeight: real("bits_per_weight").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    shardCount: integer("shard_count").notNull().default(1),
    hfRepo: text("hf_repo").notNull(),
    hfFilename: text("hf_filename").notNull(),
    ollamaTag: text("ollama_tag"),
    qualityTier: text("quality_tier").notNull(),
    isRecommended: integer("is_recommended", { mode: "boolean" }).notNull().default(false),
    syncedAt: integer("synced_at").notNull(),
  },
  (table) => [
    index("idx_variants_model_fmt").on(table.modelId, table.format),
    index("idx_variants_rec").on(table.modelId, table.isRecommended),
  ],
);

export const ephemeralScans = sqliteTable(
  "ephemeral_scans",
  {
    token: text("token").primaryKey(),
    payloadJson: text("payload_json").notNull(),
    matchedHardwareJson: text("matched_hardware_json").notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [index("idx_scans_expires").on(table.expiresAt)],
);

export const syncState = sqliteTable("sync_state", {
  jobKey: text("job_key").primaryKey(),
  cursorIndex: integer("cursor_index").notNull().default(0),
  lastRunStatus: text("last_run_status").notNull().default("idle"),
  modelsUpsertedTotal: integer("models_upserted_total").notNull().default(0),
  lastRunAt: integer("last_run_at").notNull().default(0),
  lastError: text("last_error"),
  poolJson: text("pool_json"),
});

export const unknownGpuSightings = sqliteTable(
  "unknown_gpu_sightings",
  {
    fingerprint: text("fingerprint").primaryKey(),
    pciId: text("pci_id"),
    sanitizedName: text("sanitized_name").notNull(),
    sightingsCount: integer("sightings_count").notNull().default(1),
    lastSeenAt: integer("last_seen_at").notNull(),
  },
  (table) => [index("idx_unknown_count").on(table.sightingsCount)],
);

export const schema = {
  gpus,
  unifiedSystems,
  cpus,
  gpuAliases,
  llmModels,
  modelVariants,
  ephemeralScans,
  syncState,
  unknownGpuSightings,
};
