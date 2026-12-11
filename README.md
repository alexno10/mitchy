<div align="center">

# mitchy

**Find the best local AI models for your PC or Mac — in seconds.**

[Open Website](https://mitchy.qoderman.workers.dev) · [Browse Models](https://mitchy.qoderman.workers.dev/models) · [Hardware List](https://mitchy.qoderman.workers.dev/hardware) · [Auto-Scan App](https://mitchy.qoderman.workers.dev/scanner)

[![CI](https://github.com/alexno10/mitchy/actions/workflows/ci.yml/badge.svg)](https://github.com/alexno10/mitchy/actions/workflows/ci.yml)
[![Deploy Cloudflare Edge](https://github.com/alexno10/mitchy/actions/workflows/deploy-edge.yml/badge.svg)](https://github.com/alexno10/mitchy/actions/workflows/deploy-edge.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-4f46e5.svg)](./LICENSE)

</div>

---

Picking an AI model to run on your own computer should be simple.
Open **mitchy**, pick your graphics card or Mac (or let the site detect it for you), and immediately see which models will run smoothly, how fast they will reply, and the exact command to start chatting offline.

## What It Does

- **Instant Fit & Speed Check** — Pick your PC or Mac and see right away which models run fast, which ones run slower, and which ones are too large for your memory.
- **Always Up to Date** — Tracks 50 of the latest open-weight AI models (`Qwen 4`, `Gemma 4`, `DeepSeek V4`, `GPT-OSS`, `GLM 5.3`, `Llama 4`, `Ministral 3`, and more) and automatically discovers new releases from Hugging Face every 6 hours.
- **Simple by Default, Detailed When Needed** — Choose easy options like quality (`Smaller`, `Balanced`, `Higher Quality`), chat length, and app (`Ollama`, `llama.cpp`, `MLX`, `vLLM`), with full advanced settings tucked cleanly out of the way.
- **Private & Lightweight** — No sign-up, no tracking, and no personal data collected. Everything calculates right in your browser.

---

## Project Layout

| Folder                                 | Purpose                                                     |
| -------------------------------------- | ----------------------------------------------------------- |
| [`apps/web`](./apps/web)               | Website UI (Astro + React) and static pages                 |
| [`apps/api`](./apps/api)               | Cloudflare Worker API and automatic Hugging Face model sync |
| [`packages/engine`](./packages/engine) | Memory and reply-speed estimation engine                    |
| [`packages/schema`](./packages/schema) | Shared data schemas                                         |
| [`packages/db`](./packages/db)         | Database schema and migrations                              |
| [`data`](./data)                       | Hardware and model catalogs                                 |
| [`scanner`](./scanner)                 | Optional zero-PII hardware scanner scripts and CLI          |

---

## License

Released under the [MIT License](./LICENSE).
