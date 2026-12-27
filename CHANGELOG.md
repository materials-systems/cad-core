# Changelog

## Unreleased

- Repeatable Rust 3D vs OCCT differential fuzzing and STEP stress suite
  (`pnpm test:diff-fuzz`, seed-reproducible). Scoreboard:
  `docs/rust-3d-parity-scoreboard.md`. OCCT stays the default 3D backend.

## 0.1.0

First npm release.

- Publish `@materialssystems/cad-core` (Apache-2.0) with an ESM + `.d.ts`
  build under `dist/`.
- Publish `@materialssystems/cad-kernel` (Apache-2.0) for the committed
  2D kernel WASM.
- Relicense `crates/cad-kernel` from MIT to Apache-2.0. The project is
  Apache-2.0 except OCCT (LGPL-2.1 via `occt-wasm`).
- LGPL-2.1 written offer for OCCT corresponding source:
  hello@materials.systems.
- Document MIT copyright and licence texts for i_overlay, wasm-bindgen,
  and serde in `THIRD_PARTY_NOTICES` (bundled in the kernel WASM).
