use crate::schema::{normalize_hex4, sanitize_truncated, ScannedGpu};
use nvml_wrapper::Nvml;

pub fn probe_nvidia_nvml() -> Vec<ScannedGpu> {
    let Ok(nvml) = Nvml::init() else {
        return Vec::new();
    };
    let Ok(count) = nvml.device_count() else {
        return Vec::new();
    };

    let cuda_version = nvml.sys_cuda_driver_version().ok().map(|v| {
        let major = v / 1000;
        let minor = (v % 1000) / 10;
        format!("{major}.{minor}")
    });

    let mut out = Vec::with_capacity(count as usize);
    for idx in 0..count {
        let Ok(dev) = nvml.device_by_index(idx) else {
            continue;
        };
        let name = dev
            .name()
            .unwrap_or_else(|_| format!("NVIDIA GPU #{idx}"));
        let vram_bytes = dev.memory_info().map(|m| m.total).unwrap_or(0);
        let pci = dev.pci_info().ok();
        let pci_vendor_id = Some("10de".to_string());
        let pci_device_id = pci.and_then(|p| normalize_hex4((p.pci_device_id >> 16) & 0xffff));

        let compute_capability = dev
            .cuda_compute_capability()
            .ok()
            .map(|cc| format!("{}.{}", cc.major, cc.minor));

        let pcie_gen = dev
            .max_pcie_link_gen()
            .ok()
            .filter(|&g| (1..=7).contains(&g))
            .map(|g| g as u8);
        let pcie_lanes = dev
            .max_pcie_link_width()
            .ok()
            .filter(|&w| (1..=32).contains(&w))
            .map(|w| w as u8);

        out.push(ScannedGpu {
            vendor: "nvidia".to_string(),
            name: sanitize_truncated(&name, 128),
            pci_vendor_id,
            pci_device_id,
            vram_bytes,
            shared_memory_bytes: None,
            backend: "cuda".to_string(),
            backend_version: cuda_version.clone(),
            compute_capability,
            pcie_gen,
            pcie_lanes,
            gpu_cores: None,
            detection_source: "nvml".to_string(),
        });
    }

    out
}
