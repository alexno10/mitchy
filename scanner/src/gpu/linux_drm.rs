use crate::schema::{sanitize_truncated, vendor_from_pci_id, ScannedGpu};

#[allow(dead_code)]
pub fn parse_hex_prefixed_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_start_matches("0x").trim_start_matches("0X");
    let parsed = u32::from_str_radix(trimmed, 16).ok()?;
    if parsed == 0 {
        return None;
    }
    Some(format!("{:04x}", parsed & 0xffff))
}

#[allow(dead_code)]
pub fn parse_link_speed_pcie_gen(raw: &str) -> Option<u8> {
    let num_str = raw.split_whitespace().next()?;
    let gts: f64 = num_str.parse().ok()?;
    if gts >= 60.0 {
        Some(6)
    } else if gts >= 30.0 {
        Some(5)
    } else if gts >= 15.0 {
        Some(4)
    } else if gts >= 7.5 {
        Some(3)
    } else if gts >= 4.5 {
        Some(2)
    } else if gts > 0.0 {
        Some(1)
    } else {
        None
    }
}

#[allow(dead_code)]
pub fn build_linux_drm_gpu(
    vendor_hex_raw: &str,
    device_hex_raw: &str,
    vram_total_bytes: u64,
    link_speed_raw: Option<&str>,
    link_width_raw: Option<&str>,
    has_rocm: bool,
) -> Option<ScannedGpu> {
    let pci_vendor_id = parse_hex_prefixed_id(vendor_hex_raw)?;
    let pci_device_id = parse_hex_prefixed_id(device_hex_raw)?;
    let vendor = vendor_from_pci_id(&pci_vendor_id);

    let backend = match vendor {
        "nvidia" => "cuda",
        "amd" => {
            if has_rocm {
                "rocm"
            } else {
                "vulkan"
            }
        }
        "intel" => "sycl",
        _ => "vulkan",
    };

    let pcie_gen = link_speed_raw.and_then(parse_link_speed_pcie_gen);
    let pcie_lanes = link_width_raw
        .and_then(|s| s.trim().parse::<u8>().ok())
        .filter(|&w| (1..=32).contains(&w));

    let name = format!("{} PCI GPU ({}:{})", vendor.to_ascii_uppercase(), pci_vendor_id, pci_device_id);

    Some(ScannedGpu {
        vendor: vendor.to_string(),
        name: sanitize_truncated(&name, 128),
        pci_vendor_id: Some(pci_vendor_id),
        pci_device_id: Some(pci_device_id),
        vram_bytes: vram_total_bytes,
        shared_memory_bytes: None,
        backend: backend.to_string(),
        backend_version: None,
        compute_capability: None,
        pcie_gen,
        pcie_lanes,
        gpu_cores: None,
        detection_source: "sysfs".to_string(),
    })
}

#[cfg(target_os = "linux")]
pub fn probe_linux_drm() -> Vec<ScannedGpu> {
    use std::fs;
    use std::path::Path;

    let has_rocm = Path::new("/opt/rocm").exists() || Path::new("/dev/kfd").exists();
    let drm_dir = Path::new("/sys/class/drm");
    let Ok(entries) = fs::read_dir(drm_dir) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for entry in entries.flatten() {
        let fname = entry.file_name();
        let fname_str = fname.to_string_lossy();
        if !fname_str.starts_with("card") || fname_str.contains('-') {
            continue;
        }
        let dev_path = entry.path().join("device");
        let Ok(vendor_raw) = fs::read_to_string(dev_path.join("vendor")) else {
            continue;
        };
        let Ok(device_raw) = fs::read_to_string(dev_path.join("device")) else {
            continue;
        };
        let vram_bytes = fs::read_to_string(dev_path.join("mem_info_vram_total"))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0);
        let link_speed = fs::read_to_string(dev_path.join("max_link_speed")).ok();
        let link_width = fs::read_to_string(dev_path.join("max_link_width")).ok();

        if let Some(gpu) = build_linux_drm_gpu(
            &vendor_raw,
            &device_raw,
            vram_bytes,
            link_speed.as_deref(),
            link_width.as_deref(),
            has_rocm,
        ) {
            out.push(gpu);
        }
    }

    out
}
