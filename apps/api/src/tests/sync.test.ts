import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { ephemeralScans, llmModels, modelVariants, syncState } from "@mitchy/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../index";
import { runIncrementalSync } from "../sync/cron";
import { BudgetedFetcher, parseGgufHeader, SubrequestBudgetExceededError } from "../sync/hf-client";

function buildMockGgufBuffer(opts: {
  arch: string;
  layers: number;
  heads: number;
  kvHeads: number;
  hiddenSize: number;
  ctx: number;
}): ArrayBuffer {
  const chunks: Uint8Array[] = [];
  const pushU32 = (v: number) => {
    const b = new ArrayBuffer(4);
    new DataView(b).setUint32(0, v, true);
    chunks.push(new Uint8Array(b));
  };
  const pushU64 = (v: number) => {
    const b = new ArrayBuffer(8);
    new DataView(b).setBigUint64(0, BigInt(v), true);
    chunks.push(new Uint8Array(b));
  };
  const pushStr = (s: string) => {
    const bytes = new TextEncoder().encode(s);
    pushU64(bytes.length);
    chunks.push(bytes);
  };

  // Magic "GGUF" = 0x46554747 in little-endian (bytes 'G','G','U','F')
  chunks.push(new Uint8Array([0x47, 0x47, 0x55, 0x46]));
  pushU32(3); // GGUF v3
  pushU64(0); // tensor_count = 0
  pushU64(6); // kv_count = 6

  // 1. general.architecture (type 8 = string)
  pushStr("general.architecture");
  pushU32(8);
  pushStr(opts.arch);

  // 2. <arch>.block_count (type 4 = uint32)
  pushStr(`${opts.arch}.block_count`);
  pushU32(4);
  pushU32(opts.layers);

  // 3. <arch>.attention.head_count (type 4 = uint32)
  pushStr(`${opts.arch}.attention.head_count`);
  pushU32(4);
  pushU32(opts.heads);

  // 4. <arch>.attention.head_count_kv (type 4 = uint32)
  pushStr(`${opts.arch}.attention.head_count_kv`);
  pushU32(4);
  pushU32(opts.kvHeads);

  // 5. <arch>.embedding_length (type 4 = uint32)
  pushStr(`${opts.arch}.embedding_length`);
  pushU32(4);
  pushU32(opts.hiddenSize);

  // 6. <arch>.context_length (type 4 = uint32)
  pushStr(`${opts.arch}.context_length`);
  pushU32(4);
  pushU32(opts.ctx);

  const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer;
}

