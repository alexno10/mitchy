import {
  deleteEphemeralScan,
  getCatalogDb,
  getEphemeralScan,
  gpuAliases,
  gpus,
  insertEphemeralScan,
  mapAliasRow,
  mapGpuRow,
  mapUnifiedRow,
  recordUnknownGpuSighting,
  unifiedSystems,
} from "@mitchy/db";
import { GIB, matchHardwareAlias } from "@mitchy/engine";
import {
  type HardwareGpuDevice,
  type HardwareProfile,
  type ScanPayload,
  ScanPayloadSchema,
  type SimdLevel,
} from "@mitchy/schema";
import { Hono } from "hono";
import { apiError, sha256Hex } from "../lib/errors";
import { type BodyLimitVariables, bodyLimit16Kb } from "../middleware/body-limit";
import { rateLimitByIp, rateLimitGlobal } from "../middleware/rate-limit";

export const scanRoutes = new Hono<{ Bindings: Env; Variables: BodyLimitVariables }>();

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const SCAN_TTL_SECONDS = 900;

function generateBase64UrlToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function highestSimd(simdList: ScanPayload["cpu"]["simd"]): SimdLevel {
  const order: SimdLevel[] = ["amx", "avx512", "i8mm", "avx2", "dotprod", "neon", "avx", "sse42"];
  for (const flag of order) {
    if (simdList.includes(flag)) return flag;
  }
  return "avx2";
}

function estimateRamBandwidthGbps(payload: ScanPayload): number {
  if (payload.memory.ram_speed_mts && payload.memory.ram_channels) {
    return (payload.memory.ram_speed_mts * 8 * payload.memory.ram_channels) / 1000;
  }
  if (payload.memory.ram_speed_mts) {
    return (payload.memory.ram_speed_mts * 8 * 2) / 1000;
  }
  return payload.cpu.physical_cores >= 32 ? 204.8 : 76.8;
}

function sanitizeRendererName(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[A-Za-z]:\\[^\s]+/g, "")
    .replace(/\/Users\/[^\s]+|\/home\/[^\s]+/g, "")
    .trim()
    .slice(0, 160);
}

