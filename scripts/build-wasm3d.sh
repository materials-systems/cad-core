#!/usr/bin/env bash
# Build cad-geom-curves for wasm32 and wasm-pack cad-kernel-3d into
# packages/cad-core/src/kernel3d/pkg. Does not touch the 2D kernel pkg.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

out="$root/packages/cad-core/src/kernel3d/pkg"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Preserve docs wasm-pack overwrites.
for f in README.md THIRD_PARTY_NOTICES NOTICE LICENSE; do
  if [ -f "$out/$f" ]; then
    cp "$out/$f" "$tmp/$f"
  fi
done

cargo build -p cad-geom-curves --target wasm32-unknown-unknown --release
wasm-pack build crates/cad-kernel-3d --target web --out-dir "$out" --release --no-pack

# wasm-pack writes a gitignore of "*" and a generic README/package.json.
cat > "$out/.gitignore" << 'EOF'
# Keep generated WASM in git for static hosting (no Rust on build).
# Local rebuild: pnpm build:wasm3d
!*
EOF

cat > "$out/package.json" << 'EOF'
{
  "name": "cad-kernel-3d",
  "private": true,
  "type": "module",
  "description": "3D CAD kernel (Phase 7b / API 8) compiled to WASM — not published",
  "version": "0.1.0",
  "license": "Apache-2.0",
  "files": [
    "cad_kernel_3d_bg.wasm",
    "cad_kernel_3d.js",
    "cad_kernel_3d.d.ts",
    "README.md",
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY_NOTICES"
  ],
  "exports": {
    ".": {
      "types": "./cad_kernel_3d.d.ts",
      "import": "./cad_kernel_3d.js"
    }
  },
  "main": "cad_kernel_3d.js",
  "types": "cad_kernel_3d.d.ts",
  "sideEffects": [
    "./snippets/*"
  ]
}
EOF

for f in README.md THIRD_PARTY_NOTICES NOTICE LICENSE; do
  if [ -f "$tmp/$f" ]; then
    cp "$tmp/$f" "$out/$f"
  fi
done
