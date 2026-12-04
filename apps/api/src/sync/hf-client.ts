import { resolveEffectiveBpw } from "@mitchy/engine";
import type { ModelFormat, QualityTier } from "@mitchy/schema";

export const MAX_CRON_SUBREQUESTS = 35;

export const ALLOWLISTED_ORGS = [
  "bartowski",
  "unsloth",
  "ggml-org",
  "mlx-community",
  "lmstudio-community",
  "turboderp",
  "meta-llama",
  "Qwen",
  "deepseek-ai",
  "google",
  "mistralai",
  "microsoft",
] as const;

export class SubrequestBudgetExceededError extends Error {
  constructor(limit: number) {
    super(`Cron subrequest budget exceeded (hard limit: ${limit})`);
    this.name = "SubrequestBudgetExceededError";
  }
}

export class BudgetedFetcher {
  private used = 0;
  readonly maxSubrequests: number;
  private readonly impl: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch, maxSubrequests = MAX_CRON_SUBREQUESTS) {
    this.impl = fetchImpl;
    this.maxSubrequests = maxSubrequests;
  }

  get count(): number {
    return this.used;
  }

  get remaining(): number {
    return Math.max(0, this.maxSubrequests - this.used);
  }

  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (this.used >= this.maxSubrequests) {
      throw new SubrequestBudgetExceededError(this.maxSubrequests);
    }
    this.used += 1;
    return this.impl(input, init);
  }
}

export interface HfModelStats {
  downloads: number;
  likes: number;
}

export interface HfConfigSpecs {
  architecture?: string;
  num_layers?: number;
  num_attention_heads?: number;
  num_kv_heads?: number;
  hidden_size?: number;
  head_dim?: number;
  vocab_size?: number;
  max_context_length?: number;
  num_experts?: number;
  num_active_experts?: number;
}

export interface HfDiscoveredVariant {
  format: ModelFormat;
  quant_label: string;
  bits_per_weight: number;
  file_size_bytes: number;
  shard_count: number;
  hf_filename: string;
  quality_tier: QualityTier;
  is_recommended: boolean;
}

export async function fetchModelStats(
  fetcher: BudgetedFetcher,
  repo: string,
): Promise<HfModelStats | null> {
  const res = await fetcher.fetch(`https://huggingface.co/api/models/${repo}`);
  if (!res.ok) return null;
  const json = (await res.json()) as { downloads?: unknown; likes?: unknown };
  return {
    downloads: typeof json.downloads === "number" ? Math.max(0, Math.round(json.downloads)) : 0,
    likes: typeof json.likes === "number" ? Math.max(0, Math.round(json.likes)) : 0,
  };
}

export async function fetchModelConfig(
  fetcher: BudgetedFetcher,
  repo: string,
): Promise<HfConfigSpecs | null> {
  const res = await fetcher.fetch(`https://huggingface.co/${repo}/raw/main/config.json`);
  if (!res.ok) return null;
  const raw = (await res.json()) as Record<string, unknown>;

  const num = (k: string): number | undefined => {
    const v = raw[k];
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined;
  };

  return {
    architecture: typeof raw.model_type === "string" ? raw.model_type : undefined,
    num_layers: num("num_hidden_layers"),
    num_attention_heads: num("num_attention_heads"),
    num_kv_heads: num("num_key_value_heads"),
    hidden_size: num("hidden_size"),
    head_dim: num("head_dim"),
    vocab_size: num("vocab_size"),
    max_context_length: num("max_position_embeddings"),
    num_experts: num("num_local_experts") ?? num("n_routed_experts"),
    num_active_experts: num("num_experts_per_tok"),
  };
}

const GGUF_QUANT_RE =
  /\b(FP16|BF16|Q8_0|Q6_K|Q5_K_M|Q5_K_S|Q5_0|Q4_K_M|Q4_K_S|Q4_0|IQ4_XS|IQ4_NL|Q3_K_L|Q3_K_M|Q3_K_S|IQ3_M|IQ3_XS|Q2_K|IQ2_XS|IQ2_XXS)\b/i;

function inferQualityTier(quantLabel: string): QualityTier {
  const u = quantLabel.toUpperCase();
  if (u === "FP16" || u === "BF16") return "lossless";
  if (u === "Q8_0" || u === "FP8") return "near_lossless";
  if (u === "Q4_K_M" || u === "Q5_K_M" || u === "Q6_K") return "recommended";
  if (u === "Q4_K_S" || u === "Q4_0" || u === "IQ4_XS") return "balanced";
  if (u.includes("Q3") || u.includes("IQ3")) return "aggressive";
  return "extreme";
}

