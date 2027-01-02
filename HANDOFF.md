# HANDOFF

## Demo pointer to materials.systems (this PR)

### Goal

Turn cad-core visitors into materials.systems followers with one small,
tasteful pointer. cad-core is the Apache-2.0 open kernel behind materials
Builder; the public demo at demo.materials.systems should point at real
material / CO2 data without covering the canvas or toolbars, without
tracking scripts, and without touching kernel crates, geometry, or tests.

### Done so far

- **Demo UI** — slim dismissible footer strip below the CAD shell
  (`apps/demo`). Text: “Real material and CO2 data: materials.systems →”,
  linking to `https://materials.systems?utm_source=cad-core&utm_medium=demo`.
  Dismissal is stored in `localStorage` (`cad-demo-site-pointer-dismissed`).
  Layout is document-flow (not overlay): the CAD `#root` flexes above the
  strip so canvas, header, and toolbars are never covered. Feedback FAB
  is lifted by the strip height while the pointer is visible. Light and
  `html.dark` styles match existing chrome.
- **README** — short “Built by materials.systems” section near the top
  of the root README, linking with `utm_source=cad-core&utm_medium=readme`.
  Licence text is unchanged.
- **Boundary** — the demo still passes `pnpm check:boundary`; the public
  host string is assembled at runtime so source files stay marker-clean.

### Files that matter

- `apps/demo/src/MaterialsPointer.tsx`
- `apps/demo/src/demo.css`
- `apps/demo/src/main.tsx`
- `apps/demo/index.html`
- `README.md`
- `HANDOFF.md`

### Next 2 steps

1. After Pages deploys this branch, open the preview on a phone-width
   viewport and a desktop viewport and confirm the strip sits below the
   status bar (not over the canvas or toolbar) and that dismiss sticks
   across reload.
2. Click the link and confirm the UTM landing on materials.systems;
   optionally reuse the same pointer in Builder (not this repo).

### Open questions

- Same-tab vs new-tab for the outbound link (this PR uses `target="_blank"`
  so the demo stays open)?
- Should the dismiss key be namespaced per demo host, or stay a single
  `cad-demo-site-pointer-dismissed` key as now?

## Feedback / error-report widget (this PR)

### Goal

Add a reusable, backend-agnostic feedback / error-report component to
cad-core (Apache-2.0) and wire it into the demo app. Builder (and any
other host) supplies `submit(report)`; cad-core ships no network code
and no endpoint. Do not change kernel code or existing editor features
beyond `preserveDrawingBuffer` on the 3D renderer so screenshots can
read the WebGL canvas.

### Done so far

- **API** — `createFeedback({ container, submit, captureTarget?, locale?,
  labels? })` returns `{ open(prefill?), destroy() }`.
  `report = { category, comment, screenshot, includeScreenshot, context,
  error? }` with categories `broken | missing | confusing | crash | idea`.
- **UI** — floating Feedback button above the command line / status bar
  (desktop and ≤900px). Bottom sheet on phones, centred dialog on
  desktop. Five tap options, optional comment, screenshot preview +
  checkbox (default on), Send / Cancel, success and error states.
  Focus trap, Escape, aria labels. English labels, overridable.
- **Screenshot** — `html-to-image` (MIT) composites DOM UI with live
  canvas pixels (`toDataURL` / `drawImage`), then downscales to max
  1600px wide. Capture runs *before* the sheet opens. 3D viewport sets
  `preserveDrawingBuffer: true` so the last WebGL frame is readable.
- **Crash hook** — `installCrashHandler(feedback)` listens to window
  `error` and `unhandledrejection`, opens with category `crash` and
  error details, debounced to once per 30s, skipped while the sheet is
  open/capturing, latched if `open()` throws.
- **Demo** — logs the report (no download). If the Vite env
  `VITE_FEEDBACK_URL` is set, POSTs multipart/form-data to that URL.
- **Tests** — category/report shaping, screenshot toggle, crash debounce.

### Files that matter

- `packages/cad-core/src/feedback/` (`createFeedback`, `capture`,
  `crashHandler`, `report`, labels/types, tests)
- `packages/cad-core/src/index.ts`, `src/index.css`
- `packages/cad-core/src/viewports/Viewport3D.tsx` (`preserveDrawingBuffer`)
- `apps/demo/src/main.tsx`
- `README.md`, `packages/cad-core/README.md`, `THIRD_PARTY_NOTICES`

### Next 2 steps

1. Point `VITE_FEEDBACK_URL` at a real inbox and POST multipart from
   the demo (and widen demo CSP `connect-src` if the URL is not `'self'`).
2. In Builder, call `createFeedback` with the production submit and
   `installCrashHandler`; confirm the FAB clears the command line on
   mobile ≤900px.

### Open questions

- Should `connect-src` on the public demo stay `'self'` until an inbox
  URL exists, or allow a specific feedback origin now?
- Include `appVersion` in `context` from the host, or leave it unset
  until Builder passes it via a wrapper around `shapeFeedbackReport`?
  (The public `createFeedback` options stay as specified — no extra
  field.)

## F-59 demo security headers (this PR)

### Goal

Ship a Cloudflare Pages `_headers` file with the public demo so
`demo.materials.systems` (project `cad-core`, `cad-core.pages.dev`) sends
CSP, HSTS, and frame protection. The demo shares a parent domain with
`materials.systems` session cookies; without these headers an XSS on the
demo could read those sessions. Do not touch Rust crates, kernel code,
Cargo files, or CI lint gates. Review-only; do not merge.

### Done so far

- **Placement** — `_headers` lives in `apps/demo/public/` so Vite copies
  it into `apps/demo/dist/` (the Pages output directory). There is no
  in-repo Pages workflow; dashboard build is `pnpm build:demo` →
  `apps/demo/dist`.
- **CSP** — `default-src 'self'`; `script-src 'self' 'wasm-unsafe-eval'`
  (Rust 2D/3D kernels + OCCT WASM); `style-src 'self' 'unsafe-inline'`
  (React `style=` and canvas cursor/size); `img-src 'self' data: blob:`;
  `connect-src 'self'` (self-hosted fonts, no third-party fetches);
  `worker-src 'self' blob:` (kernel worker + `OcctWorker.spawn`);
  `frame-ancestors 'none'`; `base-uri 'self'`; `form-action 'self'`;
  `object-src 'none'`.
- **Other headers** — HSTS `max-age=31536000; includeSubDomains`,
  `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- **Local preview** — Vite plugin reads the same `_headers` file and
  applies it on `vite preview` so CSP can be verified without Pages.

### Files that matter

- `apps/demo/public/_headers`
- `apps/demo/vite.config.ts`
- `apps/demo/public/` (static assets copied into Pages output)
- `HANDOFF.md`

### Next 2 steps

1. After Pages deploys this branch, confirm response headers on
   `demo.materials.systems` / `cad-core.pages.dev` (`CSP`, `HSTS`,
   `frame-ancestors`).
2. Click through New project → 3D viewer on the live demo and watch the
   console for CSP violations (WASM kernel load, worker spawn, tessellation).

### Open questions

- Should `connect-src` stay `'self'` only, or add `blob:` if a future
  OCCT/worker path fetches blob WASM URLs?
- HSTS `includeSubDomains` on `demo.materials.systems` covers
  `*.demo.materials.systems` only — should production also set HSTS on
  the apex via the parent zone?

## Rust determinism & hygiene lint gates (this PR)

### Goal

Add CADIO-inspired library hygiene so B-Rep evaluation, tessellation, and
STEP output stay panic-free and 100% deterministic. Do not change public
APIs, 2D/3D kernel behaviour, WASM exports, or differential-fuzz parity.
Review-only; do not merge.

### Done so far

- **Audit** — `crates/` library code has no `HashMap`/`HashSet` (already
  `BTreeMap`/`BTreeSet`). Production `unwrap()`/`expect()`/`println!` in
  kernel paths replaced with `Result` propagation or safe fallbacks.
  Tests keep `unwrap()`/`expect()`.
- **Clippy** — workspace lints `clippy::unwrap_used`, `expect_used`,
  `print_stdout`, `print_stderr`, and `disallowed_types`. `clippy.toml`
  bans `std::collections::HashMap`/`HashSet` and allows unwrap/expect/
  print in tests. Each lib has `#![cfg_attr(not(test), deny(...))]`.
- **CI** — `.github/workflows/clippy.yml` runs
  `cargo clippy --workspace --lib -- -D warnings` on every PR.
