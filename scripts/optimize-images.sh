#!/usr/bin/env bash
# ALLORA — Website Image Optimizer (Preserves exact proportions & visual quality)
# Optimizes uploaded brand assets (allora-logo.*, allora-banner.*) and src/assets/images/*
# into compressed WebP + progressive fallback formats using ImageMagick.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRAND_DIR="${ROOT_DIR}/assets/images"
SRC_IMG_DIR="${ROOT_DIR}/src/assets/images"

if ! command -v convert >/dev/null 2>&1; then
  echo "ImageMagick 'convert' binary not found." >&2
  exit 1
fi

optimize_file() {
  local src="$1"
  local max_width="$2"
  local webp_out="${3}"

  if [[ ! -f "$src" ]]; then
    return 0
  fi

  local ext="${src##*.}"
  ext="$(echo "$ext" | tr '[:upper:]' '[:lower:]')"

  # Resize only if wider than max_width ('>' shrinks only larger images, preserving exact aspect ratio)
  convert "$src" -strip -auto-orient -resize "${max_width}x>" -quality 85 -define webp:method=6 "$webp_out"

  if [[ "$ext" == "jpg" || "$ext" == "jpeg" ]]; then
    convert "$src" -strip -auto-orient -resize "${max_width}x>" -interlace Plane -sampling-factor 4:2:0 -quality 84 "$src"
  elif [[ "$ext" == "png" ]]; then
    convert "$src" -strip -auto-orient -resize "${max_width}x>" -define png:compression-level=9 "$src"
  fi

  echo "Optimized: $(basename "$src") -> $(basename "$webp_out")"
}

# 1. Official uploaded ALLORA logo (max 512px square/proportional)
for ext in png jpg jpeg webp; do
  if [[ -f "${BRAND_DIR}/allora-logo.${ext}" ]]; then
    optimize_file "${BRAND_DIR}/allora-logo.${ext}" 512 "${BRAND_DIR}/allora-logo.webp"
    break
  fi
done

# 2. Official uploaded ALLORA landscape banner (max 1920px wide, plus 960px tablet/mobile WebP)
for ext in jpg jpeg png webp; do
  if [[ -f "${BRAND_DIR}/allora-banner.${ext}" ]]; then
    optimize_file "${BRAND_DIR}/allora-banner.${ext}" 1920 "${BRAND_DIR}/allora-banner.webp"
    convert "${BRAND_DIR}/allora-banner.${ext}" -strip -auto-orient -resize "960x>" -quality 82 -define webp:method=6 "${BRAND_DIR}/allora-banner-960w.webp"
    break
  fi
done

# 3. Existing service photography
if [[ -d "$SRC_IMG_DIR" ]]; then
  for img in "$SRC_IMG_DIR"/*.jpg "$SRC_IMG_DIR"/*.jpeg "$SRC_IMG_DIR"/*.png; do
    [[ -f "$img" ]] || continue
    base="${img%.*}"
    optimize_file "$img" 1440 "${base}.webp"
  done
fi

echo "All image optimizations completed cleanly."
