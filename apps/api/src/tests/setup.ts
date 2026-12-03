import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATIONS?: D1Migration[];
}

const testEnv = env as unknown as TestEnv;
if (Array.isArray(testEnv.TEST_MIGRATIONS) && testEnv.TEST_MIGRATIONS.length > 0) {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
}
