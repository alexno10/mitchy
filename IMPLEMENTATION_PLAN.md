# Implementation Plan: `mitchy` — Local LLM Hardware Compatibility & Inference Estimator (`IMPLEMENTATION_PLAN.md`)

> [!IMPORTANT]
> **Plan Status:** Finalized & Ready for Phase 0 Execution (All architectural decisions locked via `/grill-me`).
> **Target Workspace (on Phase 0 go-ahead):** `C:\Users\sp1kelee\.gemini\antigravity\scratch\mitchy`
> **Companion Specification:** [SPEC.md](file:///C:/Users/sp1kelee/.gemini/antigravity/brain/437449dd-8264-4aa0-86f8-031c626a6431/SPEC.md).

---

## 1. Locked Architectural Decisions Summary (ADR)

| Decision Area | Locked Choice | Key Rationale |
| --- | --- | --- |
| **Cloudflare Plan Tier** | **Workers Free Tier strictly** (`10 ms` CPU, `50` subrequests, `100K` Worker reqs/day, unlimited Static Assets up to 20K files) | Zero recurring hosting cost; drives static prerendering, D1 scan storage, and bounded incremental Cron design. |
| **Scan Token Storage** | **D1 `ephemeral_scans` table** (`withSession("first-primary")`, atomic `DELETE ... RETURNING`, Cron pruning) | 100K writes/day Free quota (vs KV's 1K/day cap), strong read-after-write consistency, zero extra primitives. `CATALOG_KV` reserved for low-write snapshots (~8 writes/day). |
| **Frontend Framework** | **Astro 7 + React 19 Islands** (`@astrojs/cloudflare`, `session: false`, `cacheCloudflare()`) | Zero-JS static HTML for programmatic SEO + native SWR edge caching + mature React combobox/slider ecosystem. |
| **Programmatic SEO Split** | **Short consumer slugs** (`/can-rtx-4090-run-deepseek-r1-70b`) + **Hybrid**: top ~1,500–2,500 pairs prerendered as free Static Assets, long tail on-demand edge-cached SSR, initial sitemap cap ~3,000–5,000 pairs | Maximizes free unlimited static traffic under 20K-file cap while keeping 100% of long-tail combinations routable on demand. |
| **HF Automated Sync** | **Incremental cursor-based Cloudflare Cron Trigger** (10–15 repos/run, `<= 35` subrequests, `< 5 ms` CPU, also prunes `ephemeral_scans`) + **Weekly GitHub Actions static SEO rebuild** | Never hits Free-tier 50-subrequest or 10 ms CPU wall while keeping prerendered top SEO pages fresh weekly. |
| **Math Engine & UI Depth** | **Full physics engine in Phase 1** (Dense/MoE/MLA/SWA/SSM, contiguous + MoE expert offload, prefill TTFT, multi-GPU, macOS `sysctl`) + **Progressive UI disclosure** (core sliders upfront; advanced knobs in drawer) | Accurate physics from Day 1 without overwhelming casual users. |
| **Scanner Trust & Distribution** | **Free & transparent Phase 4 launch:** GitHub Releases (5 targets) + `SHA256SUMS` + SLSA Provenance + auditable `scan.ps1`/`scan.sh` | Zero signing cost at launch; Apple Developer ID (\$99/yr) + Azure Trusted Signing (~\$10/mo) deferred to post-launch Phase 6. |
| **Auth, Sharing & Telemetry** | **Zero-auth & privacy-first:** `localStorage` rigs + stateless share URLs + bounded anonymized D1 `unknown_gpu_sightings` (max 500 rows, zero IP/PII) | Zero user-data liability; catches newly launched GPUs inside D1 Free tier with no paid analytics services. |
| **Project Identity** | Slug `mitchy` · Packages `@mitchy/*` · Binary `mitchy-scan` · Domain placeholder `mitchy.dev` | Consistent naming across monorepo, Rust binary, and canonical URLs. |

---

## 2. Recommended Monorepo Directory Structure

TypeScript-first **pnpm workspaces + Turborepo** monorepo alongside a self-contained **Rust Cargo workspace** for `mitchy-scan`.

```text
mitchy/
├── package.json                       # pnpm workspace root, shared scripts
├── pnpm-workspace.yaml                # apps/*, packages/*
├── turbo.json                         # Build, lint, typecheck, test pipelines
├── tsconfig.base.json                 # Strict TS config (ESNext, bundler resolution)
├── SPEC.md                            # Technical specification (copied on Phase 0 init)
├── IMPLEMENTATION_PLAN.md             # This roadmap (copied on Phase 0 init)
│
├── apps/
│   ├── web/                           # Astro 7 (Hybrid Static Assets + SSR) + React 19 Islands
│   │   ├── astro.config.ts            # @astrojs/cloudflare (session: false) + cacheCloudflare() + Tailwind
│   │   ├── wrangler.jsonc             # Workers Static Assets, API_SERVICE binding, CATALOG_KV, DB (read)
│   │   ├── src/
│   │   │   ├── pages/
│   │   │   │   ├── index.astro        # Static shell + interactive explorer & 3-tier onboarding
│   │   │   │   ├── scanner.astro      # Static downloads, SHA-256 checksums, SLSA steps, CLI scripts
│   │   │   │   ├── scan/[token].astro # Dynamic SSR scan hydration (private, no-store)
│   │   │   │   ├── models/            # /models & /models/[modelSlug].astro
│   │   │   │   ├── hardware/          # /hardware & /hardware/[hwSlug].astro
│   │   │   │   ├── can-[hwSlug]-run-[modelSlug].astro  # Hybrid static (top 2K) + on-demand SSR
│   │   │   │   └── sitemaps/          # Sharded XML sitemap routes (top 3K–5K pairs)
│   │   │   ├── islands/               # React 19 interactive components
│   │   │   │   ├── HardwareSelector.tsx
│   │   │   │   ├── BrowserDetector.tsx
│   │   │   │   ├── InteractiveTuner.tsx   # Core sliders + collapsible Advanced drawer
│   │   │   │   ├── ModelExplorer.tsx
│   │   │   │   └── ScanHydrator.tsx
│   │   │   ├── lib/                   # WebGPU/WebGL detector, localStorage rig store, URL state sync
│   │   │   └── layouts/
│   │   └── tests/e2e/                 # Playwright specs + Lighthouse SEO/CWV assertions
│   │
│   └── api/                           # Hono REST API + Incremental Cron Trigger Worker
│       ├── wrangler.jsonc             # D1, CATALOG_KV, ratelimits (4 bindings), crons, observability
│       ├── vitest.config.ts           # @cloudflare/vitest-plugin Workers runtime tests
│       └── src/
│           ├── index.ts               # Worker entrypoint (Hono fetch + scheduled() Cron handler)
│           ├── middleware/            # Streaming 16 KiB body cap, HMAC-IP rate limit, JSON errors
│           ├── routes/
│           │   ├── catalog.ts         # GET /api/v1/catalog/bootstrap, /hardware, /models
│           │   ├── evaluate.ts        # GET /api/v1/evaluate
│           │   ├── scan.ts            # POST/GET/DELETE /api/v1/scan (D1 ephemeral_scans)
│           │   ├── telemetry.ts       # POST /api/v1/telemetry/unknown-gpu (bounded 500-row D1)
│           │   └── health.ts          # GET /api/v1/health
│           ├── sync/
│           │   ├── cron.ts            # scheduled() handler: prune scans + 10–15 repo HF cursor slice
│           │   ├── hf-client.ts       # HF Hub API + streaming 64 KiB GGUF Range-request parser
│           │   └── snapshot.ts        # Rebuilds CATALOG_KV compact blobs (2 writes/run)
│           └── tests/                 # Miniflare Workers runtime integration tests
│
├── packages/
│   ├── schema/                        # @mitchy/schema — Isomorphic Zod (>= 4.5.0) schemas & types
│   │   └── src/
│   │       ├── hardware.ts            # GPU, CPU, UnifiedSystem, HardwareProfile schemas
│   │       ├── model.ts               # LlmModel, ModelVariant, Attention/Arch enums
│   │       ├── scan.ts                # Strict Zero-PII ScanPayloadSchema v1
│   │       └── evaluation.ts          # RuntimeParams, Verdict, MemoryBreakdown, Remediation schemas
│   │
│   ├── engine/                        # @mitchy/engine — Zero-dependency isomorphic math engine
│   │   └── src/
│   │       ├── weights.ts             # Exact file size + calibrated bpw parametric fallback
│   │       ├── kv-cache.ts            # MHA/GQA/MQA, Sliding Window, DeepSeek MLA, SSM, asym K/V
│   │       ├── memory-budget.ts       # OS reserves, macOS wired cap, multi-GPU, engine overhead
│   │       ├── offload.ts             # Contiguous layer split + MoE expert-only offload
│   │       ├── throughput.ts          # Bandwidth-bound decode tok/s + compute-bound prefill/TTFT
│   │       ├── verdict.ts             # 3-tier verdict classifier + remediation recommender
│   │       ├── matcher.ts             # Client-side WebGL/WebGPU & PCI-ID alias matcher
│   │       └── __tests__/
│   │           ├── engine.test.ts     # Formula, edge-case & fast-check property tests
│   │           └── benchmarks.test.ts # Calibration suite vs real llama.cpp / MLX / vLLM / EXL2
│   │
│   └── db/                            # @mitchy/db — Drizzle ORM schema, migrations & query helpers
│       ├── drizzle.config.ts
│       ├── migrations/                # Versioned SQL migrations applied to D1
│       └── src/
│           ├── schema.ts              # All 9 sqliteTable definitions + covering indexes
│           └── queries.ts             # D1 Sessions API (first-unconstrained vs first-primary) helpers
│
├── data/                              # GitOps source-of-truth seed catalogs (Zod-validated in CI)
│   ├── hardware/
│   │   ├── gpus.yaml                  # ~120+ NVIDIA/AMD/Intel desktop, mobile & workstation GPUs
│   │   ├── unified.yaml               # Apple M1–M4+ (all core/RAM tiers), AMD Strix Halo, DGX Spark
│   │   ├── cpus.yaml                  # Popular x86_64 & ARM CPUs with SIMD & RAM channels
│   │   └── aliases.yaml               # PCI IDs, WebGL renderer substrings & macOS disambiguators
│   ├── models/
│   │   └── seed-models.yaml           # ~40 hand-verified flagship LLMs (Dense, MoE, MLA, SWA)
│   └── benchmarks/
│       └── calibration.json           # Ground-truth community tok/s + VRAM measurements
│
├── scanner/                           # Rust portable scanner (mitchy-scan) + CLI scripts
│   ├── Cargo.toml                     # LTO, opt-level="z", panic="abort", ureq + rustls
│   ├── src/
│   │   ├── main.rs                    # CLI flags (--dry-run, --json, --no-open, --confirm), HTTP push
│   │   ├── schema.rs                  # Serde structs mirroring ScanPayloadSchema v1
│   │   ├── cpu_mem.rs                 # sysinfo + std::arch SIMD feature detection
│   │   └── gpu/
│   │       ├── mod.rs                 # Probe orchestrator & PCI deduplication
│   │       ├── nvidia.rs              # nvml-wrapper dynamic load (nvml.dll / libnvidia-ml.so.1)
│   │       ├── windows_dxgi.rs        # IDXGIFactory6 64-bit VRAM (no WMI 4 GiB uint32 cap)
│   │       ├── macos_metal.rs         # objc2-metal + sysctl iogpu.wired_limit_mb + IOKit core count
│   │       └── linux_drm.rs           # /sys/class/drm sysfs + ROCm check
│   └── scripts/
│       ├── scan.ps1                   # Auditable Windows PowerShell one-liner
│       └── scan.sh                    # Auditable macOS/Linux POSIX shell one-liner
│
├── scripts/
│   ├── validate-data.ts               # Validates data/*.yaml against @mitchy/schema
│   └── seed-d1.ts                     # Idempotent D1 upsert + CATALOG_KV snapshot rebuild
│
└── .github/workflows/
    ├── ci.yml                         # Lint, typecheck, engine tests, Workers Vitest, data validation
    ├── deploy-edge.yml                # D1 migrations, seed sync, deploy api + web Workers
    ├── refresh-static-seo.yml         # Weekly Sunday rebuild of top ~1,500–2,500 static SEO pages
    └── release-scanner.yml            # Cross-compile 5 Rust targets + SHA256SUMS + SLSA provenance
```

---

## 3. Phased Milestones & Task Breakdown

### Phase 0: Workspace Scaffolding, Tooling & Cloudflare Provisioning
**Goal:** Establish a green CI pipeline, Free-tier Cloudflare resource bindings, and type-safe monorepo foundation.

| ID | Task | Verifiable Acceptance Criteria |
| --- | --- | --- |
| **P0.1** | Initialize `mitchy` pnpm + Turborepo workspace under `C:\Users\sp1kelee\.gemini\antigravity\scratch\mitchy`, strict `tsconfig.base.json`, Biome/ESLint + Oxlint (`no-floating-promises`), and copy `SPEC.md` + `IMPLEMENTATION_PLAN.md` into repo root. | `pnpm install`, `pnpm typecheck`, and `pnpm lint` pass cleanly across all workspace stubs. |
| **P0.2** | Scaffold `apps/api` (`wrangler.jsonc` with current `compatibility_date`, `nodejs_compat`, Free-tier `ratelimits` bindings, `observability.enabled + traces.enabled`) and `apps/web` (Astro 7 + `@astrojs/cloudflare` with `session: false` + `cacheCloudflare()` + React 19 + Tailwind). | Both Workers boot together via multi-worker `wrangler dev`; `wrangler types` generates typed `Env` files in both apps with zero hand-written `Env` interfaces. |
| **P0.3** | Configure `@cloudflare/vitest-plugin` in `apps/api` and Vitest in `packages/engine`. | Smoke test inside real Miniflare `workerd` runtime passes (`pnpm test`). |
| **P0.4** | Provision Cloudflare Free-tier dev/prod D1 databases and `CATALOG_KV` namespace (explicitly no `SCANS_KV` or Astro `SESSION` KV), and wire up `.github/workflows/ci.yml`. | PR CI runs lint, typecheck, and unit/Workers tests cleanly; `.env` and `.dev.vars*` gitignored. |

---

### Phase 1: Shared Schemas & Isomorphic Full Physics Engine (`@mitchy/schema`, `@mitchy/engine`)
**Goal:** Build and benchmark-calibrate the complete zero-dependency math engine offline before touching database or UI code.

| ID | Task | Verifiable Acceptance Criteria |
| --- | --- | --- |
| **P1.1** | Author Zod (`>= 4.5.0`) schemas in `packages/schema` for hardware profiles, LLM architectures (Dense/MoE/MLA/SWA/SSM), variants, runtime parameters, evaluation outputs, and strict zero-PII `ScanPayloadSchema`. | Strict TS compilation passes; unit tests confirm `.strict()` rejects any extra/PII fields on `ScanPayloadSchema`. |
| **P1.2** | Implement weight footprint (`weights.ts`) and multi-architecture KV cache calculator (`kv-cache.ts`) supporting MHA/GQA/MQA, sliding-window layers, DeepSeek MLA (`kv_lora_rank + qk_rope_head_dim`), SSM state, and symmetric/asymmetric K/V quant (`FP16`/`FP8`/`Q8_0`/`Q4_0`). | Unit tests verify exact byte calculations against Llama-3.1-8B (`1.00 GiB` @ 8K FP16), Llama-3.3-70B (`2.50 GiB` @ 8K FP16), Gemma-3-27B (SWA), and DeepSeek-R1 (`68.6 KiB/tok` MLA). |
| **P1.3** | Implement usable memory budgets (`memory-budget.ts`): OS VRAM reserves, Headless toggle, macOS `iogpu.wired_limit_mb` defaults & `sysctl` override, AMD APU GTT caps, heterogeneous vs. homogeneous multi-GPU (`llama.cpp` vs `vLLM`), and per-engine overhead (`llama.cpp`, `Ollama`, `vLLM`, `MLX`, `EXL2`). | Unit tests verify Apple 16/24/32/64/128 GB default vs override caps, heterogeneous dual-GPU split, and `vLLM` TP symmetry + head-divisibility checks. |
| **P1.4** | Implement offloading solver (`offload.ts`) for contiguous layer split (`n_gpu_layers`) AND MoE expert-only offloading (`-ot`), plus bandwidth-bound decode `tok/s` (short vs full context fill), confidence intervals (`±15%`/`±25%`), and compute-bound prefill/TTFT (`throughput.ts`). | Engine computes exact `L_gpu`/`L_cpu` split, separates active vs total params for MoE, degrades `tok/s` accurately as context fills, and respects CPU core bandwidth ceilings. |
| **P1.5** | Implement 3-tier verdict classifier (`verdict.ts`), actionable remediation generator (lower quant, KV quant, context reduction, engine switch, macOS `sysctl`), and client-side GPU renderer/PCI-ID alias matcher (`matcher.ts`). | Every `HYBRID_USABLE` / `INCOMPATIBLE_OOM` fixture returns valid remediations that measurably improve verdict; `matcher.ts` accurately maps ANGLE strings, PCI IDs, and Safari `"Apple GPU"`. |
| **P1.6** | Assemble `data/benchmarks/calibration.json` (≥ 20 verified real-world `llama.cpp` / `mlx-lm` / `vLLM` / `EXL2` data points) and implement `benchmarks.test.ts` + `fast-check` property tests. | All calibration cases pass within bounds (`±5%` memory, `±20%` Full GPU/Unified `tok/s`, `±30%` Hybrid `tok/s`); property tests verify monotonicity and zero `NaN`/`Infinity`. |

---

### Phase 2: D1 Schema, Seed Catalog & Hono Edge API (`@mitchy/db`, `apps/api`)
**Goal:** Stand up the D1 relational schema (including `ephemeral_scans`, `sync_state`, `unknown_gpu_sightings`), seed verified hardware and flagship models, and expose Free-tier-hardened Hono endpoints.

| ID | Task | Verifiable Acceptance Criteria |
| --- | --- | --- |
| **P2.1** | Define all 9 Drizzle SQLite tables + covering indexes in `packages/db/src/schema.ts`, typed D1 Sessions helpers (`first-unconstrained` for catalog, `first-primary` for scans), and generate initial migration. | `wrangler d1 migrations apply --local` succeeds; `EXPLAIN QUERY PLAN` confirms zero full-table scans on all API query paths. |
| **P2.2** | Author GitOps seed data in `data/hardware/*.yaml` (~120+ GPUs, Apple M1–M4+ all RAM/core tiers, AMD Strix Halo, top CPUs, alias rules) and `data/models/seed-models.yaml` (~40 verified flagship LLMs). | `pnpm run validate-data` passes 100%; `scripts/seed-d1.ts` seeds local D1 idempotently and writes compact `catalog:v1:bootstrap` (`< 120 KiB` brotli) to `CATALOG_KV`. |
| **P2.3** | Implement read endpoints in `apps/api` (`/api/v1/catalog/bootstrap`, `/hardware`, `/models`, `/models/:slug`, `/evaluate`, `/health`) streaming pre-serialized `CATALOG_KV` JSON directly to stay well under `10 ms` CPU. | `/catalog/bootstrap` responds in `< 2 ms` CPU locally with proper `Cache-Control` headers; `/evaluate` matches `@mitchy/engine` output identically. |
| **P2.4** | Implement scan endpoints (`POST/GET/DELETE /api/v1/scan`) backed by D1 `ephemeral_scans` + `POST /api/v1/telemetry/unknown-gpu` (bounded to max 500 distinct D1 rows), enforcing streaming 16 KiB body limit, strict Zod validation, Free-tier `ratelimits` bindings (HMAC-SHA256 IP), and 256-bit `crypto.getRandomValues` tokens. | `@cloudflare/vitest-plugin` tests verify `201` happy path, immediate `first-primary` read, atomic `?consume=true` `DELETE ... RETURNING`, `413` on >16 KiB chunked/fixed bodies, `400` on extra/PII fields, `429` on rate limit breach, and `500`-row cap on `unknown_gpu_sightings`. |

---

### Phase 3: MVP Web UI — Manual Selection & Browser Quick Detection (`apps/web`)
**Goal:** Ship a fast, accessible interactive UI with Tier 1 (Manual) and Tier 2 (WebGPU/WebGL) inputs, progressive parameter disclosure, stateless URL sharing, and edge-cached hub pages.

| ID | Task | Verifiable Acceptance Criteria |
| --- | --- | --- |
| **P3.1** | Build Astro 7 base layout, dark-first technical design system (stacked memory breakdown bars, verdict badges, responsive mobile layout), and zero-hop catalog loader reading `CATALOG_KV` / `/api/v1/catalog/bootstrap`. | Core static shell renders with `CLS < 0.05` and loads client bootstrap JSON once cleanly. |
| **P3.2** | Build Tier 1 Manual Hardware Selector island (`HardwareSelector.tsx`): searchable combobox for GPUs (single, homogeneous multi-GPU, heterogeneous second GPU), Unified Memory Macs/APUs, CPU + System RAM + DDR speed, persisted to `localStorage` and shareable via stateless URL params. | Users can configure any rig, copy a stateless share link, and reload without losing hardware state. |
| **P3.3** | Build Tier 2 Browser Quick Detector (`BrowserDetector.tsx` + `lib/detect.ts`): WebGPU `adapter.info` → WebGL `UNMASKED_RENDERER_WEBGL` → local `matcher.ts` resolution → disambiguation pills (`RTX 3060 8G/12G`, Apple Silicon RAM tier, Safari `"Apple GPU"`) + explicit System RAM prompt + optional non-blocking anonymized `unknown-gpu` report. | Verified across Chromium, Firefox, and WebKit in Playwright; gracefully handles software renderers and privacy masks without errors. |
| **P3.4** | Build Interactive Model Explorer (`ModelExplorer.tsx`) & Progressive Parameter Tuner (`InteractiveTuner.tsx`): always-visible core controls (Quant, Context 4K–128K+, Engine) + collapsed **Advanced Drawer** (KV quant `-ctk`/`-ctv`, batch sequences, MoE expert offload, FlashAttention, Headless GPU, macOS `sysctl`), live memory bar, decode `tok/s` (short vs full ctx) + prefill TTFT, copyable CLI command, and one-click remediation chips. | Every slider interaction recalculates locally in `< 5 ms` with zero API requests; remediation chips apply fixes and immediately update verdict. |
| **P3.5** | Build `/models`, `/models/[modelSlug]`, `/hardware`, and `/hardware/[hwSlug]` SSR hub pages using `Astro.cache.set({ maxAge, swr })`. | Complete HTML renders with JS disabled; repeat requests serve cached responses. |

---

### Phase 4: Rust Native Scanner (`mitchy-scan`), CLI One-Liners & Push Flow (`scanner/`)
**Goal:** Deliver Tier 3 high-accuracy hardware detection across Windows, macOS, and Linux with zero installation friction and open-source supply-chain transparency.

| ID | Task | Verifiable Acceptance Criteria |
| --- | --- | --- |
| **P4.1** | Build Rust scanner core (`main.rs`, `schema.rs`, `cpu_mem.rs`): CLI flags (`--dry-run`, `--json`, `--no-open`, `--confirm`), `sysinfo` CPU/RAM/disk capture, stdlib SIMD detection, `ureq` (`rustls`) HTTPS push, and `open` browser launch. | `cargo test` passes; `--dry-run` JSON validates 100% against `@mitchy/schema` `ScanPayloadSchema`. |
| **P4.2** | Implement OS-native GPU probes + PCI deduplication: `nvidia.rs` (`nvml-wrapper`), `windows_dxgi.rs` (`IDXGIFactory6` 64-bit VRAM, avoiding WMI 4 GiB uint32 bug), `macos_metal.rs` (`objc2-metal` + `sysctl iogpu.wired_limit_mb` + IOKit `gpu-core-count`), and `linux_drm.rs` (`/sys/class/drm` + ROCm check). | Mocked fixture unit tests pass across all 4 backends; NVIDIA GPUs are never double-counted; Windows GPUs >4 GiB report exact 64-bit VRAM. |
| **P4.3** | Author auditable CLI scripts (`scanner/scripts/scan.ps1` and `scan.sh`) matching `ScanPayloadSchema` v1 identically, and build the static `/scanner` downloads, checksums, and transparency page in `apps/web`. | Scripts pass PSScriptAnalyzer / ShellCheck and emit schema-valid JSON in dry-run mode. |
| **P4.4** | Build `/scan/[token].astro` + `ScanHydrator.tsx` in `apps/web` (Service Binding lookup to `apps/api` primary D1 session → save rig to `localStorage` → `history.replaceState` token stripping → `DELETE /api/v1/scan/:token` → `no-referrer` & `noindex`). | Full E2E test confirms scanner POST → immediate browser hydration with zero propagation retry needed → URL stripped → token deleted from D1. |
| **P4.5** | Configure `.github/workflows/release-scanner.yml` to cross-compile 5 targets (`win x64`, `macos arm64/x64`, `linux-musl x64/arm64`), enforce stripped size `< 6 MiB`, publish `SHA256SUMS.txt`, and attach SLSA build provenance (`actions/attest-build-provenance`). | Test tag build emits all 5 binaries, valid checksums, and verifiable provenance attestations. |

---

### Phase 5: Incremental Free-Tier HF Sync & Programmatic SEO Launch
**Goal:** Automate ongoing catalog freshness inside Free-tier Cron limits and ship hybrid Static + Edge SSR Programmatic SEO pages engineered for top Core Web Vitals.

| ID | Task | Verifiable Acceptance Criteria |
| --- | --- | --- |
| **P5.1** | Implement `scheduled()` Cron handler in `apps/api/src/sync/` (`cron.ts`, `hf-client.ts` with streaming 64 KiB GGUF Range parser, `snapshot.ts`): prunes expired `ephemeral_scans`, processes `10–15` HF repos per run via D1 `sync_state.cursor_index`, respects `verified_specs = 1` immutability, and writes `2` compact `CATALOG_KV` snapshots. | Workers Vitest integration test proves subrequest count `<= 35`, CPU `< 5 ms`, cursor wraps cleanly across multiple runs, expired scans are deleted, and `verified_specs = 1` rows are never overwritten. |
| **P5.2** | Build hybrid Programmatic SEO route `/can-[hwSlug]-run-[modelSlug].astro`: prerender top ~1,500–2,500 pairs as **free Workers Static Assets** at build time (`getStaticPaths` from D1/snapshot export) and serve remaining valid long-tail pairs via on-demand SSR with `cacheCloudflare({ maxAge: 86400, swr: 604800 })`. Render 0-JS verdict, memory bar, quant table, CLI command, upgrade links, canonical tag, and `FAQPage` JSON-LD + `<InteractiveTuner client:idle />`. | Static build outputs `< 3,500` total asset files (well under 20K Free limit); disabling JS still shows complete verdict/table/JSON-LD; Lighthouse Mobile Performance `>= 95` & SEO `>= 98`. |
| **P5.3** | Implement sharded XML sitemaps (`/sitemap-index.xml`, `/sitemaps/[chunk].xml`) capped to top ~3,000–5,000 high-intent pairs + `robots.txt` blocking `/scan/*` and `/api/*`. | Valid XML sitemaps with zero `404` or non-canonical URLs; `/scan/*` and `/api/*` disallowed. |
| **P5.4** | Configure `.github/workflows/deploy-edge.yml` (D1 migrations → seed sync → deploy `api` & `web` → smoke checks) and `.github/workflows/refresh-static-seo.yml` (weekly Sunday rebuild of static SEO pages). | Staging & production deploys pass smoke tests cleanly within Free-tier limits; structured logs & traces visible in Cloudflare dashboard. |

### Post-Launch Backlog (Phase 6 — Deferred by Decision)
- Paid OS code signing for `mitchy-scan` (Apple Developer ID notarization at \$99/yr + Azure Trusted Signing at ~\$10/mo) + Homebrew tap & Winget/Scoop manifests once user adoption justifies it.
- Optional Workers Paid plan (\$5/mo) upgrade path if daily traffic approaches 100K dynamic Worker invocations/day or 100K D1 writes/day.

---

## 4. Testing & Verification Strategy

### 4.1 Math Engine Calibration (`packages/engine`)
Every PR runs `packages/engine/__tests__/benchmarks.test.ts` against `data/benchmarks/calibration.json`:

| Reference Rig | Model + Quant + Context | Engine | Real-World Reference | Assertion Bounds |
| --- | --- | --- | --- | --- |
| RTX 4090 (24 GiB, 1008 GB/s) | Llama-3.1-8B `Q4_K_M`, 8K ctx | `llama.cpp` CUDA | ~6.0 GiB VRAM, ~145 tok/s | VRAM `±5%`, Speed `116–174 tok/s` (`±20%`) |
| RTX 3060 (12 GiB, 360 GB/s) | Qwen2.5-7B `Q4_K_M`, 8K ctx | `llama.cpp` CUDA | ~5.8 GiB VRAM, ~54 tok/s | VRAM `±5%`, Speed `43–65 tok/s` (`±20%`) |
| Apple M3 Max (64 GiB, 400 GB/s) | Llama-3.3-70B `MLX 4-bit`, 4K ctx | `mlx-lm` | ~42 GiB wired, ~7.8 tok/s | Mem `±5%`, Speed `6.2–9.4 tok/s` (`±20%`) |
| Apple M4 Max 40c (128 GiB, 546 GB/s) | Qwen3-235B-A22B `Q3_K_M` (MoE), 8K ctx | `llama.cpp` Metal | ~108 GiB (`sysctl` needed), ~18 tok/s | Flags `sysctl` advisory; Speed `±20%` |
| RTX 4090 + 64 GiB DDR5-5600 | Mixtral 8x7B `Q4_K_M`, 8K ctx (Hybrid) | `llama.cpp` (`-ngl 25`) | Hybrid 25/32 layers, ~23 tok/s | Verdict `HYBRID_USABLE`; Speed `±30%` |
| 2× RTX 3090 (48 GiB NVLink) | Llama-3.3-70B `EXL2 4.25bpw`, 16K ctx | `ExLlamaV2` | ~42 GiB VRAM, ~26 tok/s | Verdict `FULL_GPU_OPTIMAL`; Speed `±20%` |
| RTX 4090 (24 GiB) | DeepSeek-R1 671B `Q4_K_M`, 16K ctx | `llama.cpp` (64 GiB RAM) | ~404 GiB weights → OOM | `INCOMPATIBLE_OOM`; MLA KV verified `< 1.2 GiB` |
| RTX 4090 (24 GiB) | Llama-3.3-70B `Q4_K_M`, 8K ctx | `vLLM` | Exceeds 24 GiB, no CPU offload | `INCOMPATIBLE_OOM` + suggests `llama.cpp` |

Plus `fast-check` property tests verifying monotonic memory growth with context/`bpw`, monotonic speed decay with active params/context fill, and zero `NaN`/`Infinity`/negative outputs.

### 4.2 Workers Integration & Free-Tier Budget Tests (`apps/api`)
Using **`@cloudflare/vitest-plugin`** inside real `workerd` / Miniflare bindings:
- **D1 Migrations, Sessions & Query Plans:** Apply real SQL migrations; confirm `first-primary` reads on `ephemeral_scans` and atomic `DELETE ... RETURNING`.
- **Security & Abuse Suite:** Assert `413` on >16 KiB fixed & chunked requests, `400` on injected PII keys, `429` on rate-limit breach, and `500`-row cap on `unknown_gpu_sightings`.
- **Cron Subrequest & Guardrail Suite:** Instrument `fetch` spy in `scheduled()` test to assert **hard cap `<= 35` subrequests per invocation**, clean cursor wrap-around, `ephemeral_scans` pruning, and `verified_specs = 1` immutability.

### 4.3 Frontend E2E & Programmatic SEO Verification (`apps/web`)
- **Playwright E2E:** Covers Manual rig builder + Advanced drawer + stateless share URLs, mocked WebGPU/WebGL strings (including Safari `"Apple GPU"`), and live `/scan/[token]` round-trip + URL token stripping.
- **SEO & CWV Gate:** Verifies `/can-rtx-4090-run-deepseek-r1-70b` renders complete verdict + JSON-LD with JS disabled, valid canonical tags, static asset file count `< 20,000`, and Lighthouse CI thresholds (`Performance >= 95`, `SEO >= 98`, `CLS < 0.05`, `INP < 100 ms`).

### 4.4 Cross-Platform Rust Scanner Verification (`scanner/`)
- **Unit Fixtures:** Mocked NVML (multi-GPU), Windows DXGI (24 GiB AMD), macOS `sysctl`/IOKit (`M4 Max` 32c vs 40c + custom `iogpu.wired_limit_mb`), and Linux `/sys/class/drm`.
- **CI OS Matrix Gate:** Runs `mitchy-scan --dry-run` on `windows-latest`, `macos-latest` (`aarch64`), and `ubuntu-latest`, piping stdout directly into `@mitchy/schema` `ScanPayloadSchema.parse()`.
- **Pre-Release Physical Smoke Pass:** Manual pass on one NVIDIA Windows PC, one Apple Silicon Mac, and one Linux GPU machine prior to `v1.0.0`.