async function resolveMatchedHardware(
  d1: D1Database,
  payload: ScanPayload,
  nowUnix: number,
): Promise<HardwareProfile> {
  const db = getCatalogDb(d1);
  const [gpuRows, unifiedRows, aliasRows] = await Promise.all([
    db.select().from(gpus).all(),
    db.select().from(unifiedSystems).all(),
    db.select().from(gpuAliases).all(),
  ]);

  const gpuById = new Map(gpuRows.map((g) => [g.id, mapGpuRow(g)]));
  const unifiedList = unifiedRows.map(mapUnifiedRow);
  const unifiedById = new Map(unifiedList.map((u) => [u.id, u]));
  const aliases = aliasRows.map(mapAliasRow);

  const ramBandwidth = estimateRamBandwidthGbps(payload);

  // Check Apple Silicon / Unified systems first
  if (payload.memory.is_unified) {
    const primaryGpu = payload.gpus[0];
    const totalGb = payload.memory.total_ram_bytes / GIB;
    const matchedUnified =
      primaryGpu &&
      matchHardwareAlias(
        {
          pciVendorId: primaryGpu.pci_vendor_id,
          pciDeviceId: primaryGpu.pci_device_id,
          renderer: primaryGpu.name,
        },
        aliases,
      );

    let chosenUnified = matchedUnified?.target_id
      ? unifiedById.get(matchedUnified.target_id)
      : undefined;

    if (!chosenUnified && matchedUnified?.candidate_ids) {
      chosenUnified = matchedUnified.candidate_ids
        .map((id) => unifiedById.get(id))
        .find(
          (u) =>
            u &&
            Math.abs(u.total_memory_gb - totalGb) <= 2 &&
            (!primaryGpu?.gpu_cores || u.gpu_cores === primaryGpu.gpu_cores),
        );
    }

    if (!chosenUnified) {
      chosenUnified = unifiedList.find(
        (u) =>
          Math.abs(u.total_memory_gb - totalGb) <= 4 &&
          (!primaryGpu || primaryGpu.name.toLowerCase().includes(u.chip_name.toLowerCase())),
      );
    }

    if (chosenUnified) {
      return {
        mode: "unified",
        label: `${chosenUnified.chip_name} (${chosenUnified.tier_label})`,
        slug: chosenUnified.slug,
        gpus: [],
        unified: {
          id: chosenUnified.id,
          slug: chosenUnified.slug,
          vendor: chosenUnified.vendor,
          chip_name: chosenUnified.chip_name,
          total_memory_bytes: payload.memory.total_ram_bytes,
          memory_bandwidth_gbps: chosenUnified.memory_bandwidth_gbps,
          gpu_cores: primaryGpu?.gpu_cores ?? chosenUnified.gpu_cores,
          fp16_tflops: chosenUnified.fp16_tflops,
          default_vram_ratio: chosenUnified.default_vram_ratio,
          max_override_vram_ratio: chosenUnified.max_override_vram_ratio,
          macos_wired_limit_bytes: payload.memory.macos_wired_limit_bytes,
        },
        system_ram_bytes: payload.memory.total_ram_bytes,
        available_ram_bytes: payload.memory.available_ram_bytes,
        ram_bandwidth_gbps: chosenUnified.memory_bandwidth_gbps,
        cpu: {
          name: payload.cpu.brand,
          physical_cores: payload.cpu.physical_cores,
          logical_threads: payload.cpu.logical_threads,
          simd_level: highestSimd(payload.cpu.simd),
        },
        os: payload.os,
      };
    }

    return {
      mode: "unified",
      label: `${primaryGpu?.name ?? payload.cpu.brand} (${Math.round(totalGb)} GB Unified)`,
      gpus: [],
      unified: {
        vendor: primaryGpu?.vendor ?? (payload.os === "macos" ? "apple" : "amd"),
        chip_name: primaryGpu?.name ?? payload.cpu.brand,
        total_memory_bytes: payload.memory.total_ram_bytes,
        memory_bandwidth_gbps: payload.os === "macos" ? 200 : 128,
        gpu_cores: primaryGpu?.gpu_cores ?? 16,
        fp16_tflops: 12,
        default_vram_ratio: totalGb <= 24 ? 0.667 : 0.75,
        max_override_vram_ratio: 0.88,
        macos_wired_limit_bytes: payload.memory.macos_wired_limit_bytes,
      },
      system_ram_bytes: payload.memory.total_ram_bytes,
      available_ram_bytes: payload.memory.available_ram_bytes,
      ram_bandwidth_gbps: payload.os === "macos" ? 200 : 128,
      cpu: {
        name: payload.cpu.brand,
        physical_cores: payload.cpu.physical_cores,
        logical_threads: payload.cpu.logical_threads,
        simd_level: highestSimd(payload.cpu.simd),
      },
      os: payload.os,
    };
  }

  // Discrete GPUs
  if (payload.gpus.length > 0) {
    const resolvedGpus: HardwareGpuDevice[] = [];
    let primarySlug: string | undefined;

    for (const scanned of payload.gpus) {
      const match = matchHardwareAlias(
        {
          pciVendorId: scanned.pci_vendor_id,
          pciDeviceId: scanned.pci_device_id,
          renderer: scanned.name,
        },
        aliases,
      );

      let catalogGpu = match.target_id ? gpuById.get(match.target_id) : undefined;
      if (!catalogGpu && match.candidate_ids) {
        const scannedVramGb = scanned.vram_bytes / GIB;
        catalogGpu = match.candidate_ids
          .map((id) => gpuById.get(id))
          .find((g) => g && Math.abs(g.vram_gb - scannedVramGb) <= 1.5);
      }
      if (!catalogGpu) {
        catalogGpu = Array.from(gpuById.values()).find(
          (g) => g.name.toLowerCase() === scanned.name.toLowerCase(),
        );
      }

      if (catalogGpu) {
        if (!primarySlug) primarySlug = catalogGpu.slug;
        resolvedGpus.push({
          id: catalogGpu.id,
          slug: catalogGpu.slug,
          vendor: catalogGpu.vendor,
          name: catalogGpu.name,
          vram_bytes: scanned.vram_bytes > 0 ? scanned.vram_bytes : catalogGpu.vram_gb * GIB,
          memory_bandwidth_gbps: catalogGpu.memory_bandwidth_gbps,
          fp16_tflops: catalogGpu.fp16_tflops,
          backend: scanned.backend !== "none" ? scanned.backend : catalogGpu.primary_backend,
          pcie_gen: scanned.pcie_gen ?? catalogGpu.pcie_gen,
          pcie_lanes: scanned.pcie_lanes ?? catalogGpu.pcie_lanes,
          nvlink: false,
        });
      } else {
        const sanitized = sanitizeRendererName(scanned.name);
        const pciId =
          scanned.pci_vendor_id && scanned.pci_device_id
            ? `${scanned.pci_vendor_id}:${scanned.pci_device_id}`.toLowerCase()
            : null;
        if (sanitized.length > 0) {
          const fp = await sha256Hex(`${pciId ?? ""}|${sanitized}`);
          await recordUnknownGpuSighting(d1, {
            fingerprint: fp,
            pciId,
            sanitizedName: sanitized,
            nowUnix,
          });
        }

        resolvedGpus.push({
          vendor: scanned.vendor,
          name: sanitized || "Unknown GPU",
          vram_bytes: scanned.vram_bytes,
          memory_bandwidth_gbps: scanned.vram_bytes >= 16 * GIB ? 512 : 256,
          fp16_tflops: scanned.vram_bytes >= 16 * GIB ? 60 : 25,
          backend: scanned.backend,
          pcie_gen: scanned.pcie_gen ?? 4,
          pcie_lanes: scanned.pcie_lanes ?? 16,
          nvlink: false,
        });
      }
    }

    const label =
      resolvedGpus.length > 1
        ? `${resolvedGpus.length}x ${resolvedGpus[0]!.name}`
        : resolvedGpus[0]!.name;

    return {
      mode: "discrete",
      label,
      slug: resolvedGpus.length === 1 ? primarySlug : undefined,
      gpus: resolvedGpus,
      system_ram_bytes: payload.memory.total_ram_bytes,
      available_ram_bytes: payload.memory.available_ram_bytes,
      ram_bandwidth_gbps: ramBandwidth,
      cpu: {
        name: payload.cpu.brand,
        physical_cores: payload.cpu.physical_cores,
        logical_threads: payload.cpu.logical_threads,
        simd_level: highestSimd(payload.cpu.simd),
      },
      os: payload.os,
    };
  }

  return {
    mode: "cpu_only",
    label: `${payload.cpu.brand} (${Math.round(payload.memory.total_ram_bytes / GIB)} GB RAM)`,
    gpus: [],
    system_ram_bytes: payload.memory.total_ram_bytes,
    available_ram_bytes: payload.memory.available_ram_bytes,
    ram_bandwidth_gbps: ramBandwidth,
    cpu: {
      name: payload.cpu.brand,
      physical_cores: payload.cpu.physical_cores,
      logical_threads: payload.cpu.logical_threads,
      simd_level: highestSimd(payload.cpu.simd),
    },
    os: payload.os,
  };
}

