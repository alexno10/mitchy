import type { CatalogBootstrap, SeoIndex } from "@mitchy/schema";
import fallbackBootstrap from "../../../../data/.generated/bootstrap.json";
import fallbackSeoIndex from "../../../../data/.generated/seo-index.json";

export async function loadServerCatalog(): Promise<CatalogBootstrap> {
  try {
    const { env } = await import("cloudflare:workers");
    const typedEnv = env as unknown as Env;
    const raw = await typedEnv.CATALOG_KV?.get("catalog:v1:bootstrap", {
      type: "text",
      cacheTtl: 3600,
    });
    if (raw) {
      return JSON.parse(raw) as CatalogBootstrap;
    }
    if (typedEnv.API_SERVICE) {
      const res = await typedEnv.API_SERVICE.fetch("https://internal/api/v1/catalog/bootstrap");
      if (res.ok) {
        return (await res.json()) as CatalogBootstrap;
      }
    }
  } catch {
    // Fallback to bundled build-time snapshot during prerender or offline dev
  }
  return fallbackBootstrap as unknown as CatalogBootstrap;
}

export async function loadServerSeoIndex(): Promise<SeoIndex> {
  try {
    const { env } = await import("cloudflare:workers");
    const typedEnv = env as unknown as Env;
    const raw = await typedEnv.CATALOG_KV?.get("catalog:v1:seo-index", {
      type: "text",
      cacheTtl: 3600,
    });
    if (raw) {
      return JSON.parse(raw) as SeoIndex;
    }
  } catch {
    // Fallback to bundled snapshot
  }
  return fallbackSeoIndex as unknown as SeoIndex;
}
