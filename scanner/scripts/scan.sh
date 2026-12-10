#!/usr/bin/env sh
set -eu

ENDPOINT="https://mitchy.qoderman.workers.dev/api/v1/scan"
DRY_RUN=0
NO_OPEN=0
CONFIRM=0

for arg in "$@"; do
  case "$arg" in
    --dry-run|--json) DRY_RUN=1 ;;
    --no-open) NO_OPEN=1 ;;
    --confirm) CONFIRM=1 ;;
    --endpoint=*) ENDPOINT="${arg#*=}" ;;
    *) ;;
  esac
done

json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr -d '\r\n\t'
}

UNAME_S="$(uname -s 2>/dev/null || echo Linux)"
UNAME_M="$(uname -m 2>/dev/null || echo x86_64)"

if [ "$UNAME_S" = "Darwin" ]; then
  OS_NAME="macos"
else
  OS_NAME="linux"
fi

case "$UNAME_M" in
  arm64|aarch64) ARCH_NAME="aarch64" ;;
  *) ARCH_NAME="x86_64" ;;
esac

CPU_BRAND="Unknown CPU"
PHYS_CORES=1
LOG_THREADS=1
SIMD_JSON='["sse42"]'
TOTAL_RAM_BYTES=17179869184
AVAIL_RAM_BYTES=8589934592
IS_UNIFIED="false"
WIRED_LIMIT_FIELD=""
FREE_DISK_BYTES=0
GPUS_JSON=""

append_gpu() {
  if [ -z "$GPUS_JSON" ]; then
    GPUS_JSON="$1"
  else
    GPUS_JSON="$GPUS_JSON,$1"
  fi
}

if [ "$OS_NAME" = "macos" ]; then
  CPU_BRAND="$(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo 'Apple Silicon')"
  PHYS_CORES="$(sysctl -n hw.physicalcpu 2>/dev/null || echo 4)"
  LOG_THREADS="$(sysctl -n hw.logicalcpu 2>/dev/null || echo "$PHYS_CORES")"
  TOTAL_RAM_BYTES="$(sysctl -n hw.memsize 2>/dev/null || echo 17179869184)"
  AVAIL_RAM_BYTES=$((TOTAL_RAM_BYTES * 75 / 100))

  if [ "$ARCH_NAME" = "aarch64" ]; then
    SIMD_JSON='["neon","dotprod","i8mm"]'
    IS_UNIFIED="true"
  else
    SIMD_JSON='["sse42","avx","avx2"]'
  fi

  WIRED_MB="$(sysctl -n iogpu.wired_limit_mb 2>/dev/null || echo 0)"
  if [ "${WIRED_MB:-0}" -gt 0 ] 2>/dev/null; then
    WIRED_BYTES=$((WIRED_MB * 1048576))
    WIRED_LIMIT_FIELD=",\"macos_wired_limit_bytes\":$WIRED_BYTES"
  fi

  GPU_CORES="$(ioreg -rc AGXAccelerator 2>/dev/null | sed -n 's/.*"gpu-core-count" = \([0-9]*\).*/\1/p' | head -n 1)"
  CORES_FIELD=""
  if [ -n "$GPU_CORES" ] && [ "$GPU_CORES" -ge 1 ] 2>/dev/null && [ "$GPU_CORES" -le 1024 ] 2>/dev/null; then
    CORES_FIELD=",\"gpu_cores\":$GPU_CORES"
  fi

  ESC_BRAND="$(json_escape "$CPU_BRAND")"
  append_gpu "{\"vendor\":\"apple\",\"name\":\"$ESC_BRAND\",\"pci_vendor_id\":\"106b\",\"vram_bytes\":$AVAIL_RAM_BYTES,\"backend\":\"metal\",\"backend_version\":\"Metal 3\"$CORES_FIELD,\"detection_source\":\"cli\"}"
