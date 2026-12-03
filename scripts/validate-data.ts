import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import {
  CpuSchema,
  GpuAliasSchema,
  GpuSchema,
  LlmModelSchema,
  ModelVariantSchema,
  UnifiedSystemSchema,
} from "../packages/schema/src/index";

const SeedModelYamlSchema = LlmModelSchema.extend({
  variants: z.array(ModelVariantSchema.omit({ id: true, model_id: true })).min(1),
});

function loadYamlArray<T>(filePath: string, itemSchema: z.ZodType<T>): T[] {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = parseYaml(raw);
  return z.array(itemSchema).parse(parsed);
}

function assertUnique(items: Array<{ id: string; slug?: string }>, label: string): void {
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) throw new Error(`Duplicate ${label} id: ${item.id}`);
    ids.add(item.id);
    if (item.slug !== undefined) {
      if (slugs.has(item.slug)) throw new Error(`Duplicate ${label} slug: ${item.slug}`);
      slugs.add(item.slug);
    }
  }
}

export function validateAllCatalogData() {
  const root = path.resolve(import.meta.dirname, "..");
  const dataDir = path.join(root, "data");
  if (!fs.existsSync(dataDir)) {
    throw new Error("Missing data/ directory");
  }

  const gpus = loadYamlArray(path.join(dataDir, "hardware/gpus.yaml"), GpuSchema);
  const unified = loadYamlArray(path.join(dataDir, "hardware/unified.yaml"), UnifiedSystemSchema);
  const cpus = loadYamlArray(path.join(dataDir, "hardware/cpus.yaml"), CpuSchema);
  const aliases = loadYamlArray(path.join(dataDir, "hardware/aliases.yaml"), GpuAliasSchema);
  const models = loadYamlArray(path.join(dataDir, "models/seed-models.yaml"), SeedModelYamlSchema);

  assertUnique(gpus, "gpu");
  assertUnique(unified, "unified");
  assertUnique(cpus, "cpu");
  assertUnique(models, "model");

  const gpuIds = new Set(gpus.map((g) => g.id));
  const unifiedIds = new Set(unified.map((u) => u.id));
  const allTargetIds = new Set([...gpuIds, ...unifiedIds]);

  for (const alias of aliases) {
    if (alias.target_type === "gpu" && !gpuIds.has(alias.target_id)) {
      throw new Error(`Alias points to unknown GPU id: ${alias.target_id}`);
    }
    if (alias.target_type === "unified" && !unifiedIds.has(alias.target_id)) {
      throw new Error(`Alias points to unknown unified id: ${alias.target_id}`);
    }
    if (alias.target_type === "family") {
      const candidates = alias.target_id.split("|").map((s) => s.trim());
      for (const c of candidates) {
        if (!allTargetIds.has(c)) {
          throw new Error(`Family alias ${alias.pattern} references unknown candidate: ${c}`);
        }
      }
    }
  }

  // Physical sanity checks
  for (const model of models) {
    if (model.active_params_b > model.total_params_b) {
      throw new Error(`Model ${model.slug}: active_params_b > total_params_b`);
    }
    if (model.num_kv_heads > model.num_attention_heads) {
      throw new Error(`Model ${model.slug}: num_kv_heads > num_attention_heads`);
    }
  }

  return { gpus, unified, cpus, aliases, models };
}

if (
  import.meta.url === `file:///${process.argv[1]?.replaceAll("\\", "/")}` ||
  process.argv[1]?.endsWith("validate-data.ts")
) {
  const result = validateAllCatalogData();
  console.log(
    `Validated catalog: ${result.gpus.length} GPUs, ${result.unified.length} unified systems, ${result.cpus.length} CPUs, ${result.aliases.length} aliases, ${result.models.length} flagship models.`,
  );
}
