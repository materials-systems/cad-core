# HANDOFF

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

## Material Assignment + pluggable Material Library (this PR)

### Goal

Let users assign materials to 3D bodies and closed 2D outlines instead of
only a flat color. Keep cad-core 100% brand-neutral: built-in generic catalog,
optional host `MaterialLibraryConfig` / `MaterialProvider` for a live library
and browse link. Review-only PR; do not merge or publish.

### Done so far

- **Data model** — `CadMaterial` (`id`, `name`, `category`, `color`,
  `roughness`, `metalness`, `opacity?`, `densityKgM3?`, `libraryUrl?`,
  `metadata?`). Bodies store assignment on `doc.materials[featureId]`
  (`materialId` + `materialSnapshot`); closed 2D entities store the same
  fields on the entity. Host plugin extras on `doc.materials` are preserved.
  Custom appearance color still overrides the swatch. Solid hashes ignore
  materials.
- **Built-in catalog** — Aluminum 6061, Mild Steel, Stainless Steel 304,
  Brass, Oak Wood, Birch Plywood, ABS Plastic, Polycarbonate, Clear Glass,
  Concrete, Silicone Rubber. Zero network.
- **Pluggable provider** — `MaterialLibraryConfig` on `setCoreConfig`,
  `CadShell` `materials` prop, and `MaterialProvider`. Hosts pass
  `materials`, `searchMaterials`, `libraryUrl`, `libraryLabel`.
- **Inspector** — compact Material row (swatch + name / Custom color / None),
  searchable category-grouped picker, density readout, Browse link, live
  estimated mass (`g`/`kg`) when volume + density are known. Custom color
  picker stays beside the assignment.
- **Rendering** — 3D `MeshPhysicalMaterial` uses assigned PBR (color,
  roughness, metalness, opacity). Closed 2D outlines get a subtle tinted fill
  in CadCanvas and a matching fill mesh in the 3D sketch overlay.
- **i18n** — en / de / sv / fi / fr. Tests: assignment, JSON/undo
  persistence, mass, closed vs open eligibility.

### Files that matter

- `packages/cad-core/src/domain/materials.ts` (+ `.test.ts`)
- `packages/cad-core/src/domain/types.ts`, `features.ts`, `inspectorSelection.ts`
- `packages/cad-core/src/ui/MaterialPicker.tsx`, `MaterialLibraryContext.tsx`,
  `Inspector.tsx`
- `packages/cad-core/src/viewports/solidAppearance.ts`, `Viewport3D.tsx`
- `packages/cad-core/src/viewport/CadCanvas.tsx`
- `packages/cad-core/src/store/cadStore.ts`, `core/config.ts`, `App.tsx`
- `packages/cad-core/src/i18n/messages.ts`
- `HANDOFF.md`

### Next 2 steps

1. Click a rectangle in 2D, assign Aluminum from the picker, confirm a
   tinted fill, Undo restores None, JSON save/load keeps the snapshot.
2. Extrude, assign Mild Steel, confirm PBR shading and mass in the
   inspector; pick a custom color without unlinking; Clear material.

### Open questions

- Should face-level materials exist, or stay body-level + face color only
  (current)?
- When a host `searchMaterials` returns hits, should they replace the local
  catalog filter or merge (current: merge unique ids)?

---

## Section Slice View + Exploded View (this PR)

### Goal

Add two non-destructive 3D viewport inspection features to `packages/cad-core`:
a Section Slice clipping plane and an Exploded View for multi-body separation.
Visual only — never mutate B-Rep, mesh geometry, features, exports, or undo
history. Keep cad-core host-neutral. Review-only PR; do not merge or publish.
Do not touch `crates/` or `packages/cad-mcp`.

### Done so far

- **Section Slice** — View menu + Navigate toolbar / command palette toggle.
  Three.js `renderer.localClippingEnabled = true` and per-material clipping
  planes. Axis X/Y/Z, offset slider across the scene AABB (numeric readout in
  document units), flip-side, Reset/Off. Semi-transparent slice rectangle +
  outline. Model-space plane; does not write geometry or history.
- **Exploded View** — toggle + 0–100% slider. Bodies with 2+ unique feature
  ids offset radially from the assembly centroid, scaled by scene bounding
  radius × percent. Coincident centroids spread along +Z. 0–1 bodies: control
  disabled with “Needs 2+ bodies”. Offsets are `Object3D.position` only.
  Selection, hover, face overlays, line-view edges, and Instant3D callouts
  follow the visual offset.
- Catalog: `sectionSlice` and `explodedView` in `TOOL_CATALOG` (Navigate).
  Help lists them under a **3D View** group. i18n for en / de / sv / fi / fr.
- Tests: `sectionSlice.test.ts` (bounds, offset, flip, clip half-space,
  indicator size) and `explodedView.test.ts` (0–1 bodies, radial, coincident,
  centroid fallback).

### Files that matter

- `packages/cad-core/src/viewports/sectionSlice.ts` (+ `.test.ts`)
- `packages/cad-core/src/viewports/explodedView.ts` (+ `.test.ts`)
- `packages/cad-core/src/viewports/viewInspectionThree.ts`
- `packages/cad-core/src/viewports/Viewport3D.tsx`
- `packages/cad-core/src/viewports/Viewport3DChrome.tsx`
- `packages/cad-core/src/store/cadStore.ts`
- `packages/cad-core/src/tools/catalog.ts`, `domain/types.ts`
- `packages/cad-core/src/i18n/messages.ts`, `i18n/helpMessages.ts`
- `packages/cad-core/src/ui/help/helpCatalog.ts`
- `HANDOFF.md`