scanRoutes.post(
  "/api/v1/scan",
  rateLimitGlobal("SCAN_GLOBAL_LIMITER", "global-scan-write"),
  rateLimitByIp("SCAN_WRITE_LIMITER"),
  bodyLimit16Kb,
  async (c) => {
    const rawBody = c.get("parsedJsonBody");
    const parsed = ScanPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return apiError(
        c,
        400,
        "VALIDATION_ERROR",
        "Invalid hardware scan payload.",
        parsed.error.issues,
      );
    }

    const nowUnix = Math.floor(Date.now() / 1000);
    const expiresAt = nowUnix + SCAN_TTL_SECONDS;
    const token = generateBase64UrlToken();
    const matchedHardware = await resolveMatchedHardware(c.env.DB, parsed.data, nowUnix);

    await insertEphemeralScan(c.env.DB, {
      token,
      payloadJson: JSON.stringify(parsed.data),
      matchedHardwareJson: JSON.stringify(matchedHardware),
      createdAt: nowUnix,
      expiresAt,
    });

    const siteUrl = c.env.PUBLIC_SITE_URL.replace(/\/$/, "");
    return c.json(
      {
        token,
        redirect_url: `${siteUrl}/scan/${token}`,
        expires_at: expiresAt,
      },
      201,
      {
        "Cache-Control": "no-store",
      },
    );
  },
);

async function handleScanLookup(
  db: D1Database,
  token: string,
  consume: boolean,
): Promise<{ status: 200 | 400 | 404; body: Record<string, unknown> }> {
  if (!TOKEN_RE.test(token)) {
    return {
      status: 400,
      body: {
        error: { code: "VALIDATION_ERROR", message: "Invalid scan token format.", details: [] },
      },
    };
  }
  const nowUnix = Math.floor(Date.now() / 1000);
  const row = await getEphemeralScan(db, token, nowUnix, consume);
  if (!row) {
    return {
      status: 404,
      body: {
        error: {
          code: "TOKEN_NOT_FOUND",
          message: "Scan token not found or expired.",
          details: [],
        },
      },
    };
  }
  return {
    status: 200,
    body: {
      token: row.token,
      scan_payload: JSON.parse(row.payloadJson) as ScanPayload,
      matched_hardware: JSON.parse(row.matchedHardwareJson) as HardwareProfile,
      created_at: row.createdAt,
      expires_at: row.expiresAt,
    },
  };
}

const PRIVATE_SCAN_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

scanRoutes.get("/api/v1/scan/:token", rateLimitByIp("SCAN_READ_LIMITER"), async (c) => {
  const token = c.req.param("token");
  const consume = c.req.query("consume") === "true";
  const res = await handleScanLookup(c.env.DB, token, consume);
  return c.json(res.body, res.status, PRIVATE_SCAN_HEADERS);
});

scanRoutes.get("/internal/scan/:token", async (c) => {
  const token = c.req.param("token");
  const consume = c.req.query("consume") === "true";
  const res = await handleScanLookup(c.env.DB, token, consume);
  return c.json(res.body, res.status, PRIVATE_SCAN_HEADERS);
});

scanRoutes.delete("/api/v1/scan/:token", rateLimitByIp("SCAN_READ_LIMITER"), async (c) => {
  const token = c.req.param("token");
  if (!TOKEN_RE.test(token)) {
    return apiError(c, 400, "VALIDATION_ERROR", "Invalid scan token format.");
  }
  const deleted = await deleteEphemeralScan(c.env.DB, token);
  if (!deleted) {
    return apiError(c, 404, "TOKEN_NOT_FOUND", "Scan token not found or already deleted.");
  }
  return c.json({ deleted: true }, 200, { "Cache-Control": "no-store" });
});
