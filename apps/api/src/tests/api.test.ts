import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { cpus, gpuAliases, gpus, llmModels, modelVariants, unifiedSystems } from "@mitchy/db";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../index";

async function seedTestCatalog(db: D1Database) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT OR REPLACE INTO gpus (id, slug, vendor, name, architecture, vram_gb, memory_bandwidth_gbps, fp16_tflops, primary_backend, pcie_gen, pcie_lanes, is_mobile, is_datacenter, popularity_rank, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      "nvidia-rtx-4090",
      "rtx-4090",
      "nvidia",
      "NVIDIA GeForce RTX 4090",
      "Ada Lovelace",
      24,
      1008,
      165.2,
      "cuda",
      4,
      16,
      0,
      0,
      2,
      now,
    )
    .run();

  await db
    .prepare(
      `INSERT OR REPLACE INTO unified_systems (id, slug, vendor, chip_name, tier_label, total_memory_gb, memory_bandwidth_gbps, gpu_cores, fp16_tflops, default_vram_ratio, max_override_vram_ratio, supported_engines_json, popularity_rank, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      "apple-m4-max-40c-128gb",
      "m4-max-128gb",
      "apple",
      "Apple M4 Max",
      "40-Core GPU · 128 GB",
      128,
      546,
      40,
      36.8,
      0.75,
      0.88,
      JSON.stringify(["mlx", "llama.cpp", "ollama"]),
      1,
      now,
    )
    .run();

  await db
    .prepare(
      `INSERT OR REPLACE INTO cpus (id, slug, vendor, name, physical_cores, logical_threads, simd_level, memory_channels, ram_type, default_ram_bandwidth_gbps, popularity_rank, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      "amd-ryzen-9-7950x",
      "ryzen-9-7950x",
      "amd",
      "AMD Ryzen 9 7950X",
      16,
      32,
      "avx512",
      2,
      "DDR5-5600",
      89.6,
      3,
      now,
    )
    .run();

  await db.prepare("DELETE FROM gpu_aliases").run();
  await db
    .prepare(
      "INSERT INTO gpu_aliases (target_type, target_id, match_type, pattern, priority) VALUES (?, ?, ?, ?, ?)",
    )
    .bind("gpu", "nvidia-rtx-4090", "pci_id", "10de:2684", 10)
    .run();

  await db
    .prepare(
      `INSERT OR REPLACE INTO llm_models (id, slug, name, family, organization, hf_base_repo, architecture_type, attention_type, total_params_b, active_params_b, num_experts, num_active_experts, num_layers, num_swa_layers, sliding_window_size, num_ssm_layers, hidden_size, num_attention_heads, num_kv_heads, head_dim, kv_lora_rank, qk_rope_head_dim, ssm_state_bytes_per_layer, vocab_size, max_context_length, license, hf_downloads_30d, hf_likes, popularity_rank, verified_specs, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      "meta-llama--llama-3.1-8b-instruct",
      "llama-3.1-8b",
      "Llama 3.1 8B Instruct",
      "llama-3",
      "meta-llama",
      "meta-llama/Llama-3.1-8B-Instruct",
      "dense",
      "gqa",
      8.03,
      8.03,
      null,
      null,
      32,
      0,
      null,
      0,
      4096,
      32,
      8,
      128,
      null,
      null,
      null,
      128256,
      131072,
      "llama3.1",
      1600000,
      5800,
      5,
      1,
      now,
    )
    .run();

  await db
    .prepare(
      `INSERT OR REPLACE INTO model_variants (id, model_id, format, quant_label, bits_per_weight, file_size_bytes, shard_count, hf_repo, hf_filename, ollama_tag, quality_tier, is_recommended, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      "meta-llama--llama-3.1-8b-instruct__gguf__q4-k-m",
      "meta-llama--llama-3.1-8b-instruct",
      "gguf",
      "Q4_K_M",
      4.85,
      4920733888,
      1,
      "bartowski/Meta-Llama-3.1-8B-Instruct-GGUF",
      "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf",
      "llama3.1:8b",
      "recommended",
      1,
      now,
    )
    .run();

  // Keep unused schema symbol imports referenced cleanly
  void [gpus, unifiedSystems, cpus, gpuAliases, llmModels, modelVariants];
}

async function callApi(path: string, init?: RequestInit): Promise<Response> {
  const req = new Request(`https://mitchy.dev${path}`, init);
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("mitchy API catalog, evaluate & D1 query plans", () => {
  beforeAll(async () => {
    await seedTestCatalog(env.DB);
  });

  it("uses covering indexes (no full table scan) on hot D1 lookups", async () => {
    const planSlug = await env.DB.prepare("EXPLAIN QUERY PLAN SELECT * FROM gpus WHERE slug = ?")
      .bind("rtx-4090")
      .all<{ detail: string }>();
    const detailsSlug = planSlug.results.map((r) => r.detail).join(" ");
    expect(detailsSlug).toMatch(/USING INDEX|SEARCH/i);

    const planModel = await env.DB.prepare(
      "EXPLAIN QUERY PLAN SELECT * FROM llm_models ORDER BY popularity_rank ASC LIMIT 30",
    ).all<{ detail: string }>();
    const detailsModel = planModel.results.map((r) => r.detail).join(" ");
    expect(detailsModel).toMatch(/idx_models_pop|USING INDEX/i);

    const planVariants = await env.DB.prepare(
      "EXPLAIN QUERY PLAN SELECT * FROM model_variants WHERE model_id = ?",
    )
      .bind("meta-llama--llama-3.1-8b-instruct")
      .all<{ detail: string }>();
    const detailsVar = planVariants.results.map((r) => r.detail).join(" ");
    expect(detailsVar).toMatch(/idx_variants/i);
  });

  it("serves /api/v1/catalog/bootstrap from D1 fallback and populates CATALOG_KV", async () => {
    const res = await callApi("/api/v1/catalog/bootstrap");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600");
    const json = (await res.json()) as {
      gpus: Array<{ slug: string }>;
      models: Array<{ slug: string }>;
    };
    expect(json.gpus.some((g) => g.slug === "rtx-4090")).toBe(true);
    expect(json.models.some((m) => m.slug === "llama-3.1-8b")).toBe(true);

    // Second request reads directly from KV
    const cachedKv = await env.CATALOG_KV.get("catalog:v1:bootstrap", "text");
    expect(cachedKv).not.toBeNull();
    const res2 = await callApi("/api/v1/catalog/bootstrap");
    expect(res2.status).toBe(200);
  });

  it("supports /api/v1/hardware, /api/v1/models, /api/v1/models/:slug, and /api/v1/evaluate", async () => {
    const hwRes = await callApi("/api/v1/hardware?type=gpu&vendor=nvidia&q=4090");
    expect(hwRes.status).toBe(200);
    const hwData = (await hwRes.json()) as { gpus: Array<{ slug: string }> };
    expect(hwData.gpus.some((g) => g.slug === "rtx-4090")).toBe(true);

    const modelsRes = await callApi("/api/v1/models?arch=dense&q=llama");
    expect(modelsRes.status).toBe(200);
    const modelsData = (await modelsRes.json()) as { items: Array<{ slug: string }> };
    expect(modelsData.items.some((m) => m.slug === "llama-3.1-8b")).toBe(true);

    const detailRes = await callApi("/api/v1/models/llama-3.1-8b");
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      slug: string;
      variants: Array<{ quant_label: string }>;
    };
    expect(detail.slug).toBe("llama-3.1-8b");
    expect(detail.variants.length).toBeGreaterThan(0);

    const evalRes = await callApi(
      "/api/v1/evaluate?hw=rtx-4090&model=llama-3.1-8b&quant=Q4_K_M&ctx=8192&engine=llama.cpp",
    );
    expect(evalRes.status).toBe(200);
    const evalJson = (await evalRes.json()) as {
      verdict: string;
      throughput: { decode_short_ctx: { tok_per_sec: number } };
    };
    expect(evalJson.verdict).toBe("FULL_GPU_OPTIMAL");
    expect(evalJson.throughput.decode_short_ctx.tok_per_sec).toBeGreaterThan(100);
  });
});