### Next 2 steps

1. Click through 3D: extrude two bodies, turn on Section Slice, sweep the
   offset, flip, confirm the plane outline tracks the cut and Undo is empty.
2. Set Exploded View to 100%, confirm bodies separate, selection/hover still
   hit the moved meshes, then combine with Section Slice.

### Open questions

- Should the clip plane follow exploded (world) bounds, or stay on the
  unexploded model AABB (current)?
- Toolbar Navigate still hosts the toggles (like Focus). Move them to a 3D-only
  chrome-only control and keep Help as the catalog, or leave both?

---

## Integration of today's 7 feature branches (this PR)

### Goal

Integrate all 7 feature branches from 2026-12-22 onto `main` in one
branch, preserving every feature and resolving overlapping UI (header,
toolbar, inspector, i18n) so they work together.

### Branches

1. SolidWorks-style 2D snapping
2. 3D Shell-out
3. Inline 2D/3D measurements
4. Help / Feature Tree & Icons
5. Click-only tool menus, labels, display mode, language dropdown
6. Unified Layers & Actions + sketch-on-face
7. Dense sketch/body parameter inspector

### Overlap notes

- `NeutralHeader` has both the language dropdown and the `?` Help button.
- Toolbar keeps click-only flyouts, small labels, persisted display mode,
  and the `?` Help button. Draw-group wake uses `beginSketch()` so
  sketch-on-face still applies.
- 3D pointer move keeps Instant3D body hover and sketch-on-face hover.

---

## SolidWorks-style 2D snapping and inference guides

### Goal

Upgrade 2D snapping in `packages/cad-core` so sketch tools feel like
SolidWorks: complete point/geometry snaps, collinear and H/V alignment
inference, dual-guide intersections, and thin dashed guide lines plus
snap glyphs/labels in the 2D canvas. Keep cad-core host-neutral. Review-only
PR; do not merge or publish.

### Done so far

- Extended `SnapKind` / `SnapResult` with `quadrant`, `intersection`,
  `collinear`, `alignment`, and optional `guides?: SnapGuide[]`.
- `snapPoint` now covers endpoint (line/rect/polyline/arc/spline/dimension),
  midpoint (including arc), center (circle/ellipse/arc **and** rect/pill),
  quadrant (circle/ellipse/arc-on-sweep), true intersections (seg–seg,
  seg–circle/arc, circle/arc–circle/arc), collinear/extension inference,
  H/V alignment (including `opts.from`), and dual-guide intersections.
  Exact geometry snaps still beat inference / nearest / grid. `ignoreIds`
  skips the whole object-snap set. Perpendicular snaps emit a guide from
  `from` to the foot.
- `CadCanvas` draws each guide as a 1px dashed line (`setLineDash([4, 4])`)
  with a small source marker, plus compact glyphs and labels (`END`, `MID`,
  `CEN`, `QUA`, `INT`, `COL`, `ALN`, `PER`, `NEA`, `GRID`).
- All existing 2D tools / handle drags that already call `snapPoint` pick
  this up with no call-site changes.
- Tests: `packages/cad-core/src/viewport/snap.test.ts`.

### Files that matter

- `packages/cad-core/src/domain/types.ts` — `SnapKind`, `SnapGuide`, `SnapResult`
- `packages/cad-core/src/viewport/snap.ts` — snap math + `snapKindLabel`
- `packages/cad-core/src/viewport/snap.test.ts`
- `packages/cad-core/src/viewport/CadCanvas.tsx` — dashed guides + glyphs/labels
- `HANDOFF.md`

### Next 2 steps

1. Click through 2D draw + handle-drag: confirm dashed H/V/collinear guides
   appear, dual guides meet at the inferred intersection, and END/MID/CEN/INT
   still win when the cursor is on those points.
2. Optional: ellipse–line intersections, spline nearest, and 3D-viewport
   sketch-handle snap parity.

### Open questions

- Should on-segment line snaps show `COL` (current, with a guide) or keep
  `NEA` and reserve `COL` for true extensions only?
- Should alignment refs include quadrant points, or stay endpoints / mids /
  centers (current)?
- Is a dedicated `INT` glyph+label wanted when two inference guides cross,
  or is `ALN` / `COL` with two guides enough (current)?


---

## 3D Shell feature

### Goal

Add a parametric 3D **Shell** (hollow solid) feature in `packages/cad-core`:
wall thickness, inward/outward direction, optional open faces, OCCT
`MakeThickSolid` rebuild, toolbar/inspector/feature-tree UI, and tests.
Keep cad-core host-neutral. Review-only PR; do not merge or publish.
Do not touch `crates/` or `packages/cad-mcp`.

### Done so far

- Domain: `ShellFeature` keeps `sourceFeatureId` (same body ref as fillet/
  chamfer). Added `direction` (`inward` | `outward`, default inward),
  `openFaceKeys` (FaceRef keys), and kept legacy `faceIndices`.
  Migrate maps aliases `targetBodyId` → `sourceFeatureId` and
  `thickness` → `thicknessMm`. Older inward+index hashes still hit BREP cache.
- OCCT: closed shells offset+cut (negative offset inward, positive outward)
  so the result is the wall solid, not the inner core. Open faces call
  `MakeThickSolidByJoin` via occt-wasm `shell` (positive thickness = inward
  on that API) and resolve faces by `openFaceKeys` then legacy indices.
  Failed shells surface a feature-tree error and do not consume the prior body.
