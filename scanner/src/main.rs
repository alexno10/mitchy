mod cpu_mem;
mod gpu;
mod schema;

use clap::Parser;
use cpu_mem::{collect_cpu_mem_storage, current_arch, current_os};
use gpu::probe_all_gpus;
use schema::{ScanCreateResponse, ScanPayload};
use std::io::{self, Write};
use std::time::Duration;

#[derive(Parser, Debug)]
#[command(
    name = "mitchy-scan",
    version,
    about = "Zero-PII local LLM hardware detector for mitchy.dev"
)]
struct Cli {
    /// Print detected JSON payload to stdout without uploading
    #[arg(long, alias = "json")]
    dry_run: bool,

    /// Upload scan payload and print URL without launching a browser
    #[arg(long)]
    no_open: bool,

    /// Prompt [Y/n] with full JSON payload preview before uploading
    #[arg(long)]
    confirm: bool,

    /// Override upload endpoint URL
    #[arg(long, default_value = "https://mitchy.qoderman.workers.dev/api/v1/scan")]
    endpoint: String,
}

fn collect_scan_payload() -> ScanPayload {
    let (gpus, wired_limit_bytes) = probe_all_gpus();
    let (cpu, memory, storage) = collect_cpu_mem_storage(&gpus, wired_limit_bytes);

    ScanPayload {
        schema_version: 1,
        scanner_version: env!("CARGO_PKG_VERSION").to_string(),
        os: current_os().to_string(),
        arch: current_arch().to_string(),
        cpu,
        memory,
        storage,
        gpus,
    }
}

fn format_gib(bytes: u64) -> f64 {
    (bytes as f64) / (1024.0 * 1024.0 * 1024.0)
}

fn upload_payload(endpoint: &str, payload: &ScanPayload) -> Result<ScanCreateResponse, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(15))
        .build();

    let resp = agent
        .post(endpoint)
        .set("Content-Type", "application/json")
        .set("User-Agent", concat!("mitchy-scan/", env!("CARGO_PKG_VERSION")))
        .send_json(payload)
        .map_err(|e| format!("Upload request failed: {e}"))?;

    resp.into_json::<ScanCreateResponse>()
        .map_err(|e| format!("Failed to parse server response JSON: {e}"))
}

