import type { APIRoute } from "astro";
import scanShContent from "../../../../../scanner/scripts/scan.sh?raw";

export const prerender = true;

export const GET: APIRoute = () => {
  return new Response(scanShContent, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
};
