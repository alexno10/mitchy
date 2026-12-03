use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ScannedCpu {
    pub brand: String,
    pub physical_cores: u32,
    pub logical_threads: u32,
    pub simd: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ScannedMemory {
    pub total_ram_bytes: u64,
    pub available_ram_bytes: u64,
    pub is_unified: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub macos_wired_limit_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ram_speed_mts: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ram_channels: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ScannedStorage {
    pub free_disk_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ScannedGpu {
    pub vendor: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pci_vendor_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pci_device_id: Option<String>,
    pub vram_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shared_memory_bytes: Option<u64>,
    pub backend: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backend_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compute_capability: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pcie_gen: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pcie_lanes: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gpu_cores: Option<u32>,
    pub detection_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ScanPayload {
    pub schema_version: u32,
    pub scanner_version: String,
    pub os: String,
    pub arch: String,
    pub cpu: ScannedCpu,
    pub memory: ScannedMemory,
    pub storage: ScannedStorage,
    pub gpus: Vec<ScannedGpu>,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(dead_code)]
pub struct ScanCreateResponse {
    pub token: String,
    pub redirect_url: String,
    pub expires_at: u64,
}

pub fn normalize_hex4(id: u32) -> Option<String> {
    if id == 0 {
        return None;
    }
    Some(format!("{:04x}", id & 0xffff))
}

pub fn vendor_from_pci_id(pci_vendor_hex: &str) -> &'static str {
    match pci_vendor_hex.to_ascii_lowercase().as_str() {
        "10de" => "nvidia",
        "1002" | "1022" => "amd",
        "8086" => "intel",
        "106b" => "apple",
        _ => "unknown",
    }
}

pub fn sanitize_truncated(input: &str, max_len: usize) -> String {
    let trimmed = input.trim();
    let base = if trimmed.is_empty() { "Unknown" } else { trimmed };
    base.chars().take(max_len).collect()
}