fn main() {
    let cli = Cli::parse();
    let payload = collect_scan_payload();

    if cli.dry_run {
        let json = serde_json::to_string_pretty(&payload).expect("serialize scan payload");
        println!("{json}");
        return;
    }

    eprintln!(
        "mitchy-scan v{} — OS: {} ({}), CPU: {} ({}C/{}T), RAM: {:.1} GiB{}",
        payload.scanner_version,
        payload.os,
        payload.arch,
        payload.cpu.brand,
        payload.cpu.physical_cores,
        payload.cpu.logical_threads,
        format_gib(payload.memory.total_ram_bytes),
        if payload.memory.is_unified {
            " [Unified]"
        } else {
            ""
        }
    );

    if payload.gpus.is_empty() {
        eprintln!("  GPUs: none detected (CPU+RAM mode)");
    } else {
        for (i, g) in payload.gpus.iter().enumerate() {
            eprintln!(
                "  GPU #{}: {} — {:.1} GiB VRAM [{} via {}]",
                i + 1,
                g.name,
                format_gib(g.vram_bytes),
                g.backend,
                g.detection_source
            );
        }
    }

    if cli.confirm {
        let json = serde_json::to_string_pretty(&payload).expect("serialize scan payload");
        eprintln!("\nPayload preview:\n{json}\n");
        eprint!("Upload anonymous hardware specs to {}? [Y/n]: ", cli.endpoint);
        io::stderr().flush().ok();
        let mut line = String::new();
        if io::stdin().read_line(&mut line).is_ok() {
            let trimmed = line.trim().to_ascii_lowercase();
            if trimmed == "n" || trimmed == "no" {
                eprintln!("Aborted by user.");
                return;
            }
        }
    }

    match upload_payload(&cli.endpoint, &payload) {
        Ok(created) => {
            println!("{}", created.redirect_url);
            if !cli.no_open {
                if let Err(e) = open::that(&created.redirect_url) {
                    eprintln!("Could not open browser automatically ({e}). Visit URL above.");
                }
            }
        }
        Err(err) => {
            eprintln!("Error: {err}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gpu::dedupe_gpus;
    use crate::gpu::linux_drm::{build_linux_drm_gpu, parse_link_speed_pcie_gen};
    use crate::gpu::macos_metal::{parse_ioreg_gpu_cores, parse_sysctl_wired_limit_mb};
    use crate::schema::{ScannedCpu, ScannedGpu, ScannedMemory, ScannedStorage};

    fn make_gpu(
        vendor: &str,
        name: &str,
        pci_vendor: Option<&str>,
        pci_device: Option<&str>,
        vram_bytes: u64,
        backend: &str,
        source: &str,
    ) -> ScannedGpu {
        ScannedGpu {
            vendor: vendor.to_string(),
            name: name.to_string(),
            pci_vendor_id: pci_vendor.map(str::to_string),
            pci_device_id: pci_device.map(str::to_string),
            vram_bytes,
            shared_memory_bytes: None,
            backend: backend.to_string(),
            backend_version: None,
            compute_capability: None,
            pcie_gen: Some(4),
            pcie_lanes: Some(16),
            gpu_cores: None,
            detection_source: source.to_string(),
        }
    }

    #[test]
    fn dedupes_nvml_and_dxgi_without_dropping_multi_gpu_or_amd() {
        let nvml = vec![
            make_gpu(
                "nvidia",
                "NVIDIA GeForce RTX 4090",
                Some("10de"),
                Some("2684"),
                24 * 1024 * 1024 * 1024,
                "cuda",
                "nvml",
            ),
            make_gpu(
                "nvidia",
                "NVIDIA GeForce RTX 4090",
                Some("10de"),
                Some("2684"),
                24 * 1024 * 1024 * 1024,
                "cuda",
                "nvml",
            ),
        ];

        // Windows DXGI sees both RTX 4090s, plus an AMD RX 7900 XTX (24 GiB > 4 GiB uint32),
        // plus Microsoft Basic Render Driver (1414:008c)
        let dxgi = vec![
            make_gpu(
                "nvidia",
                "NVIDIA GeForce RTX 4090",
                Some("10de"),
                Some("2684"),
                24 * 1024 * 1024 * 1024,
                "cuda",
                "dxgi",
            ),
            make_gpu(
                "nvidia",
                "NVIDIA GeForce RTX 4090",
                Some("10de"),
                Some("2684"),
                24 * 1024 * 1024 * 1024,
                "cuda",
                "dxgi",
            ),
            make_gpu(
                "amd",
                "AMD Radeon RX 7900 XTX",
                Some("1002"),
                Some("744c"),
                25_769_803_776,
                "vulkan",
                "dxgi",
            ),
            make_gpu(
                "unknown",
                "Microsoft Basic Render Driver",
                Some("1414"),
                Some("008c"),
                0,
                "none",
                "dxgi",
            ),
        ];

        let merged = dedupe_gpus(nvml, dxgi);
        assert_eq!(merged.len(), 3);
        assert_eq!(
            merged
                .iter()
                .filter(|g| g.vendor == "nvidia" && g.detection_source == "nvml")
                .count(),
            2
        );
        let amd = merged.iter().find(|g| g.vendor == "amd").expect("amd preserved");
        assert!(amd.vram_bytes > 4 * 1024 * 1024 * 1024);
        assert_eq!(amd.vram_bytes, 25_769_803_776);
    }

    #[test]
    fn parses_macos_iogpu_and_core_counts() {
        let m4_32c = r#"
          | "model" = <"Apple M4 Max">
          | "gpu-core-count" = 32
        "#;
        let m4_40c = r#"
          | "model" = <"Apple M4 Max">
          | "gpu-core-count" = 40
        "#;
        assert_eq!(parse_ioreg_gpu_cores(m4_32c), Some(32));
        assert_eq!(parse_ioreg_gpu_cores(m4_40c), Some(40));
        assert_eq!(parse_sysctl_wired_limit_mb("114688\n"), Some(114_688 * 1024 * 1024));
        assert_eq!(parse_sysctl_wired_limit_mb("0"), None);
    }

    #[test]
    fn parses_linux_drm_sysfs_fields() {
        assert_eq!(parse_link_speed_pcie_gen("16.0 GT/s PCIe"), Some(4));
        assert_eq!(parse_link_speed_pcie_gen("32.0 GT/s PCIe"), Some(5));
        let gpu = build_linux_drm_gpu(
            "0x1002\n",
            "0x744c\n",
            25_769_803_776,
            Some("16.0 GT/s PCIe"),
            Some("16"),
            true,
        )
        .expect("linux gpu");
        assert_eq!(gpu.vendor, "amd");
        assert_eq!(gpu.backend, "rocm");
        assert_eq!(gpu.pci_vendor_id.as_deref(), Some("1002"));
        assert_eq!(gpu.pci_device_id.as_deref(), Some("744c"));
        assert_eq!(gpu.pcie_gen, Some(4));
        assert_eq!(gpu.pcie_lanes, Some(16));
    }

    #[test]
    fn serializes_strict_schema_without_nulls_or_pii() {
        let payload = ScanPayload {
            schema_version: 1,
            scanner_version: "0.1.0".to_string(),
            os: "windows".to_string(),
            arch: "x86_64".to_string(),
            cpu: ScannedCpu {
                brand: "AMD Ryzen 9 7950X".to_string(),
                physical_cores: 16,
                logical_threads: 32,
                simd: vec!["avx2".to_string(), "avx512".to_string()],
            },
            memory: ScannedMemory {
                total_ram_bytes: 64 * 1024 * 1024 * 1024,
                available_ram_bytes: 48 * 1024 * 1024 * 1024,
                is_unified: false,
                macos_wired_limit_bytes: None,
                ram_speed_mts: Some(6000),
                ram_channels: Some(2),
            },
            storage: ScannedStorage {
                free_disk_bytes: 500 * 1024 * 1024 * 1024,
            },
            gpus: vec![],
        };

        let val = serde_json::to_value(&payload).expect("to_value");
        let mem_obj = val.get("memory").and_then(|v| v.as_object()).unwrap();
        assert!(!mem_obj.contains_key("macos_wired_limit_bytes"));
        assert_eq!(val.get("schema_version").and_then(|v| v.as_u64()), Some(1));
    }
}