- UI: custom `SolidShellIcon`, i18n (en/de/sv/fi/fr), Shell inspector
  (thickness, inward/outward, open-face chips, 3D face pick, Apply/Cancel),
  feature-tree kind icons, `SHELL t` command macro.
- Tests: `features.shell.test.ts` (domain/normalize/hash), geometry
  regression (closed inward/outward + open-top keys), `occtShell.selftest.ts`.

### Files that matter

- `packages/cad-core/src/domain/types.ts` — `ShellFeature` / `ShellDirection`
- `packages/cad-core/src/domain/features.ts` — create/normalize/offset sign
- `packages/cad-core/src/domain/migrate.ts`
- `packages/cad-core/src/domain/features.shell.test.ts`
- `packages/cad-core/src/kernel/occtGeometry.ts` — `shellSolid`
- `packages/cad-core/src/kernel/occtClient.ts` — `occtShellSolid`
- `packages/cad-core/src/kernel/occtShell.selftest.ts`
- `packages/cad-core/src/viewports/rebuildFeatures.ts`
- `packages/cad-core/src/viewports/Viewport3D.tsx` — face pick overlay
- `packages/cad-core/src/ui/FeaturePanel.tsx` — ShellParams + tree icons
- `packages/cad-core/src/tools/icons.tsx` — `SolidShellIcon`
- `packages/cad-core/src/i18n/messages.ts`

### Next 2 steps

1. Click-through: extrude a box, Shell 2 mm inward, pick the top face, confirm
   an open-top cup; fillet an edge on the shelled result.
2. Confirm a pre-existing JSON with `{ kind: "shell", sourceFeatureId, thicknessMm, faceIndices }` still opens and rebuilds.

### Open questions

- Body ref stays `sourceFeatureId` (fillet/chamfer convention). Aliases
  `targetBodyId` / `thickness` are accepted on migrate only — should new
  writes also emit those aliases?
- Apply/Cancel in the inspector finish pick mode / undo the last history
  step; they do not use a separate draft buffer. Is that enough, or should
  Shell stay uncommitted until Apply?
- Open-face pick rays against the source overlay so keys stay stable after
  the shell rebuilds. Outward shells can look slightly offset from the
  result skin.


---

## Instant2D / Instant3D inline measurements

### Goal

When highlighting or selecting 2D drawing entities and 3D bodies/features in
`packages/cad-core`, show SolidWorks Instant2D/Instant3D-style live measurement
callouts on the viewport. Selected measurements are editable inline (document
units, optional `mm`/`cm`/`m` suffix). Enter commits one undo step through the
existing document/history path so dependent 3D features rebuild; Escape cancels.
Invalid / non-positive values are rejected. Inspector fields and 2D drag handles
keep working. Review-only PR; do not merge or publish. Do not touch `crates/` or
`packages/cad-mcp`.

### Done so far

- **2D (`CadCanvas` + `inlineMeasurements.ts`)** — Hover and selection of line,
  rect, circle, ellipse, pill, arc, polyline segments, and dimensions show
  on-canvas callouts (length, width/height, radius/diameter, sweep). Multi-select
  collapses to a combined bounding box. Click a selected pill to type a value.
  Hover is a subtle accent stroke; selection stays the existing blue + handles.
- **3D (`Viewport3D` + `featureMeasurements.ts`)** — Hover/select of a body or
  feature shows projected callouts: extrude depth, revolve angle, fillet radius,
  chamfer distance, hole diameter/depth, pattern spacing, and body L×W×H.
  Parameter-bound fields are read-only. Clicking an editable pill patches the
  feature (undo + rebuild). Multi-body selection shows the union bbox only.
- **Shared overlay** — `MeasurementCallouts` HTML pills (theme tokens; 3D
  viewport uses a dark treatment). Parse/apply reuse `parseFieldInput` /
  `applyEntityField`.
- Tests: `inlineMeasurements.test.ts`, `featureMeasurements.test.ts`,
  `MeasurementCallouts.test.tsx` (click-to-edit survives the opening
  mousedown; Enter commits; non-positive values are rejected and leave
  the input open).
- Callouts sit outside the geometry (outward from the entity centre;
  radius beyond the rim) so they do not cover drag handles.
- Focus no longer infinite-loops: `setCanvasSize` is identity-stable,
  and the Focus effect keys only on `viewFocusNonce`.
- Host-neutral: no MCP keys, no product branding.

### Files that matter

- `packages/cad-core/src/domain/inlineMeasurements.ts`
- `packages/cad-core/src/domain/inlineMeasurements.test.ts`
- `packages/cad-core/src/domain/featureMeasurements.ts`
- `packages/cad-core/src/domain/featureMeasurements.test.ts`
- `packages/cad-core/src/ui/MeasurementCallouts.tsx`
- `packages/cad-core/src/ui/MeasurementCallouts.test.tsx`
- `packages/cad-core/src/viewport/CadCanvas.tsx`
- `packages/cad-core/src/viewports/Viewport3D.tsx`
- `packages/cad-core/src/viewports/solidAppearance.ts` (hover glow)
- `packages/cad-core/src/index.css`

### Next 2 steps

1. Click through 2D: hover a line/rect/circle, select, click a pill, type a
   length with `cm` suffix, Enter, Undo. Confirm inspector and handles still
   match. Multi-select two entities and confirm a single bbox pair.
2. In 3D: extrude a profile, hover the body (bbox + depth), select, edit depth
   inline, confirm rebuild. Fillet/hole if present. Confirm hover glow does not
   fight the selection color.

### Open questions

- Typing a line length still keeps the start point (same as inspector). Midpoint
  scaling was left as the previous open question.
