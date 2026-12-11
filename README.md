<div align="center">

# mitchy

**Find the best local AI models for your PC or Mac — in seconds.**

[Live Website](https://mitchy.qoderman.workers.dev) · [Browse Models](https://mitchy.qoderman.workers.dev/models) · [Hardware List](https://mitchy.qoderman.workers.dev/hardware) · [Auto-Scan App](https://mitchy.qoderman.workers.dev/scanner)

[![CI](https://github.com/alexno10/mitchy/actions/workflows/ci.yml/badge.svg)](https://github.com/alexno10/mitchy/actions/workflows/ci.yml)
[![Deploy Cloudflare Edge](https://github.com/alexno10/mitchy/actions/workflows/deploy-edge.yml/badge.svg)](https://github.com/alexno10/mitchy/actions/workflows/deploy-edge.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-4f46e5.svg)](./LICENSE)

</div>

---

Running AI locally should not require guessing VRAM math or decoding quantization acronyms.
**mitchy** lets you pick your computer (or auto-detect your graphics card), immediately see which open-weight AI models run smoothly, estimate reply speed, and copy a ready-to-run command for **Ollama**, **llama.cpp**, **MLX**, or **vLLM**.

## What It Does

- **Plain-English Compatibility** — Clear **Runs Great**, **Runs Slower**, and **Too Big** verdicts with visual memory bars and real reply-speed estimates.
- **Always Up to Date** — Tracks 50 latest open-weight models (`Qwen 4`, `Gemma 4`, `DeepSeek V4`, `GPT-OSS`, `GLM 5.3`, `Llama 4`, `Ministral 3`, and more) and automatically discovers new trending local LLMs from Hugging Face every 6 hours.
- **Built for Everyday Users & Power Users** — Simple presets (`Smaller` / `Balanced` / `Higher Quality`, `Normal` / `Long` / `Huge` chat length) up front, with full quantization, KV cache, MoE offload, and multi-GPU controls neatly tucked inside expandable **Advanced** drawers.
- **Zero Accounts, Zero Tracking** — Calculations run right in your browser in under 5 ms. Optional hardware scanner scripts send zero personal info (no hostnames, usernames, MAC addresses, or serial numbers).

---

## Quick Start (Local Development)

**Prerequisites:** [Node.js 22+](https://nodejs.org/) and [pnpm](https://pnpm.io/) (`corepack enable`).

```bash
# 1. Clone and install
git clone https://github.com/alexno10/mitchy.git
cd mitchy
pnpm install

# 2. Seed the local SQLite (D1) database and KV catalog
pnpm seed:local

# 3. Start the web app and API locally
pnpm dev
```

To preview the exact production Cloudflare Edge setup locally:

```bash
pnpm build
pnpm --filter @mitchy/web prerender:seo
pnpm preview:edge
```

---

## Common Commands

| Command                              | What it does                                                              |
| ------------------------------------ | ------------------------------------------------------------------------- |
| `pnpm dev`                           | Run the frontend (`apps/web`) and API (`apps/api`) in parallel            |
| `pnpm sync:models`                   | Fetch the latest open-weight models and GGUF sizes live from Hugging Face |
| `pnpm validate-data`                 | Validate all hardware & model YAML catalogs against Zod schemas           |
| `pnpm generate:catalog`              | Generate `data/.generated/{bootstrap,seo-index}.json` locally             |
| `pnpm lint`                          | Run Biome and oxlint checks across the monorepo                           |
| `pnpm typecheck`                     | Run TypeScript and `astro check` across all packages                      |
| `pnpm test`                          | Run unit, benchmark calibration, and Worker integration tests             |
| `pnpm --filter @mitchy/web test:e2e` | Run Playwright end-to-end tests in Chrome                                 |

---

## Deploy Your Own Copy (Cloudflare Workers Free Tier)

mitchy is designed to run comfortably inside Cloudflare's Free Tier (Workers + D1 + KV + Workers Static Assets).

1. **Sign in to Wrangler:**

   ```bash
   pnpm --filter @mitchy/api exec wrangler login
   ```
2. **Create a D1 database and KV namespace** and update their IDs in `apps/api/wrangler.jsonc` and `apps/web/wrangler.jsonc`:

   ```bash
   pnpm --filter @mitchy/api exec wrangler d1 create mitchy-db
   pnpm --filter @mitchy/api exec wrangler kv namespace create CATALOG_KV
   ```
3. **Migrate & seed remote data:**

   ```bash
   pnpm seed:remote
   ```
4. **Deploy the API and website:**

   ```bash
   pnpm --filter @mitchy/api exec wrangler deploy
   pnpm build && pnpm --filter @mitchy/web prerender:seo
   pnpm --filter @mitchy/web exec wrangler deploy
   ```

For automatic deployments and weekly Hugging Face catalog refreshes via GitHub Actions, add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` under **Settings → Secrets and variables → Actions**.

---

## Project Layout

| Folder                                 | Purpose                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| [`apps/web`](./apps/web)               | Astro 7 + React 19 UI, static SEO generator, and Playwright E2E tests                  |
| [`apps/api`](./apps/api)               | Hono Worker API on Cloudflare D1/KV + 6-hour Hugging Face auto-discovery cron          |
| [`packages/engine`](./packages/engine) | Physics-calibrated memory & tokens/sec estimator (27 real-world benchmarks)            |
| [`packages/schema`](./packages/schema) | Shared Zod schemas and TypeScript contracts                                            |
| [`packages/db`](./packages/db)         | Drizzle ORM SQLite/D1 schema and migrations                                            |
| [`data`](./data)                       | Curated YAML catalogs for 134 GPUs, 46 unified systems, 30 CPUs, and 50 models         |
| [`scanner`](./scanner)                 | Optional zero-PII Rust CLI (`mitchy-scan`) and auditable PowerShell / POSIX sh scripts |
| [`docs`](./docs)                       | Technical specification ([`SPEC.md`](./docs/SPEC.md)) and architecture notes           |

---

## License

Released under the [MIT License](./LICENSE).
