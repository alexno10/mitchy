use crate::schema::{normalize_hex4, sanitize_truncated, vendor_from_pci_id, ScannedGpu};
use windows::core::Interface;
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIAdapter4, IDXGIFactory6, DXGI_ADAPTER_FLAG3_SOFTWARE,
    DXGI_ERROR_NOT_FOUND,
};

pub fn probe_windows_dxgi() -> Vec<ScannedGpu> {
    let factory: IDXGIFactory6 = match unsafe { CreateDXGIFactory1() } {
        Ok(f) => f,
        Err(_) => return Vec::new(),
    };

    let mut out = Vec::new();
    let mut index: u32 = 0;

    loop {
        let adapter1 = match unsafe { factory.EnumAdapters1(index) } {
            Ok(a) => a,
            Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
            Err(_) => {
                index += 1;
                continue;
            }
        };
        index += 1;

        let Ok(adapter4) = adapter1.cast::<IDXGIAdapter4>() else {
            continue;
        };

        let Ok(desc) = (unsafe { adapter4.GetDesc3() }) else {
            continue;
        };

        if (desc.Flags.0 & DXGI_ADAPTER_FLAG3_SOFTWARE.0) != 0 {
            continue;
        }
        // Filter Microsoft Basic Render Driver (1414:008c)
        if desc.VendorId == 0x1414 && desc.DeviceId == 0x008c {
            continue;
        }

        let end = desc
            .Description
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(desc.Description.len());
        let name = String::from_utf16_lossy(&desc.Description[..end]);

        let pci_vendor_id = normalize_hex4(desc.VendorId);
        let pci_device_id = normalize_hex4(desc.DeviceId);
        let vendor = pci_vendor_id
            .as_deref()
            .map(vendor_from_pci_id)
            .unwrap_or("unknown");

        let backend = match vendor {
            "nvidia" => "cuda",
            "amd" => "vulkan",
            "intel" => "sycl",
            _ => "vulkan",
        };

        out.push(ScannedGpu {
            vendor: vendor.to_string(),
            name: sanitize_truncated(&name, 128),
            pci_vendor_id,
            pci_device_id,
            vram_bytes: desc.DedicatedVideoMemory as u64,
            shared_memory_bytes: Some(desc.SharedSystemMemory as u64),
            backend: backend.to_string(),
            backend_version: None,
            compute_capability: None,
            pcie_gen: None,
            pcie_lanes: None,
            gpu_cores: None,
            detection_source: "dxgi".to_string(),
        });
    }

    out
}