- Should 3D face/edge picks show edge length when OCCT polylines are available,
  or stay at body/feature params + cylindrical-face radius (current)?
- Polyline with more than 8 segments shows total length + bbox instead of every
  segment, to avoid clutter.


---

## Help / Feature Tree & Icons Reference

### Goal

Add an in-app Help / Feature Tree & Icons Reference to `cad-core`, opened
from a `?` (Help) button in the toolbar **and** the top header bar, with
language switching. Show how the feature tree is organized, list tree
actions with their real icons, and render every cad-core tool from the
live icon components (no duplicated SVG). Keep cad-core host-neutral.
Review-only PR; do not merge or publish.

### Done so far

- Toolbar `?` button (CircleHelp) in the actions group, and the same
  control on the right of the top header bar, open one shared Help
  drawer (`helpOpen` in the cad store). Close via the header button,
  backdrop click, or Escape (capture-phase, so it does not also cancel
  the current tool).
- Feature tree overview: document & parameters, layers & sketch planes,
  feature history, bodies — plus reorder / delete / rollback / suppress
  with the same Lucide icons the Features panel uses.
- Filterable tool & icon reference built from `TOOL_CATALOG` (parent tools
  and subtools reuse catalog icon components). Extra rows for Layers &
  Visibility and App Bar use the same icons as those chrome surfaces.
  Groups: All, Navigate, 2D Sketch, Modify, Boolean 2D, Constraints,
  3D Features, 3D Boolean, Layers & Visibility, App Bar.
- Language switcher in the Help header calls `writeSharedLocale` so the
  rest of the app stays in sync. Help copy is translated for en / de / sv /
  fi / fr. Missing 3D tool i18n rows (measure, chamfer, loft, …) were added
  so every catalog tool has a localized name and description.
- Tests: catalog identity + filter, locale key completeness, overlay
  open/filter/language, toolbar Help button, header Help button.

### Files that matter

- `packages/cad-core/src/ui/help/helpCatalog.ts` — reference data, groups, filter
- `packages/cad-core/src/ui/help/HelpOverlay.tsx` — drawer UI + store host
- `packages/cad-core/src/ui/Toolbar.tsx` — toolbar Help button
- `packages/cad-core/src/core/slots/NeutralHeader.tsx` — header Help button
- `packages/cad-core/src/App.tsx` — shared Help overlay host
- `packages/cad-core/src/i18n/helpMessages.ts` — Help strings per locale
- `packages/cad-core/src/i18n/messages.ts` — merge Help UI + missing tool rows
- `packages/cad-core/src/index.css` — Help overlay styles
- `packages/cad-core/src/ui/help/*.test.ts(x)`, `i18n/helpMessages.test.ts`,
  `ui/Toolbar.test.tsx`, `core/slots/NeutralHeader.test.tsx`

### Next 2 steps

1. Click through the Help drawer in 2D and 3D: confirm icons match the
   toolbar, group chips filter, language switch updates the shell, Escape
   closes Help without resetting the active tool.
2. Decide whether Help should also list 3D chrome menus (Model / Select /
   Sketch / View / Display) and status-bar Aids, or stay toolbar + feature
   tree + layers as in this PR.

### Open questions

- Should 2D/3D viewport mode (text buttons, not icons) appear in App Bar?
- English still uses “Mirror” for both sketch mirror and feature mirror;
  groups distinguish them. Use a distinct 3D label?
- Command-palette letter shortcuts (V, L, …) are 2D-only today; Help still
  shows them on those tools.


---

## Click-only tool groups + labels under icons

### Goal

Change the cad-core tool menu so groups and subtool flyouts never open
on hover. Expand and collapse only on click. Show the localized tool
name under each icon on group buttons, tool buttons, and subtool
buttons. Keep cad-core host-neutral. Review-only PR; do not merge or
publish.

### Done so far

- Tool groups toggle on click of the group button. Hover / `onMouseEnter`
  does not expand them. Click outside, `Escape`, or picking a subtool
  closes the open group (Escape closes a subtool flyout first).
- Subtool flyouts (Select, Line, Circle, Spline, …) open on click of the
  parent tool, not hover, and close the same way.
- Each group button, catalog tool, and subtool shows its i18n label
  (`msg.groups` / `msg.tools` / `msg.subtools`) under the icon in a
  9px two-line-clamped caption, gated by a persisted display mode.
- Tool-button display setting (`cad.toolButtonDisplay`, default
  **Text and icons**): **Icons only**, **Text and icons**, **Text only**.
  A compact select on the toolbar applies it to group buttons, tools,
  and subtool flyouts.
- Header language dropdown on `NeutralHeader`, wired to
  `writeSharedLocale` so the whole UI updates immediately and persists.
- File/undo/command actions stay icon-only with tooltips (those `ui.*`
  strings are sentences, not tool names).
- Pin-on-click and hover-grace timers were removed; expansion is session
  click state only.
- Tests: `Toolbar.test.tsx`, `toolButtonDisplay.test.ts`,
  `NeutralHeader.test.tsx`.

### Files that matter

- `packages/cad-core/src/ui/Toolbar.tsx` — click menus + labels + display
- `packages/cad-core/src/ui/Toolbar.test.tsx`
- `packages/cad-core/src/ui/toolButtonDisplay.ts`
- `packages/cad-core/src/core/slots/NeutralHeader.tsx`
- `packages/cad-core/src/core/slots/LanguageSwitcher.tsx`
- `packages/cad-core/src/i18n/messages.ts`
- `packages/cad-core/src/index.css` — labeled tool button layout
- `packages/cad-core/src/components/ui/button.tsx` — toolbar size

