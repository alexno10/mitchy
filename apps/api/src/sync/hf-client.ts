import { resolveEffectiveBpw } from "@mitchy/engine";
import { LlmModelSchema, type ModelFormat, type QualityTier } from "@mitchy/schema";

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
  "openai",
  "mistralai",
  "microsoft",
  "zai-org",
  "moonshotai",
  "MiniMaxAI",
  "nvidia",
  "openbmb",
] as const;

const ALLOWLISTED_ORGS_LOWER = new Set(ALLOWLISTED_ORGS.map((o) => o.toLowerCase()));

const EXCLUDED_REPO_RE =
  /(image|video|music|audio|tts|whisper|clip|ocr|embed|guard|transcribe|parse|abliterated|uncensored|-base$|base-\d|fp8$|nvfp4$|mxfp8$|safetensors|styletune|cyberagent)/i;

const EXCLUDED_PIPELINE_TAGS = new Set([
  "text-to-image",
  "image-to-image",
  "text-to-speech",
  "automatic-speech-recognition",
  "feature-extraction",
  "text-to-video",
  "image-classification",
]);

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
  safetensorsTotal?: number;
  license?: string;
}

export interface HfConfigSpecs {
  architecture?: string;
  num_layers?: number;
  num_attention_heads?: number;
  num_kv_heads?: number;
  hidden_size?: number;
  head_dim?: number;
  kv_lora_rank?: number;
  qk_rope_head_dim?: number;
  sliding_window?: number;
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

export interface HfTrendingCandidate {
  repo: string;
  org: string;
  slug: string;
  name: string;
  downloads: number;
  likes: number;
  license: string;
  safetensorsTotal?: number;
}

export function normalizeRepoToSlug(repo: string): string {
  const shortName = repo.split("/")[1] ?? repo;
  return shortName
    .replace(/-(GGUF|MLX-\d+bit|Instruct|IT|Chat|BF16)$/i, "")
    .replace(/-(25\d\d|26\d\d)$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export function isValidLocalLlmCandidate(
  repo: string,
  tags: string[],
  pipelineTag?: string,
): boolean {
  const parts = repo.split("/");
  if (parts.length !== 2) return false;
  const org = parts[0]!;
  const name = parts[1]!;

  if (!ALLOWLISTED_ORGS_LOWER.has(org.toLowerCase())) return false;
  if (EXCLUDED_REPO_RE.test(name)) return false;
  if (pipelineTag && EXCLUDED_PIPELINE_TAGS.has(pipelineTag)) return false;
  for (const tag of tags) {
    if (EXCLUDED_PIPELINE_TAGS.has(tag)) return false;
  }
  return true;
}

export async function fetchTrendingCandidates(
  fetcher: BudgetedFetcher,
  limit = 25,
): Promise<HfTrendingCandidate[]> {
  const endpoints = [
    `https://huggingface.co/api/models?filter=text-generation&sort=trendingScore&direction=-1&limit=${limit}`,
    `https://huggingface.co/api/models?library=gguf&sort=trendingScore&direction=-1&limit=${limit}`,
  ];

  const seenSlugs = new Set<string>();
  const out: HfTrendingCandidate[] = [];

  for (const url of endpoints) {
    if (fetcher.remaining < 1) break;
    const res = await fetcher.fetch(url);
    if (!res.ok) continue;
    const list = (await res.json()) as Array<{
      id?: string;
      downloads?: number;
      likes?: number;
      tags?: string[];
      pipeline_tag?: string;
      safetensors?: { total?: number };
    }>;
    if (!Array.isArray(list)) continue;

    for (const item of list) {
      if (!item.id) continue;
      const tags = Array.isArray(item.tags) ? item.tags : [];
      if (!isValidLocalLlmCandidate(item.id, tags, item.pipeline_tag)) continue;

      const slug = normalizeRepoToSlug(item.id);
      if (!slug || seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);

      const [org = "unknown", rawName = slug] = item.id.split("/");
      const licenseTag = tags.find((t) => t.startsWith("license:"))?.slice(8);
      out.push({
        repo: item.id,
        org,
        slug,
        name: rawName.replace(/-(GGUF|Instruct|IT|BF16)$/i, "").replaceAll("-", " "),
        downloads: typeof item.downloads === "number" ? Math.max(0, Math.round(item.downloads)) : 0,
        likes: typeof item.likes === "number" ? Math.max(0, Math.round(item.likes)) : 0,
        license: (licenseTag || "apache-2.0").slice(0, 80),
        safetensorsTotal:
          typeof item.safetensors?.total === "number" ? item.safetensors.total : undefined,
      });
    }
  }

  return out;
}

export async function fetchModelStats(
  fetcher: BudgetedFetcher,
  repo: string,
): Promise<HfModelStats | null> {
  const res = await fetcher.fetch(`https://huggingface.co/api/models/${repo}`);
  if (!res.ok) return null;
  const json = (await res.json()) as {
    downloads?: unknown;
    likes?: unknown;
    tags?: unknown;
    safetensors?: { total?: unknown };
  };
  const tags = Array.isArray(json.tags)
    ? json.tags.filter((t): t is string => typeof t === "string")
    : [];
  const licenseTag = tags.find((t) => t.startsWith("license:"))?.slice(8);
  return {
    downloads: typeof json.downloads === "number" ? Math.max(0, Math.round(json.downloads)) : 0,
    likes: typeof json.likes === "number" ? Math.max(0, Math.round(json.likes)) : 0,
    safetensorsTotal:
      typeof json.safetensors?.total === "number" ? json.safetensors.total : undefined,
    license: licenseTag,
  };
}

export async function fetchModelConfig(
  fetcher: BudgetedFetcher,
  repo: string,
): Promise<HfConfigSpecs | null> {
  const res = await fetcher.fetch(`https://huggingface.co/${repo}/raw/main/config.json`);
  if (!res.ok) return null;
  const top = (await res.json()) as Record<string, unknown>;
  const raw =
    typeof top.text_config === "object" && top.text_config !== null
      ? { ...top, ...(top.text_config as Record<string, unknown>) }
      : top;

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
    kv_lora_rank: num("kv_lora_rank"),
    qk_rope_head_dim: num("qk_rope_head_dim"),
    sliding_window: num("sliding_window"),
    vocab_size: num("vocab_size"),
    max_context_length: num("max_position_embeddings"),
    num_experts: num("num_local_experts") ?? num("num_experts") ?? num("n_routed_experts"),
    num_active_experts: num("num_experts_per_tok") ?? num("top_k_experts"),
  };
}

const GGUF_QUANT_RE =
  /(?:^|[-_.])(FP16|BF16|Q8_0|Q6_K|Q5_K_M|Q5_K_S|Q5_0|Q4_K_M|Q4_K_S|Q4_0|IQ4_XS|IQ4_NL|Q3_K_L|Q3_K_M|Q3_K_S|IQ3_M|IQ3_XS|Q2_K|IQ2_XS|IQ2_XXS)(?:[-_.]|$)/i;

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
    if (item.path.toLowerCase().includes("mmproj")) continue;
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

export function buildDiscoveredModelRecord(
  candidate: HfTrendingCandidate,
  specs: HfConfigSpecs,
  variants: HfDiscoveredVariant[],
  nowUnix: number,
) {
  if (!specs.num_layers || !specs.hidden_size || !specs.num_attention_heads) {
    return null;
  }

  const totalMatch = /(?:^|[-_\s])(\d+(?:\.\d+)?)B(?=$|[-_\s])/i.exec(candidate.repo);
  const activeMatch = /(?:^|[-_\s])A(\d+(?:\.\d+)?)B(?=$|[-_\s])/i.exec(candidate.repo);
  const q4Variant = variants.find((v) => v.quant_label === "Q4_K_M") ?? variants[0];

  const totalParamsB =
    (candidate.safetensorsTotal
      ? Number((candidate.safetensorsTotal / 1e9).toFixed(2))
      : undefined) ??
    (totalMatch?.[1] ? Number.parseFloat(totalMatch[1]) : undefined) ??
    (q4Variant
      ? Number(((q4Variant.file_size_bytes * 8) / (q4Variant.bits_per_weight * 1e9)).toFixed(2))
      : undefined);

  if (!totalParamsB || totalParamsB < 0.3 || totalParamsB > 5000) {
    return null;
  }

  const isMoe = Boolean(specs.num_experts && specs.num_experts > 1);
  const activeParamsB = Math.min(
    totalParamsB,
    activeMatch?.[1]
      ? Number.parseFloat(activeMatch[1])
      : isMoe && specs.num_experts && specs.num_active_experts
        ? Number((((totalParamsB * specs.num_active_experts) / specs.num_experts) * 1.4).toFixed(2))
        : totalParamsB,
  );

  const numHeads = Math.min(512, specs.num_attention_heads);
  const numKvHeads = Math.max(1, Math.min(numHeads, specs.num_kv_heads ?? Math.min(8, numHeads)));
  const headDim = Math.max(
    16,
    Math.min(2048, specs.head_dim ?? Math.round(specs.hidden_size / numHeads)),
  );
  const attentionType = specs.kv_lora_rank
    ? "mla"
    : numKvHeads === 1
      ? "mqa"
      : numKvHeads < numHeads
        ? "gqa"
        : "mha";

  const id = candidate.repo.toLowerCase().replaceAll("/", "--");
  const family = (specs.architecture ?? candidate.slug.split("-")[0] ?? "llm").slice(0, 80);

  const parsed = LlmModelSchema.safeParse({
    id,
    slug: candidate.slug,
    name: candidate.name.slice(0, 160),
    family,
    organization: candidate.org.slice(0, 80),
    hf_base_repo: candidate.repo,
    architecture_type: isMoe ? "moe" : "dense",
    attention_type: attentionType,
    total_params_b: totalParamsB,
    active_params_b: Math.max(0.2, activeParamsB),
    num_experts: isMoe ? specs.num_experts! : null,
    num_active_experts: isMoe ? (specs.num_active_experts ?? 2) : null,
    num_layers: Math.min(512, specs.num_layers),
    num_swa_layers: 0,
    sliding_window_size: specs.sliding_window ?? null,
    num_ssm_layers: 0,
    hidden_size: Math.min(65536, specs.hidden_size),
    num_attention_heads: numHeads,
    num_kv_heads: numKvHeads,
    head_dim: headDim,
    kv_lora_rank: attentionType === "mla" ? (specs.kv_lora_rank ?? 512) : null,
    qk_rope_head_dim: attentionType === "mla" ? (specs.qk_rope_head_dim ?? 64) : null,
    ssm_state_bytes_per_layer: null,
    vocab_size: Math.max(1000, Math.min(2_000_000, specs.vocab_size ?? 151936)),
    max_context_length: Math.max(512, Math.min(10_000_000, specs.max_context_length ?? 131072)),
    license: candidate.license,
    hf_downloads_30d: candidate.downloads,
    hf_likes: candidate.likes,
    popularity_rank: 500,
    verified_specs: false,
  });

  if (!parsed.success) return null;

  return {
    id: parsed.data.id,
    slug: parsed.data.slug,
    name: parsed.data.name,
    family: parsed.data.family,
    organization: parsed.data.organization,
    hfBaseRepo: parsed.data.hf_base_repo,
    architectureType: parsed.data.architecture_type,
    attentionType: parsed.data.attention_type,
    totalParamsB: parsed.data.total_params_b,
    activeParamsB: parsed.data.active_params_b,
    numExperts: parsed.data.num_experts,
    numActiveExperts: parsed.data.num_active_experts,
    numLayers: parsed.data.num_layers,
    numSwaLayers: parsed.data.num_swa_layers,
    slidingWindowSize: parsed.data.sliding_window_size,
    numSsmLayers: parsed.data.num_ssm_layers,
    hiddenSize: parsed.data.hidden_size,
    numAttentionHeads: parsed.data.num_attention_heads,
    numKvHeads: parsed.data.num_kv_heads,
    headDim: parsed.data.head_dim,
    kvLoraRank: parsed.data.kv_lora_rank,
    qkRopeHeadDim: parsed.data.qk_rope_head_dim,
    ssmStateBytesPerLayer: parsed.data.ssm_state_bytes_per_layer,
    vocabSize: parsed.data.vocab_size,
    maxContextLength: parsed.data.max_context_length,
    license: parsed.data.license,
    hfDownloads30d: parsed.data.hf_downloads_30d,
    hfLikes: parsed.data.hf_likes,
    popularityRank: parsed.data.popularity_rank,
    verifiedSpecs: false,
    updatedAt: nowUnix,
  };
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
    case 0:
    case 1:
    case 7:
      reader.skip(1);
      return undefined;
    case 2:
    case 3:
      reader.skip(2);
      return undefined;
    case 4:
      return reader.readU32();
    case 5:
    case 6:
      reader.skip(4);
      return undefined;
    case 8:
      return reader.readString();
    case 9: {
      const elemType = reader.readU32();
      const count = reader.readU64Number();
      if (count > 8192) throw new Error("Array too large");
      for (let i = 0; i < count; i++) {
        readGgufValue(reader, elemType);
      }
      return undefined;
    }
    case 10:
      return reader.readU64Number();
    case 11:
    case 12:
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
    const magic = reader.readU32();
    if (magic !== 0x46554747) return null;

    const version = reader.readU32();
    if (version < 2 || version > 3) return null;

    void reader.readU64Number();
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
