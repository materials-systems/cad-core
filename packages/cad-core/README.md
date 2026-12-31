# `@materialssystems/cad-core`

Neutral CAD engine, document model, OCCT bindings, 2D/3D viewports, and a
shell with extension slots. Apache-2.0 (see `LICENSE`).

```sh
npm install @materialssystems/cad-core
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
} from "@materialssystems/cad-core";
import "@materialssystems/cad-core/fonts";
import "@materialssystems/cad-core/styles.css";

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
`@materialssystems/cad-core/domain/types` or
`@materialssystems/cad-core/store/cadStore`.

Headless (no React editor) document APIs, including ASCII DXF import/export
and drawing checks, are at `@materialssystems/cad-core/headless`.

## Feedback / error reports

Host apps can mount a floating Feedback button that captures a screenshot
of the editor (WebGL canvas composited with DOM UI) and calls a
**host-supplied** `submit(report)`. This package does not send network
requests and does not ship an endpoint.

```ts
import {
  createFeedback,
  installCrashHandler,
  type FeedbackReport,
} from "@materialssystems/cad-core";

const feedback = createFeedback({
  container: document.body,
  captureTarget: document.getElementById("root") ?? undefined,
  submit: async (report: FeedbackReport) => {
    await yourBackend(report);
  },
});
const stop = installCrashHandler(feedback);
```

`createFeedback` returns `{ open(prefill?), destroy() }`. `report.category`
is `'broken' | 'missing' | 'confusing' | 'crash' | 'idea'`. Labels default
to English and are overridable. `installCrashHandler` opens the sheet at
most once per 30s with category `crash` and never loops if the sheet itself
errors.

## Material assignment

3D bodies and closed 2D outlines (circle, rectangle, ellipse, pill, closed
polyline / polygon) can be assigned a material. cad-core ships a built-in
generic catalog (metals, woods, polymers, glass, mineral, elastomer) so the
picker works with no network. Hosts plug in a live library:

```ts
import { setCoreConfig, DEFAULT_CAD_MATERIALS } from "@materialssystems/cad-core";

setCoreConfig({
  materialLibrary: {
    materials: DEFAULT_CAD_MATERIALS, // or your own CadMaterial[]
    searchMaterials: (q) => fetchMaterials(q),
    libraryUrl: "https://example.com/library",
    libraryLabel: "Browse Material Library",
  },
});
```

Alternatively pass `materials={...}` to `CadShell`, or wrap with
`MaterialProvider`. Documents store `materialId` plus a portable
`materialSnapshot` (color, PBR, density). Custom body/stroke color still
overrides the swatch; estimated mass is shown when volume and density are
known. No product branding is hardcoded in cad-core.

## Opening drawings

The editor **Open** action accepts JSON and ASCII DXF. Import maps LINE,
CIRCLE, ARC, LWPOLYLINE, POLYLINE, SPLINE, TEXT, MTEXT, DIMENSION (linear /
aligned), TOLERANCE (GD&T feature control frames and datum tags), and INSERT
(exploded when the block exists). Layers and line styles are kept. Unmapped
entity types are counted in the skip report instead of being dropped silently.

Export writes ASCII DXF with lines, circles, ellipses, arcs, polylines,
splines, text, dimensions, and GD&T (`TOLERANCE` plus geometric fallback).

### DWG

This package does not read DWG and does not link LibreDWG (GPL-3.0, which
is incompatible with this Apache-2.0 project). Convert DWG to ASCII DXF
with an outside converter such as the ODA File Converter, then open the
DXF. Binary DXF is also out of scope unless a sample requires it.

## Drawing checks

`runDrawingChecks(doc)` reports empty title-block fields, entities outside
the sheet, open outlines that look intended to be closed, dimensions whose
shown value does not match measured geometry, invalid dimension tolerances
(inverted bounds or a fit label that is not a hole/shaft class), invalid
GD&T frames (non-positive value, unknown characteristic, undefined datum
letter when datum tags exist), and duplicate or overlapping entities. Each
check says what it looked at and when it could not check.

## Dimension tolerances

Linear dimensions may carry an optional `tolerance` (ISO 129-1 presentation).
Omitted means none, so existing documents load and render unchanged.

| `kind` | Display |
|---|---|
| `none` (default) | Nominal only, e.g. `25.00 mm` |
| `symmetric` | `25 ±0.1` |
| `deviation` | Nominal plus stacked upper/lower deviations, e.g. `25` with `+0.2` over `−0.1` |
| `limits` | Max/min sizes stacked, e.g. `25.2` over `24.9` |
| `fit` | User-entered hole/shaft class (`H7`, `g6`, `H7/g6`), optionally with user-entered numeric deviations in brackets |

Fit codes are labels only. This package does **not** ship ISO 286
fundamental-deviation or IT-grade tables: those numbers are copyrighted
in the standard and must come from a source the distributor is allowed to
use. Hosts that hold a license can implement the exported
`ToleranceTableProvider` interface (`lookup({ designation, nominalMm })`)
later; cad-core has no built-in implementation.

DXF export writes the tolerance into the DIMENSION text override (`%%p` for
±, `\Supper^lower;` for stacked figures). On import, a recognisable ± /
stacked / fit override is mapped back to `tolerance`; other overrides stay
as `shownText`.

## GD&T feature control frames

Optional `gdtFrame` and `datumTag` entities (ISO 1101 / ASME Y14.5 style).
Omitted from existing documents, so those load and render unchanged.

A feature control frame stores the geometric characteristic, a tolerance
value, optional diameter `Ø` and MMC/LMC modifiers, and up to three datum
references. Datum tags store a letter (e.g. `[A]`) with a triangle at the
attachment point. Canvas, SVG, and PDF (via SVG) draw compartmentalized
frames. DXF uses a `TOLERANCE` entity for round-trip plus geometric
`LINE`/`TEXT` on layer `GDT-FALLBACK` (skipped on import).

ISO/ASME figure plates are not copied; symbols are reconstructed from
public descriptions of the characteristic marks.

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