### Next 2 steps

1. Click through 2D: open Navigate, confirm hover does nothing, pick
   Select → Lasso, confirm the flyout and group close.
2. Open 2D / Modify groups with longer labels (Dimension, Coincident,
   German locale) and confirm captions stay two lines without clipping
   the icon.

### Open questions

- File/undo buttons are still icon-only; should they get truncated
  captions from `msg.ui` as well?
- Should the group that contains the active tool stay expanded until
  another tool is picked, or remain click-only as implemented?


---

## Unified Layers & Actions + Sketch on 3D Face

### Goal

Merge the separate Layers panel and Actions/Features panel into one
unified tree in `packages/cad-core`, and add SolidWorks-style sketch-on-face:
select a 3D body, hover/select a face with a clear highlight, then start a
2D sketch to auto-create a sketch layer aligned to that face. Keep cad-core
host-neutral. Review-only PR; do not merge or publish.

### Done so far

- **Unified Layers & Actions view** — one left-rail panel. Layers/sketch
  planes are parent nodes; associated sketches and 3D features nest under
  the layer they live on. Layer visibility/lock/hide-plane controls and
  feature reorder / delete / rollback / suppress stay in the same tree.
  Host `featurePanelTabs` still render as extra tabs.
- **Layer↔action model** — `buildLayerActionTree(doc)` (pure) groups
  feature trees by the sketch plane of each root. Join/cut stays under the
  target body; the cut sketch stays on its own layer. Unassigned features
  (no sketch/entities) list under “Other features”.
- **Sketch on 3D face** — selecting a body, then hovering a face, shows a
  cyan hover overlay (distinct from the blue/green selected-face overlay).
  Clicking a face of the selected body selects that face. Starting 2D
  sketch (toolbar 2D or Draw group) while a planar face is selected
  auto-creates a custom sketch layer from the face origin/normal/basis and
  switches to 2D. Existing XY/XZ/YZ sketching and saved documents are
  unchanged when no planar face is selected.
- Tests: `layerActionTree.test.ts`, `sketchOnFace.test.ts`, plus hover/
  body-then-face selection helpers in `sceneSelection.test.ts`.

### Files that matter

- `packages/cad-core/src/domain/layerActionTree.ts` (+ `.test.ts`)
- `packages/cad-core/src/domain/sketchOnFace.ts` (+ `.test.ts`)
- `packages/cad-core/src/domain/sceneSelection.ts` (hover / body→face)
- `packages/cad-core/src/ui/FeaturePanel.tsx`, `LayerPanel.tsx` (`LayerTreeRow`)
- `packages/cad-core/src/App.tsx`, `ui/Toolbar.tsx`
- `packages/cad-core/src/viewports/Viewport3D.tsx`, `facePick.ts`
- `packages/cad-core/src/store/cadStore.ts` (`beginSketch`, `addLayerOnFace`)

### Next 2 steps

1. Click through 3D: select a body, hover faces (cyan), click a planar
   face (green), press 2D — confirm a Face N layer appears under Layers &
   Actions and the 2D canvas is on that plane.
2. Confirm host `featurePanelTabs` (BOM, etc.) still switch in the unified
   panel, and layer eye menu options are unchanged.

### Open questions

- Should clicking 2D with a *non-planar* face selected stay on the active
  standard plane (current) or refuse with a hint?
- Should a second sketch on the same face reuse the existing Face layer
  or always create a new one (current: always new, like SolidWorks)?


---

## Dense sketch / body parameter inspector

### Goal

Make the inspector (and 3D body feature-parameter editor) much denser, like
a SolidWorks / Fusion / Plasticity property manager: compact rows, paired
X/Y · W/H grids, smaller labels and numeric inputs. Keep every existing
editable field, units, validation, theme tokens, and Enter / blur / Escape
behavior. cad-core only; host-neutral. Review-only PR; do not merge or
publish.

### Done so far

- Inspector fields are single-line label+control rows (`inspector-field`)
  instead of stacked label-above-input cards.
- Sketch geometry fields group into two-up grids: W/H, X/Y, start/end XY,
  radius/diameter, start/end angles, polyline/spline vertex XY. Unpaired
  values (length, bulge, …) stay full width.
- Body / face / sketch inspect cards: compact header, volume+area pair,
  four-up sketch stats (Ent / Closed / Dim / Con), smaller color swatch.
- Stroke row is Line style · Thickness · Color on one line.
- Document name+unit, sheet size+orientation, and title-block toggles share
  rows. Title-block fields use a 2-column grid.
- 3D feature params (`.field`) are the same compact label+input row. Natural
  pairs (array X/Y, hole U/V, pattern counts/spacing, edge-move ΔX/ΔY/ΔZ)
  sit in `param-pair` / `param-triple` grids. Inputs use `--panel` / `--ink`
  / `--line` tokens.
- Keyboard on `DimInput` is unchanged: Enter / blur commit, Escape cancel.
- Tests: `inspectorLayout.test.ts`, `Inspector.test.tsx` (pairing + Enter /
  Escape + sketch stats / body pair).

### Files that matter

- `packages/cad-core/src/ui/Inspector.tsx`
- `packages/cad-core/src/ui/inspectorLayout.ts`
- `packages/cad-core/src/ui/inspectorLayout.test.ts`
- `packages/cad-core/src/ui/Inspector.test.tsx`
- `packages/cad-core/src/ui/SheetControls.tsx`
- `packages/cad-core/src/ui/FeaturePanel.tsx` (feature param grids)
- `packages/cad-core/src/components/ui/panel.tsx` (`PanelField`)
- `packages/cad-core/src/index.css`

