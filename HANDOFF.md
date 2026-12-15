# HANDOFF

## Goal

Make cad-core installable from npm as **0.1.0** (`@materialssystems/*`),
set the LGPL written-offer contact to hello@materials.systems, and
relicense our 2D kernel crate/WASM package from MIT to Apache-2.0 without
changing runtime behaviour.

## Done so far

- Consumer packages: `@materialssystems/cad-core@0.1.0` (Apache-2.0) and
  `@materialssystems/cad-kernel@0.1.0` (Apache-2.0). Demo/workspace stay
  private.
- Library build (`tsc` + asset copy) emits ESM JS + `.d.ts` into `dist/`.
  `exports` / `main` / `types` / `files` point at the published layout
  (dist, README, LICENSE, NOTICE, THIRD_PARTY_NOTICES, committed WASM).
- Demo depends on `@materialssystems/cad-core` and typechecks/builds
  against the built package.
- LGPL contact is hello@materials.systems in README / NOTICE /
  THIRD_PARTY_NOTICES. Boundary check still forbids host branding in UI
  source; it allows the public npm scope, contact email, and GitHub URL.
- `crates/cad-kernel` `license = "Apache-2.0"`. NOTICE/README treat the
  whole project as Apache-2.0 except OCCT (LGPL-2.1).
- i_overlay, wasm-bindgen, and serde MIT copyright + licence texts added
  to THIRD_PARTY_NOTICES and shipped with the kernel package.
- `PUBLISHING.md`, `CHANGELOG.md` (0.1.0), and a manual
  `workflow_dispatch` publish workflow (secret `NPM_TOKEN`).
- npm org **`materialssystems`** exists. `@materialssystems/cad-kernel@0.1.0`
  is published. `@materialssystems/cad-core@0.1.0` was submitted with npm
  **staged publishing** and is waiting on maintainer 2FA approval on
  npmjs.com.

## Files that matter

- `packages/cad-core/package.json`, `tsconfig.build.json`,
  `scripts/copy-dist-assets.mjs`
- `packages/cad-core/src/kernel/pkg/package.json` (WASM npm package)
- `crates/cad-kernel/Cargo.toml`
- `NOTICE`, `THIRD_PARTY_NOTICES`, `README.md` (root and package copies)
- `apps/demo/package.json`, `apps/demo/src/main.tsx`
- `scripts/check-core-boundary.mjs`
- `PUBLISHING.md`, `.github/workflows/publish.yml`

## Next 2 steps

1. Maintainer: if a cad-core 0.1.0 stage was submitted from an older
   tree, reject it and `npm stage publish` again from this tree (Share
   fallback + `statusMessage` belong in 0.1.0). Then approve with 2FA
   on npmjs.com. Confirm with
   `npm view @materialssystems/cad-core dist-tags`.
2. Smoke-test a host app: `npm install @materialssystems/cad-core` and
   mount the shell with Vite (`fonts`, `styles.css`, `mountCadApp`).

## Open questions

- Should `@materialssystems/cad-kernel` stay a separately published
  package, or exist only as files inside cad-core after the first
  release?
- Hosts without Vite need another way to resolve `occt-wasm` `?url`
  imports and the kernel worker (`new URL(..., import.meta.url)`).
