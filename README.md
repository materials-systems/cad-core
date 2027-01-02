# CAD Core

A browser-based CAD engine and editor: 2D drafting, history-based 3D solids
(OpenCascade / OCCT via WebAssembly), a Rust 2D kernel compiled to WASM, and
a React shell with extension slots so host apps can add their own features.

Licensed under Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)).
OCCT (via `occt-wasm`) remains LGPL-2.1; see [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).

## Built by materials.systems

cad-core is the open kernel behind materials Builder, and real material data,
CO2 and decision reports are available at
[materials.systems](https://materials.systems?utm_source=cad-core&utm_medium=readme).

## Layout

| Path | Contents |
|---|---|
| `packages/cad-core` | The core library: document model, kernel bindings, tools, import/export, 2D/3D viewports, editor shell, plugin API |
| `apps/demo` | Minimal standalone app that uses only `cad-core` (local files, self-hosted fonts, no server) |
| `crates/cad-kernel` | Rust 2D kernel (boolean / offset), compiled to WASM; the built output is committed in `packages/cad-core/src/kernel/pkg` |
| `crates/cad-geom-curves` | Shared curve layer (lines, arcs, circles, ellipses, NURBS, frames, tessellation) |
| `crates/cad-kernel-3d` | Rust 3D B-rep kernel (Phase 7b / API 8: advanced blends, freeform offsets, wrap/unwrap; plus heal, assemblies, NURBS, loft/sweep/pipe, fillets, booleans, analytic B-Rep, STEP); WASM output in `packages/cad-core/src/kernel3d/pkg`. The editor uses OCCT as the default 3D backend; opt in to **Rust 3D (experimental)** in the status bar to route supported features through this kernel (auto-fallback to OCCT). |
| `scripts/` | Boundary check that keeps the core free of host-specific branding and services |

Install `@materialssystems/cad-core` from npm (ESM + `.d.ts` in `dist`).
Host apps should use Vite or another bundler that supports `new URL(...,
import.meta.url)`, Web Workers, WASM, and `?url` imports (`occt-wasm`).

## Run the demo

Requirements: Node.js 22+, pnpm 9 (`corepack enable` picks up the pinned version).

```sh
pnpm install
pnpm dev            # build cad-core, then demo on http://localhost:5174
pnpm build          # library dist + demo (apps/demo/dist)
```

## Develop

```sh
pnpm typecheck      # includes a cad-core dist build so the demo typechecks against it
pnpm lint
pnpm test
pnpm test:diff-fuzz # Rust 3D vs OCCT seeded scoreboard (docs/rust-3d-parity-scoreboard.md)
pnpm check:boundary
pnpm build:wasm     # optional: rebuild the 2D Rust kernel (needs Rust + wasm-pack)
pnpm build:wasm3d   # optional: rebuild the 3D Rust kernel WASM (needs Rust + wasm-pack)
```

## Plugin API

Host apps import the shell, register one or more extensions, and mount it:

```ts
import {
  registerExtension,
  setCoreConfig,
  mountCadApp,
  type CadExtension,
  type StoreSliceFactory,
} from "@materialssystems/cad-core";
import "@materialssystems/cad-core/fonts";
import "@materialssystems/cad-core/styles.css";

setCoreConfig({ appTitle: "My CAD", titleBlockCompany: "My Company" });

const host: CadExtension = {
  id: "host",
  Header: HostHeader,            // replaces the neutral header
  Landing: HostLanding,          // replaces the neutral start screen
  toolbar: [{ id: "extra", placement: "actions", render: () => <ExtraButton /> }],
  featurePanelTabs: [{ id: "parts", labelKey: "parts", render: () => <PartsPanel /> }],
  storeSlice: ((set, get) => ({ /* extra zustand fields */ })) satisfies StoreSliceFactory,
  persist: { normalize: (doc) => doc },
};

registerExtension(host);
mountCadApp();
```

Extension points (`CadExtension`):

- `Header`, `Landing`, `routes` — app chrome, start screen and extra routes
- `toolbar` — buttons at `afterTools`, `actions` or `modeSwitch`
- `featurePanelTabs` — extra tabs in the feature panel
- `RightRail`, `StatusBarExtra`, `ViewportChrome` — right rail, status bar and 3D viewport chrome
- `ShellEffects`, `ShellExtras` — background effects and floating panels
- `viewport3d` — 3D overlay and picking hooks
- `persist.normalize` / `persist.pruneRefs` — document load/save normalisers
- `onDocumentMutate`, `onEnter3d` — lifecycle hooks
- `storeSlice` — extra zustand fields merged into the core store at creation

Call `setCoreConfig()` **before** the store is created, and register
`storeSlice` extensions before the store module is imported. Configurable
defaults: title-block company, locale cookie domain, locale and theme
storage keys, app title, and the new/open actions on the start screen.

Unknown fields in saved documents are preserved on load and save, so host
apps can keep their own data in documents.

Engine modules are also available as subpath imports, for example
`@materialssystems/cad-core/domain/types` or
`@materialssystems/cad-core/store/cadStore`.

## Feedback reports

`createFeedback` is a backend-agnostic widget: cad-core ships **no**
network code and **no** endpoint. The host supplies `submit(report)`.

```ts
import {
  createFeedback,
  installCrashHandler,
  type FeedbackReport,
} from "@materialssystems/cad-core";

const feedback = createFeedback({
  container: document.body,
  captureTarget: document.getElementById("root") ?? document.body,
  submit: async (report: FeedbackReport) => {
    // Host: POST multipart, write a file, … — cad-core does not.
    await sendToYourInbox(report);
  },
  // locale: "en",
  // labels: { button: "Report a problem" },
});

installCrashHandler(feedback); // window error + unhandledrejection → crash sheet
```

`report` is `{ category, comment, screenshot, includeScreenshot, context, error? }`.
Categories: `broken` | `missing` | `confusing` | `crash` | `idea`. The
screenshot is a PNG `Blob` (WebGL canvas + DOM, max 1600px wide), captured
**before** the sheet opens; the user can untick it. The demo logs the report
and, if a Vite env URL is set (`VITE_` + `FEEDBACK_URL`), POSTs multipart.

## Third-party software

OCCT (via `occt-wasm`) is LGPL-2.1; the WASM is loaded as a separate file.
IBM Plex fonts are SIL OFL-1.1. See [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).

## Contributing

Pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Contact

A written offer to provide OCCT corresponding source on a physical
medium (LGPL-2.1) is available from the copyright holders of this
project for three years after each distribution. Email
hello@materials.systems to request it.
