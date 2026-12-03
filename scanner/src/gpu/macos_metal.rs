/// Parse `gpu-core-count = 40` from `ioreg -rc AGXAccelerator` output.
#[allow(dead_code)]
pub fn parse_ioreg_gpu_cores(output: &str) -> Option<u32> {
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.contains("gpu-core-count") {
            let digits: String = trimmed
                .split('=')
                .nth(1)?
                .chars()
                .filter(|c| c.is_ascii_digit())
                .collect();
            if let Ok(val) = digits.parse::<u32>() {
                if (1..=1024).contains(&val) {
                    return Some(val);
                }
            }
        }
    }
    None
}

/// Parse `sysctl -n iogpu.wired_limit_mb` value into bytes.
#[allow(dead_code)]
pub fn parse_sysctl_wired_limit_mb(output: &str) -> Option<u64> {
    let mb = output.trim().parse::<u64>().ok()?;
    if mb == 0 {
        return None;
    }
    Some(mb.saturating_mul(1024 * 1024))
}

#[cfg(target_os = "macos")]
pub fn probe_macos_metal() -> (Vec<crate::schema::ScannedGpu>, Option<u64>) {
    use crate::schema::{sanitize_truncated, ScannedGpu};
    use objc2_metal::{MTLCopyAllDevices, MTLDevice};
    use std::process::Command;

    let wired_limit_bytes = Command::new("sysctl")
        .args(["-n", "iogpu.wired_limit_mb"])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| parse_sysctl_wired_limit_mb(&s));

    let gpu_cores = Command::new("ioreg")
        .args(["-rc", "AGXAccelerator"])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| parse_ioreg_gpu_cores(&s));

    let devices = unsafe { MTLCopyAllDevices() };
    let mut out = Vec::new();
    for dev in devices.iter() {
        let name = dev.name().to_string();
        let recommended = unsafe { dev.recommendedMaxWorkingSetSize() };
        let is_apple = name.to_ascii_lowercase().contains("apple");

        out.push(ScannedGpu {
            vendor: if is_apple {
                "apple".to_string()
            } else {
                "unknown".to_string()
            },
            name: sanitize_truncated(&name, 128),
            pci_vendor_id: if is_apple {
                Some("106b".to_string())
            } else {
                None
            },
            pci_device_id: None,
            vram_bytes: recommended,
            shared_memory_bytes: None,
            backend: "metal".to_string(),
            backend_version: Some("Metal 3".to_string()),
            compute_capability: None,
            pcie_gen: None,
            pcie_lanes: None,
            gpu_cores,
            detection_source: "metal".to_string(),
        });
    }

    (out, wired_limit_bytes)
}