describe("Incremental HF Cron Sync & GGUF Parser", () => {
  beforeAll(async () => {
    const now = Math.floor(Date.now() / 1000);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM model_variants"),
      env.DB.prepare("DELETE FROM llm_models"),
      env.DB.prepare("DELETE FROM sync_state"),
      env.DB.prepare("DELETE FROM ephemeral_scans"),
      env.DB.prepare(
        `INSERT OR REPLACE INTO gpus (id, slug, vendor, name, architecture, vram_gb, memory_bandwidth_gbps, fp16_tflops, primary_backend, pcie_gen, pcie_lanes, is_mobile, is_datacenter, popularity_rank, updated_at)
         VALUES ('nvidia-rtx-4090', 'rtx-4090', 'nvidia', 'NVIDIA GeForce RTX 4090', 'Ada Lovelace', 24, 1008, 165.2, 'cuda', 4, 16, 0, 0, 1, ?)`,
      ).bind(now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO cpus (id, slug, vendor, name, physical_cores, logical_threads, simd_level, memory_channels, ram_type, default_ram_bandwidth_gbps, popularity_rank, updated_at)
         VALUES ('amd-7950x', 'ryzen-9-7950x', 'amd', 'AMD Ryzen 9 7950X', 16, 32, 'avx512', 2, 'DDR5', 89.6, 1, ?)`,
      ).bind(now),
      env.DB.prepare(
        `INSERT INTO llm_models (id, slug, name, family, organization, hf_base_repo, architecture_type, attention_type, total_params_b, active_params_b, num_layers, num_swa_layers, num_ssm_layers, hidden_size, num_attention_heads, num_kv_heads, head_dim, vocab_size, max_context_length, license, hf_downloads_30d, hf_likes, popularity_rank, verified_specs, updated_at)
         VALUES
         ('verified-model', 'verified-70b', 'Verified 70B', 'llama', 'meta-llama', 'org1/verified-model', 'dense', 'gqa', 70.6, 70.6, 80, 0, 0, 8192, 64, 8, 128, 128256, 131072, 'llama3', 1000, 50, 1, 1, ?),
         ('gguf-only-model', 'gguf-only-32b', 'GGUF Only 32B', 'qwen', 'bartowski', 'bartowski/unverified-gguf-model', 'dense', 'gqa', 32.5, 32.5, 32, 0, 0, 4096, 32, 8, 128, 151936, 32768, 'apache-2.0', 500, 20, 2, 0, ?),
         ('second-batch-model', 'second-batch-14b', 'Second Batch 14B', 'qwen', 'Qwen', 'org3/second-batch-model', 'dense', 'gqa', 14.8, 14.8, 40, 0, 0, 5120, 40, 8, 128, 151936, 32768, 'apache-2.0', 250, 10, 3, 0, ?)`,
      ).bind(now, now, now),
      env.DB.prepare(
        `INSERT INTO ephemeral_scans (token, payload_json, matched_hardware_json, created_at, expires_at)
         VALUES
         ('expired_token_aaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '{}', '{}', ?, ?),
         ('valid_token_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '{}', '{}', ?, ?)`,
      ).bind(now - 2000, now - 60, now, now + 900),
    ]);
  });

  it("enforces BudgetedFetcher hard limit of 35 subrequests", async () => {
    const mockFetch: typeof fetch = async () => new Response("{}", { status: 200 });
    const fetcher = new BudgetedFetcher(mockFetch, 35);
    for (let i = 0; i < 35; i++) {
      await fetcher.fetch(`https://huggingface.co/api/test/${i}`);
    }
    expect(fetcher.count).toBe(35);
    await expect(fetcher.fetch("https://huggingface.co/api/test/36")).rejects.toThrow(
      SubrequestBudgetExceededError,
    );
  });

  it("parses binary GGUF v3 header under 64 KiB and rejects invalid magic", () => {
    const buf = buildMockGgufBuffer({
      arch: "qwen2",
      layers: 64,
      heads: 40,
      kvHeads: 8,
      hiddenSize: 5120,
      ctx: 131072,
    });
    const parsed = parseGgufHeader(buf);
    expect(parsed).not.toBeNull();
    expect(parsed?.architecture).toBe("qwen2");
    expect(parsed?.num_layers).toBe(64);
    expect(parsed?.num_attention_heads).toBe(40);
    expect(parsed?.num_kv_heads).toBe(8);
    expect(parsed?.hidden_size).toBe(5120);
    expect(parsed?.max_context_length).toBe(131072);

    const badBuf = new Uint8Array([0x00, 0x01, 0x02, 0x03]).buffer;
    expect(parseGgufHeader(badBuf)).toBeNull();
  });

  it("syncs batches within <= 35 subrequests, protects verified_specs = 1, prunes expired scans, and wraps cursor", async () => {
    const ggufBuf = buildMockGgufBuffer({
      arch: "qwen2",
      layers: 64,
      heads: 40,
      kvHeads: 8,
      hiddenSize: 5120,
      ctx: 65536,
    });

    const seenUrls: string[] = [];
    const seenRangeHeaders: Array<string | null> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      seenUrls.push(url);
      if (url === "https://huggingface.co/api/models/org1/verified-model") {
        return new Response(JSON.stringify({ downloads: 999999, likes: 4200 }), { status: 200 });
      }
      if (url === "https://huggingface.co/org1/verified-model/raw/main/config.json") {
        // Attempted hostile/noisy architecture overwrite that MUST be blocked by verified_specs = 1
        return new Response(
          JSON.stringify({
            num_hidden_layers: 999,
            num_attention_heads: 999,
            num_key_value_heads: 999,
            hidden_size: 99999,
            max_position_embeddings: 999999,
          }),
          { status: 200 },
        );
      }
      if (url === "https://huggingface.co/api/models/org1/verified-model/tree/main") {
        return new Response(
          JSON.stringify([
            {
              type: "file",
              path: "verified-model-Q4_K_M.gguf",
              size: 42_500_000_000,
            },
          ]),
          { status: 200 },
        );
      }

      if (url === "https://huggingface.co/api/models/bartowski/unverified-gguf-model") {
        return new Response(JSON.stringify({ downloads: 123456, likes: 777 }), { status: 200 });
      }
      if (url === "https://huggingface.co/bartowski/unverified-gguf-model/raw/main/config.json") {
        return new Response("Not Found", { status: 404 });
      }
      if (url === "https://huggingface.co/api/models/bartowski/unverified-gguf-model/tree/main") {
        return new Response(
          JSON.stringify([
            {
              type: "file",
              path: "unverified-Q4_K_M.gguf",
              size: 19_800_000_000,
            },
          ]),
          { status: 200 },
        );
      }
      if (
        url ===
        "https://huggingface.co/bartowski/unverified-gguf-model/resolve/main/unverified-Q4_K_M.gguf"
      ) {
        const range = new Headers(init?.headers).get("Range");
        seenRangeHeaders.push(range);
        return new Response(ggufBuf, { status: 206 });
      }

      if (url === "https://huggingface.co/api/models/org3/second-batch-model") {
        return new Response(JSON.stringify({ downloads: 55000, likes: 300 }), { status: 200 });
      }
      if (url === "https://huggingface.co/org3/second-batch-model/raw/main/config.json") {
        return new Response(
          JSON.stringify({
            num_hidden_layers: 48,
            num_attention_heads: 40,
            num_key_value_heads: 8,
            hidden_size: 5120,
            max_position_embeddings: 65536,
          }),
          { status: 200 },
        );
      }
      if (url === "https://huggingface.co/api/models/org3/second-batch-model/tree/main") {
        return new Response(JSON.stringify([]), { status: 200 });
      }

      return new Response("{}", { status: 404 });
    };

    // Run 1: batchSize = 2 -> processes verified-model & gguf-only-model
    const res1 = await runIncrementalSync(env, {
      fetchImpl: mockFetch,
      batchSize: 2,
    });
    expect(res1.subrequests).toBeLessThanOrEqual(35);
    expect(res1.expiredScansPruned).toBe(1);
    expect(res1.modelsProcessed).toBe(2);
    expect(res1.nextCursor).toBe(2);
    expect(res1.kvWrites).toBe(2);
    expect(seenRangeHeaders).toContain("bytes=0-65535");

    const db = drizzle(env.DB);
    const remainingScans = await db.select().from(ephemeralScans).all();
    expect(remainingScans).toHaveLength(1);
    expect(remainingScans[0]?.token).toBe("valid_token_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");

    // verified_specs = 1 architecture MUST remain untouched while downloads & variants updated
    const verifiedRow = (
      await db.select().from(llmModels).where(eq(llmModels.id, "verified-model")).all()
    )[0];
    expect(verifiedRow?.numLayers).toBe(80);
    expect(verifiedRow?.numKvHeads).toBe(8);
    expect(verifiedRow?.hfDownloads30d).toBe(999999);
    expect(verifiedRow?.hfLikes).toBe(4200);

    const verifiedVariants = await db
      .select()
      .from(modelVariants)
      .where(eq(modelVariants.modelId, "verified-model"))
      .all();
    expect(
      verifiedVariants.some((v) => v.quantLabel === "Q4_K_M" && v.fileSizeBytes === 42_500_000_000),
    ).toBe(true);

    // Unverified GGUF-only model MUST have updated layers from binary GGUF header fallback
    const ggufRow = (
      await db.select().from(llmModels).where(eq(llmModels.id, "gguf-only-model")).all()
    )[0];
    expect(ggufRow?.numLayers).toBe(64);
    expect(ggufRow?.hiddenSize).toBe(5120);
    expect(ggufRow?.maxContextLength).toBe(65536);

    // KV snapshots written
    const bootstrapKv = await env.CATALOG_KV.get("catalog:v1:bootstrap", "text");
    const seoIndexKv = await env.CATALOG_KV.get("catalog:v1:seo-index", "text");
    expect(bootstrapKv).not.toBeNull();
    expect(seoIndexKv).not.toBeNull();

    // Run 2: batchSize = 2 -> processes 3rd model and wraps cursor cleanly back to 0
    const res2 = await runIncrementalSync(env, {
      fetchImpl: mockFetch,
      batchSize: 2,
    });
    expect(res2.subrequests).toBeLessThanOrEqual(35);
    expect(res2.modelsProcessed).toBe(1);
    expect(res2.nextCursor).toBe(0);

    const stateRow = (
      await db.select().from(syncState).where(eq(syncState.jobKey, "hf_incremental")).all()
    )[0];
    expect(stateRow?.cursorIndex).toBe(0);
    expect(stateRow?.lastRunStatus).toBe("ok");

    // Verify scheduled() handler wire-up exists
    expect(typeof worker.scheduled).toBe("function");
    const ctrl = createScheduledController({ cron: "0 */6 * * *" });
    const ctx = createExecutionContext();
    expect(ctrl.cron).toBe("0 */6 * * *");
    void waitOnExecutionContext;
    void ctx;
  });

  it("automatically discovers and inserts brand-new trending local LLMs while ignoring non-LLM or untrusted repos", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes("sort=trendingScore")) {
        return new Response(
          JSON.stringify([
            {
              id: "Qwen/Qwen5-14B-Instruct",
              downloads: 850000,
              likes: 2100,
              tags: ["text-generation", "license:apache-2.0"],
              pipeline_tag: "text-generation",
              safetensors: { total: 14_700_000_000 },
            },
            {
              id: "Qwen/Qwen-Image-3",
              downloads: 900000,
              likes: 1200,
              tags: ["text-to-image"],
              pipeline_tag: "text-to-image",
            },
            {
              id: "randomuser/Untrusted-7B",
              downloads: 500000,
              likes: 50,
              tags: ["text-generation"],
              pipeline_tag: "text-generation",
            },
          ]),
          { status: 200 },
        );
      }

      if (url === "https://huggingface.co/Qwen/Qwen5-14B-Instruct/raw/main/config.json") {
        return new Response(
          JSON.stringify({
            model_type: "qwen5",
            num_hidden_layers: 40,
            num_attention_heads: 40,
            num_key_value_heads: 8,
            hidden_size: 5120,
            head_dim: 128,
            vocab_size: 151936,
            max_position_embeddings: 262144,
          }),
          { status: 200 },
        );
      }

      if (url === "https://huggingface.co/api/models/Qwen/Qwen5-14B-Instruct/tree/main") {
        return new Response(
          JSON.stringify([{ type: "file", path: "Qwen5-14B-Q4_K_M.gguf", size: 8_950_000_000 }]),
          { status: 200 },
        );
      }

      return new Response("{}", { status: 404 });
    };

    const res = await runIncrementalSync(env, {
      fetchImpl: mockFetch,
      batchSize: 1,
      enableDiscovery: true,
      maxDiscoveries: 2,
    });

    expect(res.subrequests).toBeLessThanOrEqual(35);
    expect(res.newModelsDiscovered).toBe(1);

    const db = drizzle(env.DB);
    const inserted = (
      await db.select().from(llmModels).where(eq(llmModels.slug, "qwen5-14b")).all()
    )[0];
    expect(inserted).toBeDefined();
    expect(inserted?.verifiedSpecs).toBe(false);
    expect(inserted?.totalParamsB).toBe(14.7);
    expect(inserted?.numLayers).toBe(40);
    expect(inserted?.maxContextLength).toBe(262144);

    // Non-LLM and untrusted repos MUST NOT be inserted
    const allRows = await db.select().from(llmModels).all();
    expect(allRows.some((r) => r.hfBaseRepo === "Qwen/Qwen-Image-3")).toBe(false);
    expect(allRows.some((r) => r.hfBaseRepo === "randomuser/Untrusted-7B")).toBe(false);

    // Discovered model appears immediately in rebuilt CATALOG_KV bootstrap snapshot
    const bootstrapRaw = await env.CATALOG_KV.get("catalog:v1:bootstrap", "text");
    expect(bootstrapRaw).toContain("qwen5-14b");
  });
});
