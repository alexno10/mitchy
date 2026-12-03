import { z } from "zod";
import { CpuSchema, GpuAliasSchema, GpuSchema, UnifiedSystemSchema } from "./hardware";
import { LlmModelSchema, ModelVariantSchema } from "./model";

export const CatalogModelEntrySchema = LlmModelSchema.extend({
  variants: z.array(ModelVariantSchema).default([]),
});
export type CatalogModelEntry = z.infer<typeof CatalogModelEntrySchema>;

export const CatalogBootstrapSchema = z.object({
  version: z.number().int().positive(),
  generated_at: z.number().int().nonnegative(),
  gpus: z.array(GpuSchema),
  unified_systems: z.array(UnifiedSystemSchema),
  cpus: z.array(CpuSchema),
  models: z.array(CatalogModelEntrySchema),
  aliases: z.array(GpuAliasSchema),
});
export type CatalogBootstrap = z.infer<typeof CatalogBootstrapSchema>;

export const SeoPairSchema = z.object({
  hw_slug: z.string(),
  hw_type: z.enum(["gpu", "unified"]),
  model_slug: z.string(),
  score: z.number(),
});
export type SeoPair = z.infer<typeof SeoPairSchema>;

export const SeoIndexSchema = z.object({
  version: z.number().int().positive(),
  generated_at: z.number().int().nonnegative(),
  pairs: z.array(SeoPairSchema),
});
export type SeoIndex = z.infer<typeof SeoIndexSchema>;