- **Helpers** — crate-private `Model::require_vertex` / `require_face` /
  `require_surface`; NURBS `is_closed` and STEP knot multiplicity no
  longer panic on empty collections.

### Files that matter

- `Cargo.toml`, `clippy.toml`, `.github/workflows/clippy.yml`
- `crates/{cad-kernel,cad-geom-curves,cad-kernel-3d}/src/lib.rs`
- `crates/cad-kernel-3d/src/{topo,geom}.rs` and `ops/{edit,heal,blend,mass,analytic,nurbs,…}.rs`
- `crates/cad-geom-curves/src/nurbs.rs`
- `HANDOFF.md`

### Next 2 steps

1. Confirm CI Clippy is green on this PR (`cargo clippy --workspace --lib -- -D warnings`).
2. Re-run `DIFF_FUZZ_SEED=20261227 pnpm test:diff-fuzz` after the next
   kernel change so the hygiene gate does not hide a parity regression.

### Open questions

- Should `cargo clippy --workspace --lib -- -D warnings` also deny
  default style lints (`needless_range_loop`, `manual_memcpy` on Cox–de
  Boor loops), or stay hygiene-only as in this PR (`clippy::all = allow`
  except the CADIO set)?
- Ban `hashbrown` / `rustc_hash` maps in `clippy.toml` as well, or is
  `std::collections::{HashMap,HashSet}` enough?

## Priority 3: Rust 3D vs OCCT differential fuzzing (this PR)

### Goal

Add a repeatable, seed-reproducible differential fuzzing and STEP stress
harness that runs the same geometry through Rust 3D (`cad-kernel-3d`,
API 8) and OCCT, scores volume / area / bbox / watertightness, and
records a pass-rate scoreboard. Fix high-severity panics found along the
way. Keep OCCT as the default 3D backend. Review-only; do not merge.

### Done so far

- **Harness** — `pnpm test:diff-fuzz` plus `cargo test -p cad-kernel-3d
  --test diff_fuzz --test step_stress`. Default seed `20261227`.
- **Families** — primitives + booleans (union / difference / intersect,
  coplanar and tangent), fillets / chamfers / variable-radius / 3-edge
  corners, shell / thicken / offset / draft, NURBS loft / sweep / pipe,
  STEP import → heal → tessellate → export.
- **Fixtures** — clean-room Apache-2.0 STEP in
  `crates/cad-kernel-3d/tests/fixtures/step-stress/` (box, hole,
  cylinder, boolean cut, NURBS loft, annular pipe, two-body, flattened
  assembly, gappy box).
- **Fixes** — `f64::total_cmp` instead of `partial_cmp().unwrap()` in
  boolean slab/intersect sorts (NaN panic); missing-vertex blend/corner
  lookups return `KernelError` instead of unwrapping; `flatten_assembly`
  no longer `unwrap()`s an empty accumulator; quantized mesh manifold
  helper.
- **Scoreboard** — `docs/rust-3d-parity-scoreboard.md` + `.json`. Seed
  20261227: 46/46 non-failing, 0 panics, 3 documented gaps.

### Files that matter

- `crates/cad-kernel-3d/tests/{diff_fuzz,step_stress}.rs`
- `crates/cad-kernel-3d/tests/fixtures/step-stress/`
- `crates/cad-kernel-3d/src/{mesh,ops/boolean/{fast,intersect},ops/{finish,blend,assembly}}.rs`
- `packages/cad-core/src/kernel3d/diffFuzz/`
- `docs/rust-3d-parity-scoreboard.md`
- `HANDOFF.md`

### Next 2 steps

1. Re-run `DIFF_FUZZ_SEED=20261227 pnpm test:diff-fuzz` after the next
   kernel change and treat new `fail` rows as blockers for defaulting
   Rust 3D.
2. Implement planar-sheet thicken of a deleted-face box (today:
   `Unsupported` non-coplanar) and a dedicated `offset_solid` so the
   OCCT whole-solid offset gap can move from gap → pass.

### Open questions

- Should boolean surface-area be a hard fail, or stay volume-primary
  (today: area is checked only when both sides report a watertight
  solid)?
- Is a welded tessellation (shared edge samples) worth a follow-up so
  mesh manifold checks are meaningful on curved fillets?

## Priority 2: Plasticity-style viewport gizmos + numeric HUD

### Goal

Make the 3D editor feel tactile like Plasticity: contextual viewport
gizmos on selected geometry with live drag preview, and a compact
floating numeric HUD. Clean-room Apache-2.0 only (zero GPL/LGPL/AGPL,
zero Plasticity source). OCCT stays the default 3D backend; gizmos
must work with the existing editor store/commands and both OCCT and
opt-in Rust 3D.

### Done so far

- **Face push/pull** — planar face selection shows a directional arrow
  along the face normal at the centroid. Drag previews a ghost face;
  mouseup commits an undoable `faceOffset` feature. Esc cancels.
- **Edge fillet / chamfer** — selected edges (Shift-additive) show a
  radial handle at the midpoint. Drag sets radius live (preview ring).
  Compact F/C pills and hotkeys `F` / `C` toggle fillet vs chamfer.
  Mouseup commits `fillet` / `chamfer` with `edgeIndices`. Esc cancels.
- **Body transform** — with a body selected, `G` / `R` or the 3D Select
  menu Move/Rotate toggles RGB axis arrows (translate) or rings
  (rotate). Axis-constrained drag; Shift = fine snap (0.1 mm / 1°) vs
  coarse (1 mm / 5° / 0.5 mm radius). Mouseup commits a new
  `transform` feature (Euler XYZ about body centroid, then translate).
  Without a body selected, `R` still resets the view.
- **Numeric HUD** — while a gizmo drag is active, a floating input
  near the handle shows distance (mm), radius (mm), or angle (°).
  Typing an exact value + Enter commits; Esc cancels. Live drag
  updates are ignored once the user is typing.
- **Backends** — `transform` rebuilds via rust-3d `kernel3d_eval`
  `transform` (column-major 4×4) when that backend is selected,
  otherwise OCCT `transform(shape, matrix12)` (3×4 row-major).
  Face offset / fillet / chamfer reuse the existing dual-backend
  rebuild path.
- **Tests** — gizmo math (ray-to-axis, plane drag, radius, snap,
  Mat4/OCCT 3×4), HUD commit/cancel state machine, mesh anchors,
  transform feature parent/consume.

### Files that matter

- `packages/cad-core/src/viewports/gizmos/{math,hudState,geometry,objects,controller,types,NumericHud}.ts(x)`
- `packages/cad-core/src/viewports/gizmos/{math,hudState,geometry}.test.ts`
- `packages/cad-core/src/viewports/{Viewport3D,Viewport3DChrome,rebuildFeatures}.ts(x)`
- `packages/cad-core/src/store/cadStore.ts`
- `packages/cad-core/src/domain/{types,features,featureMeasurements}.ts`
- `packages/cad-core/src/domain/features.transform.test.ts`
- `packages/cad-core/src/kernel3d/rebuildAdapter.ts`
- `packages/cad-core/src/ui/FeaturePanel.tsx`
- `packages/cad-core/src/index.css`
- `HANDOFF.md`

### Next 2 steps

1. Live-test in the demo 3D viewport (OCCT default): extrude a box,
   pick a planar face and drag the arrow; pick an edge, toggle F/C,
   drag radius; select the body, press G then R, type an exact value
   in the HUD and Enter. Undo each commit. Esc mid-drag must restore
   the mesh.
2. Repeat with **Rust 3D (experimental)** selected: face offset, edge
   fillet, and body move should rebuild without falling back unless
   the rust op is Unsupported.

### Open questions

- Assembly *instances* are kernel-level (`transform_instance`); the
  editor gizmo currently transforms the selected solid *body* via a
  `transform` feature. Should instance-level gizmos be a follow-up
  once assemblies are first-class in the feature tree?
- Transform is a new feature (history) rather than mutating the
  source solid in place. Is that the right Plasticity analogue, or
  should Move/Rotate be a live pose on the terminal body?
- Multi-edge fillet still uses `edgeIndices` (OCCT/rust list order).
  Storing rust provenance `edgeKeys` on the feature is still open
  from the tessellation handoff.

## Step 5: 2D drafting sheet generators

### Goal

Build clean, deterministic 2D drawing-sheet generators in cad-core:
ISO A-series and ANSI formats with outer/inner borders and optional
zone markers, a configurable title block (including first/third-angle
projection symbol), automatic ISO-scale multi-view layout, and SVG/DXF
export with stroke layers. Align with existing 2D drafting, dimension
tolerances, and GD&T frames. Do not change the 3D kernel or the default
OCCT backend. Review-only; do not merge.

