# `@materials-systems/cad-core`

Neutral CAD engine, document model, OCCT bindings, 2D/3D viewports, and a
shell with extension slots. Apache-2.0 (see `LICENSE`).

```sh
npm install @materials-systems/cad-core
```

The package ships compiled ESM and `.d.ts` under `dist/`. Host apps should
use Vite or another bundler that supports `new URL(..., import.meta.url)`,
Web Workers, WASM, and `?url` imports (`occt-wasm`).

## Plugin API

```ts
import {
  registerExtension,
  CadRoot,
  applyStoredTheme,
  useCadStore,
  type CadExtension,
  type CadCoreState,
  type StoreSliceFactory,
} from "@materials-systems/cad-core";
import "@materials-systems/cad-core/fonts";
import "@materials-systems/cad-core/styles.css";

registerExtension({
  id: "host",
  Header: HostHeader,
  Landing: HostLaunch,
  storeSlice: ((set, get) => {
    /* extra zustand fields */
    return {};
  }) satisfies StoreSliceFactory,
});

applyStoredTheme();
// render <CadRoot />
```

Core defaults: empty title-block company, theme key `cad-theme`, locale
storage key `cad-locale`, generic `CAD` chrome. Hosts override with
`setCoreConfig()` **before** the store is created, and register
`storeSlice` extensions before importing `useCadStore`.

Slots: header, routes/landing, toolbar, feature-panel tabs, right rail,
status bar, viewport 3D chrome, shell extras/effects, document
`persist.normalize` / `persist.pruneRefs`, document lifecycle,
`onEnter3d`, `storeSlice`, `viewport3d` overlays.

Engine modules are also available as subpath imports, for example
`@materials-systems/cad-core/domain/types` or
`@materials-systems/cad-core/store/cadStore`.

## Demo

`apps/demo` in this monorepo is a standalone Vite app that imports only
this package (local files, self-hosted fonts, no cloud).

## Notices

OCCT (via `occt-wasm`) is LGPL-2.1. IBM Plex is SIL OFL-1.1. The
committed 2D kernel WASM bundles i_overlay (MIT) and wasm-bindgen / serde
(MIT OR Apache-2.0). See `THIRD_PARTY_NOTICES` and `src/core/fonts/NOTICE.md`.

## Contact

A written offer to provide OCCT corresponding source on a physical
medium (LGPL-2.1) is available from the copyright holders of this
package for three years after each distribution. Email
hello@materials.systems to request it.
