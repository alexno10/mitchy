import type { CatalogBootstrap } from "@mitchy/schema";

let memoryCatalogCache: CatalogBootstrap | null = null;
let inflightRequest: Promise<CatalogBootstrap> | null = null;

export async function fetchClientCatalog(initial?: CatalogBootstrap): Promise<CatalogBootstrap> {
  if (initial) {
    memoryCatalogCache = initial;
    return initial;
  }
  if (memoryCatalogCache) {
    return memoryCatalogCache;
  }
  if (!inflightRequest) {
    inflightRequest = fetch("/api/v1/catalog/bootstrap")
      .then(async (res) => {
        if (!res.ok) throw new Error(`Catalog fetch failed (${res.status})`);
        const data = (await res.json()) as CatalogBootstrap;
        memoryCatalogCache = data;
        return data;
      })
      .finally(() => {
        inflightRequest = null;
      });
  }
  return inflightRequest;
}
