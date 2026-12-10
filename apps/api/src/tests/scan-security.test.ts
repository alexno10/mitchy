import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../index";

const validPayload = {
  schema_version: 1,
  scanner_version: "0.1.0",
  os: "windows",
  arch: "x86_64",
  cpu: {
    brand: "AMD Ryzen 9 7950X",
    physical_cores: 16,
    logical_threads: 32,
    simd: ["sse42", "avx", "avx2", "avx512"],
  },
  memory: {
    total_ram_bytes: 64 * 1024 ** 3,
    available_ram_bytes: 52 * 1024 ** 3,
    is_unified: false,
    ram_speed_mts: 6000,
    ram_channels: 2,
  },
  storage: {
    free_disk_bytes: 500 * 1024 ** 3,
  },
  gpus: [
    {
      vendor: "nvidia",
      name: "NVIDIA GeForce RTX 4090",
      pci_vendor_id: "10de",
      pci_device_id: "2684",
      vram_bytes: 24 * 1024 ** 3,
      backend: "cuda",
      backend_version: "12.6",
      compute_capability: "8.9",
      pcie_gen: 4,
      pcie_lanes: 16,
      detection_source: "nvml",
    },
  ],
};

async function callWorker(path: string, init?: RequestInit): Promise<Response> {
  const req = new Request(`https://mitchy.dev${path}`, init);
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("mitchy scan lifecycle, security bounds & unknown GPU telemetry", () => {
  beforeAll(async () => {
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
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
    await env.DB.prepare("DELETE FROM gpu_aliases").run();
    await env.DB.prepare(
      "INSERT INTO gpu_aliases (target_type, target_id, match_type, pattern, priority) VALUES (?, ?, ?, ?, ?)",
    )
      .bind("gpu", "nvidia-rtx-4090", "pci_id", "10de:2684", 10)
      .run();
  });

  it("creates ephemeral scan, supports immediate first-primary read, atomic ?consume=true, and DELETE", async () => {
    const createRes = await callWorker("/api/v1/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.10",
      },
      body: JSON.stringify(validPayload),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      token: string;
      redirect_url: string;
      expires_at: number;
    };
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.redirect_url).toBe(`${env.PUBLIC_SITE_URL}/scan/${created.token}`);

    // Non-consuming primary read
    const readRes = await callWorker(`/api/v1/scan/${created.token}`, {
      headers: { "CF-Connecting-IP": "198.51.100.10" },
    });
    expect(readRes.status).toBe(200);
    expect(readRes.headers.get("Cache-Control")).toBe("private, no-store");
    expect(readRes.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(readRes.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    const lookup = (await readRes.json()) as {
      matched_hardware: { mode: string; gpus: Array<{ name: string }> };
    };
    expect(lookup.matched_hardware.mode).toBe("discrete");
    expect(lookup.matched_hardware.gpus[0]?.name).toContain("4090");

    // Atomic consume read
    const consumeRes = await callWorker(`/api/v1/scan/${created.token}?consume=true`, {
      headers: { "CF-Connecting-IP": "198.51.100.10" },
    });
    expect(consumeRes.status).toBe(200);

    // Subsequent read returns 404
    const afterConsume = await callWorker(`/api/v1/scan/${created.token}`, {
      headers: { "CF-Connecting-IP": "198.51.100.10" },
    });
    expect(afterConsume.status).toBe(404);

    // Create another and explicitly DELETE
    const createRes2 = await callWorker("/api/v1/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.11",
      },
      body: JSON.stringify(validPayload),
    });
    expect(createRes2.status).toBe(201);
    const created2 = (await createRes2.json()) as { token: string };
    const delRes = await callWorker(`/api/v1/scan/${created2.token}`, {
      method: "DELETE",
      headers: { "CF-Connecting-IP": "198.51.100.11" },
    });
    expect(delRes.status).toBe(200);
    const afterDel = await callWorker(`/api/v1/scan/${created2.token}`, {
      headers: { "CF-Connecting-IP": "198.51.100.11" },
    });
    expect(afterDel.status).toBe(404);
  });

  it("rejects >16 KiB fixed Content-Length and chunked stream payloads with 413", async () => {
    const oversized = JSON.stringify({ ...validPayload, padding: "x".repeat(20_000) });

    // Fixed body with Content-Length
    const fixedRes = await callWorker("/api/v1/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(oversized.length),
        "CF-Connecting-IP": "198.51.100.20",
      },
      body: oversized,
    });
    expect(fixedRes.status).toBe(413);

    // Chunked stream without Content-Length
    const encoder = new TextEncoder();
    const bytes = encoder.encode(oversized);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 10_000));
        controller.enqueue(bytes.subarray(10_000));
        controller.close();
      },
    });
    const streamRes = await callWorker("/api/v1/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.21",
      },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(streamRes.status).toBe(413);
  });

  it("rejects extra/PII fields with 400 and malformed tokens cleanly", async () => {
    const piiRes = await callWorker("/api/v1/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.30",
      },
      body: JSON.stringify({ ...validPayload, hostname: "leak-pc" }),
    });
    expect(piiRes.status).toBe(400);

    const badTokenRes = await callWorker("/api/v1/scan/not-a-valid-token", {
      headers: { "CF-Connecting-IP": "198.51.100.30" },
    });
    expect(badTokenRes.status).toBe(400);
  });

  it("enforces SCAN_WRITE_LIMITER rate limits (429 after 5 requests from same IP)", async () => {
    const ip = "203.0.113.99";
    for (let i = 0; i < 5; i++) {
      const okRes = await callWorker("/api/v1/scan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
        },
        body: JSON.stringify(validPayload),
      });
      expect(okRes.status).toBe(201);
    }

    const blockedRes = await callWorker("/api/v1/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": ip,
      },
      body: JSON.stringify(validPayload),
    });
    expect(blockedRes.status).toBe(429);
  });

  it("caps unknown_gpu_sightings table at exactly 500 distinct rows", async () => {
    await env.DB.prepare("DELETE FROM unknown_gpu_sightings").run();
    const now = Math.floor(Date.now() / 1000);
    // Pre-populate 499 rows
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 499; i++) {
      stmts.push(
        env.DB.prepare(
          "INSERT INTO unknown_gpu_sightings (fingerprint, pci_id, sanitized_name, sightings_count, last_seen_at) VALUES (?, ?, ?, 1, ?)",
        ).bind(`fp-${i}`, null, `Test GPU ${i}`, now),
      );
    }
    for (let i = 0; i < stmts.length; i += 50) {
      await env.DB.batch(stmts.slice(i, i + 50));
    }

    // 500th distinct GPU succeeds and records
    const res500 = await callWorker("/api/v1/telemetry/unknown-gpu", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.51" },
      body: JSON.stringify({
        renderer_string: "ANGLE (Unknown GPU 500)",
        pci_id: "1234:0500",
        source: "webgpu",
      }),
    });
    expect(res500.status).toBe(202);
    const d500 = (await res500.json()) as { recorded: boolean; capped: boolean };
    expect(d500.recorded).toBe(true);
    expect(d500.capped).toBe(false);

    // 501st distinct GPU hits the 500-row cap
    const res501 = await callWorker("/api/v1/telemetry/unknown-gpu", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.52" },
      body: JSON.stringify({
        renderer_string: "ANGLE (Unknown GPU 501)",
        pci_id: "1234:0501",
        source: "webgpu",
      }),
    });
    expect(res501.status).toBe(202);
    const d501 = (await res501.json()) as { recorded: boolean; capped: boolean };
    expect(d501.recorded).toBe(false);
    expect(d501.capped).toBe(true);

    const countRow = await env.DB.prepare("SELECT COUNT(*) as c FROM unknown_gpu_sightings").first<{
      c: number;
    }>();
    expect(countRow?.c).toBe(500);
  });
});
