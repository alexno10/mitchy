import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve(import.meta.dirname, "../data");
if (!fs.existsSync(dataDir)) {
  console.log("data/ directory not yet initialized (populated in Phase 2). Skipping validation.");
  process.exit(0);
}
