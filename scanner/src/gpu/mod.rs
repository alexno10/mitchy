use crate::schema::ScannedGpu;
use std::collections::HashMap;

pub mod linux_drm;
pub mod macos_metal;
#[cfg(any(target_os = "windows", target_os = "linux"))]
pub mod nvidia;
#[cfg(target_os = "windows")]
pub mod windows_dxgi;

fn dedupe_key(gpu: &ScannedGpu) -> String {
    if let (Some(v), Some(d)) = (&gpu.pci_vendor_id, &gpu.pci_device_id) {
        return format!("pci:{}:{}", v.to_ascii_lowercase(), d.to_ascii_lowercase());
    }
    format!(
        "name:{}:{}",
        gpu.vendor.to_ascii_lowercase(),
        gpu.name.trim().to_ascii_lowercase()
    )
}

/// Deduplicate primary NVML detections against OS-level fallback detections (DXGI / sysfs)
/// using a multiset key count so multi-GPU identical cards are preserved without double counting.
pub fn dedupe_gpus(primary: Vec<ScannedGpu>, fallback: Vec<ScannedGpu>) -> Vec<ScannedGpu> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    for g in &primary {
        *counts.entry(dedupe_key(g)).or_insert(0) += 1;
    }

    let mut result = primary;
    for g in fallback {
        if g.pci_vendor_id.as_deref() == Some("1414")
            && g.pci_device_id.as_deref() == Some("008c")
        {
            continue;
        }
        let key = dedupe_key(&g);
        if let Some(rem) = counts.get_mut(&key) {
            if *rem > 0 {
                *rem -= 1;
                continue;
            }
        }
        // Also avoid duplicating an NVIDIA card detected via DXGI/sysfs without matching PCI ID
        if g.vendor == "nvidia"
            && counts
                .iter()
                .any(|(k, &rem)| rem > 0 && k.starts_with("pci:10de:"))
            && result
                .iter()
                .any(|p| p.vendor == "nvidia" && p.detection_source == "nvml")
        {
            continue;
        }
        result.push(g);
    }

    result.truncate(16);
    result
}

pub fn probe_all_gpus() -> (Vec<ScannedGpu>, Option<u64>) {
    #[cfg(target_os = "macos")]
    {
        return macos_metal::probe_macos_metal();
    }

    #[cfg(target_os = "windows")]
    {
        let nv = nvidia::probe_nvidia_nvml();
        let dxgi = windows_dxgi::probe_windows_dxgi();
        return (dedupe_gpus(nv, dxgi), None);
    }

    #[cfg(target_os = "linux")]
    {
        let nv = nvidia::probe_nvidia_nvml();
        let drm = linux_drm::probe_linux_drm();
        return (dedupe_gpus(nv, drm), None);
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        (Vec::new(), None)
    }
}