else
  if [ -r /proc/cpuinfo ]; then
    CPU_BRAND="$(awk -F: '/model name/{gsub(/^ +/,"",$2); print $2; exit}' /proc/cpuinfo)"
    [ -n "$CPU_BRAND" ] || CPU_BRAND="Linux CPU"
    FLAGS="$(awk -F: '/flags|Features/{print $2; exit}' /proc/cpuinfo)"
    if [ "$ARCH_NAME" = "aarch64" ]; then
      SIMD_JSON='["neon"]'
    else
      case " $FLAGS " in
        *" avx512f "*) SIMD_JSON='["sse42","avx","avx2","avx512"]' ;;
        *" avx2 "*) SIMD_JSON='["sse42","avx","avx2"]' ;;
        *" avx "*) SIMD_JSON='["sse42","avx"]' ;;
      esac
    fi
  fi
  LOG_THREADS="$(nproc 2>/dev/null || echo 4)"
  PHYS_CORES="$LOG_THREADS"

  if [ -r /proc/meminfo ]; then
    TOTAL_KB="$(awk '/^MemTotal:/{print $2}' /proc/meminfo)"
    AVAIL_KB="$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)"
    TOTAL_RAM_BYTES=$((TOTAL_KB * 1024))
    AVAIL_RAM_BYTES=$((${AVAIL_KB:-$TOTAL_KB} * 1024))
  fi

  HAS_NV=0
  if command -v nvidia-smi >/dev/null 2>&1; then
    while IFS=',' read -r gname gpci gvram gdrv gcap; do
      [ -z "$gname" ] && continue
      HAS_NV=1
      gname="$(echo "$gname" | sed -e 's/^ *//' -e 's/ *$//')"
      gvram="$(echo "$gvram" | sed -e 's/[^0-9]//g')"
      gvram_bytes=$(( ${gvram:-0} * 1048576 ))
      append_gpu "{\"vendor\":\"nvidia\",\"name\":\"$(json_escape "$gname")\",\"pci_vendor_id\":\"10de\",\"vram_bytes\":$gvram_bytes,\"backend\":\"cuda\",\"detection_source\":\"cli\"}"
    done <<EOF
$(nvidia-smi --query-gpu=name,pci.device_id,memory.total,driver_version,compute_cap --format=csv,noheader,nounits 2>/dev/null || true)
EOF
  fi

  HAS_ROCM="vulkan"
  if [ -d /opt/rocm ] || [ -e /dev/kfd ]; then
    HAS_ROCM="rocm"
  fi

  for card in /sys/class/drm/card[0-9]*/device; do
    [ -d "$card" ] || continue
    ven="$(cat "$card/vendor" 2>/dev/null | sed 's/^0x//' | tr 'A-F' 'a-f')"
    dev="$(cat "$card/device" 2>/dev/null | sed 's/^0x//' | tr 'A-F' 'a-f')"
    [ -z "$ven" ] && continue
    [ "$ven" = "10de" ] && [ "$HAS_NV" -eq 1 ] && continue
    vram_b="$(cat "$card/mem_info_vram_total" 2>/dev/null || echo 0)"
    vendor_name="unknown"
    backend_name="vulkan"
    case "$ven" in
      1002|1022) vendor_name="amd"; backend_name="$HAS_ROCM" ;;
      8086) vendor_name="intel"; backend_name="sycl" ;;
      10de) vendor_name="nvidia"; backend_name="cuda" ;;
    esac
    append_gpu "{\"vendor\":\"$vendor_name\",\"name\":\"PCI GPU ($ven:$dev)\",\"pci_vendor_id\":\"$ven\",\"pci_device_id\":\"$dev\",\"vram_bytes\":${vram_b:-0},\"backend\":\"$backend_name\",\"detection_source\":\"cli\"}"
  done
fi

FREE_KB="$(df -Pk / 2>/dev/null | awk 'NR==2 {print $4}')"
FREE_DISK_BYTES=$(( ${FREE_KB:-0} * 1024 ))

ESC_CPU="$(json_escape "$CPU_BRAND")"
PAYLOAD="{\"schema_version\":1,\"scanner_version\":\"0.1.0\",\"os\":\"$OS_NAME\",\"arch\":\"$ARCH_NAME\",\"cpu\":{\"brand\":\"$ESC_CPU\",\"physical_cores\":$PHYS_CORES,\"logical_threads\":$LOG_THREADS,\"simd\":$SIMD_JSON},\"memory\":{\"total_ram_bytes\":$TOTAL_RAM_BYTES,\"available_ram_bytes\":$AVAIL_RAM_BYTES,\"is_unified\":$IS_UNIFIED$WIRED_LIMIT_FIELD},\"storage\":{\"free_disk_bytes\":$FREE_DISK_BYTES},\"gpus\":[$GPUS_JSON]}"

if [ "$DRY_RUN" -eq 1 ]; then
  printf '%s\n' "$PAYLOAD"
  exit 0
fi

if [ "$CONFIRM" -eq 1 ]; then
  printf 'Payload preview:\n%s\nUpload anonymous specs to %s? [Y/n]: ' "$PAYLOAD" "$ENDPOINT" >&2
  read -r ANS || ANS="y"
  case "$ANS" in
    n*|N*) printf 'Aborted.\n' >&2; exit 0 ;;
  esac
fi

RESP="$(curl -fsSL -X POST "$ENDPOINT" -H "Content-Type: application/json" -d "$PAYLOAD")"
URL="$(printf '%s' "$RESP" | sed -n 's/.*"redirect_url"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
printf '%s\n' "$URL"

if [ "$NO_OPEN" -eq 0 ] && [ -n "$URL" ]; then
  if command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
fi
