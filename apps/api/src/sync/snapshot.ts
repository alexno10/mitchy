import { buildCatalogBootstrap, buildSeoIndex } from "@mitchy/db";

export async function rebuildCatalogSnapshots(
  d1: D1Database,
  kv: KVNamespace,
): Promise<{ kvWrites: number; modelsCount: number; seoPairsCount: number }> {
  const [bootstrap, seoIndex] = await Promise.all([
    buildCatalogBootstrap(d1),
    buildSeoIndex(d1, 5000),
  ]);

  await Promise.all([
    kv.put("catalog:v1:bootstrap", JSON.stringify(bootstrap)),
    kv.put("catalog:v1:seo-index", JSON.stringify(seoIndex)),
  ]);

  return {
    kvWrites: 2,
    modelsCount: bootstrap.models.length,
    seoPairsCount: seoIndex.pairs.length,
  };
}
