import cloudflare from "@astrojs/cloudflare";
import { cacheCloudflare } from "@astrojs/cloudflare/cache";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://mitchy.qoderman.workers.dev",
  output: "server",
  session: false,
  adapter: cloudflare({
    imageService: "passthrough",
  }),
  cache: {
    provider: cacheCloudflare(),
  },
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
  },
});
