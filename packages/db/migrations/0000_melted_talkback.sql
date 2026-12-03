CREATE TABLE `cpus` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`vendor` text NOT NULL,
	`name` text NOT NULL,
	`physical_cores` integer NOT NULL,
	`logical_threads` integer NOT NULL,
	`simd_level` text NOT NULL,
	`memory_channels` integer NOT NULL,
	`ram_type` text NOT NULL,
	`default_ram_bandwidth_gbps` real NOT NULL,
	`popularity_rank` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cpus_slug_unique` ON `cpus` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_cpus_vendor_rank` ON `cpus` (`vendor`,`popularity_rank`);--> statement-breakpoint
CREATE TABLE `ephemeral_scans` (
	`token` text PRIMARY KEY NOT NULL,
	`payload_json` text NOT NULL,
	`matched_hardware_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_scans_expires` ON `ephemeral_scans` (`expires_at`);--> statement-breakpoint
CREATE TABLE `gpu_aliases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`match_type` text NOT NULL,
	`pattern` text NOT NULL,
	`priority` integer DEFAULT 100 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_aliases_type_pattern` ON `gpu_aliases` (`match_type`,`pattern`);--> statement-breakpoint
CREATE INDEX `idx_aliases_target` ON `gpu_aliases` (`target_type`,`target_id`);--> statement-breakpoint
CREATE TABLE `gpus` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`vendor` text NOT NULL,
	`name` text NOT NULL,
	`architecture` text NOT NULL,
	`vram_gb` real NOT NULL,
	`memory_bandwidth_gbps` real NOT NULL,
	`fp16_tflops` real NOT NULL,
	`primary_backend` text NOT NULL,
	`pcie_gen` integer NOT NULL,
	`pcie_lanes` integer NOT NULL,
	`is_mobile` integer DEFAULT false NOT NULL,
	`is_datacenter` integer DEFAULT false NOT NULL,
	`popularity_rank` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gpus_slug_unique` ON `gpus` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_gpus_vendor_rank` ON `gpus` (`vendor`,`popularity_rank`);--> statement-breakpoint
CREATE INDEX `idx_gpus_vram` ON `gpus` (`vram_gb`);--> statement-breakpoint
CREATE TABLE `llm_models` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`family` text NOT NULL,
	`organization` text NOT NULL,
	`hf_base_repo` text NOT NULL,
	`architecture_type` text NOT NULL,
	`attention_type` text NOT NULL,
	`total_params_b` real NOT NULL,
	`active_params_b` real NOT NULL,
	`num_experts` integer,
	`num_active_experts` integer,
	`num_layers` integer NOT NULL,
	`num_swa_layers` integer DEFAULT 0 NOT NULL,
	`sliding_window_size` integer,
	`num_ssm_layers` integer DEFAULT 0 NOT NULL,
	`hidden_size` integer NOT NULL,
	`num_attention_heads` integer NOT NULL,
	`num_kv_heads` integer NOT NULL,
	`head_dim` integer NOT NULL,
	`kv_lora_rank` integer,
	`qk_rope_head_dim` integer,
	`ssm_state_bytes_per_layer` integer,
	`vocab_size` integer NOT NULL,
	`max_context_length` integer NOT NULL,
	`license` text NOT NULL,
	`hf_downloads_30d` integer DEFAULT 0 NOT NULL,
	`hf_likes` integer DEFAULT 0 NOT NULL,
	`popularity_rank` integer NOT NULL,
	`verified_specs` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `llm_models_slug_unique` ON `llm_models` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `llm_models_hf_base_repo_unique` ON `llm_models` (`hf_base_repo`);--> statement-breakpoint
CREATE INDEX `idx_models_pop` ON `llm_models` (`popularity_rank`);--> statement-breakpoint
CREATE INDEX `idx_models_family_arch` ON `llm_models` (`family`,`architecture_type`);--> statement-breakpoint
CREATE INDEX `idx_models_params` ON `llm_models` (`total_params_b`);--> statement-breakpoint
CREATE TABLE `model_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`model_id` text NOT NULL,
	`format` text NOT NULL,
	`quant_label` text NOT NULL,
	`bits_per_weight` real NOT NULL,
	`file_size_bytes` integer NOT NULL,
	`shard_count` integer DEFAULT 1 NOT NULL,
	`hf_repo` text NOT NULL,
	`hf_filename` text NOT NULL,
	`ollama_tag` text,
	`quality_tier` text NOT NULL,
	`is_recommended` integer DEFAULT false NOT NULL,
	`synced_at` integer NOT NULL,
	FOREIGN KEY (`model_id`) REFERENCES `llm_models`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_variants_model_fmt` ON `model_variants` (`model_id`,`format`);--> statement-breakpoint
CREATE INDEX `idx_variants_rec` ON `model_variants` (`model_id`,`is_recommended`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`job_key` text PRIMARY KEY NOT NULL,
	`cursor_index` integer DEFAULT 0 NOT NULL,
	`last_run_status` text DEFAULT 'idle' NOT NULL,
	`models_upserted_total` integer DEFAULT 0 NOT NULL,
	`last_run_at` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`pool_json` text
);
--> statement-breakpoint
CREATE TABLE `unified_systems` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`vendor` text NOT NULL,
	`chip_name` text NOT NULL,
	`tier_label` text NOT NULL,
	`total_memory_gb` real NOT NULL,
	`memory_bandwidth_gbps` real NOT NULL,
	`gpu_cores` integer NOT NULL,
	`fp16_tflops` real NOT NULL,
	`default_vram_ratio` real NOT NULL,
	`max_override_vram_ratio` real NOT NULL,
	`supported_engines_json` text NOT NULL,
	`popularity_rank` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unified_systems_slug_unique` ON `unified_systems` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_unified_vendor_rank` ON `unified_systems` (`vendor`,`popularity_rank`);--> statement-breakpoint
CREATE INDEX `idx_unified_chip` ON `unified_systems` (`chip_name`);--> statement-breakpoint
CREATE TABLE `unknown_gpu_sightings` (
	`fingerprint` text PRIMARY KEY NOT NULL,
	`pci_id` text,
	`sanitized_name` text NOT NULL,
	`sightings_count` integer DEFAULT 1 NOT NULL,
	`last_seen_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_unknown_count` ON `unknown_gpu_sightings` (`sightings_count`);