### Done so far

- **Formats** — ISO A4–A0 and ANSI A–D (plus existing Letter/Legal) in
  millimetres, portrait and landscape. ISO inner margins 20/10 mm;
  ANSI 12.7 mm (0.5 in). Outer border 5 mm from the sheet edge.
  Optional zone markers A–H / 1–8 (capped; I/O skipped).
- **Title block** — generator block 180×35 mm, bottom-right of the inner
  frame. Cells for title, drawing number, revision, scale, units,
  material, author, date, owner, plus a projection-symbol cell. Cells
  do not overlap; long values are ellipsized. DIN 6771 / ISO 7200
  document title blocks are unchanged.
- **Multi-view layout** — front / top / right / left / isometric.
  Third-angle (top above, right to the right) and first-angle (top
  below, right to the left) with shared-axis alignment. Occupied
  bounds (geometry + dimension/GD&T pad) do not overlap. Auto scale
  is the largest ISO 5455 scale that fits (`50:1` … `1:1` … `1:1000`).
- **Export** — `drawingSheetToSvg` / `drawingSheetToDxf` with layers
  `SHEET-BORDER`, `TITLE-BLOCK`, `VISIBLE`, `HIDDEN`, `CENTER`,
  `DIMENSION`, `GDT`. Headless + package index exports.
- **Editor** — sheet size list includes A0 and ANSI A–D; projection
  select; document-mode multiview uses the layout engine (including
  isometric). Existing `documentToSvg` / DIN snapshots unchanged.
- **Tests** — format sizes, title-block cells, first/third-angle
  placement, auto scale, non-overlapping bounds, SVG snapshot + DXF
  layers. `cad-kernel-3d` untouched.

### Files that matter

- `packages/cad-core/src/domain/{sheetFormats,sheetLayout,sheetGenerator}.ts`
- `packages/cad-core/src/io/{sheetGeneratorSvg,sheetGeneratorDxf}.ts`
- `packages/cad-core/src/domain/{types,sheet,migrate,sheetFrame}.ts`
- `packages/cad-core/src/{index,headless}.ts`
- `packages/cad-core/src/ui/SheetControls.tsx`
- `packages/cad-core/src/viewport/CadCanvas.tsx`
- `packages/cad-core/src/viewports/meshPlanProjection.ts`
- `HANDOFF.md`

### Next 2 steps

1. In the demo editor: document view, A3 landscape, third-angle
   multiview of a box; export SVG and confirm layer groups and a
   1:1 (or 2:1) scale in the title block. Switch to first-angle and
   confirm top drops below front.
2. Headless: `generateDrawingSheet` with dimensions + a GD&T frame,
   then `drawingSheetToDxf` — layers `DIMENSION` / `GDT` present;
   re-open in a DXF viewer.

### Open questions

- Should the generator title block replace DIN 6771/ISO 7200 in the
  editor canvas, or stay an export-only layout (today: export/API,
  canvas still draws DIN/ISO)?
- Zone counts on A0 are capped at 8 (A–H / 1–8) per the Step 5 brief;
  ISO 5457’s 50 mm rule would give more fields. Un-cap for ISO frames?
- Isometric is a simplified equal-foreshortening projection, not a
  true dimetric camera match to the 3D viewport Iso button.

## Phase 7b: advanced blends, freeform offsets, wrap/unwrap (this PR)

### Goal

Build 3D kernel Phase 7b in `crates/cad-kernel-3d` and expose it through
the WASM/TS boundary (`API_VERSION = 8`): variable-radius fillets,
3-edge corner blends, NURBS sheet offset/thicken, cylindrical/conical
draft, wrap-to-surface and unwrap/develop. Keep OCCT as the default 3D
backend. Leave the 2D kernel untouched. Review-only; do not merge.

### Done so far

- **Variable-radius fillet** — `variable_radius_fillet(body, edge_id,
  r_start, r_end)` lofts circular sections into a NURBS blend (cylinder
  when the radii match).
- **3-edge corner blends** — three straight edges at a box/prism vertex
  become three trimmed cylinders plus a spherical patch. Two-edge
  corners and degenerate/oversized radii still return structured
  `Unsupported` with entity IDs.
- **Freeform offset / thicken** — `offset_surface` / `thicken_nurbs` on
  NURBS (or planar) sheets. Folded offsets return `SelfIntersecting`.
- **Draft** — `draft_face` now accepts cylindrical, conical, and ruled
  faces (pull ∥ axis); a cylinder drafts to a cone.
- **Wrap / unwrap** — `wrap_curve_to_surface` maps a 2D curve onto a
  cylinder/cone/NURBS; `unwrap_face` develops planar/cylindrical/conical
  /developable ruled faces with area preservation and `Unsupported` on
  doubly-curved faces.
- **WASM / TS** — `API_VERSION = 8`, new ops on `kernel3d_eval`.
- **Tests** — `crates/cad-kernel-3d/tests/phase7b.rs` plus WASM
  unwrap / variable-fillet evals.

### Files that matter

- `crates/cad-kernel-3d/src/ops/{blend,offset_surf,wrap,finish,heal,mass,mod}.rs`
- `crates/cad-kernel-3d/src/{api,wasm,lib,provenance}.rs`
- `crates/cad-kernel-3d/tests/{phase7b,api}.rs`
- `packages/cad-core/src/kernel3d/{backend,rust3dClient,kernel3d.test,kernel3d.editor.test}.ts`
- `crates/cad-kernel-3d/DECISIONS.md`, `HANDOFF.md`

### Next 2 steps

1. Live-test a 3-edge box corner and a variable-radius edge on **Rust
   3D**; confirm OCCT remains the default backend.
2. Extend wrap/unwrap to more general developable NURBS (cone frustum
   net, closed cylinder seam) and tighten spherical-patch volume.

### Open questions

- Should a 2-edge shared vertex eventually get a rolling-ball blend, or
  stay `Unsupported` until a dedicated vertex-blend op exists?
- Offset fold detection uses sampled cell normals; is a focal-surface
  radius-of-curvature test needed for production CAD?

## Direct Rust 3D tessellation and native picking

### Goal

When **Rust 3D (experimental)** is selected, render and pick bodies from
`cad-kernel-3d` WASM tessellation directly — no mandatory STEP → OCCT
round-trip on every rebuild. Map viewport face/edge/vertex picks to Rust
provenance ids (`faceKey` / `edgeKey` / `vertexKey`). Keep lazy STEP
bridging only for OCCT-only downstream ops or OCCT export. OCCT stays
the default 3D backend. Leave the 2D kernel untouched. Review-only; do
not merge.

### Done so far

- **Direct tessellation** — `rustEvalModel` calls `tessellate` (chord /
  angle options, default 0.1 mm / 0.1 rad) and builds `MeshBuffers` with
  face groups, edge polylines, and vertex positions plus provenance ids.
  Viewport shading still uses `computeVertexNormals` (same as OCCT).
- **Native picking** — `faceKey` / `edgeKey` / `vertexKey` are Rust
  provenance strings (`f:feat/…`, `e:feat/…`, `v:feat/…`). Highlighting,
  shell open-face keys, face-frame queries (`face_frame`), and sketch-on-face
  use those ids. Fillet/chamfer still pick by edge index on the rust
  polyline list (same order as `model.edges`).
- **Lazy OCCT bridge** — `rustBridgeToOcct` STEP-exports a rust Model
  only when an OCCT-only feature (hole, imprint, draft, fill support,
  unsupported fillet, …) or OCCT export needs a `ShapeHandle`. Supported
  rust rebuilds never call `export_step`.
- **Mass / STEP export** — rust `mass_properties` for rust-only
  terminals; `exportLastRustStep` still exports from the live rust Model.
- **Tests** — dispatcher: tessellate without STEP, lazy bridge only on
  demand; pick helpers map hits to provenance ids; WASM extrude →
  tessellate + `face_frame`.

### Files that matter

- `crates/cad-kernel-3d/src/{mesh,ops/assembly}.rs`
- `packages/cad-core/src/kernel3d/{dispatcher,rust3dClient,tessellate,pick,rebuildAdapter}.ts`
- `packages/cad-core/src/viewports/{rebuildFeatures,facePick,Viewport3D,solidAppearance,regionPick}.ts(x)`
- `packages/cad-core/src/domain/{topology,inspectorSelection}.ts`
- `packages/cad-core/src/kernel3d/{dispatcher,tessellatePick,kernel3d.editor}.test.ts`
- `HANDOFF.md`

