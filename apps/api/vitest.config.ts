import fs from "node:fs";
import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrationsPath = path.resolve(import.meta.dirname, "../../packages/db/migrations");
  const hasSqlMigrations =
    fs.existsSync(migrationsPath) &&
    fs.readdirSync(migrationsPath).some((name) => name.endsWith(".sql"));
  const migrations = hasSqlMigrations ? await readD1Migrations(migrationsPath) : [];

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            RATE_LIMIT_SALT: "test-local-hmac-salt",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./src/tests/setup.ts"],
    },
  };
});
