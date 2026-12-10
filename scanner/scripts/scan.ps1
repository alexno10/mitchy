param(
  [switch]$DryRun,
  [switch]$NoOpen,
  [switch]$Confirm,
  [string]$Endpoint = "https://mitchy.qoderman.workers.dev/api/v1/scan"
)

$ErrorActionPreference = "Stop"

$cpuInfo = Get-CimInstance Win32_Processor | Select-Object -First 1
$compSys = Get-CimInstance Win32_ComputerSystem
$osInfo = Get-CimInstance Win32_OperatingSystem

$driveId = if ($env:SystemDrive) { $env:SystemDrive } else { "C:" }
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$driveId'" | Select-Object -First 1

$totalRam = [int64]($compSys.TotalPhysicalMemory)
if ($totalRam -lt 268435456) { $totalRam = 268435456 }
$availRam = [int64]($osInfo.FreePhysicalMemory) * 1024
if ($availRam -gt $totalRam) { $availRam = $totalRam }
$freeDisk = if ($disk -and $disk.FreeSpace) { [int64]$disk.FreeSpace } else { 0 }

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "aarch64" } else { "x86_64" }
$simd = if ($arch -eq "aarch64") { @("neon") } else { @("sse42", "avx", "avx2") }

$gpuList = New-Object System.Collections.Generic.List[hashtable]
$nvmlVendorDevices = New-Object System.Collections.Generic.HashSet[string]

# 1. Primary NVIDIA probe via nvidia-smi
$nvidiaSmi = Get-Command "nvidia-smi" -ErrorAction SilentlyContinue
if ($nvidiaSmi) {
  try {
    $lines = & nvidia-smi --query-gpu=name,pci.device_id,memory.total,driver_version,compute_cap,pcie.link.gen.max,pcie.link.width.max --format=csv,noheader,nounits 2>$null
    foreach ($line in $lines) {
      if ([string]::IsNullOrWhiteSpace($line)) { continue }
      $parts = $line -split "," | ForEach-Object { $_.Trim() }
      if ($parts.Count -lt 3) { continue }
      $name = $parts[0]
      $pciRaw = ($parts[1] -replace '^0x', '').ToLower()
      $pciDev = if ($pciRaw.Length -eq 8) { $pciRaw.Substring(0, 4) } else { $null }
      $vramMb = 0L
      [void][int64]::TryParse($parts[2], [ref]$vramMb)

      $entry = @{
        vendor = "nvidia"
        name = if ($name.Length -gt 128) { $name.Substring(0, 128) } else { $name }
        pci_vendor_id = "10de"
        vram_bytes = $vramMb * 1048576L
        backend = "cuda"
        detection_source = "cli"
      }
      if ($pciDev -and $pciDev -match '^[0-9a-f]{4}$') {
        $entry["pci_device_id"] = $pciDev
        [void]$nvmlVendorDevices.Add("10de:$pciDev")
      }
      if ($parts.Count -ge 4 -and $parts[3] -and $parts[3] -notmatch 'N/A') {
        $entry["backend_version"] = $parts[3].Substring(0, [Math]::Min(32, $parts[3].Length))
      }
      if ($parts.Count -ge 5 -and $parts[4] -and $parts[4] -notmatch 'N/A') {
        $entry["compute_capability"] = $parts[4].Substring(0, [Math]::Min(16, $parts[4].Length))
      }
      $pcieGen = 0
      if ($parts.Count -ge 6 -and [int]::TryParse($parts[5], [ref]$pcieGen) -and $pcieGen -ge 1 -and $pcieGen -le 7) {
        $entry["pcie_gen"] = $pcieGen
      }
      $pcieWidth = 0
      if ($parts.Count -ge 7 -and [int]::TryParse($parts[6], [ref]$pcieWidth) -and $pcieWidth -ge 1 -and $pcieWidth -le 32) {
        $entry["pcie_lanes"] = $pcieWidth
      }
      $gpuList.Add($entry)
    }
  } catch {
    # Fallback cleanly to Registry/64-bit probe
  }
}

