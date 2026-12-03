# Technical Specification: `mitchy` — Local LLM Hardware Compatibility & Inference Estimator (`SPEC.md`)

> [!NOTE]
> **Document Status:** Finalized Architecture Specification (Signed off via interactive `/grill-me` review).
> **Project Identity:** Slug `mitchy` · Packages `@mitchy/*` · Scanner Binary `mitchy-scan` · Domain Placeholder `https://mitchy.dev`.
> **Companion Plan:** [IMPLEMENTATION_PLAN.md](file:///C:/Users/sp1kelee/.gemini/antigravity/brain/437449dd-8264-4aa0-86f8-031c626a6431/IMPLEMENTATION_PLAN.md).

---

## 1. Executive Summary & Architectural Constraints

`mitchy` is a Cloudflare-native web application that evaluates hardware compatibility and estimates local LLM inference performance across discrete GPUs (single and multi-GPU), Apple Silicon and APU unified memory systems, and hybrid GPU+CPU offloading—covering Dense, Mixture-of-Experts (MoE), Sliding-Window Attention (SWA), and Multi-Head Latent Attention (MLA) architectures.

### Locked Architectural Constraints
1. **Strictly Cloudflare Workers Free Tier:** Every component is engineered to operate comfortably inside Cloudflare's Free plan quotas without requiring paid add-ons:
   - **Workers Compute:** `100,000` Worker invocations/day, `10 ms` CPU time/invocation, `50` external `fetch()` subrequests/invocation.
   - **Workers Static Assets:** **Unlimited free requests**, up to `20,000` asset files per Worker (used to serve top ~1,500–2,500 prerendered SEO pages at zero Worker invocation cost).
   - **Cloudflare D1:** `5,000,000` rows read/day, `100,000` rows written/day, `5 GB` storage, free global Read Replication.
   - **Workers KV (`CATALOG_KV` only):** `100,000` reads/day, `1,000` writes/day. Reserved strictly for low-write, read-heavy catalog snapshots (~2–4 writes per sync run).
   - **Workers `ratelimits` Binding:** Available on the Free plan at zero extra cost.
2. **Isomorphic Zero-Latency Math (`@mitchy/engine`):** Pure, zero-dependency TypeScript math engine running identically in the browser (instant slider recalculations) and in Cloudflare Workers (build-time prerender, SSR, and API evaluation).
3. **Zero-Auth, Zero-PII Privacy Model:** No user accounts. Rigs persist locally in browser `localStorage` and share via stateless URL query params (`?hw=...&model=...&quant=...&ctx=...`). Native scanner payloads contain strictly non-identifying hardware capability descriptors stored in D1 with a 15-minute TTL and atomic consumption.
4. **Honest Physics Over False Precision:** Memory-bandwidth-bound decode and compute-bound prefill formulas calibrated against real `llama.cpp`, `mlx-lm`, `vLLM`, and `ExLlamaV2` benchmarks, surfaced with explicit confidence intervals (`±15%` full GPU/Unified, `±25%` hybrid) and progressive UI disclosure.

---

## 2. System Architecture & Data Flow

### 2.1 High-Level Component Topology

We deploy **two focused Cloudflare Workers** inside a single monorepo:
- **`web` Worker (`apps/web`):** Astro 7 (Hybrid Static Assets + SSR) + React 19 interactive islands using `@astrojs/cloudflare` (`session: false` to avoid creating an unused KV namespace) and Astro's native `cacheCloudflare()` SWR route caching. Serves free static assets for `/` and the top ~1,500–2,500 prerendered `/can-[hw]-run-[model]` pages; serves on-demand edge-cached SSR for long-tail SEO pages; calls `api` via Service Binding for `/scan/[token]`.
- **`api` Worker (`apps/api`):** Hono REST API + **Incremental Cron Trigger (`scheduled()` handler)**. Owns all D1 writes (`ephemeral_scans`, `llm_models`, `model_variants`, `sync_state`, `unknown_gpu_sightings`), `CATALOG_KV` snapshot rebuilds, and Workers `ratelimits` enforcement.
- **Internal Communication:** `apps/web` reads `CATALOG_KV` directly for zero-hop SSR catalog access and calls `apps/api` over a zero-cost **Cloudflare Service Binding** (`env.API_SERVICE`) for `/scan/[token]` lookups. Public traffic to `/api/*` routes directly to `apps/api`.

```mermaid
flowchart TB
    subgraph Client["User Device"]
        Browser["Browser (Astro Pages + React 19 Islands + @mitchy/engine)"]
        WebGPU["WebGPU / WebGL Detector (Local Alias Match)"]
        Scanner["Optional Rust Scanner (mitchy-scan) / CLI Script"]
    end

    subgraph Edge["Cloudflare Global Network (Free Tier)"]
        WAF["Cloudflare Edge + Workers Static Assets (Free Unlimited)"]
        WCache["Workers Cache / Astro cacheCloudflare (L1 Edge Cache)"]
        WebWorker["web Worker (Astro 7 Hybrid SSR)"]
        ApiWorker["api Worker (Hono + Zod 4.5 + RateLimit Binding)"]
        CronJob["Incremental Cron Trigger (<= 35 subreqs, < 5ms CPU)"]
    end

    subgraph Data["Cloudflare Storage & External"]
        KV_Cat["Workers KV: CATALOG_KV (L2 Snapshots, <= 20 writes/day)"]
        D1["Cloudflare D1 (Catalog + ephemeral_scans + sync_state + Read Replicas)"]
        HF["Hugging Face Hub API (config.json, File Trees, 64 KiB GGUF Range)"]
        GH["GitHub Actions (Weekly Static SEO Rebuild + Scanner Releases + Seed YAML)"]
    end

    Browser --> WebGPU
    Browser -->|"HTTPS /*"| WAF
    Scanner -->|"POST /api/v1/scan (HTTPS)"| WAF
    Scanner -.->|"Opens Default Browser: /scan/token"| Browser

    WAF -->|"Static Assets Hit (Free)"| Browser
    WAF -->|"SSR Miss /*"| WCache
    WCache -->|"Cache Miss"| WebWorker
    WAF -->|"/api/*"| ApiWorker

    WebWorker -->|"Service Binding (API_SERVICE)"| ApiWorker
    WebWorker -->|"Read-Only L2 Snapshot"| KV_Cat

    ApiWorker --> KV_Cat
    ApiWorker -->|"Drizzle ORM + Sessions API"| D1

    CronJob -->|"10-15 Repos / Run (D1 Cursor)"| HF
    CronJob -->|"Upsert Models + Prune Expired Scans"| D1
    CronJob -->|"Rebuild Compact Snapshots"| KV_Cat

    GH -.->|"Weekly Static Rebuild / PR Seed"| D1
    GH -.->|"Deploy Updated Top SEO Assets"| WAF
    GH -.->|"SLSA Binary Releases"| Scanner
```

### 2.2 Native Scanner Push Sequence Flow (Strongly Consistent via D1)

Because `ephemeral_scans` lives in Cloudflare D1 (100,000 writes/day Free tier) and scan reads pin to the primary session via `env.DB.withSession("first-primary")`, there is **zero KV eventual-consistency lag** and **true atomic consumption** via SQLite `DELETE ... RETURNING`.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Bin as mitchy-scan (One-Shot)
    participant API as api Worker (Hono)
    participant RL as RateLimit Binding
    participant D1 as Cloudflare D1 (ephemeral_scans)
    participant Web as web Worker (Astro SSR)
    participant UI as Browser (localStorage)

    User->>Bin: Runs binary (or scan.ps1 / scan.sh)
    Bin->>Bin: Probes NVML / DXGI / Metal / sysfs + sysinfo + SIMD
    Note over Bin: Strictly strips PII (no hostname, user, MAC, paths)
    Bin->>API: POST /api/v1/scan (JSON <= 16 KiB)
    API->>RL: limit(HMAC-SHA256(CF-Connecting-IP))
    alt Rate limit exceeded
        RL-->>API: success: false
        API-->>Bin: 429 Too Many Requests
    else Allowed
        API->>API: Enforce <= 16 KiB stream cap + Zod .strict() validation
        API->>API: Match PCI IDs / GPU names against catalog
        API->>API: Generate 256-bit base64url token (crypto.getRandomValues)
        API->>D1: INSERT INTO ephemeral_scans (token, payload_json, expires_at=now+900)
        API-->>Bin: 201 Created { token, redirect_url, expires_at }
        Bin->>UI: Open default browser to https://mitchy.dev/scan/<token>
        Bin->>Bin: Exit immediately (code 0)
    end

    UI->>Web: GET /scan/<token> (Cache-Control: private, no-store)
    Web->>API: Service Binding GET /internal/scan/<token>
    API->>D1: withSession("first-primary") SELECT WHERE token=? AND expires_at > now
    D1-->>API: Guaranteed immediate primary read (zero propagation lag)
    API-->>Web: 200 OK { scan_payload, matched_hardware, expires_at }
    Web-->>UI: Render ScanHydrator island + rig summary
    UI->>UI: Persist rig to localStorage
    UI->>UI: history.replaceState({}, "", "/?profile=scanned")
    UI->>API: DELETE /api/v1/scan/<token> (atomic immediate wipe)
    Note over D1: Unclaimed/abandoned tokens purged on next Cron run
```

---

## 3. Compatibility & Performance Estimation Math (`@mitchy/engine`)

### 3.1 Unit Conventions & Canonical Constants

Mixing decimal GB ($10^9$ bytes) and binary GiB ($2^{30} = 1,073,741,824$ bytes) causes a **7.37% systematic error**. The engine enforces strict unit hygiene:
- **Capacity (VRAM, RAM, Weights, KV Cache, Overhead):** Canonical internal unit is **bytes** (`number`, safe up to $9\text{ PB}$), converted to **GiB** ($\text{bytes} / 2^{30}$) for UI display. Hardware specs such as "RTX 4090 24 GB" and "64 GB Unified Memory" are physically $24\text{ GiB}$ and $64\text{ GiB}$.
- **Bandwidth (VRAM, Unified Memory, System RAM, PCIe):** Canonical unit is **decimal GB/s** ($10^9\text{ bytes/sec}$), matching hardware datasheets (e.g., RTX 4090 = `1008 GB/s`, M4 Max 40-core = `546 GB/s`).
- **Time Conversion:**
  $$t_{\text{sec}} = \frac{\text{bytes}}{10^9 \cdot \text{BW}_{\text{GB/s}}}$$

---

### 3.2 Model Weight Memory Footprint ($B_{\text{weights}}$)

#### Tier 1: Exact Variant File Size (Preferred)
When a concrete `model_variants.file_size_bytes` is known (from Hugging Face GGUF / MLX / EXL2 / Safetensors shards):
$$B_{\text{weights}} = \text{file\_size\_bytes}$$
*(Shard totals already include mixed-precision `token_embd`/`lm_head`, quantization scales, and GGUF/safetensors header metadata.)*

#### Tier 2: Parametric Estimation (Custom/Unlisted Quantization)
$$B_{\text{weights}} = \frac{P_{\text{total}} \cdot b_{\text{eff}}}{8} \cdot (1 + \alpha_{\text{meta}})$$
where:
- $P_{\text{total}}$ = total parameter count (for MoE, **all experts combined**—e.g., DeepSeek-R1 $= 671 \times 10^9$, Mixtral 8x7B $= 46.7 \times 10^9$).
- $\alpha_{\text{meta}} = 0.015$ (1.5% tensor alignment, metadata, and unquantized LayerNorm/RMSNorm overhead).
- $b_{\text{eff}}$ = empirically calibrated average bits-per-weight:

| Format | Quantization Label | Effective $b_{\text{eff}}$ (bpw) | Notes |
| --- | --- | ---: | --- |
| Safetensors | `FP32` | `32.00` | Full precision baseline |
| Safetensors | `FP16` / `BF16` | `16.00` | Native half precision |
| Safetensors / GGUF | `FP8` (`E4M3`) | `8.08` | Includes FP8 block/tensor scales |
| GGUF | `Q8_0` | `8.50` | 32-weight blocks + FP16 scale |
| GGUF | `Q6_K` | `6.57` | Super-block K-quant |
| GGUF | `Q5_K_M` / `Q5_K_S` | `5.68` / `5.54` | Mixed 5/6-bit K-quant |
| GGUF | `Q4_K_M` / `Q4_K_S` | `4.85` / `4.58` | `Q4_K_M` keeps critical tensors at Q6_K |
| GGUF | `Q4_0` / `IQ4_XS` | `4.50` / `4.25` | Legacy Q4_0 / importance-matrix 4-bit |
| GGUF | `Q3_K_M` / `Q3_K_S` | `3.91` / `3.50` | Noticeable quality drop on coding/reasoning |
| GGUF | `Q2_K` / `IQ2_XS` | `3.35` / `2.31` | Extreme compression |
| MLX | `8-bit` / `6-bit` / `4-bit` (g64) | `8.50` / `6.50` / `4.50` | Group size 64 (+32b scale+bias per 64 weights) |
| MLX | `4-bit` (g128) | `4.25` | Group size 128 |
| AWQ / GPTQ | `INT4` (g128) | `4.50` | Includes scales, zeros, FP16 `lm_head` |
| EXL2 / EXL3 | `X.XX bpw` | `target_bpw + 0.15` | Accounts for FP16 `lm_head`/embeddings |

---

### 3.3 KV Cache Memory Footprint ($B_{\text{kv}}$)

Supports all three modern attention/state families plus asymmetric K/V precision (`llama.cpp` `-ctk` / `-ctv`):

#### Case A: Standard MHA / GQA / MQA (with optional Sliding-Window Attention)
$$B_{\text{kv,std}} = N_{\text{batch}} \cdot \left( L_{\text{full}} \cdot C_{\text{ctx}} + L_{\text{swa}} \cdot \min(C_{\text{ctx}}, W_{\text{swa}}) \right) \cdot H_{\text{kv}} \cdot D_{\text{head}} \cdot \frac{b_K + b_V}{8}$$
- $N_{\text{batch}}$ = concurrent sequence slots (`num_parallel`, default `1`, exposed in Advanced drawer).
- $L_{\text{full}} = L_{\text{attn}} - L_{\text{swa}}$; $L_{\text{swa}}$ = sliding-window attention layers with window $W_{\text{swa}}$ (e.g., Gemma 2/3 alternating local/global layers).
- $H_{\text{kv}}$ = `num_kv_heads`; $D_{\text{head}}$ = explicit stored `head_dim` (**never** assumed equal to `hidden_size / num_heads`).
- $b_K, b_V$ = effective bits per KV element: `FP16`/`BF16` = `16.0`, `FP8` = `8.0`, `Q8_0` = `8.5`, `Q4_0` = `4.5`.

#### Case B: Multi-Head Latent Attention (MLA — DeepSeek-V2 / V3 / R1)
Caches only the compressed KV latent vector (`kv_lora_rank`) plus decoupled RoPE key (`qk_rope_head_dim`):
$$B_{\text{kv,MLA}} = N_{\text{batch}} \cdot L_{\text{attn}} \cdot C_{\text{ctx}} \cdot (D_{\text{kv\_lora}} + D_{\text{qk\_rope}}) \cdot \frac{b_{\text{kv}}}{8}$$
*(DeepSeek-R1: $L=61, D_{\text{kv\_lora}}=512, D_{\text{qk\_rope}}=64 \implies 70,272\text{ bytes/tok}$ at FP16—avoiding a ~57× GQA overestimate.)*

#### Case C: Hybrid SSM / Linear Attention Layers (Mamba / Gated DeltaNet)
Context-length-independent recurrent state buffer added to any attention KV cache:
$$B_{\text{ssm}} = N_{\text{batch}} \cdot L_{\text{ssm}} \cdot B_{\text{ssm\_per\_layer}}$$

Total context state: $B_{\text{kv}} = B_{\text{kv,attn}} + B_{\text{ssm}}$.

---

### 3.4 Runtime Overhead & Usable Memory Budgets

#### Usable Device Memory
1. **Discrete GPUs ($V_{\text{usable}}$):**
   - $V_{\text{usable},i} = \max(0,\; V_i - V_{\text{os\_reserve},i})$.
   - Default $V_{\text{os\_reserve},i}$: `0.75 GiB` on primary display GPU (`i = 0`), `0.15 GiB` on secondary GPUs. User-toggleable in Advanced drawer ("Headless / Dedicated Compute GPU" sets all reserves to `0.15 GiB`).
   - **Multi-GPU Modes:**
     - `llama.cpp` / `Ollama` / `EXL2` (Pipeline/Layer Split): supports heterogeneous GPUs, $V_{\text{usable}} = \sum_{i=1}^N V_{\text{usable},i}$.
     - `vLLM` (Tensor Parallelism): requires symmetric allocation per rank ($V_{\text{usable}} = N \cdot \min_i V_{\text{usable},i}$) and checks $N \in \{1, 2, 4, 8\}$ with $H_{\text{kv}} \bmod N = 0$ (or `num_attention_heads % N == 0` with KV replication warning).
2. **Unified Memory Systems (Apple Silicon / AMD Strix Halo):**
   - **Apple Silicon (macOS):** Wired GPU memory cap (`iogpu.wired_limit_mb`):
     - Default ratio: `0.667` for $\le 24\text{ GiB}$ RAM, `0.75` for $\ge 32\text{ GiB}$ RAM.
     - If `mitchy-scan` detects a non-zero `iogpu.wired_limit_mb` (or user enables the Advanced `sysctl` override toggle), $V_{\text{usable}} = \min(\text{wired\_limit}, 0.88 \cdot R_{\text{total}})$ leaving at least `4 GiB` for macOS.
   - **AMD Ryzen AI / Integrated APUs:** Uses profile `default_vram_ratio` (e.g., `0.50` default Windows GTT, up to `0.75` with AMD VGM / Linux ROCm GTT).
3. **System RAM ($R_{\text{usable}}$):**
   - Manual/Browser mode: $R_{\text{usable}} = R_{\text{total}} - \text{clamp}(0.12 \cdot R_{\text{total}},\; 3.5\text{ GiB},\; 6.0\text{ GiB})$.
   - Scanner mode: uses `max(measured_available_ram, 0.70 * total_ram)` with an advisory warning if active desktop apps currently leave less free RAM.

#### Inference Engine Overhead ($B_{\text{compute}}$)
$$B_{\text{compute}} = N_{\text{gpu\_used}} \cdot B_{\text{ctx\_init}}(\text{engine}) + B_{\text{scratch}}(u_{\text{batch}}, d_{\text{hidden}}, d_{\text{vocab}}, C_{\text{ctx}}, \text{flash\_attn})$$
- **Per-GPU Init ($B_{\text{ctx\_init}}$):** `llama.cpp`/`Ollama`: `0.45 GiB` (CUDA), `0.50 GiB` (ROCm), `0.30 GiB` (Metal), `0.40 GiB` (Vulkan/SYCL), `0.20 GiB` (CPU-only); `MLX`: `0.25 GiB` + 5% allocator margin; `EXL2`: `0.50 GiB`; `vLLM`: `1.40 GiB` per GPU + `gpu_memory_utilization` (`0.90` ceiling).
- **Compute Scratchpad ($B_{\text{scratch}}$):** With FlashAttention (default, $u_{\text{batch}} = 512$):
  $$B_{\text{scratch}} \approx u_{\text{batch}} \cdot (4 \cdot d_{\text{hidden}} + d_{\text{vocab}}) \cdot 4\text{ bytes} + 128\text{ MiB}$$
  Without FlashAttention (Advanced toggle): adds $H_q \cdot u_{\text{batch}} \cdot C_{\text{ctx}} \cdot 4\text{ bytes}$.

---

### 3.5 Hybrid GPU+CPU Offloading Model

When $B_{\text{weights}} + B_{\text{kv}} + B_{\text{compute}} > V_{\text{usable}}$ on engines supporting CPU spillover (`llama.cpp` / `Ollama`):

1. **Non-Layer vs. Per-Layer Decomposition:**
   $$B_{\text{non\_layer}} = \min\!\left(0.18 \cdot B_{\text{weights}},\; \frac{2 \cdot d_{\text{vocab}} \cdot d_{\text{hidden}} \cdot b_{\text{emb}}}{8}\right), \quad B_{\text{layer}} = \frac{B_{\text{weights}} - B_{\text{non\_layer}}}{L}, \quad B_{\text{kv\_layer}} = \frac{B_{\text{kv}}}{L}$$
   *(Fallback $0.04 \cdot B_{\text{weights}}$ if `vocab_size` is unavailable.)*
2. **Mode A — Standard Contiguous Layer Offload (Default):**
   $$V_{\text{for\_layers}} = \max\!\left(0,\; V_{\text{usable}} - B_{\text{compute,gpu}} - 0.5 \cdot B_{\text{non\_layer}}\right)$$
   $$L_{\text{gpu}} = \min\!\left(L,\; \left\lfloor \frac{V_{\text{for\_layers}}}{B_{\text{layer}} + B_{\text{kv\_layer}}} \right\rfloor\right), \quad L_{\text{cpu}} = L - L_{\text{gpu}}$$
   $$B_{\text{ram\_req}} = B_{\text{non\_layer,cpu}} + L_{\text{cpu}} \cdot (B_{\text{layer}} + B_{\text{kv\_layer}}) + B_{\text{compute,cpu}}$$
3. **Mode B — MoE Expert-Only Offload (Advanced Toggle for MoE on `llama.cpp` `-ot`):**
   - When attention layers + router + shared experts + full KV cache + compute buffer fit in $V_{\text{usable}}$, all attention and KV cache stay in VRAM while routed FFN experts reside in System RAM (spilling remaining VRAM to hold as many expert layers as fit). Eliminates slow DDR KV-cache reads during long-context MoE inference.

---

### 3.6 Memory-Bandwidth-Based `tokens/sec` & Prefill (TTFT) Estimation

#### Active Bytes Read per Generated Token ($D_{\text{tok}}$)
- **Weights:** $D_{\text{weights,tok}} = B_{\text{weights}}$ (Dense) or $B_{\text{weights}} \cdot (P_{\text{active}} / P_{\text{total}})$ (MoE).
- **KV Cache:** Evaluated at both **Short Context** ($C_{\text{eval}} = \min(512, C_{\text{ctx}})$) and **Full Configured Context** ($C_{\text{eval}} = C_{\text{ctx}}$) so users see real long-context speed degradation:
  $$D_{\text{kv,tok}}(C_{\text{eval}}) = B_{\text{kv}}(C_{\text{eval}}) / N_{\text{batch}}$$

#### Effective Bandwidth ($\text{BW}_{\text{eff}} = \eta \cdot \text{BW}_{\text{peak}}$)

| Compute Backend / ISA | Efficiency $\eta$ | Notes |
| --- | ---: | --- |
| NVIDIA CUDA (`llama.cpp` / `Ollama`) | `0.78` | `0.72` for IQ2/IQ3 heavy dequant or Turing/Pascal |
| NVIDIA CUDA (`EXL2` / `vLLM`) | `0.82` | Fused GEMV / Marlin kernels |
| Apple Silicon Metal (`MLX`) | `0.78` | Sustained unified controller efficiency |
| Apple Silicon Metal (`llama.cpp`) | `0.73` | Metal shader overhead vs native MLX |
| AMD ROCm (`llama.cpp` / `vLLM`) | `0.70` | RDNA3 / CDNA hipBLAS / rocBLAS |
| AMD / Intel Vulkan or SYCL (`llama.cpp`) | `0.58` | Cross-vendor compute backend |
| CPU (`AVX-512` / `AMX` / `ARMv9 i8mm`) | `0.65` | Capped at $N_{\text{phys\_cores}} \cdot 22\text{ GB/s}$ |
| CPU (`AVX2` + FMA) | `0.55` | Capped at $N_{\text{phys\_cores}} \cdot 14\text{ GB/s}$ |
| CPU (`SSE4.2` / legacy `AVX`) | `0.30` | Capped at $N_{\text{phys\_cores}} \cdot 6\text{ GB/s}$ |

#### Decode & Prefill Formulas
1. **Single GPU / Unified Memory:**
   $$T_{\text{tok}} = \frac{D_{\text{weights,tok}} + D_{\text{kv,tok}}(C_{\text{eval}})}{10^9 \cdot \text{BW}_{\text{gpu,eff}}} + L \cdot 15\,\mu\text{s}$$
2. **Multi-GPU (Layer Split vs. Tensor Parallel):**
   - Layer Split (`llama.cpp`/`Ollama`/`EXL2`): $\sum_i \frac{D_{\text{tok},i}}{10^9 \cdot \text{BW}_{\text{eff},i}} + (N_{\text{gpu}}-1)\cdot 0.25\text{ ms} + T_{\text{overhead}}$.
   - Tensor Parallel (`vLLM`): $\frac{D_{\text{weights,tok}} + D_{\text{kv,tok}}}{10^9 \cdot (N \cdot \text{BW}_{\text{gpu,eff}} \cdot 0.92)} + 2 \cdot L \cdot t_{\text{allreduce}} + T_{\text{overhead}}$ ($t_{\text{allreduce}} = 12\,\mu\text{s}$ NVLink, $65\,\mu\text{s}$ PCIe Gen4/5).
3. **Hybrid GPU+CPU Offload:**
   $$T_{\text{tok,hybrid}} = \frac{D_{\text{gpu,tok}}}{10^9 \cdot \text{BW}_{\text{gpu,eff}}} + \frac{D_{\text{cpu,tok}}}{10^9 \cdot \text{BW}_{\text{cpu,eff}}} + T_{\text{bus\_sync}} + T_{\text{overhead}}$$
   where $T_{\text{bus\_sync}}$ models contiguous single-handoff sync ($2 \cdot \frac{d_{\text{hidden}}\cdot 4}{10^9 \cdot \text{BW}_{\text{pcie}}} + 2.5\text{ ms}$) or per-layer MoE expert handoffs ($L_{\text{offloaded}} \cdot (2 \cdot \frac{d_{\text{hidden}}\cdot 4}{10^9 \cdot \text{BW}_{\text{pcie}}} + 0.18\text{ ms})$).
4. **Confidence Bands:** $\text{tok/s} = 1 / T_{\text{tok}}$, displayed as `±15%` (Full GPU / Unified) and `±25%` (Hybrid / CPU).
5. **Prompt Processing / Prefill & TTFT (Secondary Metric):**
   $$\text{prefill\_tok/s} \approx \frac{\eta_{\text{compute}} \cdot \text{TFLOPS}_{\text{fp16}} \cdot 10^{12}}{2 \cdot P_{\text{active}}}$$
   ($\eta_{\text{compute}} = 0.45$ CUDA, `0.35` Metal/ROCm, `0.20` Vulkan/SYCL; computes estimated Time-to-First-Token at e.g. 2K / 8K prompt length).

---

### 3.7 Verdict Thresholds & Remediation Recommender

| Verdict | Code | Exact Conditions | UI Sub-Badges & Remediation |
| --- | --- | --- | --- |
| **Full GPU Offload / Optimal** | `FULL_GPU_OPTIMAL` | Engine/format compatible; $C_{\text{ctx}} \le \text{max\_context\_length}$; $L_{\text{gpu}} = L$; decode $\ge 5.0\text{ tok/s}$. | `Tight Headroom` ($>92\%$ VRAM); `Slow Bandwidth` ($5\text{–}15\text{ tok/s}$); `macOS sysctl Needed` if wired override required. |
| **Hybrid GPU+CPU / Usable with Penalty** | `HYBRID_USABLE` | Engine supports CPU offload (`llama.cpp`/`Ollama`) and $L_{\text{gpu}} < L$ with $B_{\text{ram\_req}} \le R_{\text{usable}}$ and decode $\ge 1.5\text{ tok/s}$ (or full GPU fit with $1.5 \le \text{tok/s} < 5.0$). | Exact layer split (`25 / 32 GPU layers`), speed penalty vs Full GPU, MoE expert offload hint where beneficial. |
| **Incompatible / OOM** | `INCOMPATIBLE_OOM` | Exceeds $V_{\text{usable}} + R_{\text{usable}}$; OR non-offloading engine (`vLLM`/`EXL2`/`MLX`) exceeds $V_{\text{usable}}$; OR platform/format mismatch; OR decode $< 1.5\text{ tok/s}$ (`IMPRACTICALLY_SLOW`). | Auto-generated top 1–3 concrete fixes: lower quant, enable `Q8_0` KV cache / shorten context, switch engine to `llama.cpp`, or enable macOS `sysctl` override. |

**Orthogonal Speed Scale:** `Blazing` ($\ge 60$) · `Fast` ($30\text{–}60$) · `Smooth` ($15\text{–}30$) · `Readable` ($5\text{–}15$) · `Sluggish` ($1.5\text{–}5$) · `Impractical` ($< 1.5\text{ tok/s}$).

---

## 4. Database Schema (Cloudflare D1 + Drizzle ORM)

### 4.1 Entity-Relationship Diagram

```mermaid
erDiagram
    gpus ||--o{ gpu_aliases : "matched_by"
    unified_systems ||--o{ gpu_aliases : "matched_by"
    llm_models ||--o{ model_variants : "has_variants"

    gpus {
        text id PK
        text slug UK
        text vendor
        text name
        text architecture
        real vram_gb
        real memory_bandwidth_gbps
        real fp16_tflops
        text primary_backend
        integer pcie_gen
        integer pcie_lanes
        integer is_mobile
        integer is_datacenter
        integer popularity_rank
        integer updated_at
    }

    unified_systems {
        text id PK
        text slug UK
        text vendor
        text chip_name
        text tier_label
        real total_memory_gb
        real memory_bandwidth_gbps
        integer gpu_cores
        real fp16_tflops
        real default_vram_ratio
        real max_override_vram_ratio
        text supported_engines_json
        integer popularity_rank
        integer updated_at
    }

    cpus {
        text id PK
        text slug UK
        text vendor
        text name
        integer physical_cores
        integer logical_threads
        text simd_level
        integer memory_channels
        text ram_type
        real default_ram_bandwidth_gbps
        integer popularity_rank
        integer updated_at
    }

    gpu_aliases {
        integer id PK
        text target_type
        text target_id
        text match_type
        text pattern
        integer priority
    }

    llm_models {
        text id PK
        text slug UK
        text name
        text family
        text organization
        text hf_base_repo UK
        text architecture_type
        text attention_type
        real total_params_b
        real active_params_b
        integer num_experts
        integer num_active_experts
        integer num_layers
        integer num_swa_layers
        integer sliding_window_size
        integer hidden_size
        integer num_attention_heads
        integer num_kv_heads
        integer head_dim
        integer kv_lora_rank
        integer qk_rope_head_dim
        integer ssm_state_bytes_per_layer
        integer vocab_size
        integer max_context_length
        text license
        integer hf_downloads_30d
        integer hf_likes
        integer popularity_rank
        integer verified_specs
        integer updated_at
    }

    model_variants {
        text id PK
        text model_id FK
        text format
        text quant_label
        real bits_per_weight
        integer file_size_bytes
        integer shard_count
        text hf_repo
        text hf_filename
        text ollama_tag
        text quality_tier
        integer is_recommended
        integer synced_at
    }

    ephemeral_scans {
        text token PK
        text payload_json
        text matched_hardware_json
        integer created_at
        integer expires_at
    }

    sync_state {
        text job_key PK
        integer cursor_index
        text last_run_status
        integer models_upserted_total
        integer last_run_at
        text last_error
    }

    unknown_gpu_sightings {
        text fingerprint PK
        text pci_id
        text sanitized_name
        integer sightings_count
        integer last_seen_at
    }
```

### 4.2 Table Roles, Indexing & Free-Tier Budget Discipline

All tables are defined in `packages/db/src/schema.ts` using `drizzle-orm/sqlite-core` with Unix epoch seconds (`integer`) and strict covering indexes so D1 `rows_read` stays orders of magnitude below the 5M/day Free-tier ceiling:

| Table | Primary Key & Unique Keys | Secondary Indexes | Free-Tier Quota Role |
| --- | --- | --- | --- |
| `gpus` | PK `id` (`nvidia-rtx-4090`), UK `slug` (`rtx-4090`) | `idx_gpus_vendor_rank`, `idx_gpus_vram` | GitOps seeded; served via `CATALOG_KV` snapshot |
| `unified_systems` | PK `id` (`apple-m4-max-40c-128gb`), UK `slug` (`m4-max-128gb`) | `idx_unified_vendor_rank`, `idx_unified_chip` | GitOps seeded; served via `CATALOG_KV` snapshot |
| `cpus` | PK `id`, UK `slug` | `idx_cpus_vendor_rank` | GitOps seeded; served via `CATALOG_KV` snapshot |
| `gpu_aliases` | PK `id` | `idx_aliases_type_pattern`, `idx_aliases_target` | Shipped in bootstrap JSON (~15 KiB) for local matching |
| `llm_models` | PK `id`, UK `slug` (`deepseek-r1-70b`), UK `hf_base_repo` | `idx_models_pop`, `idx_models_family_arch`, `idx_models_params` | Seeded + incremental Cron upserts (`verified_specs` protected) |
| `model_variants` | PK `id` (`<model_id>__<format>__<quant>`), FK `model_id` (`CASCADE`) | `idx_variants_model_fmt`, `idx_variants_rec` | Exact `file_size_bytes` per quant/format |
| `ephemeral_scans` | PK `token` (43-char Base64url) | `idx_scans_expires (expires_at)` | 100K writes/day Free tier; primary-session strong reads; Cron-pruned |
| `sync_state` | PK `job_key` (`hf_incremental`) | None (1 row) | Tracks incremental Cron cursor across 10–15 repo batches |
| `unknown_gpu_sightings` | PK `fingerprint` (SHA-256 of `pci_id\|name`) | `idx_unknown_count (sightings_count DESC)` | Bounded to **max 500 rows** (zero IP/PII); surfaces newly launched GPUs |

### 4.3 Three-Tier Caching Strategy (Protecting the 100K/day Worker & 1K/day KV Write Budgets)

| Tier | Primitive | Cached Payloads | Write/Read Budget Strategy |
| --- | --- | --- | --- |
| **L0 (Free Static)** | **Workers Static Assets** | `/`, `/scanner`, JS/CSS bundles, and **top ~1,500–2,500 prerendered `/can-[hw]-run-[model]` pages** | **0 Worker invocations**, unlimited free traffic; refreshed weekly via GitHub Actions. |
| **L1 (Edge HTTP)** | **Workers Cache** + Astro `cacheCloudflare()` | Public `GET /api/v1/catalog/bootstrap`, `/models/*`, `/hardware/*`, and long-tail SSR `/can-[hw]-run-[model]` pages | `maxAge: 3600` (API) / `86400` (SEO HTML), `swr: 604800`. Cached edge hits bypass Worker CPU. |
| **L2 (Global Snapshot)** | **Workers KV (`CATALOG_KV`)** | Only 2–3 pre-serialized blobs (`catalog:v1:bootstrap`, `catalog:v1:seo-index`) | Written **only on Cron sync / GitOps seed** (~4–12 KV writes/day—1% of the 1,000/day Free cap!), read with `cacheTtl: 3600`. |
| **L3 (Source of Truth)** | **Cloudflare D1 (Global Read Replicas)** | Full catalog (`withSession("first-unconstrained")`), strongly consistent `ephemeral_scans` (`withSession("first-primary")`) | Catalog queries hit D1 only on KV miss or dynamic paginated search. |

---

## 5. API Specification (Hono + Zod >= 4.5.0)

> [!IMPORTANT]
> **Workers Runtime Discipline:** Pin **`zod >= 4.5.0`** (minimal isolate heap footprint). Generate `Env` types via `wrangler types`—never hand-write `interface Env`. Keep every handler under the Free-tier `10 ms` CPU budget by streaming request size checks and serving pre-serialized `CATALOG_KV` JSON directly without re-stringifying large arrays per request. Enable `observability.enabled: true` and `observability.traces.enabled: true` with structured JSON logs.

### 5.1 Endpoint Surface

| Method & Path | Cache Policy | Rate Limit (Free Tier) | Purpose |
| --- | --- | --- | --- |
| `GET /api/v1/catalog/bootstrap` | `public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400` | Edge default | Streams pre-serialized `catalog:v1:bootstrap` directly from `CATALOG_KV` (~90 KiB brotli: all GPUs, Unified Systems, top 50 CPUs, top 150 models + recommended variants, plus client-side alias rules). |
| `GET /api/v1/hardware` | `s-maxage=3600` | Edge default | Filter/search full hardware catalog (`?type=gpu\|cpu\|unified&vendor=...&q=...`). |
| `GET /api/v1/models` | `s-maxage=1800` | Edge default | Search/paginate full LLM catalog (`?q=...&arch=dense\|moe&format=gguf\|mlx\|exl2&max_params=70&cursor=...&limit=30`). |
| `GET /api/v1/models/:slug` | `s-maxage=3600` | Edge default | Full architectural metadata + all `model_variants` for one model. |
| `GET /api/v1/evaluate` | `s-maxage=3600` | Edge default | Runs `@mitchy/engine` server-side (`?hw=rtx-4090&model=deepseek-r1-70b&quant=Q4_K_M&ctx=16384&engine=llama.cpp`) for CLI/API consumers. |
| `POST /api/v1/scan` | `no-store` | `SCAN_WRITE_LIMITER` (`5 / 60s` per hashed IP) + `SCAN_GLOBAL_LIMITER` (`100 / 10s` per PoP) | Validates `<= 16 KiB` strict Zero-PII payload, matches hardware catalog (recording anonymized sighting if unmatched & table < 500 rows), inserts into D1 `ephemeral_scans` (`expires_at = now + 900`), returns `201 { token, redirect_url, expires_at }`. |
| `GET /api/v1/scan/:token` | `private, no-store` | `SCAN_READ_LIMITER` (`20 / 60s` per hashed IP) | Primary-session D1 read (`withSession("first-primary")`). Supports `?consume=true` for single-statement atomic `DELETE ... RETURNING`. |
| `DELETE /api/v1/scan/:token` | `no-store` | `SCAN_READ_LIMITER` (`20 / 60s` per hashed IP) | Triggered by browser immediately after saving scan profile to `localStorage`. |
| `POST /api/v1/telemetry/unknown-gpu` | `no-store` | `TELEMETRY_LIMITER` (`3 / 60s` per hashed IP) | Optional fire-and-forget anonymized report (`pci_id` + sanitized renderer string only, zero IP/PII) when WebGPU/WebGL fails local match. Capped at 500 distinct rows in D1. |
| `GET /api/v1/health` | `no-store` | None | Minimal isolate liveness check (`200 { status: "ok", version }`, zero D1 reads). |

### 5.2 Core Zod Schemas (`@mitchy/schema`)

```ts
// packages/schema/src/scan.ts (Zod >= 4.5.0)
export const ScannedGpuSchema = z.object({
  vendor: z.enum(["nvidia", "amd", "intel", "apple", "unknown"]),
  name: z.string().min(1).max(128),
  pci_vendor_id: z.string().regex(/^[0-9a-f]{4}$/).optional(),
  pci_device_id: z.string().regex(/^[0-9a-f]{4}$/).optional(),
  vram_bytes: z.number().int().min(0).max(2 * 1024 ** 4),
  shared_memory_bytes: z.number().int().min(0).max(8 * 1024 ** 4).optional(),
  backend: z.enum(["cuda", "rocm", "metal", "vulkan", "sycl", "none"]),
  backend_version: z.string().max(32).optional(),
  compute_capability: z.string().max(16).optional(),
  pcie_gen: z.number().int().min(1).max(7).optional(),
  pcie_lanes: z.number().int().min(1).max(32).optional(),
  gpu_cores: z.number().int().min(1).max(1024).optional(),
  detection_source: z.enum(["nvml", "dxgi", "metal", "sysfs", "vulkan", "cli"]),
}).strict();

export const ScanPayloadSchema = z.object({
  schema_version: z.literal(1),
  scanner_version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$/),
  os: z.enum(["windows", "macos", "linux"]),
  arch: z.enum(["x86_64", "aarch64"]),
  cpu: z.object({
    brand: z.string().min(1).max(128),
    physical_cores: z.number().int().min(1).max(1024),
    logical_threads: z.number().int().min(1).max(2048),
    simd: z.array(z.enum(["sse42", "avx", "avx2", "avx512", "amx", "neon", "dotprod", "i8mm"])).max(8),
  }).strict(),
  memory: z.object({
    total_ram_bytes: z.number().int().min(256 * 1024 ** 2).max(16 * 1024 ** 4),
    available_ram_bytes: z.number().int().min(0).max(16 * 1024 ** 4),
    is_unified: z.boolean(),
    macos_wired_limit_bytes: z.number().int().min(0).max(8 * 1024 ** 4).optional(),
    ram_speed_mts: z.number().int().min(800).max(16000).optional(),
    ram_channels: z.number().int().min(1).max(24).optional(),
  }).strict(),
  storage: z.object({
    free_disk_bytes: z.number().int().min(0).max(1024 ** 5),
  }).strict(),
  gpus: z.array(ScannedGpuSchema).max(16),
}).strict();
```

### 5.3 Security, Rate Limiting & Error Contract

1. **Bounded Streaming Ingestion:** Middleware rejects `Content-Length > 16,384` immediately with `413` and enforces a 16 KiB streaming byte counter on chunked bodies before `JSON.parse()`.
2. **Free-Tier Native `ratelimits` Bindings (`wrangler.jsonc`):**
   - `SCAN_WRITE_LIMITER` (`namespace_id: "1001"`, `{ limit: 5, period: 60 }`), keyed on truncated `HMAC-SHA256(RATE_LIMIT_SALT, CF-Connecting-IP)` (never stores or logs raw IP).
   - `SCAN_GLOBAL_LIMITER` (`namespace_id: "1002"`, `{ limit: 100, period: 10 }`), keyed on `"global-scan-write"` to protect the 100K/day D1 write quota under abuse bursts.
   - `SCAN_READ_LIMITER` (`namespace_id: "1003"`, `{ limit: 20, period: 60 }`), keyed on hashed IP.
   - `TELEMETRY_LIMITER` (`namespace_id: "1004"`, `{ limit: 3, period: 60 }`), keyed on hashed IP.
3. **Token Cryptography & Privacy Headers:**
   - 32 random bytes from `crypto.getRandomValues()` → 43-char URL-safe Base64url (`^[A-Za-z0-9_-]{43}$` validated before querying D1).
   - `/scan/[token]` enforces `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, and `Cache-Control: private, no-store`, and strips `<token>` from `window.location` immediately after saving to `localStorage`.
4. **Standardized JSON Errors:** `{ "error": { "code": "...", "message": "...", "details": [] } }` (`RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `VALIDATION_ERROR`, `TOKEN_NOT_FOUND`, `INTERNAL_ERROR`).

---

## 6. Local Native Scanner Design (`mitchy-scan` + CLI Scripts)

### 6.1 Binary Philosophy & CLI Interface
- **Portable Single Static Binary:** Target size **2.5–5.0 MiB** stripped (`lto = true`, `opt-level = "z"`, `codegen-units = 1`, `panic = "abort"`).
- **Zero Admin / Zero Daemon / Zero Listening Socket:** Runs unprivileged, posts outbound HTTPS to `https://mitchy.dev/api/v1/scan`, launches default browser, and exits `0`.
- **CLI Flags:**
  - Default (`mitchy-scan`): Displays collected hardware summary, uploads JSON, opens browser to `/scan/<token>`, exits `0`.
  - `--dry-run` / `--json`: Emits exact JSON to stdout with zero network calls.
  - `--no-open`: Uploads and prints the scan URL for SSH/headless GPU hosts.
  - `--confirm`: Prompts `[Y/n]` with full payload preview before sending.

### 6.2 Per-OS Crate Selection & GPU Detection Matrix

| Capability | Shared Crates | Windows (`x86_64`) | macOS (`aarch64` / `x86_64`) | Linux (`x86_64` / `aarch64` musl) |
| --- | --- | --- | --- | --- |
| CLI, JSON, HTTP | `clap`, `serde`, `serde_json`, `ureq` (`rustls`), `open` | Same | Same | Same |
| CPU, RAM, Free Disk | `sysinfo` | Same | `sysinfo` + `libc::sysctlbyname` (`hw.memsize`) | Same |
| CPU SIMD Flags | Rust stdlib (`is_x86_feature_detected!`, `is_aarch64_feature_detected!`) | AVX2, AVX-512, FMA, F16C | NEON, dotprod, fp16, i8mm (ARM) / AVX2 (Intel) | Same |
| **NVIDIA GPU** | `nvml-wrapper` (dynamic `nvml.dll` / `libnvidia-ml.so.1`) | Primary: NVML (VRAM, PCI ID, CUDA ver, PCIe gen/lanes, multi-GPU) | N/A | Primary: NVML |
| **AMD / Intel GPU** | OS-native fallback + PCI deduplication | **DXGI** (`windows` crate `IDXGIFactory6` / `DXGI_ADAPTER_DESC3` 64-bit `DedicatedVideoMemory`—avoids WMI's 32-bit 4 GiB cap!) | N/A (Intel Mac uses Metal) | **`/sys/class/drm/card*/device/`** (`vendor`, `device`, `mem_info_vram_total`, `max_link_speed`) + ROCm check; optional Vulkan fallback |
| **Apple Silicon Unified** | — | N/A | **`objc2-metal`** (`MTLCopyAllDevices`, `recommendedMaxWorkingSetSize`) + **`sysctl`** (`iogpu.wired_limit_mb`) + **IOKit** (`AGXAccelerator` `gpu-core-count` to separate e.g. M4 Max 32c vs 40c!) | N/A |

### 6.3 Auditable CLI One-Liners & Free-Tier Trust Strategy
- **Scripts:** Open-source `scan.ps1` (Windows PowerShell using `nvidia-smi` + 64-bit Registry `HardwareInformation.qwMemorySize` / DXGI + `Get-CimInstance`) and `scan.sh` (POSIX shell using `sysctl`/`ioreg`/`system_profiler` on macOS, `nvidia-smi`/`/sys/class/drm`/`/proc/meminfo` on Linux). The `/scanner` page prominently offers both "Download & Inspect First" and one-line commands.
- **Zero-Cost Release Trust (Phase 4):** Compiled exclusively on GitHub Actions across 5 targets (`windows-msvc x64`, `apple-darwin arm64/x64`, `linux-musl x64/arm64`), publishing `SHA256SUMS.txt` + **GitHub Artifact Attestations (SLSA Build Provenance)**. Paid Apple Developer ID (\$99/yr) and Azure Trusted Signing (~\$10/mo) are deferred to post-launch Phase 6.

---

## 7. Frontend Architecture & Programmatic SEO Plan (`apps/web`)

### 7.1 Stack & Progressive Disclosure UX
- **Framework:** **Astro 7 + React 19 Islands** (`@astrojs/cloudflare`, `session: false`, `cache: { provider: cacheCloudflare() }`, Tailwind CSS, Radix/shadcn accessible primitives).
- **Primary Interactive Controls (Always Visible):**
  - 3-tier hardware strip: **Manual Picker** (single/multi-GPU, Apple Silicon, CPU+RAM) · **Quick Browser Detect** (WebGPU → WebGL local alias match) · **Native Scanner CTA** (`/scanner`).
  - Model search & quick filters (Verdict: Full GPU / Hybrid; Architecture: Dense / MoE; Format: GGUF / MLX / EXL2).
  - Core parameter sliders: **Quantization**, **Context Length** (`4K`–`128K+`), **Target Engine** (`llama.cpp`, `Ollama`, `vLLM`, `MLX`, `EXL2`).
  - Live outputs: 3-tier verdict badge, stacked memory bar (Weights + KV + Overhead vs Usable VRAM/RAM), decode `tok/s` confidence range (short ctx vs full ctx) + prefill TTFT, copyable engine CLI command, and one-click remediation chips.
- **Advanced Drawer (Collapsed by Default):**
  - KV cache precision (`FP16`/`FP8`/`Q8_0`/`Q4_0` + asymmetric K/V), concurrent sequences (`num_parallel`), MoE Expert-Only Offload toggle, FlashAttention toggle, Headless/Dedicated GPU VRAM toggle, and macOS `sysctl iogpu.wired_limit_mb` override toggle.

### 7.2 Route Map & Free-Tier Hybrid Rendering Split

| Route | Mode | Cache / Free-Tier Strategy | Purpose |
| --- | --- | --- | --- |
| `/` | Static Prerender + React islands | **Free Workers Static Assets** | Main interactive explorer & 3-tier hardware onboarding. |
| `/scanner` | Static Prerender | **Free Workers Static Assets** | `mitchy-scan` downloads, SHA-256 checksums, SLSA steps, `scan.ps1`/`scan.sh`. |
| `/can-[hwSlug]-run-[modelSlug]` (Top ~1,500–2,500 pairs) | **Static Prerender** (rebuilt weekly via GitHub Actions) | **Free Workers Static Assets (0 Worker invocations!)** | Flagship SEO pages (e.g., `/can-rtx-4090-run-deepseek-r1-70b`, `/can-m4-max-128gb-run-qwen3-235b`). 0 KiB JS verdict/table/FAQ HTML + `<InteractiveTuner client:idle />`. |
| `/can-[hwSlug]-run-[modelSlug]` (Long-tail pairs) | On-Demand Edge SSR | `cacheCloudflare({ maxAge: 86400, swr: 604800 })` | Serves any valid remaining hardware × model pair without hitting the 20K static asset limit. |
| `/models`, `/models/[modelSlug]` | Edge SSR | `cacheCloudflare({ maxAge: 21600, swr: 604800 })` | Model hubs with KV/tok stats, quant tables, and "Minimum / Recommended GPU" matrices. |
| `/hardware`, `/hardware/[hwSlug]` | Edge SSR | `cacheCloudflare({ maxAge: 43200, swr: 604800 })` | Hardware hubs listing top runnable LLMs grouped by verdict. |
| `/scan/[token]` | Edge SSR (`prerender = false`) | `private, no-store` | Primary-session scan hydration via `API_SERVICE` → `localStorage` → URL clean + `DELETE`. |
| `/sitemap-index.xml`, `/sitemaps/[chunk].xml` | Static / Edge SSR | `cacheCloudflare({ maxAge: 43200, swr: 86400 })` | Sharded XML sitemaps capped initially to **top ~3,000–5,000** high-intent canonical pairs. |

### 7.3 Browser Quick Detection (`WebGPU` + `WebGL`) UX
1. Probe `navigator.gpu?.requestAdapter()` (`adapter.info`) → fallback to offscreen WebGL2 `WEBGL_debug_renderer_info` (`UNMASKED_RENDERER_WEBGL`).
2. Match locally against `gpu_aliases` shipped inside `catalog:v1:bootstrap` (zero network call on match):
   - **Exact match** (e.g., PCI ID `2684` / `RTX 4090`): Pre-fill VRAM & bandwidth; prompt only for System RAM (explaining that browsers cap `navigator.deviceMemory` at `8 GB`).
   - **Ambiguous/Family match** (e.g., `RTX 3060` 8 GB vs 12 GB, `Apple M3 Max`, or Safari's masked `"Apple GPU"`): Display one-click disambiguation pills.
   - **Unmatched renderer:** Gracefully fall back to manual combobox + optionally send a single anonymized `POST /api/v1/telemetry/unknown-gpu` sighting (non-blocking, zero PII).

### 7.4 Programmatic SEO Quality & Canonical Hygiene
- Runtime query params (`?quant=Q6_K&ctx=32768&engine=ollama`) enable stateless rig+param sharing while `<link rel="canonical">` always points to `/can-[hwSlug]-run-[modelSlug]`.
- Every SEO page renders concrete technical value without client JS: verdict + exact memory breakdown, quantization comparison table, tailored CLI launch command, next-tier hardware upgrade links, and `FAQPage` + `SoftwareApplication` JSON-LD.

---

## 8. Data Maintenance & Free-Tier Incremental Sync Pipeline

### 8.1 Incremental Cursor-Based Hugging Face Cron Trigger (`apps/api`)
Designed explicitly to stay safely inside the Free-tier **`50` subrequests / `10 ms` CPU** envelope on every run:
- **Schedule:** Every 6 hours (`"0 */6 * * *"` — 4 runs/day; uses 1 of 5 Free-tier Cron Triggers).
- **Per-Run Budget (`<= 35` external subrequests, `< 5 ms` CPU):**
  1. **Prune Expired Scans (1 D1 write query):** `DELETE FROM ephemeral_scans WHERE expires_at <= unixepoch()`.
  2. **Discover / Refresh Pool (1 HF subrequest on cursor reset):** When `sync_state.cursor_index == 0`, fetch trending open-weights repos from curated allowlisted orgs (`bartowski`, `unsloth`, `ggml-org`, `mlx-community`, `lmstudio-community`, `turboderp`, `meta-llama`, `Qwen`, `deepseek-ai`, `google`, `mistralai`, `microsoft`) and store/order the target list in D1.
  3. **Process Current Slice (`10–15` models = `20–30` subrequests):**
     - Per repo: fetch base `config.json` (1 subrequest) + `/api/models/{repo}/tree/main` for exact `file_size_bytes` (1 subrequest). If `config.json` is absent on a standalone GGUF repo, stream `Range: bytes=0-65535` (1 subrequest, 64 KiB max) to extract GGUF header metadata.
     - Validate via Zod; batch-upsert to D1. **Immutability Guardrail:** Never overwrite architectural columns where `verified_specs = 1`—only refresh `hf_downloads_30d`, `hf_likes`, `popularity_rank`, and new `model_variants`.
     - Advance `sync_state.cursor_index` (wrapping back to `0` at end of pool).
  4. **Rebuild `CATALOG_KV` Snapshots (`2` KV writes/run = `8` KV writes/day):** Re-serialize compact `catalog:v1:bootstrap` and `catalog:v1:seo-index` into `CATALOG_KV` so cold edge PoPs stay fresh without exhausting the 1,000 KV writes/day Free limit.
- **Weekly Static SEO Refresh:** A scheduled GitHub Actions workflow (`refresh-static-seo.yml`, Sunday `04:00 UTC`) pulls the latest D1 catalog snapshot, runs `astro build` to regenerate the top ~1,500–2,500 free static SEO pages, and deploys `apps/web`.

### 8.2 Hardware Catalog Governance (GitOps)
- Canonical hardware specs live in `data/hardware/*.yaml` (`gpus.yaml`, `unified.yaml`, `cpus.yaml`, `aliases.yaml`), validated in CI by Zod + uniqueness/physical sanity checks, and upserted idempotently to D1 on merge to `main`.
- Maintainers periodically inspect top rows in D1 `unknown_gpu_sightings` (`ORDER BY sightings_count DESC LIMIT 20`) to add newly released GPUs and aliases via PR.