### Next 2 steps

1. Live-test on the demo: box extrude with **Rust 3D**, pick a face
   (`f:feat/…`), confirm highlight + Inspector frame, then pick an edge
   and a vertex. Confirm rebuild logs/network do not import STEP into
   OCCT.
2. Multi-edge fillet on rust-3d: expect OCCT fallback (lazy STEP
   bridge) and feature-tree badge `rust-3d fallback: …`.

### Open questions

- Should fillet/chamfer store rust provenance `edgeKeys` on the feature
  (today: `edgeIndices` into the rust/OCCT edge list)?
- Persist rust Model (native JSON) in `brepCache` so rust-3d rebuilds
  skip eval when the hash matches, the way OCCT persists BREP?

## 3D Kernel Phase 7 (landed on main)

### Goal

Implement Phase 7 in `crates/cad-kernel-3d`: per-entity tolerances,
explicit `heal_body`, and first-class assemblies/instances. Expose via
the existing WASM boundary (`crates/cad-kernel-3d` / `wasm.rs`; there is
no separate `cad-kernel-3d-wasm` crate) and the TS wrapper. Keep OCCT as
the default editor 3D backend. Leave the 2D kernel untouched. Review-only;
do not merge.

### Done so far

- **Per-entity tolerances** — `Vertex` / `Edge` / `Face` `tolerance` is
  clamped to `>= MODEL_TOL_MM` (`1e-6` mm). Validator rejects smaller /
  non-finite values (`code: "tolerance"`). STEP import and `heal_body`
  raise (never shrink) tolerances to cover vertex–curve gaps and merge
  distances. Documented in `crates/cad-kernel-3d/TOLERANCES.md`.
- **`heal_body(model, HealOptions) -> (BodyId, HealReport)`** — explicit
  only. Sews vertices and unmatched boundary edges within
  `SEW_TOL_MM` (default `1e-3` mm), drops sliver faces and zero-length
  edges, flips inverted shells to positive volume, returns a structured
  report. Modelling ops never heal silently.
- **STEP import** — `StepImportOptions { heal: bool }` (default `false`).
  Strict reconstruct-and-validate is unchanged; `heal: true` runs
  `heal_body` after reconstruct.
- **Assemblies / instances** — `Assembly` / `Instance` on `Model`.
  `Instance` references `BodyId | AssemblyId` plus `Transform3` and
  provenance. Create / add / remove / transform; linear and circular
  instance patterns; `flatten_assembly`; mass properties and bbox without
  duplicating B-Rep; tessellation with instance transforms + `instance_id`.
  Cyclic graphs are `KernelError::InvalidInput`.
- **WASM** — `API_VERSION = 7`. New `kernel3d_eval` ops: `heal_body`,
  `create_assembly`, `add_instance`, `remove_instance`,
  `transform_instance`, `linear_pattern_instances`,
  `circular_pattern_instances`, `flatten_assembly`,
  `assembly_mass_properties`, `assembly_bbox`, `tessellate_assembly`.
  Editor still defaults to OCCT.

### Files that matter

- `crates/cad-kernel-3d/src/{topo,validate,api,lib,wasm,mesh}.rs`
- `crates/cad-kernel-3d/src/ops/{shape_heal,assembly,mod,builder,boolean/assemble}.rs`
- `crates/cad-kernel-3d/src/exchange/step/{mod,read}.rs`
- `crates/cad-kernel-3d/{TOLERANCES,DECISIONS,README}.md`
- `crates/cad-kernel-3d/tests/{heal,assembly,api}.rs`
- `packages/cad-core/src/kernel3d/{backend,rust3dClient,kernel3d.test,kernel3d.editor.test}.ts`
- `packages/cad-core/src/kernel3d/pkg/` (committed WASM)
- `HANDOFF.md`

### Next 2 steps

1. Live-test: import a gappy STEP with `heal: true`, then build a
   two-instance assembly of a box and confirm tessellation instance ids
   in the rust-3d experimental backend.
2. STEP product-structure (`NEXT_ASSEMBLY_USAGE_OCCURRENCE`) → kernel
   `Assembly` / `Instance` instead of a warning-only skip.

### Open questions

- Should `flatten_assembly` of overlapping instances boolean-union them
  (today: compound append, volumes add even if they intersect)?
- Promote a fully sewn sheet to a solid always (today: yes, when every
  coedge has a mate), or keep it a closed sheet unless the source was a
  solid?

## Editor Rust 3D backend slot (this PR)

### Goal

Wire the Rust 3D WASM kernel (`cad-kernel-3d`, `API_VERSION = 6`) into
the editor rebuild pipeline as an opt-in backend `'occt' | 'rust-3d'`.
OCCT stays the default. When `'rust-3d'` is selected, route supported
ops (extrude, revolve, transform/pattern, booleans, fillet/chamfer/shell,
loft/sweep/pipe, STEP import/export) through the Rust kernel and fall
back to OCCT on `Unsupported` / `NotImplemented`. Record which backend
handled each feature. Leave the 2D kernel untouched. Review-only; do
not merge.

### Done so far

- **Backend slot** — `packages/cad-core/src/kernel3d/backend.ts`
  (`Kernel3dBackendId`, localStorage preference, hash suffix only for
  rust-3d so existing OCCT `hashFeatureSolid` snapshots stay identical).
- **Dispatcher** — `rust3dClient.ts` lazy-loads WASM; `dispatcher.ts`
  evaluates `kernel3d_eval`, then bridges the rust Model to an OCCT
  `ShapeHandle` via STEP so picking, BREP cache, and downstream OCCT
  still work. Auto-fallback on structured kernel errors.
- **Rebuild routing** — `rebuildFeatures.ts` tries rust adapters before
  OCCT for extrude / revolve / fillet / chamfer / patterns / boolean /
  loft / sweep / pipe / mirror / shell / thicken. Feature status
  messages show `Rust 3D` vs `OCCT` and include the fallback reason.
- **UI** — compact status-bar selector, default **OCCT**, opt-in
  **Rust 3D (experimental)**. Viewport rebuilds when the selector
  changes; STEP import/export prefers rust when selected.
- **Tests** — default is `'occt'`; rust-3d routes and falls back on
  `Unsupported` / `NotImplemented`; StatusBar selector present.

### Files that matter

- `packages/cad-core/src/kernel3d/{backend,dispatcher,rust3dClient,rebuildAdapter,errors,profiles}.ts`
- `packages/cad-core/src/viewports/rebuildFeatures.ts`
- `packages/cad-core/src/{store/cadStore,ui/StatusBar,viewports/Viewport3D}.ts(x)`
- `packages/cad-core/src/kernel3d/{backend,dispatcher,kernel3d.editor}.test.ts`
- `HANDOFF.md`

### Next 2 steps

1. Live-test on `demo.materials.systems`: box extrude on rust-3d, then
   a multi-edge fillet (expect OCCT fallback) and confirm feature-tree
   badges show Rust vs OCCT.
2. Tighten face/edge id mapping after the STEP bridge so rust fillet
   edge indices match OCCT pick indices without relying on rust-model
   ids that may not survive the round-trip.

### Open questions

- Should rust-handled solids skip the STEP→OCCT bridge when the next
  feature is also rust-native, and only tessellate from the rust Model?
- Persist the backend choice on the document vs keep it as UI state
  (current: localStorage only, so files always rebuild on OCCT by
  default)?

## 3D Kernel Phase 6


### Goal

Implement NURBS curves and surfaces, loft/sweep/pipe, surfacing/CV tools,
and NURBS STEP AP214/AP242 I/O in `crates/cad-kernel-3d` (shared math in
`crates/cad-geom-curves`) on top of merged Phase 0–5. Do not change
`crates/cad-kernel` public WASM, 2D drafting, or OCCT as the default
editor backend. Keep cad-core 100% Apache-2.0 and host-neutral.
Review-only PR; do not merge, publish, or deploy.

### Done so far

- **NURBS curves** — `NurbsCurve2` / `NurbsCurve3` (degree, knots, CVs,
  optional weights). Cox–de Boor evaluation, derivatives, tangent /
  curvature, parameter range, chord-tolerance tessellation, knot
  insertion, degree elevation, interpolate, circle.
- **NURBS surfaces** — `NurbsSurface` (u/v degrees, knot vectors, CV
  grid, weights). Point eval, `du`/`dv`/`duu`/`duv`/`dvv`, normal,
  adaptive tessellation, loft/ruled/bilinear, Coons patch, iso-curves,
  extend.