### Next 2 steps

1. Click a rectangle, a circle, and an extrude body: confirm W/H · X/Y and
   volume/area sit on one row each, and typing a width still commits on
   Enter and reverts on Escape.
2. Optional: driven-dimension overlay and 3D-viewport sketch-handle parity
   (still open from the previous inspector-edit PR).

### Open questions

- Should typing a line length keep the start point (current) or the
  midpoint?
- Compact labels use short text (Box, Area, Ent) with the full name on
  `title`; worth a locale pass?


---

## Bob-inspired cad-mcp upgrades (previous)

### Goal

Upgrade `@materialssystems/cad-mcp` with a one-screen help/spec grammar
and bundled `SKILL.md`, a machine-readable 2D check report after every
drawing operation, and a non-interactive CLI that shares one operation
layer with the MCP server. Keep cad-core host-neutral (no MCP keys in
core). Do not start 3D kernel Phase 1. Review-only PR; do not merge or
publish.

### Done so far

- Shared operation layer (`operations.ts`) with two thin front-ends:
  MCP `server.ts` and CLI `cli.ts`. `cad-mcp` with no args is still
  MCP stdio; any op name runs the CLI.
- `help` / `spec` print the full tool grammar, parameters, and examples
  on one screen (≤ 60 lines). Bundled agent skill: `packages/cad-mcp/SKILL.md`.
- Every drawing op returns JSON `checks`: 2D closed/open outlines,
  bounding box, out-of-sheet, overlaps, dimension mismatch, plus the
  full cad-core drawing-check `reports` from PR #4. `couldNotCheck` is
  set when a check did not run. `threeD` is explicitly out of scope.
- Tests: help output, check-report shape, CLI/MCP parity (same op names,
  CLI flags parse to the same args MCP schemas accept).

### Files that matter

- `packages/cad-mcp/src/spec.ts` — grammar / HELP_TEXT
- `packages/cad-mcp/src/operations.ts` — shared ops
- `packages/cad-mcp/src/checks.ts` — per-op JSON check report
- `packages/cad-mcp/src/cli.ts` — non-interactive CLI
- `packages/cad-mcp/src/server.ts` — MCP front-end
- `packages/cad-mcp/SKILL.md`
- `packages/cad-mcp/src/*.test.ts`
- `packages/cad-mcp/README.md`

### Next 2 steps

1. Review help text and check-report field names against agent callers;
   add a `set_sheet` op if document-mode overflow checks need to be
   reachable without editing JSON.
2. Optional: persist MCP sessions to `--doc` as well, or add stdin
   pipelines (`cad-mcp add_entities --json -`).

### Open questions

- Should the default CLI `--doc` file live in cwd
  (`cad-mcp-drawing.json`) or require an explicit path?
- Is title-block emptiness a named `checks` slice, or is `reports[]`
  enough (current)?
- Agents may want `--raw` on `export_drawing` to print DXF/SVG without
  the JSON wrapper.

---

## Inspector dimensions + 2D drag handles (previous)

### Goal

Let a selected sketch object’s dimensions be typed in the inspector
(Enter / blur apply, Escape cancels) and dragged in the 2D viewport via
handles, using the existing document/history path so dependent 3D
features rebuild.

### Done so far

- Inspector entity cards are editable fields (document unit; optional
  `mm`/`cm`/`m` suffix). Invalid or non-positive sizes are rejected.
- Select-tool handles on the selected object only: line endpoints + body,
  rect/pill corners and edge midpoints + body, circle rim radius + centre,
  ellipse rx/ry + centre, arc ends/radius/centre, polyline vertices,
  spline control points, dimension ends, text origin.
- Drag uses grid/object/ortho snap (ignores self), live length/position
  readout, one undo step per gesture (`setDocLive` + `commitGesture` +
  `solveConstraints`). Escape restores the pre-drag document.
- DXF `shownText` (when present) still appears on the dimension card
  alongside the editable measured length/offset fields.
- Tests: `packages/cad-core/src/domain/entityEdit.test.ts`.
- Rust kernels / WASM API unchanged.

### Files that matter

- `packages/cad-core/src/domain/entityEdit.ts` — parse/apply + handle math
- `packages/cad-core/src/domain/entityEdit.test.ts`
- `packages/cad-core/src/ui/Inspector.tsx` — `DimInput` + field list
- `packages/cad-core/src/viewport/CadCanvas.tsx` — draw/hit/drag handles
- `packages/cad-core/src/viewport/snap.ts` — `ignoreIds` while dragging

### Next 2 steps

1. Optional: driven-dimension overlay (double-click like constraints)
   and 3D-viewport sketch-handle parity.
2. Decide whether typing a line length should keep the start point
   (current) or the midpoint.

### Open questions

- Should typing a line length keep the start point (current) or the
  midpoint?
- Should a locked layer block inspector edits as well as handles?
- Multi-selection: handles draw on every selected entity; only one
  drags at a time.

---

## ASCII DXF import, drawing checks, and agent package (previous)

### Goal

Execute the cad-core gaps plan after the AutoCAD MCP Pro comparison: ASCII DXF import (and spline/text export), a separate agent-tool package, drawing checks, then document DWG as outside conversion. Do not merge, publish npm, or deploy.

### Done so far

