import type { APIRoute } from "astro";
import scanPs1Content from "../../../../../scanner/scripts/scan.ps1?raw";

export const prerender = true;

export const GET: APIRoute = () => {
  return new Response(scanPs1Content, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
};
