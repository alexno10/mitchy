import type { APIRoute } from "astro";
import { loadServerCatalog, loadServerSeoIndex } from "../../lib/catalog-server";

export const prerender = false;

const CHUNK_SIZE = 1000;
const SITE = "https://mitchy.qoderman.workers.dev";

export const GET: APIRoute = async ({ params }) => {
  const rawChunk = params.chunk ?? "";
  if (!/^\d+$/.test(rawChunk)) {
    return new Response("Invalid sitemap chunk", { status: 404 });
  }
  const chunkIdx = Number.parseInt(rawChunk, 10);
  const [catalog, seoIndex] = await Promise.all([loadServerCatalog(), loadServerSeoIndex()]);

  const urls: string[] = [
    `${SITE}/`,
    `${SITE}/scanner`,
    `${SITE}/models`,
    `${SITE}/hardware`,
    ...catalog.models.map((m) => `${SITE}/models/${m.slug}`),
    ...catalog.gpus.map((g) => `${SITE}/hardware/${g.slug}`),
    ...catalog.unified_systems.map((u) => `${SITE}/hardware/${u.slug}`),
    ...seoIndex.pairs.slice(0, 5000).map((p) => `${SITE}/can-${p.hw_slug}-run-${p.model_slug}`),
  ];

  const start = chunkIdx * CHUNK_SIZE;
  if (start >= urls.length) {
    return new Response("Sitemap chunk out of range", { status: 404 });
  }
  const slice = urls.slice(start, start + CHUNK_SIZE);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${slice.map((loc) => `  <url><loc>${loc}</loc></url>`).join("\n")}
</urlset>`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=43200, s-maxage=43200, stale-while-revalidate=86400",
    },
  });
};
