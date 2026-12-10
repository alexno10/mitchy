import type { APIRoute } from "astro";
import { loadServerCatalog, loadServerSeoIndex } from "../lib/catalog-server";

export const prerender = false;

const CHUNK_SIZE = 1000;
const SITE = "https://mitchy.qoderman.workers.dev";

export const GET: APIRoute = async () => {
  const [catalog, seoIndex] = await Promise.all([loadServerCatalog(), loadServerSeoIndex()]);
  const totalUrls =
    4 +
    catalog.models.length +
    catalog.gpus.length +
    catalog.unified_systems.length +
    Math.min(seoIndex.pairs.length, 5000);
  const chunks = Math.max(1, Math.ceil(totalUrls / CHUNK_SIZE));

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Array.from(
  { length: chunks },
  (_, i) => `  <sitemap><loc>${SITE}/sitemaps/${i}.xml</loc></sitemap>`,
).join("\n")}
</sitemapindex>`;

  return new Response(body, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=43200, s-maxage=43200, stale-while-revalidate=86400",
    },
  });
};