1. **DXF import + export gaps** — ASCII DXF reader maps LINE, CIRCLE, ARC, LWPOLYLINE, POLYLINE, SPLINE, TEXT, MTEXT, DIMENSION (linear/aligned), INSERT (exploded), and axis-aligned ELLIPSE. Layers and line styles are kept. Skipped types are counted. Export writes SPLINE, TEXT, and DIMENSION. Editor Open (launch + command palette) accepts JSON and DXF. Tests: cad-core round-trip and `packages/cad-core/src/io/fixtures/other-cad-sample.dxf`. Binary DXF is rejected.

2. **Agent interface** — New package `@materialssystems/cad-mcp` (stdio). Tools: `create_drawing`, `add_entities`, `list_entities`, `set_title_block`, `run_checks`, `export_drawing`. No agent-protocol code in cad-core. Headless API is `@materialssystems/cad-core/headless`. Original tools; not a port of other CAD agent servers. OpenCascade WASM is browser/Vite-worker only, so 3D and STEP are not offered.

3. **Drawing checks** — Empty title-block fields, entities outside the sheet, open outlines that look intended to be closed, dimension shown-vs-measured, duplicate/overlapping entities. Each report says what it looked at and when it could not check.

4. **Drafting standards** — Left unbuilt (see below).

5. **Sheet generators** — Left unbuilt (see below).

6. **DWG** — Documented: convert to ASCII DXF with an outside converter (e.g. ODA File Converter), then import. No DWG library. LibreDWG not linked (GPL-3.0 vs Apache-2.0).

### Files that matter

- `packages/cad-core/src/io/dxfParse.ts`, `dxfImport.ts`, `dxf.ts`, `openDocument.ts`
- `packages/cad-core/src/io/fixtures/other-cad-sample.dxf`
- `packages/cad-core/src/io/dxf.test.ts`
- `packages/cad-core/src/domain/checks.ts`, `checks.test.ts`
- `packages/cad-core/src/headless.ts`
- `packages/cad-core/src/ui/CommandPalette.tsx`, `core/slots/NeutralLaunch.tsx`, `routing.tsx`
- `packages/cad-mcp/` (session, server, tests, README)
- `packages/cad-core/README.md` (open/DWG/checks)

### Next 2 steps

1. Review DXF mapping on real AutoCAD/LibreCAD files (INSERT nested, DIMENSION variants).
2. If a licensed source for ISO 7200 / 5457 / fits / GD&T tables is available, add those as optional standards; otherwise keep them unbuilt.

### Open questions

- **ISO tables:** No source we are allowed to copy was available in this repo. Size/fit/GD&T tables were not invented.
- **Sheet generators:** Mechanical views, floor plans, and P&ID need real symbol libraries and projection pipelines. Not started.
- **OCCT in Node:** cad-core loads WASM via Vite `?url` + worker. Agent package does not promise 3D/STEP.
- **Binary DXF:** Still out of scope; not seen as required by the included sample.

---

## Compact 3D chrome and per-layer visibility (previous)

### Goal

Compact the stacked 3D viewport chrome + status bar into one thin icon-menu
row, keep every previous command reachable (including 2D status/aids), and
add a per-layer visibility dropdown on the layer eye so the sketch-plane
**fill and outline** can be hidden in both 2D and 3D while that layer’s
lines and objects stay.

### Done so far

- 3D chrome (`viewport-3d-chrome`) portals into the shared status bar.
  One row of icon menus: Model, Select, Sketch, View, Display, File.
  Hover shows the menu name; click opens the dropdown. Keyboard shortcuts
  are unchanged. `ViewportChromeSlot` still renders at the end of the
  chrome; `StatusBarSlot` still renders on the status bar.
- Status bar (2D and 3D): short status, coordinates, zoom; OSNAP / SNAP /
  GRID / ORTHO live in an Aids menu. Line-style toggles still appear when
  a 2D entity is selected.
- Layer eye is a dropdown (not a toggle) with:
  - **Show** — plane fill + outline + content
  - **Hide layer & content** — `visible: false` (plane and entities)
  - **Hide layer only** — `showPlane: false`, entities stay (`visibleEntities`)
  - **Show only this layer & content** — isolate this layer
  - **Show all layers** — companion of isolate; restores `visible` on every
    layer and leaves per-layer `showPlane` as-is
- 2D `CadCanvas` and 3D `addLayerPlanes` both skip the plane **fill and
  outline** when `layerShowsSketchPlaneRect` is false. The global Plane
  cycle (off / active layer / all) remains in the Sketch menu. It does
  not conflict: it is a 3D overlay filter ANDed with `showPlane`. 2D never
  had that cycle; per-layer hide applies in 2D regardless.

### Files that matter

- `packages/cad-core/src/ui/ChromeMenu.tsx` — click menus + chrome host
- `packages/cad-core/src/ui/StatusBar.tsx`, `Viewport3DChrome.tsx`,
  `viewports/Viewport3D.tsx`, `App.tsx`, `index.css`
- `packages/cad-core/src/ui/LayerVisibilityMenu.tsx`, `LayerPanel.tsx`
- `packages/cad-core/src/domain/layers.ts`, `domain/types.ts` (`showPlane`)
- `packages/cad-core/src/viewport/CadCanvas.tsx`
- `packages/cad-core/src/store/cadStore.ts` (`applyLayerVisibility`)

### Next 2 steps

1. Click through 2D and 3D: hide layer only on the active layer and
   confirm the blue fill + dashed outline disappear while sketch lines
   remain; hide layer & content and confirm lines go too.
2. Resize a narrow window and confirm the merged 3D bar stays one row
   (hint truncates) and menus still open upward from the status bar.

### Open questions

- Should 2D also honor the global Plane cycle (off / active / all), or
  stay per-layer-only as it is today?