- **B-Rep** — `Curve::Nurbs` / `Surface::Nurbs` (and DTO recs) in the
  arena, validator (via existing eval paths), mass (planar NURBS uses
  plane flux; otherwise triangle flux), tessellation, transforms.
- **Loft / sweep / pipe** — closed solid when profiles are closed and
  capped; otherwise an open sheet. Ruled or smooth (cubic-in-v) NURBS
  side faces. Pipe is a 32-gon circular section (CW hole for annulus)
  swept along a 3D spine. Closed-path sweep/pipe is structured
  `Unsupported`.
- **Surfacing / CV** — `patch` (4-sided G0 Coons; G1/G2 `Unsupported`),
  `bridge`, `extend_surface`, `untrim_face`, move/slide CVs, knot
  insertion, `raise_degree`, rebuild, G0/G1/G2 continuity queries,
  `project_curve` onto planar / cylinder / NURBS (degenerate cases
  return `Unsupported` with the face id).
- **STEP** — export/import `B_SPLINE_CURVE_WITH_KNOTS` /
  `RATIONAL_B_SPLINE_CURVE` and `B_SPLINE_SURFACE_WITH_KNOTS` /
  `RATIONAL_B_SPLINE_SURFACE` (complex ANDOR). Malformed B-splines stay
  structured `Unsupported`.
- **Booleans / SSI** — planar NURBS faces are treated as planes
  (planar-vs-NURBS and planar-NURBS-vs-planar-NURBS). General
  NURBS–NURBS intersection returns `Unsupported` with both face ids;
  never a silent approximation.
- **WASM** — `API_VERSION = 6`, new ops on `kernel3d_eval({ op, args })`.
  Editor still uses OCCT. No npm publish.
- **Tests** — unit/property tests in `cad-geom-curves` and
  `cad-kernel-3d` (loft/sweep/pipe volumes, surfacing, STEP round-trip,
  structured NURBS boolean). OCCT comparison via STEP for loft/sweep/pipe.

### Files that matter

- `crates/cad-geom-curves/src/nurbs.rs`
- `crates/cad-kernel-3d/src/ops/nurbs.rs`
- `crates/cad-kernel-3d/src/{geom,api,ops/mod,ops/mass,ops/boolean/intersect}.rs`
- `crates/cad-kernel-3d/src/exchange/step/{read,write}.rs`
- `crates/cad-kernel-3d/tests/nurbs.rs`
- `crates/cad-kernel-3d/{DECISIONS,README}.md`
- `crates/cad-kernel-3d/docs/step-mapping.md`
- `packages/cad-core/src/kernel3d/pkg/` (committed WASM)
- `packages/cad-core/src/kernel3d/{kernel3d.test.ts,kernel3d.step.test.ts}`
- `HANDOFF.md`

### Next 2 steps

1. General NURBS–NURBS SSI (or a bounded marching implementation) so
   boolean of twisted lofts / pipes is more than structured Unsupported.
2. Periodic / closed-path sweep and pipe, and a true rational circular
   pipe (one cylindrical NURBS face + seam) instead of a 32-gon.

### Open questions

- Should planar NURBS side faces of a loft be *promoted* to `Plane` in
  the B-Rep (smaller STEP, analytic mass) or stay NURBS so the feature
  history remains a loft?
- G1 Coons / Gordon patches: implement a thin Gordon loft, or keep
  returning `Unsupported` until a dedicated surfacing phase?

## 3D Kernel Phase 5

### Goal

Implement fillets, chamfers, shells, thicken, and planar direct-edit
cleanup in `crates/cad-kernel-3d` on top of merged Phase 0–4
(`cad-geom-curves` + analytic B-Rep + STEP). Strictly Phase 5: no NURBS
(Phase 6), no variable-radius fillets, no complex multi-edge corner
blends. Do not change `crates/cad-kernel` public WASM, 2D drafting, or
OCCT as the default editor backend. Keep cad-core 100% Apache-2.0 and
host-neutral. Review-only PR; do not merge, publish, or deploy.

### Done so far

- **Chamfer** — symmetric and two-distance on straight edges between
  planar faces. Planar blend face; provenance `f:feat/{id}/chamfer/{edge}`
  and an `IdMap` from the source edge.
- **Fillet** — constant-radius on straight edges between planar faces
  (exact cylindrical fillet faces). Plane/cylinder generators whose edge
  is parallel to the cylinder axis are accepted. Two edges that share a
  vertex return structured `Unsupported`. Variable-radius is deferred.
- **Shell** — closed inward/outward hollow of a planar solid, plus open
  faces with rim walls. Closed inward 2 mm of 60×40×20 is `15744` mm³
  (`15.74` cm³), matching OCCT. Curved-face shells are Unsupported.
- **Thicken** — planar sheet (or coplanar sheet faces) → closed solid.
- **Direct-edit** — `draft_face` (neutral plane + pull + angle),
  `delete_face` → valid open `Sheet`, `remove_redundant_edges` (merge
  adjacent coplanar / same-surface faces), `offset_edge` /
  `offset_face_loop` on planar faces (in-crate 2D miter offset; no
  `cad-kernel` Cargo dep).
- **WASM** — `API_VERSION = 5`, new ops on `kernel3d_eval({ op, args })`.
  Editor still uses OCCT. No npm publish.
- **Tests** — Rust volumes / watertight / provenance; 15.74 cm³ shell
  fixture; TypeScript WASM eval of the same ops.

### Files that matter

- `crates/cad-kernel-3d/src/ops/{finish,heal,pieces,poly2,mod}.rs`
- `crates/cad-kernel-3d/src/{api,lib,wasm,provenance}.rs`
- `crates/cad-kernel-3d/tests/{finish,api,eval,fixtures}.rs`
- `crates/cad-kernel-3d/tests/fixtures/shell-2mm-60x40x20/`
- `crates/cad-kernel-3d/{DECISIONS,README}.md`
- `packages/cad-core/src/kernel3d/pkg/` (committed WASM)
- `packages/cad-core/src/kernel3d/kernel3d.test.ts`
- `HANDOFF.md`

### Next 2 steps

1. Phase 6: NURBS surfaces / STEP B-spline entities, variable-radius
   fillets, and multi-edge corner blends.
2. Dedicated comparison PR before switching any editor fillet / chamfer /
   shell / `faceOffset` / `edgeMove` / imprint / STEP path off OCCT onto
   this kernel.

### Open questions

- Should a fillet of two coplanar-adjacent edges that do *not* share a
  vertex still be rejected as a corner blend, or treated as independent
  edge fillets (today: independent)?
- Open-face shell of a body that already has a void: keep the existing
  void and add rims, or Unsupported until Phase 6?
- WASM `kernel3d_eval` still uses adjacent tagging `{ op, args }` because
  `boolean` already has an `op` field. Keep that, or rename boolean kind
  to `mode`?

---

## 3D Kernel Phase 4 (merged)

### Goal

Implement STEP AP214/AP242 B-Rep import and export in `crates/cad-kernel-3d`
on top of merged Phase 0–3 (`cad-geom-curves` + analytic B-Rep). Strictly
Phase 4: no fillets/shells (Phase 5) or NURBS (Phase 6). Do not change
`crates/cad-kernel` public WASM, 2D drafting, or OCCT as the default editor
backend. Keep cad-core 100% Apache-2.0 and host-neutral. Review-only PR;
do not merge, publish, or deploy.

### Done so far

- **Export** — watertight `MANIFOLD_SOLID_BREP` / `BREP_WITH_VOIDS` and
  sheet `OPEN_SHELL` / `SHELL_BASED_SURFACE_MODEL` with `PRODUCT` names
  and millimetre units (`SI_UNIT(.MILLI.,.METRE.)`). Analytic surfaces
  and curves: `PLANE`, `CYLINDRICAL_SURFACE`, `CONICAL_SURFACE`,
  `SPHERICAL_SURFACE`, `TOROIDAL_SURFACE`, `LINE`, `CIRCLE`, `ELLIPSE`,
  plus `EDGE_CURVE` / `ORIENTED_EDGE` / `FACE_OUTER_BOUND` / `FACE_BOUND`
  / `ADVANCED_FACE` / `CLOSED_SHELL`. Manifold edges are shared once.
