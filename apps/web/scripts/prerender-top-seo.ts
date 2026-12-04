import fs from "node:fs";
import path from "node:path";
import type { CatalogBootstrap, SeoIndex } from "@mitchy/schema";
import { buildSeoPageData, renderStaticSeoHtml } from "../src/lib/seo-page";

const MAX_STATIC_PAIRS = 1800;
const MAX_TOTAL_STATIC_ASSET_FILES = 3500;

function countFilesRecursive(dir: string): number {
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      count += countFilesRecursive(full);
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}

function findRepoRoot(): string {
  let cur = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(cur, "pnpm-workspace.yaml"))) {
      return cur;
    }
    cur = path.dirname(cur);
  }
  throw new Error("Could not locate workspace root");
}

function main() {
  const rootDir = findRepoRoot();
  const webDistClient = path.join(rootDir, "apps", "web", "dist", "client");
  const indexHtmlPath = path.join(webDistClient, "index.html");

  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(`Missing built client HTML at ${indexHtmlPath}; run 'astro build' first.`);
  }

  const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");
  const cssMatches = Array.from(
    indexHtml.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["']/gi),
  );
  const stylesheetHrefs = cssMatches.map((m) => m[1]!).filter(Boolean);

  const generatedDir = path.join(rootDir, "data", ".generated");
  const bootstrap = JSON.parse(
    fs.readFileSync(path.join(generatedDir, "bootstrap.json"), "utf8"),
  ) as CatalogBootstrap;
  const seoIndex = JSON.parse(
    fs.readFileSync(path.join(generatedDir, "seo-index.json"), "utf8"),
  ) as SeoIndex;

  const targetPairs = seoIndex.pairs.slice(0, MAX_STATIC_PAIRS);
  let written = 0;

  for (const pair of targetPairs) {
    const data = buildSeoPageData(bootstrap, pair.hw_slug, pair.model_slug);
    if (!data) continue;

    const outDir = path.join(webDistClient, `can-${pair.hw_slug}-run-${pair.model_slug}`);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(outDir, "index.html"),
      renderStaticSeoHtml(data, stylesheetHrefs),
      "utf8",
    );
    written += 1;
  }

  const totalFiles = countFilesRecursive(webDistClient);
  console.log(
    JSON.stringify({
      prerendered_seo_pages: written,
      total_static_asset_files: totalFiles,
      free_tier_limit: 20000,
      safety_ceiling: MAX_TOTAL_STATIC_ASSET_FILES,
    }),
  );

  if (totalFiles >= MAX_TOTAL_STATIC_ASSET_FILES) {
    throw new Error(
      `Static asset count (${totalFiles}) exceeded safety ceiling (${MAX_TOTAL_STATIC_ASSET_FILES})`,
    );
  }
}

main();