- Isolate currently sets other layers to `visible: false` (hides their
  content too), matching “show only this layer & content”.

---

## Phase 0: 3D kernel foundations (previous)

Plan: cad-core 3D geometry kernel, revision 2. Phase 0 only. No solid
operations. Christian approved execution; this is not permission to merge.

### Goal

Add `crates/cad-kernel-3d` and `crates/cad-geom-curves` (Apache-2.0) with
math types, a validator skeleton, a native serialization format, a test
harness layout, a version/capability API, WASM output in a separate folder,
and written tolerance / provenance decisions. Do not change the 2D kernel
or editor modelling features.

### Done so far

- Workspace members: `crates/cad-geom-curves`, `crates/cad-kernel-3d`.
- Shared curve layer: lines, arcs, circles, ellipses; frames; 2D-on-plane
  and space curves; evaluation, derivatives; chord-tolerance tessellation;
  unit tests.
- 3D crate module skeleton (`api`, `wasm`, `math`, `geom`, `topo`, `ops`,
  `mesh`, `exchange`, `provenance`, `validate`). Empty operations list.
- `kernel3d_version` / `kernel3d_capabilities` (API version 0, no ops).
- Native JSON format `cad-kernel-3d-native` v0; empty-model round trip.
- Validator skeleton (id / cycle checks; empty model is valid).
- `TOLERANCES.md`, `DECISIONS.md` (including provenance / stable ids
  across direct edits).
- `pnpm build:wasm3d` → `packages/cad-core/src/kernel3d/pkg/`.
- 2D kernel crate, WASM API, and `packages/cad-core/src/kernel/pkg` left
  unchanged.

### Files that matter

- `crates/cad-geom-curves/`
- `crates/cad-kernel-3d/` (`src/`, `TOLERANCES.md`, `DECISIONS.md`, `tests/`)
- `Cargo.toml` (workspace members)
- `package.json` (`build:wasm3d` only; package versions not bumped)
- `packages/cad-core/src/kernel3d/pkg/`
- `HANDOFF.md`, `THIRD_PARTY_NOTICES`, root `README.md`

### Next 2 steps

1. Christian reviews the skeleton, documents, and the Phase 0 defaults
   below; change them here if he disagrees.
2. Phase 1 (separate PR, not this one): faceted extrude/revolve, simple
   booleans, curve-profile input tessellated to polygons, planar direct
   edits, tessellation with face/edge ids. Do not start that in this PR.

### Open questions

Defaults used because Christian has not answered. He can change them:

1. Crate name: **cad-kernel-3d**.
2. 3D crate **does not** depend on `cad-kernel` in Phase 0. 2D public WASM
   API unchanged.
3. **No** CI workflow added.
4. **No** truck or other kernel crates. Own code only.
5. Shared curve layer is **crates/cad-geom-curves**.
6. Curve layer represents plane-placed and spaceless curves. **No** 3D
   sketch document feature in the editor.
7. **Do not** move or change `faceOffset`, `edgeMove`, `imprint`.

Also recorded in `DECISIONS.md`: curve layer reaches TypeScript later
**through the 3D WASM**, not a second WASM package.

### Added in this PR

- `crates/cad-geom-curves` (Apache-2.0, no third-party deps)
- `crates/cad-kernel-3d` (Apache-2.0)
- WASM build `build:wasm3d` and committed `kernel3d/pkg`
- Tolerance and decision docs; provenance id scheme
- Version/capability API and tests
- `serde_json` (MIT OR Apache-2.0) for native serialization; wasm-bindgen /
  serde / serde-wasm-bindgen / console_error_panic_hook as in the 2D crate

### Still missing

- All solid operations (extrude, revolve, boolean, …)
- Curve profiles, Euler operators, body tessellation
- Robust predicates, STEP, fillets, editor backend slot
- WASM exports for curve eval/tessellate (native tests only in Phase 0)
- CI test workflow (explicitly not added)
- Splines

---

## npm 0.1.0 release (previous)

### Goal

Make cad-core installable from npm as **0.1.0** (`@materialssystems/*`),
set the LGPL written-offer contact to hello@materials.systems, and
relicense our 2D kernel crate/WASM package from MIT to Apache-2.0 without
changing runtime behaviour.

### Done so far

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

### Files that matter

- `packages/cad-core/package.json`, `tsconfig.build.json`,
  `scripts/copy-dist-assets.mjs`
- `packages/cad-core/src/kernel/pkg/package.json` (WASM npm package)
- `crates/cad-kernel/Cargo.toml`
- `NOTICE`, `THIRD_PARTY_NOTICES`, `README.md` (root and package copies)
- `apps/demo/package.json`, `apps/demo/src/main.tsx`
- `scripts/check-core-boundary.mjs`
- `PUBLISHING.md`, `.github/workflows/publish.yml`

### Next 2 steps

1. Maintainer: if a cad-core 0.1.0 stage was submitted from an older
   tree, reject it and `npm stage publish` again from this tree (Share
   fallback + `statusMessage` belong in 0.1.0). Then approve with 2FA
   on npmjs.com. Confirm with
   `npm view @materialssystems/cad-core dist-tags`.
2. Smoke-test a host app: `npm install @materialssystems/cad-core` and
   mount the shell with Vite (`fonts`, `styles.css`, `mountCadApp`).

### Open questions

- Should `@materialssystems/cad-kernel` stay a separately published
  package, or exist only as files inside cad-core after the first
  release?
- Hosts without Vite need another way to resolve `occt-wasm` `?url`
  imports and the kernel worker (`new URL(..., import.meta.url)`).