export async function fetchModelTree(
  fetcher: BudgetedFetcher,
  repo: string,
): Promise<{ variants: HfDiscoveredVariant[]; firstGgufPath?: string }> {
  const res = await fetcher.fetch(`https://huggingface.co/api/models/${repo}/tree/main`);
  if (!res.ok) return { variants: [] };
  const items = (await res.json()) as Array<{ type?: string; path?: string; size?: number }>;
  if (!Array.isArray(items)) return { variants: [] };

  const grouped = new Map<
    string,
    { quant: string; size: number; shards: number; filename: string }
  >();
  let firstGgufPath: string | undefined;

  for (const item of items) {
    if (item.type !== "file" || typeof item.path !== "string" || typeof item.size !== "number") {
      continue;
    }
    if (!item.path.toLowerCase().endsWith(".gguf")) continue;
    if (!firstGgufPath) firstGgufPath = item.path;

    const match = GGUF_QUANT_RE.exec(item.path);
    const quant = match?.[1] ? match[1].toUpperCase() : "Q4_K_M";
    const prev = grouped.get(quant);
    if (prev) {
      prev.size += item.size;
      prev.shards += 1;
    } else {
      grouped.set(quant, {
        quant,
        size: item.size,
        shards: 1,
        filename: item.path,
      });
    }
  }

  const variants: HfDiscoveredVariant[] = [];
  for (const g of grouped.values()) {
    if (g.size <= 0) continue;
    variants.push({
      format: "gguf",
      quant_label: g.quant,
      bits_per_weight: resolveEffectiveBpw(g.quant, "gguf"),
      file_size_bytes: g.size,
      shard_count: g.shards,
      hf_filename: g.filename,
      quality_tier: inferQualityTier(g.quant),
      is_recommended: g.quant === "Q4_K_M",
    });
  }

  return { variants, firstGgufPath };
}

class BinaryReader {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  private readonly decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false });
  offset = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    this.bytes = new Uint8Array(buffer);
  }

  get remaining(): number {
    return this.bytes.byteLength - this.offset;
  }

  readU32(): number {
    if (this.remaining < 4) throw new Error("EOF");
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readU64Number(): number {
    if (this.remaining < 8) throw new Error("EOF");
    const big = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Overflow");
    return Number(big);
  }

  readString(): string {
    const len = this.readU64Number();
    if (len > 65536 || len > this.remaining) throw new Error("Invalid string length");
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return this.decoder.decode(slice);
  }

  skip(n: number): void {
    if (n < 0 || n > this.remaining) throw new Error("EOF");
    this.offset += n;
  }
}

function readGgufValue(reader: BinaryReader, valueType: number): string | number | undefined {
  switch (valueType) {
    case 0: // uint8
    case 1: // int8
    case 7: // bool
      reader.skip(1);
      return undefined;
    case 2: // uint16
    case 3: // int16
      reader.skip(2);
      return undefined;
    case 4: // uint32
      return reader.readU32();
    case 5: // int32
    case 6: // float32
      reader.skip(4);
      return undefined;
    case 8: // string
      return reader.readString();
    case 9: {
      // array
      const elemType = reader.readU32();
      const count = reader.readU64Number();
      if (count > 8192) throw new Error("Array too large");
      for (let i = 0; i < count; i++) {
        readGgufValue(reader, elemType);
      }
      return undefined;
    }
    case 10: // uint64
      return reader.readU64Number();
    case 11: // int64
    case 12: // float64
      reader.skip(8);
      return undefined;
    default:
      throw new Error(`Unsupported GGUF type ${valueType}`);
  }
}

export function parseGgufHeader(buffer: ArrayBuffer): HfConfigSpecs | null {
  if (buffer.byteLength < 24) return null;
  const reader = new BinaryReader(buffer);

  try {
    // 'G' 'G' 'U' 'F' little-endian uint32 = 0x46554747
    const magic = reader.readU32();
    if (magic !== 0x46554747) return null;

    const version = reader.readU32();
    if (version < 2 || version > 3) return null;

    void reader.readU64Number(); // tensor_count
    const kvCount = Math.min(reader.readU64Number(), 2048);

    const kv = new Map<string, string | number>();
    for (let i = 0; i < kvCount; i++) {
      if (reader.remaining < 12) break;
      const key = reader.readString();
      const valType = reader.readU32();
      const val = readGgufValue(reader, valType);
      if (val !== undefined) {
        kv.set(key, val);
      }
    }

    const archRaw = kv.get("general.architecture");
    const arch = typeof archRaw === "string" ? archRaw : "llama";
    const getNum = (suffix: string): number | undefined => {
      const v = kv.get(`${arch}.${suffix}`);
      return typeof v === "number" && v > 0 ? v : undefined;
    };

    return {
      architecture: arch,
      num_layers: getNum("block_count"),
      num_attention_heads: getNum("attention.head_count"),
      num_kv_heads: getNum("attention.head_count_kv"),
      hidden_size: getNum("embedding_length"),
      max_context_length: getNum("context_length"),
      num_experts: getNum("expert_count"),
      num_active_experts: getNum("expert_used_count"),
    };
  } catch {
    return null;
  }
}

export async function fetchGgufHeaderMetadata(
  fetcher: BudgetedFetcher,
  repo: string,
  filename: string,
): Promise<HfConfigSpecs | null> {
  const res = await fetcher.fetch(`https://huggingface.co/${repo}/resolve/main/${filename}`, {
    headers: { Range: "bytes=0-65535" },
  });
  if (!res.ok && res.status !== 206) return null;
  const buf = await res.arrayBuffer();
  return parseGgufHeader(buf.slice(0, 65536));
}