# 2. 64-bit Windows Display Driver Registry probe (avoids WMI 32-bit AdapterRAM 4 GiB truncation)
$regPath = "HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
if (Test-Path $regPath) {
  Get-ChildItem $regPath -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\d{4}$' } | ForEach-Object {
    try {
      $props = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
      $desc = $props.DriverDesc
      if (-not $desc) { $desc = $props."HardwareInformation.AdapterString" }
      if (-not $desc) { return }
      if ($desc -match 'Microsoft Basic|Remote|Indirect|Virtual|Parsec') { return }

      $matchId = [string]$props.MatchingDeviceId
      $ven = $null
      $dev = $null
      if ($matchId -match 'VEN_([0-9A-Fa-f]{4})&DEV_([0-9A-Fa-f]{4})') {
        $ven = $Matches[1].ToLower()
        $dev = $Matches[2].ToLower()
      }
      if ($ven -eq "1414" -and $dev -eq "008c") { return }
      if ($ven -eq "10de" -and ($nvmlVendorDevices.Count -gt 0)) { return }

      $rawMem = $props."HardwareInformation.qwMemorySize"
      $vramBytes = 0L
      if ($rawMem -is [byte[]] -and $rawMem.Length -ge 8) {
        $vramBytes = [int64][BitConverter]::ToUInt64($rawMem, 0)
      } elseif ($null -ne $rawMem) {
        $vramBytes = [int64]$rawMem
      }

      $vendor = switch ($ven) {
        "10de" { "nvidia" }
        "1002" { "amd" }
        "1022" { "amd" }
        "8086" { "intel" }
        default { "unknown" }
      }
      $backend = switch ($vendor) {
        "nvidia" { "cuda" }
        "amd" { "vulkan" }
        "intel" { "sycl" }
        default { "vulkan" }
      }

      $entry = @{
        vendor = $vendor
        name = if ($desc.Length -gt 128) { $desc.Substring(0, 128) } else { [string]$desc }
        vram_bytes = [Math]::Max(0L, $vramBytes)
        backend = $backend
        detection_source = "cli"
      }
      if ($ven) { $entry["pci_vendor_id"] = $ven }
      if ($dev) { $entry["pci_device_id"] = $dev }
      $gpuList.Add($entry)
    } catch {
      # Skip unreadable adapter registry subkey
    }
  }
}

$physCores = if ($cpuInfo.NumberOfCores) { [int]$cpuInfo.NumberOfCores } else { 1 }
$logThreads = if ($cpuInfo.NumberOfLogicalProcessors) { [int]$cpuInfo.NumberOfLogicalProcessors } else { $physCores }
$cpuName = if ($cpuInfo.Name) { ([string]$cpuInfo.Name).Trim() } else { "Windows CPU" }
if ($cpuName.Length -gt 128) { $cpuName = $cpuName.Substring(0, 128) }

$payloadObj = [ordered]@{
  schema_version = 1
  scanner_version = "0.1.0"
  os = "windows"
  arch = $arch
  cpu = [ordered]@{
    brand = $cpuName
    physical_cores = [Math]::Max(1, $physCores)
    logical_threads = [Math]::Max(1, $logThreads)
    simd = [string[]]$simd
  }
  memory = [ordered]@{
    total_ram_bytes = $totalRam
    available_ram_bytes = $availRam
    is_unified = $false
  }
  storage = [ordered]@{
    free_disk_bytes = $freeDisk
  }
  gpus = @($gpuList.ToArray() | Select-Object -First 16)
}

$jsonBody = $payloadObj | ConvertTo-Json -Depth 6

if ($DryRun) {
  Write-Output $jsonBody
  exit 0
}

if ($Confirm) {
  Write-Host "Payload preview:`n$jsonBody"
  $ans = Read-Host "Upload anonymous hardware specs to $Endpoint? [Y/n]"
  if ($ans -match '^[nN]') {
    Write-Host "Aborted."
    exit 0
  }
}

$resp = Invoke-RestMethod -Method Post -Uri $Endpoint -ContentType "application/json" -Body $jsonBody
Write-Output $resp.redirect_url
if (-not $NoOpen -and $resp.redirect_url) {
  Start-Process $resp.redirect_url
}
