import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type {
  CatalogBootstrap,
  CatalogModelEntry,
  ModelVariant,
  SeoIndex,
} from "../packages/schema/src/index";
import { validateAllCatalogData } from "./validate-data";

function sqlStr(val: string | null | undefined): string {
  if (val === null || val === undefined) return "NULL";
  return `'${val.replaceAll("'", "''")}'`;
}

function sqlNum(val: number | null | undefined): string {
  if (val === null || val === undefined) return "NULL";
  return Number.isFinite(val) ? String(val) : "NULL";
}

function sqlBool(val: boolean): string {
  return val ? "1" : "0";
}

function runWrangler(args: string[], cwd: string): void {
  if (process.platform === "win32") {
    execFileSync("cmd.exe", ["/c", "pnpm.cmd", "exec", "wrangler", ...args], {
      cwd,
      stdio: "inherit",
    });
  } else {
    execFileSync("pnpm", ["exec", "wrangler", ...args], {
      cwd,
      stdio: "inherit",
    });
  }
}

function main() {
  const generateOnly = process.argv.includes("--generate-only");
  const isRemote = process.argv.includes("--remote");
  const modeFlag = isRemote ? "--remote" : "--local";
  const root = path.resolve(import.meta.dirname, "..");
  const apiDir = path.join(root, "apps/api");
  const generatedDir = path.join(root, "data/.generated");
  fs.mkdirSync(generatedDir, { recursive: true });

  const { gpus, unified, cpus, aliases, models } = validateAllCatalogData();
  const nowUnix = Math.floor(Date.now() / 1000);

  const sqlStatements: string[] = [];

  for (const g of gpus) {
    sqlStatements.push(
      `INSERT INTO gpus (id, slug, vendor, name, architecture, vram_gb, memory_bandwidth_gbps, fp16_tflops, primary_backend, pcie_gen, pcie_lanes, is_mobile, is_datacenter, popularity_rank, updated_at) VALUES (${sqlStr(g.id)}, ${sqlStr(g.slug)}, ${sqlStr(g.vendor)}, ${sqlStr(g.name)}, ${sqlStr(g.architecture)}, ${sqlNum(g.vram_gb)}, ${sqlNum(g.memory_bandwidth_gbps)}, ${sqlNum(g.fp16_tflops)}, ${sqlStr(g.primary_backend)}, ${sqlNum(g.pcie_gen)}, ${sqlNum(g.pcie_lanes)}, ${sqlBool(g.is_mobile)}, ${sqlBool(g.is_datacenter)}, ${sqlNum(g.popularity_rank)}, ${nowUnix}) ON CONFLICT(id) DO UPDATE SET slug=excluded.slug, vendor=excluded.vendor, name=excluded.name, architecture=excluded.architecture, vram_gb=excluded.vram_gb, memory_bandwidth_gbps=excluded.memory_bandwidth_gbps, fp16_tflops=excluded.fp16_tflops, primary_backend=excluded.primary_backend, pcie_gen=excluded.pcie_gen, pcie_lanes=excluded.pcie_lanes, is_mobile=excluded.is_mobile, is_datacenter=excluded.is_datacenter, popularity_rank=excluded.popularity_rank, updated_at=excluded.updated_at;`,
    );
  }

  for (const u of unified) {
    sqlStatements.push(
      `INSERT INTO unified_systems (id, slug, vendor, chip_name, tier_label, total_memory_gb, memory_bandwidth_gbps, gpu_cores, fp16_tflops, default_vram_ratio, max_override_vram_ratio, supported_engines_json, popularity_rank, updated_at) VALUES (${sqlStr(u.id)}, ${sqlStr(u.slug)}, ${sqlStr(u.vendor)}, ${sqlStr(u.chip_name)}, ${sqlStr(u.tier_label)}, ${sqlNum(u.total_memory_gb)}, ${sqlNum(u.memory_bandwidth_gbps)}, ${sqlNum(u.gpu_cores)}, ${sqlNum(u.fp16_tflops)}, ${sqlNum(u.default_vram_ratio)}, ${sqlNum(u.max_override_vram_ratio)}, ${sqlStr(JSON.stringify(u.supported_engines))}, ${sqlNum(u.popularity_rank)}, ${nowUnix}) ON CONFLICT(id) DO UPDATE SET slug=excluded.slug, vendor=excluded.vendor, chip_name=excluded.chip_name, tier_label=excluded.tier_label, total_memory_gb=excluded.total_memory_gb, memory_bandwidth_gbps=excluded.memory_bandwidth_gbps, gpu_cores=excluded.gpu_cores, fp16_tflops=excluded.fp16_tflops, default_vram_ratio=excluded.default_vram_ratio, max_override_vram_ratio=excluded.max_override_vram_ratio, supported_engines_json=excluded.supported_engines_json, popularity_rank=excluded.popularity_rank, updated_at=excluded.updated_at;`,
    );
  }

  for (const c of cpus) {
    sqlStatements.push(
      `INSERT INTO cpus (id, slug, vendor, name, physical_cores, logical_threads, simd_level, memory_channels, ram_type, default_ram_bandwidth_gbps, popularity_rank, updated_at) VALUES (${sqlStr(c.id)}, ${sqlStr(c.slug)}, ${sqlStr(c.vendor)}, ${sqlStr(c.name)}, ${sqlNum(c.physical_cores)}, ${sqlNum(c.logical_threads)}, ${sqlStr(c.simd_level)}, ${sqlNum(c.memory_channels)}, ${sqlStr(c.ram_type)}, ${sqlNum(c.default_ram_bandwidth_gbps)}, ${sqlNum(c.popularity_rank)}, ${nowUnix}) ON CONFLICT(id) DO UPDATE SET slug=excluded.slug, vendor=excluded.vendor, name=excluded.name, physical_cores=excluded.physical_cores, logical_threads=excluded.logical_threads, simd_level=excluded.simd_level, memory_channels=excluded.memory_channels, ram_type=excluded.ram_type, default_ram_bandwidth_gbps=excluded.default_ram_bandwidth_gbps, popularity_rank=excluded.popularity_rank, updated_at=excluded.updated_at;`,
    );
  }

  sqlStatements.push("DELETE FROM gpu_aliases;");
  for (const a of aliases) {
    sqlStatements.push(
      `INSERT INTO gpu_aliases (target_type, target_id, match_type, pattern, priority) VALUES (${sqlStr(a.target_type)}, ${sqlStr(a.target_id)}, ${sqlStr(a.match_type)}, ${sqlStr(a.pattern)}, ${sqlNum(a.priority)});`,
    );
  }

  const catalogModels: CatalogModelEntry[] = [];
  if (models.length > 0) {
    const seedModelIdsSql = models.map((m) => sqlStr(m.id)).join(", ");
    sqlStatements.push(
      `DELETE FROM llm_models WHERE verified_specs = 1 AND id NOT IN (${seedModelIdsSql});`,
    );
  }
  for (const m of models) {
    sqlStatements.push(
      `INSERT INTO llm_models (id, slug, name, family, organization, hf_base_repo, architecture_type, attention_type, total_params_b, active_params_b, num_experts, num_active_experts, num_layers, num_swa_layers, sliding_window_size, num_ssm_layers, hidden_size, num_attention_heads, num_kv_heads, head_dim, kv_lora_rank, qk_rope_head_dim, ssm_state_bytes_per_layer, vocab_size, max_context_length, license, hf_downloads_30d, hf_likes, popularity_rank, verified_specs, updated_at) VALUES (${sqlStr(m.id)}, ${sqlStr(m.slug)}, ${sqlStr(m.name)}, ${sqlStr(m.family)}, ${sqlStr(m.organization)}, ${sqlStr(m.hf_base_repo)}, ${sqlStr(m.architecture_type)}, ${sqlStr(m.attention_type)}, ${sqlNum(m.total_params_b)}, ${sqlNum(m.active_params_b)}, ${sqlNum(m.num_experts)}, ${sqlNum(m.num_active_experts)}, ${sqlNum(m.num_layers)}, ${sqlNum(m.num_swa_layers)}, ${sqlNum(m.sliding_window_size)}, ${sqlNum(m.num_ssm_layers)}, ${sqlNum(m.hidden_size)}, ${sqlNum(m.num_attention_heads)}, ${sqlNum(m.num_kv_heads)}, ${sqlNum(m.head_dim)}, ${sqlNum(m.kv_lora_rank)}, ${sqlNum(m.qk_rope_head_dim)}, ${sqlNum(m.ssm_state_bytes_per_layer)}, ${sqlNum(m.vocab_size)}, ${sqlNum(m.max_context_length)}, ${sqlStr(m.license)}, ${sqlNum(m.hf_downloads_30d)}, ${sqlNum(m.hf_likes)}, ${sqlNum(m.popularity_rank)}, ${sqlBool(m.verified_specs)}, ${nowUnix}) ON CONFLICT(id) DO UPDATE SET slug=excluded.slug, name=excluded.name, family=excluded.family, organization=excluded.organization, architecture_type=excluded.architecture_type, attention_type=excluded.attention_type, total_params_b=excluded.total_params_b, active_params_b=excluded.active_params_b, num_experts=excluded.num_experts, num_active_experts=excluded.num_active_experts, num_layers=excluded.num_layers, num_swa_layers=excluded.num_swa_layers, sliding_window_size=excluded.sliding_window_size, num_ssm_layers=excluded.num_ssm_layers, hidden_size=excluded.hidden_size, num_attention_heads=excluded.num_attention_heads, num_kv_heads=excluded.num_kv_heads, head_dim=excluded.head_dim, kv_lora_rank=excluded.kv_lora_rank, qk_rope_head_dim=excluded.qk_rope_head_dim, ssm_state_bytes_per_layer=excluded.ssm_state_bytes_per_layer, vocab_size=excluded.vocab_size, max_context_length=excluded.max_context_length, license=excluded.license, hf_downloads_30d=excluded.hf_downloads_30d, hf_likes=excluded.hf_likes, popularity_rank=excluded.popularity_rank, verified_specs=excluded.verified_specs, updated_at=excluded.updated_at;`,
    );

    const mappedVariants: ModelVariant[] = [];
    for (const v of m.variants) {
      const variantId = `${m.id}__${v.format}__${v.quant_label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
      mappedVariants.push({ ...v, id: variantId, model_id: m.id });
      sqlStatements.push(
        `INSERT INTO model_variants (id, model_id, format, quant_label, bits_per_weight, file_size_bytes, shard_count, hf_repo, hf_filename, ollama_tag, quality_tier, is_recommended, synced_at) VALUES (${sqlStr(variantId)}, ${sqlStr(m.id)}, ${sqlStr(v.format)}, ${sqlStr(v.quant_label)}, ${sqlNum(v.bits_per_weight)}, ${sqlNum(v.file_size_bytes)}, ${sqlNum(v.shard_count)}, ${sqlStr(v.hf_repo)}, ${sqlStr(v.hf_filename)}, ${sqlStr(v.ollama_tag)}, ${sqlStr(v.quality_tier)}, ${sqlBool(v.is_recommended)}, ${nowUnix}) ON CONFLICT(id) DO UPDATE SET bits_per_weight=excluded.bits_per_weight, file_size_bytes=excluded.file_size_bytes, shard_count=excluded.shard_count, hf_repo=excluded.hf_repo, hf_filename=excluded.hf_filename, ollama_tag=excluded.ollama_tag, quality_tier=excluded.quality_tier, is_recommended=excluded.is_recommended, synced_at=excluded.synced_at;`,
      );
    }
    catalogModels.push({ ...m, variants: mappedVariants });
  }

  if (!generateOnly) {
    const seedSqlPath = path.join(generatedDir, "seed.sql");
    fs.writeFileSync(seedSqlPath, `${sqlStatements.join("\n")}\n`, "utf8");

    // Apply migrations and execute seed SQL
    runWrangler(["d1", "migrations", "apply", "mitchy-db", modeFlag, "-y"], apiDir);
    runWrangler(["d1", "execute", "mitchy-db", modeFlag, "-y", "--file", seedSqlPath], apiDir);
  }

  // Build compact KV blobs
  const bootstrap: CatalogBootstrap = {
    version: 1,
    generated_at: nowUnix,
    gpus: [...gpus].sort((a, b) => a.popularity_rank - b.popularity_rank),
    unified_systems: [...unified].sort((a, b) => a.popularity_rank - b.popularity_rank),
    cpus: [...cpus].sort((a, b) => a.popularity_rank - b.popularity_rank).slice(0, 50),
    models: [...catalogModels].sort((a, b) => a.popularity_rank - b.popularity_rank).slice(0, 150),
    aliases: [...aliases].sort((a, b) => a.priority - b.priority),
  };

  const bootstrapJson = JSON.stringify(bootstrap);
  const brotliBytes = zlib.brotliCompressSync(Buffer.from(bootstrapJson, "utf8")).length;
  const brotliKiB = (brotliBytes / 1024).toFixed(2);
  console.log(
    `Bootstrap JSON: ${(Buffer.byteLength(bootstrapJson) / 1024).toFixed(1)} KiB raw, ${brotliKiB} KiB brotli`,
  );
  if (brotliBytes >= 120 * 1024) {
    throw new Error(`Bootstrap brotli payload too large: ${brotliKiB} KiB (limit < 120 KiB)`);
  }

  const hwList = [
    ...bootstrap.gpus
      .slice(0, 80)
      .map((g) => ({ slug: g.slug, type: "gpu" as const, rank: g.popularity_rank })),
    ...bootstrap.unified_systems
      .slice(0, 45)
      .map((u) => ({ slug: u.slug, type: "unified" as const, rank: u.popularity_rank })),
  ];
  const pairs: SeoIndex["pairs"] = [];
  for (const hw of hwList) {
    for (const model of bootstrap.models.slice(0, 80)) {
      pairs.push({
        hw_slug: hw.slug,
        hw_type: hw.type,
        model_slug: model.slug,
        score: Number((1 / (hw.rank * 0.6 + model.popularity_rank * 0.4)).toFixed(6)),
      });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  const seoIndex: SeoIndex = {
    version: 1,
    generated_at: nowUnix,
    pairs: pairs.slice(0, 5000),
  };

  const bootstrapPath = path.join(generatedDir, "bootstrap.json");
  const seoIndexPath = path.join(generatedDir, "seo-index.json");
  fs.writeFileSync(bootstrapPath, bootstrapJson, "utf8");
  fs.writeFileSync(seoIndexPath, JSON.stringify(seoIndex), "utf8");

  if (generateOnly) {
    console.log(
      `Generated data/.generated/{bootstrap.json,seo-index.json} (${seoIndex.pairs.length} SEO pairs indexed).`,
    );
    return;
  }

  runWrangler(
    [
      "kv",
      "key",
      "put",
      "--binding",
      "CATALOG_KV",
      modeFlag,
      "catalog:v1:bootstrap",
      "--path",
      bootstrapPath,
    ],
    apiDir,
  );
  runWrangler(
    [
      "kv",
      "key",
      "put",
      "--binding",
      "CATALOG_KV",
      modeFlag,
      "catalog:v1:seo-index",
      "--path",
      seoIndexPath,
    ],
    apiDir,
  );

  console.log(
    `Seeded D1 (${modeFlag}) and CATALOG_KV (${seoIndex.pairs.length} SEO pairs indexed).`,
  );
}

main();
