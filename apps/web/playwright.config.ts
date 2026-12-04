import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:8788",
    channel: process.env.CI ? undefined : "chrome",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command:
      "pnpm exec wrangler dev -c dist/server/wrangler.json -c ../api/wrangler.jsonc --persist-to ../api/.wrangler/state --port 8788 --ip 127.0.0.1",
    url: "http://127.0.0.1:8788/api/v1/health",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