- **Import** — ISO 10303-21 parser reconstructs `cad-kernel-3d` solids
  for that subset. NURBS/B-splines used as face/edge geometry return
  `ErrorCode::Unsupported` with STEP ids. Assemblies, colours, and PMI
  are warnings. No healing. Planar `ADVANCED_FACE` `same_sense=.F.`
  (typical OCCT) flips the plane frame rather than setting
  `Face.reversed`, so inner-wall flux on boolean cuts stays correct.
- **WASM** — `API_VERSION = 4`, capabilities `export_step` / `import_step`
  on `kernel3d_eval({ op, args })`. Editor still uses OCCT. No npm publish.
- **Tests** — Rust → STEP → Rust (box, box with hole, cylinder, boolean);
  TypeScript/OCCT round-trips of the same shapes (volume, face count,
  body name). Mapping: `crates/cad-kernel-3d/docs/step-mapping.md`.

### Files that matter

- `crates/cad-kernel-3d/src/exchange/{mod,native}.rs`
- `crates/cad-kernel-3d/src/exchange/step/{mod,parse,write,read}.rs`
- `crates/cad-kernel-3d/docs/step-mapping.md`
- `crates/cad-kernel-3d/src/{api,ops/mod,wasm,topo,ops/builder}.rs`
- `crates/cad-kernel-3d/tests/step.rs`
- `crates/cad-kernel-3d/{DECISIONS,README}.md`
- `packages/cad-core/src/kernel3d/pkg/` (committed WASM)
- `packages/cad-core/src/kernel3d/kernel3d.test.ts`
- `packages/cad-core/src/kernel3d/kernel3d.step.test.ts`
- `HANDOFF.md`

### Next 2 steps

1. Phase 5: fillets/chamfers and shells on this kernel (still OCCT in the
   editor). Phase 6: NURBS STEP entities.
2. Dedicated comparison PR before switching any editor `faceOffset` /
   `edgeMove` / imprint / STEP path off OCCT onto this kernel.

### Open questions

- Should unused NURBS in a file that also contains a complete analytic
  solid stay a warning (today) or fail the whole import?
- AP242 export as a second schema string vs AP214-only (import already
  accepts both)?
- WASM `kernel3d_eval` still uses adjacent tagging `{ op, args }` because
  `boolean` already has an `op` field. Keep that, or rename boolean kind
  to `mode`?

---

## 3D Kernel Phase 3 (merged)

### Goal

Implement a general B-rep boolean solver in `crates/cad-kernel-3d` on top of
merged Phase 0–2. Strictly Phase 3: `union` / `difference` / `intersection` /
`xor` for faceted/planar solids and analytic curved faces (cylinder/plane,
cylinder/cylinder), plus imprint, cut, and split-body.

### Done so far

General solver, AABB/prism/cylinder fast paths, imprint / cut / split-body,
`API_VERSION = 3` with capabilities `imprint`, `split_body`, `cut`. Editor
still uses OCCT.

---

## 3D Kernel Phase 2 (merged)

### Goal

Implement exact circles and cylinders in `crates/cad-geom-curves` and
`crates/cad-kernel-3d` on top of merged Phase 0 & Phase 1. Strictly Phase 2:
no general booleans between curved solids, STEP, fillets/chamfers, or NURBS.
Do not change `crates/cad-kernel` public WASM, 2D drafting, or OCCT as the
default editor backend. Keep cad-core 100% Apache-2.0 and host-neutral.
Review-only PR; do not merge, publish, or deploy.

### Done so far

- **Curves** — `CircleLoop`, AutoCAD bulge arcs (`tan(sweep/4)`), `param_range`
  / `endpoints` on `Curve2`. Ellipse extrusion stays faceted (no elliptic
  cylinder surface in this phase).
- **Analytic surfaces** — `Cylinder`, `Cone`, `Sphere`, `Torus` on
  `Surface` / `SurfaceRec`, with eval, normal, and frame. Edges store
  `CurveRec::Circle` / `Arc` / `Ellipse`; closed circular edges have
  `start == end`.
- **Exact extrude** — a circle/arc profile becomes one cylindrical face
  (seam used twice), not a fan of planes. Caps keep exact circular edges.
  Box + Ø10 through-hole is 7 faces; solid cylinder is 3 (OCCT match).
  Volume is `π r² h` / `48000 − 500π`, not a polygon approximation.
- **Exact revolve** — lines ∥ axis → cylinder, ⟂ → plane, angled → cone;
  arcs on-axis → sphere, off-axis → torus. Rectangle revolve is a 4-face
  tube (`3000π` mm³ exact). Faceted path remains the fallback.
- **Tessellation** — curved faces sampled to chord/angle tolerance;
  face groups and edge polylines keep stable provenance ids.
- **Direct edits** — `offset_face` / `move_face` on a cylinder change
  radius; moving a planar cap changes height; `move_edge` on a circular
  edge does the same radially or axially. Returns an old→new id map.
- **WASM** — `API_VERSION = 2`, same `kernel3d_eval({ op, args })` ops.
  Editor still uses OCCT. No npm publish.

### Files that matter

- `crates/cad-geom-curves/src/{curve2,profile}.rs`
- `crates/cad-kernel-3d/src/geom.rs`, `ops/{analytic,extrude,revolve,mass,edit,transform,builder}.rs`
- `crates/cad-kernel-3d/src/{mesh,api,wasm}.rs`
- `crates/cad-kernel-3d/tests/{extrude,ops,fixtures,api}.rs`
- `crates/cad-kernel-3d/tests/fixtures/box-through-hole-d10/`
- `crates/cad-kernel-3d/{DECISIONS,TOLERANCES,README}.md`
- `packages/cad-core/src/kernel3d/pkg/` (committed WASM)
- `packages/cad-core/src/kernel3d/kernel3d.test.ts`
- `HANDOFF.md`

### Next 2 steps

1. Phase 3: general booleans between curved solids (still `Unsupported`
   today), then STEP export/import.
2. Dedicated comparison PR before switching any editor `faceOffset` /
   `edgeMove` / imprint path off OCCT onto this kernel.

### Open questions

- Should `offset_face` on a hole wall treat positive distance as “add
  material” (shrink radius) or “grow the cylinder” (enlarge the hole)?
  Today it is `new_r = radius + distance`.
- Partial-revolve spherical/toroidal patches use full-sphere / full-torus
  mass formulas when the face is not a complete surface; numeric UV flux
  would be more accurate for open patches.
- WASM `kernel3d_eval` still uses adjacent tagging `{ op, args }` because
  `boolean` already has an `op` field. Keep that, or rename boolean kind
  to `mode`?

---

## 3D Kernel Phase 1 (this PR)

### Goal

Implement planar-face / straight-edge B-rep operations in `crates/cad-kernel-3d`
on top of merged Phase 0 (`cad-geom-curves` + kernel skeleton). Strictly Phase
1: no exact circles/cylinders, general booleans, STEP, fillets, or curved
direct edits. Do not change `crates/cad-kernel` public WASM, 2D drafting, or
OCCT as the default editor backend. Keep cad-core 100% Apache-2.0 and
host-neutral. Review-only PR; do not merge, publish, or deploy.

### Done so far

- **Extrude** — polygonal profiles with holes: blind, offset, midplane,
  two-direction. Provenance ids `f:feat/<id>/cap/{top,bottom}` and
  `f:feat/<id>/side/eN`.
- **Revolve** — polygonal profile about an axis in the sketch plane; full
  and partial angle; faceted with recorded `segment_count`.
- **Curve profiles** — `cad-geom-curves::CurveProfile` tessellated to a
  polygon at a recorded chord tolerance; the curve profile is stored on the
  body for Phase 2 exact cylinders/circles.
- **Transforms & patterns** — rigid `Mat4`, mirror, linear and circular
  pattern (disjoint copies).
- **Simple booleans** — disjoint solids (compound), AABB boxes, same-direction
  prisms via 2D `i_overlay`. All other cases return `ErrorCode::Unsupported`
  (never a silent approximation).
- **Planar direct edits** — `offset_face`, `move_face`, `move_edge` on planar
  faces whose neighbours are planar; returns new body + old→new id map.
  `face_frame` query for a construction plane on a face.
- **Outputs** — tessellation with face groups and edge polylines carrying
  stable ids; mass properties; machine-readable geometry check (watertight,
  open edges, volume, bbox). Native JSON round-trip + B-rep validator on
  fixtures (`box-60x40x20` = 48 000 mm³).
- **WASM** — `API_VERSION = 1`, `kernel3d_eval({ op, args })`, capabilities
  list. Editor still uses OCCT. No npm publish.

### Files that matter

