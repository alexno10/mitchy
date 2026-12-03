use crate::schema::{sanitize_truncated, ScannedCpu, ScannedGpu, ScannedMemory, ScannedStorage};
use sysinfo::{Disks, System};

pub fn current_os() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

pub fn current_arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else {
        "x86_64"
    }
}

pub fn detect_simd_flags() -> Vec<String> {
    let mut flags: Vec<String> = Vec::new();

    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        if std::is_x86_feature_detected!("sse4.2") {
            flags.push("sse42".to_string());
        }
        if std::is_x86_feature_detected!("avx") {
            flags.push("avx".to_string());
        }
        if std::is_x86_feature_detected!("avx2") {
            flags.push("avx2".to_string());
        }
        if std::is_x86_feature_detected!("avx512f") {
            flags.push("avx512".to_string());
        }
    }

    #[cfg(target_arch = "aarch64")]
    {
        if std::arch::is_aarch64_feature_detected!("neon") {
            flags.push("neon".to_string());
        }
        if std::arch::is_aarch64_feature_detected!("dotprod") {
            flags.push("dotprod".to_string());
        }
        if std::arch::is_aarch64_feature_detected!("i8mm") {
            flags.push("i8mm".to_string());
        }
    }

    flags.truncate(8);
    flags
}

pub fn collect_cpu_mem_storage(
    gpus: &[ScannedGpu],
    macos_wired_limit_bytes: Option<u64>,
) -> (ScannedCpu, ScannedMemory, ScannedStorage) {
    let mut sys = System::new_all();
    sys.refresh_cpu_all();
    sys.refresh_memory();

    let brand = sys
        .cpus()
        .first()
        .map(|c| {
            let b = c.brand().trim();
            if b.is_empty() {
                c.name()
            } else {
                b
            }
        })
        .unwrap_or("Unknown CPU");

    let physical_cores = sys
        .physical_core_count()
        .unwrap_or_else(|| sys.cpus().len().max(1)) as u32;
    let logical_threads = (sys.cpus().len().max(1)) as u32;

    let total_ram_bytes = sys.total_memory().max(256 * 1024 * 1024);
    let available_ram_bytes = sys.available_memory().min(total_ram_bytes);

    let is_unified = (cfg!(target_os = "macos") && cfg!(target_arch = "aarch64"))
        || gpus.iter().any(|g| g.vendor == "apple");

    let disks = Disks::new_with_refreshed_list();
    let free_disk_bytes = disks.list().iter().map(|d| d.available_space()).max().unwrap_or(0);

    let cpu = ScannedCpu {
        brand: sanitize_truncated(brand, 128),
        physical_cores: physical_cores.max(1),
        logical_threads: logical_threads.max(physical_cores.max(1)),
        simd: detect_simd_flags(),
    };

    let memory = ScannedMemory {
        total_ram_bytes,
        available_ram_bytes,
        is_unified,
        macos_wired_limit_bytes,
        ram_speed_mts: None,
        ram_channels: None,
    };

    let storage = ScannedStorage { free_disk_bytes };

    (cpu, memory, storage)
}