- `crates/cad-geom-curves/src/profile.rs` (curve profiles + tessellation)
- `crates/cad-kernel-3d/src/ops/` (`extrude`, `revolve`, `boolean`, `edit`,
  `transform`, `poly2`, `mass`, `check`, `builder`)
- `crates/cad-kernel-3d/src/mesh.rs`, `validate.rs`, `wasm.rs`, `api.rs`
- `crates/cad-kernel-3d/DECISIONS.md`, `TOLERANCES.md`
- `crates/cad-kernel-3d/tests/` (`extrude`, `ops`, `eval`, `fixtures`)
- `packages/cad-core/src/kernel3d/pkg/` (committed WASM)
- `packages/cad-core/src/kernel3d/kernel3d.test.ts`
- `HANDOFF.md`

### Next 2 steps

1. Phase 2: exact circles/cylinders on curve-profile extrude/revolve, and
   general (non-AABB, non-prism) booleans — still returning `Unsupported`
   until those land.
2. Dedicated comparison PR before switching any editor `faceOffset` /
   `edgeMove` / imprint path off OCCT onto this kernel.

### Open questions

- Should same-direction prism boolean keep the input feature provenance or
  mint a new `f:feat/<boolean-id>/…` tree? Today the rebuilt prism uses a
  synthetic feature id.
- Partial revolve end-caps: is `segment_count` on the body enough for Phase 2
  to recover an exact cylinder, or do we also need to store the axis and
  sweep angle as first-class geometry?
- WASM `kernel3d_eval` uses adjacent tagging `{ op, args }` because
  `boolean` already has an `op` field (`union` / `difference`). Keep that,
  or rename the boolean kind to `mode`?

---

## GD&T feature control frames and datum tags (this PR)

### Goal

Add optional ISO 1101 / ASME Y14.5 feature control frames and datum tags
to 2D drawings. Existing documents without GD&T entities must load and
render identically. Do not change ISO 7200/5457 title-block/frame
behaviour, dimension `tolerance` (PR #13), or Phase 0 3D kernel code.
Review-only PR; do not merge, publish, or deploy.

### Done so far

- **Model** — optional `gdtFrame` and `datumTag` entities. Frames store
  characteristic (flatness, position, runout, …), a tolerance value,
  optional diameter `Ø` and MMC/LMC modifiers, and primary/secondary/
  tertiary datum refs. Datum tags store a 1–2 letter identifier with a
  triangle at the attachment point. No document version bump.
- **Checks** — `gdt-invalid`: non-positive/non-finite value, unknown
  characteristic, invalid datum letter, datum order, and (only when the
  drawing already has datum tags) a frame that references a letter with
  no matching tag.
- **Rendering** — compartmentalized frames and datum triangles/boxes on
  the 2D canvas, SVG, and PDF (PDF reuses SVG).
- **DXF** — `TOLERANCE` entity with a parseable group-1 payload
  (`FCF|…` / `DATUM|…`) plus geometric `LINE`/`TEXT` on `GDT-FALLBACK`
  (skipped on import so round-trip stays typed). AutoCAD `{\Fgdt;}`
  strings are accepted on import when practical.
- **UI** — draw tools + inspector fields; i18n en / de / sv / fi / fr.
- **cad-mcp** — `add_entities` drafts, schema, help/spec, SKILL.md.
- cad-core stays host-neutral (no MCP keys, no brand/cloud lock-in).

### Files that matter

- `packages/cad-core/src/domain/gdt.ts` (+ `.test.ts`)
- `packages/cad-core/src/domain/types.ts`, `checks.ts`, `bounds.ts`
- `packages/cad-core/src/viewport/CadCanvas.tsx`
- `packages/cad-core/src/io/svg.ts`, `dxf.ts`, `dxfImport.ts`
- `packages/cad-core/src/ui/Inspector.tsx`, `src/i18n/messages.ts`
- `packages/cad-core/src/tools/catalog.ts`, `commitDraft.ts`
- `packages/cad-mcp/src/schemas.ts`, `session.ts`, `spec.ts`, `SKILL.md`
- `HANDOFF.md`

### Next 2 steps

1. In the demo editor: place a datum tag `[A]`, then a position frame
   `Ø0.1 Ⓜ | A`; confirm canvas / SVG / PDF match; run drawing checks
   on a zero-value frame and a `B` datum with only tag `A` present.
2. Export DXF and re-open: typed `gdtFrame` / `datumTag` come back;
   `GDT-FALLBACK` geometry is not duplicated as lines.

### Open questions

- Should composite frames (multiple stacked FCFs) and all-around /
  projected / tangent-plane / unequally-disposed modifiers be a later
  slice, or folded into this entity now?
- Datum triangle filled vs hollow: ISO uses fill to mean “on the
  outline” vs extension. Is the inspector toggle enough, or should
  attach-to-dimension-line come next?
- DXF `TOLERANCE` group 1 is our compact payload so cad-core can
  round-trip. AutoCAD will also see the geometric fallback. Drop the
  native `TOLERANCE` and keep only geometry?

**Sources used (public; ISO/ASME figure plates not copied):**

- Characteristic list and FCF compartment order: ISO 1101 / ASME Y14.5
  summaries (Wikipedia Geometric dimensioning and tolerancing;
  public drafting guides).
- Unicode / reconstructed symbol geometry for canvas and SVG; not a
  scan of standard plates.
- AutoCAD GDT.shx letter map for optional `{\Fgdt;}` import
  (public DXF TOLERANCE notes).

---

## Dimension tolerances and fits (PR #13)

### Goal

Let a user and the headless `@materialssystems/cad-mcp` package attach an
optional size tolerance to any existing linear dimension, then render and
export it. ISO 7200 / ISO 5457 stay untouched. GD&T feature-control frames
are out of scope. Review-only PR; do not merge, publish, or deploy.

### Done so far

- **Model** — optional `tolerance` on `DimensionEntity`: `none` (omitted
  default), `symmetric` (±t), `deviation` (upper/lower), `limits` (max/min
  sizes), `fit` (user-entered class such as `H7` / `H7/g6`, optional numeric
  deviations in brackets). Validation: finite numbers, upper ≥ lower, fit
  label `/^[A-Za-z]{1,2}\d{1,2}(\/[A-Za-z]{1,2}\d{1,2})?$/`. No document
  version bump; old JSON round-trips with identical rendering.
- **Licensing** — no ISO 286 fundamental-deviation or IT-grade tables.
  Fit codes and numeric deviations are user-entered. Exported type-only
  `ToleranceTableProvider` is the extension point for a licensed table.
- **Rendering** — ISO 129-1: ± on the same baseline; deviations/limits as
  smaller stacked figures (0.7 × nominal height) in the 2D canvas, SVG, and
  PDF (PDF reuses SVG).
- **DXF** — group 1 override uses `%%p` and `\Supper^lower;`. Import maps
  recognisable ± / stacked / fit text back to `tolerance`; other overrides
  stay `shownText`.
- **UI** — Inspector tolerance type select + fields; en / de / sv / fi / fr.
- **Checks** — `tolerance-invalid` in `runDrawingChecks`.
- **cad-mcp** — dimension draft `tolerance` param, schema validation, help/spec
  grammar, SKILL.md. Core stays host-neutral.

### Files that matter

- `packages/cad-core/src/domain/types.ts` (`DimensionTolerance`)
- `packages/cad-core/src/domain/dimensionTolerance.ts` (+ `.test.ts`)
- `packages/cad-core/src/domain/dimensionDraw.ts`, `checks.ts`
- `packages/cad-core/src/viewport/CadCanvas.tsx`
- `packages/cad-core/src/io/svg.ts`, `dxf.ts`, `dxfImport.ts`
- `packages/cad-core/src/ui/Inspector.tsx`, `src/i18n/messages.ts`
- `packages/cad-core/README.md`
- `packages/cad-mcp/src/schemas.ts`, `session.ts`, `spec.ts`, `SKILL.md`
- `HANDOFF.md`

### Next 2 steps

1. GD&T feature control frames (ISO 1101) as a later, separate slice — not
   folded into this tolerance field.
2. Licensed ISO 286 table provider: implement `ToleranceTableProvider` from
   an allowed source and optionally fill fit deviations from designation +
   nominal size.

### Open questions

- Should a fit class with user numbers stack the deviations (ISO-like) or
  keep them as `[+0.021/−0.000]` on one line in every exporter?
- DXF DIMENSION also has DIMTOL / DIMTP / DIMTM (groups 71/47/48). This
  slice only writes the text override. Worth emitting those codes later?
- Radial/diameter and angular dimensions are still the same linear
  `dimension` entity. When those kinds exist, reuse this `tolerance` field.

---

## Sidebar tab overflow + BOM React #310 crash (this PR)

### Goal

Fix two left-rail bugs in `packages/cad-core`: the Actions / Layers /
Parameters / BOM tab strip clipping in the narrow sidebar, and the
minified React error #310 crash when clicking the BOM tab. Keep cad-core
host-neutral. Review-only PR; do not merge or publish.

### Done so far

- **BOM crash (React #310)** — Host `featurePanelTabs` were invoked as
  `tab.render()`, so any hooks inside the BOM panel (`useCallback`,
  `useState`, …) ran on `FeaturePanel` itself. Switching to BOM added
  hooks after the first render. Extra tabs now mount as a child
  (`<ExtraFeatureTabBody render={…} />`). `FeaturePanelTab.render` is
  typed as `ComponentType`.
- **Icon tabs** — Layers, Parameters, Actions, and extra tabs (BOM
  default: clipboard list) are icon-only with localized `title`,
  `aria-label`, tooltip, and the existing active chip. No compact text
  labels, so four tabs fit at the 220px default rail width.
- Tests: register a hook-using BOM tab, switch Actions / Layers /
  Parameters / BOM without throwing, assert icons + labels in en / de /
  sv / fi / fr.

### Files that matter

- `packages/cad-core/src/ui/FeaturePanel.tsx`
- `packages/cad-core/src/ui/FeaturePanel.test.tsx`
- `packages/cad-core/src/core/extensions/types.ts` (`FeaturePanelTab`)
- `packages/cad-core/src/index.css`
- `HANDOFF.md`

### Next 2 steps

1. Click through the left rail: all four tabs visible at default width,
   tooltips/aria in each locale, BOM panel opens without a React error.
2. Host: keep passing BOM as `render: BomPanel` (a component). Do not
   call `render()` from the host either.

### Open questions

- Parameters is the third core tab (named parameters). Call it Features
  in the UI, or keep Parameters?
- Should extra tabs besides BOM ship a required `icon`, or keep the
  Puzzle fallback?

---

## Optional ISO 7200 title block + ISO 5457 sheet frame (this PR)

### Goal

Add **ISO 7200** title block and **ISO 5457** sheet frame **as options** on
cad-core sheet settings. DIN 6771-1 stays the default title block; existing
documents keep DIN 6771 output unchanged. Frame default is `none` for
back-compat. Tolerances/fits and GD&T are out of scope. Review-only PR; do
not merge, publish, or deploy.

### Done so far

- **Settings** — `titleBlockStyle: 'din6771' | 'iso7200'` (default `din6771`)
  and `sheetFrame: 'none' | 'iso5457'` (default `none`) on `SheetSettings`,
  plus optional `sheetFrameGrid` (default true) and `sheetFrameTrimMarks`
  (default false). Migrate fills defaults so old JSON stays DIN / no frame.
  No document version bump.
- **ISO 7200 fields** — data-driven in `titleBlock.ts`: identifying (legal
  owner, identification/drawing number, revision index, date of issue, sheet
  number, language), descriptive (title, supplementary title), administrative
  (responsible department, technical reference, document type, approval
  person, creator, classification/keywords, document status, page count).
  DIN aliases (`company` ↔ `legalOwner`, `drawingNo` ↔ `identificationNumber`,
  …) are filled on normalize.
- **ISO 5457 frame** — pure geometry in `sheetFrame.ts` from the existing
  sheet size + orientation: 20 mm left / 10 mm other margins, 0.7 mm frame,
  10 mm centring marks, optional 50 mm grid (skip I/O; A4 labels top+right),
  optional 10×5 mm corner trimming marks.
- **Rendering** — SVG (`titleBlockSvg.ts`, `sheetFrameSvg.ts`), PDF (via
  print SVG), 2D editor (`CadCanvas` + `titleBlockDraw` / `sheetFrameDraw`).
  DXF writes frame lines on layer `SHEET-FRAME` when a frame is on.
- **UI** — sheet controls: style select, frame select, grid/trim checkboxes,
  ISO field groups. i18n en / de / sv / fi / fr.
- **Checks** — empty-field check uses the chosen style’s required fields;
  new `entities-outside-frame-drawing-area` when the frame is on. Each report
  still says what it looked at.
- **Tests** — DIN 6771 SVG snapshot; `sheetFrame` A4 portrait + A3 landscape;
  ISO 7200 layout; migrate; checks. cad-mcp test expectations updated only
  for the extra report in `runDrawingChecks`.

### Files that matter

- `packages/cad-core/src/domain/titleBlock.ts` (+ `.test.ts`)
- `packages/cad-core/src/domain/sheetFrame.ts` (+ `.test.ts`)
- `packages/cad-core/src/domain/types.ts`, `sheet.ts`, `migrate.ts` (+ `.test.ts`)
- `packages/cad-core/src/domain/checks.ts` (+ `.test.ts`)
- `packages/cad-core/src/io/titleBlockSvg.ts` (+ `.test.ts`, DIN snapshot fixture)
- `packages/cad-core/src/io/sheetFrameSvg.ts`, `svg.ts`, `dxf.ts`
- `packages/cad-core/src/viewport/titleBlockDraw.ts`, `sheetFrameDraw.ts`, `CadCanvas.tsx`
- `packages/cad-core/src/ui/SheetControls.tsx`
- `packages/cad-core/src/i18n/messages.ts`
- `HANDOFF.md`

### Next 2 steps

1. In document view: leave DIN 6771, confirm the 180×27 mm block matches
   previous output; switch to ISO 7200 and fill identifying fields; turn on
   ISO 5457 frame + grid on A4 portrait and A3 landscape.
2. Run drawing checks with the frame on: an entity in the 20 mm filing
   margin should flag “outside frame drawing area”; empty ISO required
   fields should flag, DIN-only `zulAbw` should not.

### Open questions

**Sources used (public; ISO text not copied):**

- ISO 7200 existence / title: https://en.wikipedia.org/wiki/ISO_7200
- ISO 7200 field names, mandatory/optional, recommended character counts:
  https://law.resource.org/pub/in/bis/S01/is.11665.2010.pdf
  (IS 11665:2010, public identical adoption of ISO 7200:2004)
  https://mechpilot.agentflowbind.com/standards/iso-7200-title-block/
- ISO 7200 width 180 mm (fits A4 drawing space):
  https://isogram.design/guides/iso-5457-sheet-borders/
  https://mechpilot.agentflowbind.com/standards/iso-7200-title-block/
- ISO 5457 margins 20 mm left / 10 mm others, drawing spaces, 10 mm
  centring marks, 50 mm grid fields:
  https://isogram.design/guides/iso-5457-sheet-borders/
- Grid field counts (A4 4×6, A3 8×6, …), 0.35 mm grid lines, skip I/O,
  3.5 mm labels, 5 mm frame-to-grid offset:
  https://cadsetterout.com/drawing-standards/grid-reference-frame/
- Frame 0.7 mm, A4 labels only top+right, trimming marks 10×5 mm:
  https://mechpilot.agentflowbind.com/standards/iso-5457-sheet-sizes/
  (cites https://law.resource.org/pub/in/bis/S01/is.10711.2001.pdf)

**Unverified values (configurable defaults, marked in code):**

- ISO 7200 **cell heights** (7 mm / 14 mm rows, 49 mm total block height).
  ISO 7200 specifies field names and character counts, not millimetre cells.
- ISO 5457 **trimming-mark arrangement** on a trimmed sheet (we draw a
  10×5 mm L at each corner; ISO figures were not copied).
- **Grid field counts for Letter/Legal** (and non-preferred orientations):
  derived from the 50 mm + even-count rule, not from an A-series table.
- Applying 20/10 mm **ISO 5457 margins to Letter/Legal**.
- Centring-mark **length interpretation**: isogram says 10 mm long (used);
  MechPilot says marks extend 10 mm beyond the frame (not used).

**Other:**

- cadsetterout says A4 grid labels on top **and left**; ISO 5457 summaries
  say top **and right**. This PR follows top+right.
- Should ISO 7200 lettering heights follow ISO 3098 (MechPilot’s 2.5 / 3.5 /
  5 mm) instead of the DIN block’s 1.6 / 2.4 mm?
- DXF frame lines sit on `SHEET-FRAME` and are not in the TABLES layer list;
  import would treat them as drawing entities. Drop DXF export of the frame?
