# Design decisions (3D kernel)

Short notes so later work does not undo Phase 0 choices by accident.
Christian can change any **default** listed below; record the change here.

## Phase 0 defaults (Christian has not answered; agents must use these)

1. **Crate name:** `cad-kernel-3d` (this crate). Shared curves: `cad-geom-curves`.
2. **No dependency on `cad-kernel` in Phase 0.** Planar polygon booleans stay in
   the 2D crate. The 3D crate must not take `cad-kernel` as a Cargo dependency
   until Christian says so (that would also need additive plain-Rust exports
   in the 2D crate without changing its WASM API).
3. **No CI workflow** in this phase. `.github/workflows/publish.yml` stays as
   the only workflow (manual npm publish).
4. **Write our own code.** Do not add `truck`, `truck-modeling`, OpenCascade
   Rust bindings, or other kernel crates. Do not copy or link OpenCascade,
   LGPL OCCT bindings, GPL/AGPL code, or anything from Plasticity.
5. **Shared curve layer is its own crate** `crates/cad-geom-curves`, not a
   module inside `cad-kernel-3d`.
6. **Curves on a plane and curves without a plane** are both representable
   (`Curve3::OnPlane` vs `Curve3::Line` / `Circle` / …). **Do not** add a 3D
   sketch document feature in the editor.
7. **Do not move or change** existing `faceOffset`, `edgeMove`, or `imprint`
   features. Direct-edit coverage in the Rust kernel is a later phase; the
   editor keeps using OCCT for them.

## Two kernels, one curve layer

- `crates/cad-kernel` remains the flat polygon engine. Public WASM API
  unchanged: `boolean_polygons`, `offset_polygon`, `offset_polyline`.
- `crates/cad-geom-curves` is the single definition of lines, arcs, circles,
  ellipses (splines in Phase 6): evaluation, derivatives, frames, placement
  on a plane, space curves, chord-tolerance tessellation.
- `crates/cad-kernel-3d` owns surfaces, topology, solids, operations, STEP.
  It depends on `cad-geom-curves` as an `rlib`. It does **not** depend on
  `cad-kernel` in Phase 0.

## How the curve layer reaches TypeScript

**Decision:** inside the 3D WASM, not a second WASM package.

- `cad-geom-curves` is an `rlib`. It must compile for `wasm32-unknown-unknown`
  (no `wasm-bindgen` of its own).
- `cad-kernel-3d` is the only wasm-pack artefact, output
  `packages/cad-core/src/kernel3d/pkg/`, loaded later (lazily, like OCCT)
  so 2D-only sessions do not download it.
- Phase 0 WASM exports only `kernel3d_version` and `kernel3d_capabilities`.
  Curve eval/tessellate will be added as named API calls in a later phase
  without changing the 2D kernel.
- The 2D side keeps sampling profiles in TypeScript as today. Switching
  `entityToProfile` / region loops to exact curves is an editor change, not
  this crate.

## Licence

- Both new crates are **Apache-2.0**.
- New dependencies in Phase 0 (see also root `THIRD_PARTY_NOTICES`):

  | Crate | Licence | Use |
  |---|---|---|
  | `cad-geom-curves` | Apache-2.0 (ours) | Curve layer |
  | `wasm-bindgen` 0.2 | MIT OR Apache-2.0 | WASM exports |
  | `serde` 1 | MIT OR Apache-2.0 | Version/native JSON |
  | `serde-wasm-bindgen` 0.6 | MIT | JS values |
  | `serde_json` 1.0.157 | MIT OR Apache-2.0 | Native serialization |
  | `console_error_panic_hook` 0.1 (optional) | MIT OR Apache-2.0 | Panic messages in WASM |

## Phase 1 additions

- **API_VERSION = 1.** Phase 0 calls (`kernel3d_version`, `kernel3d_capabilities`) keep
  their meaning; capabilities is now the Phase 1 operation list.
- **Still no Cargo dependency on `cad-kernel`.** Prism/AABB 2D booleans use `i_overlay`
  1.9 (already in the 2D kernel; MIT) directly in this crate.
- **Still no truck / OCCT bindings / Plasticity.** Planar faces and straight edges only.
- **Editor backend remains OCCT.** Do not switch `faceOffset` / `edgeMove` / `imprint`
  onto this kernel in this phase.
- **General booleans, exact circles/cylinders, STEP, fillets, curved direct edits**
  stay Phase 2+. Unsupported cases return `ErrorCode::Unsupported` (never a silent
  approximation).

  Phase 1 extra crate:

  | Crate | Licence | Use |
  |---|---|---|
  | `i_overlay` 1.9 (no default `allow_multithreading`) | MIT | 2D profile boolean for same-direction prisms and AABB slabs; rayon omitted so WASM stays single-threaded |

  No `glam`, `nalgebra`, `slotmap`, `truck`, or predicate crates yet.
  Transitive crates from `serde_json` (checked on crates.io via the lockfile):
  `itoa` 1.0.19 (MIT OR Apache-2.0), `memchr` 2.8.4 (Unlicense OR MIT),
  `zmij` 1.0.23 (MIT). wasm-bindgen/serde transitives match the 2D kernel.
  Record any new crate here and in `THIRD_PARTY_NOTICES` before adding it.

## Provenance and stable face/edge ids

Designed in Phase 0; **attached to topology in Phase 1** when operations
exist. Editor features today store OCCT sub-shape hashes (`FaceRef.faceKey`,
`EdgeRef.edgeKey`). A second backend needs its own stable ids.

### Grammar

Ids are canonical UTF-8 strings, not geometry hashes:

```
<kind>:<scheme>/<path>
```

- `kind`: `v` vertex, `e` edge, `f` face, `s` shell, `so` solid, `sh` sheet, `b` body
- `scheme`: `feat` (created by a history feature) or `edit` (created/split by a direct edit)
- Path segments are `/`-separated. Feature ids, source ids and split keys
  are percent-escaped (`/` → `%2F`, `%` → `%25`) so they cannot break the grammar.

Examples:

- `f:feat/extrude-1/cap/top`
- `f:feat/extrude-1/cap/bottom`
- `f:feat/extrude-1/side/e3` — side face from profile edge `e3`
- `e:feat/extrude-1/profile/e3` — bottom edge from that profile edge
- `f:edit/off-9/offset/<escaped source face id>`
- `f:edit/off-9/split/<escaped source face id>/2`
- `f:edit/m1/merge/<id1>+<id2>` with source ids sorted lexicographically

See `provenance.rs` for constructors.

### What the record stores

Each vertex, edge and face stores a `Provenance` plus the derived `stable_id`.

- **Feature:** `feature_id`, optional `source` (sketch entity or parent face/edge),
  `role` (cap, side of a profile edge, profile edge, lateral edge, …).
- **Direct edit:** `edit_id`, `sources` (the ids the edit addressed), `role`
  (`offset`, `split` + split key, `merge`, `moved`).

Ids are derived from this record, **not** from coordinates, so changing
extrude depth does not rename the side faces.

### Survival rules (direct edits and rebuilds)

1. **Survives unchanged** (same logical face/edge after the edit or rebuild):
   keep the previous id (`surviving_id`).
2. **Split:** each piece gets `f:edit/{edit_id}/split/{source}/{split_key}`.
   The original id is retired. A later edit that still names the original
   id must fail with that id in `KernelError.entities`.
3. **New from offset / push:** `f:edit/{edit_id}/offset/{source}`.
4. **Merge:** `f:edit/{edit_id}/merge/{sorted sources}`. The merged face does
   not keep either source id.
5. **Deleted:** gone. Replay of a stored edit that names it reports that the
   entity no longer exists (no silent skip).
6. **Rebuild after an upstream parameter change:** ids of faces/edges whose
   provenance is unchanged stay the same. New profile edges produce new ids;
   missing ids on a stored direct edit are errors, not remapped by geometry
   matching.

Each direct-edit operation (Phase 1+) returns the new body **and** an id map
from old to new faces/edges so the editor can rewrite stored refs.

### What this is not

- Not OCCT sub-shape hashes. Do not switch editor features onto these ids
  until a dedicated PR compares behaviour and Christian approves.
- Not a 3D sketch document. Provenance `source` may name a sketch entity id
  from the editor; the kernel does not own the sketch solver.

## Native serialization

Format name `cad-kernel-3d-native`, version `0`. JSON via `serde_json`,
UTF-8. The document is `{ format, version, model }` where `model` is the
indexed-arena B-rep (surfaces, curves, and curve_profiles are `#[serde(default)]`
so Phase 0 empty documents still load). Unknown `format` or other `version`
is `InvalidInput`. STEP AP214/AP242 is Phase 4 (`docs/step-mapping.md`).

## Phase 2 additions

- **API_VERSION = 2.** Phase 0/1 calls keep their meaning. Capabilities list is
  unchanged (ops are the same names; they now accept analytic geometry).
- **Exact circles and cylinders.** Extruding a `CircleLoop` / circle or arc
  curve-profile produces one cylindrical face (not faceted planes). Circular
  edges are closed (`start == end`) with a `CurveRec::Circle` / `Arc`.
- **Analytic revolve.** Lines parallel to the axis → cylinder, perpendicular →
  plane, angled → cone; arcs centred on the axis → sphere, off-axis → torus.
  Faceted revolve remains the fallback when a generator is not analytic
  (ellipses). `revolve_records.segment_count = 0` means exact.
- **Mass.** Divergence-theorem flux: planar loops include circular-segment
  area; cylinders integrate `p·n` in UV; full sphere/torus use closed formulas.
  Cylinder volume is `π r² h`, not a polygonal approximation.
- **Tessellation.** `TessellateOptions` chord/angle apply to curved faces and
  circular edges. Face groups and edge polylines keep provenance ids.
- **Direct edits.** `offset_face` / `move_face` on a cylinder change radius;
  `move_face` on a planar cap of a cylinder changes height; `move_edge` on a
  circular edge does the same radially or axially. Results stay analytic and
  return an id map. General booleans between curved solids stay Phase 3.
- **Still no truck / OCCT Rust / Plasticity.** Still no Cargo dep on
  `cad-kernel`. Editor backend remains OCCT.
- **Fixtures.** `box-through-hole-d10` = 60×40×20 minus Ø10 through-hole
  (`48000 − 500π` mm³, 7 faces). Solid cylinder = 3 faces (OCCT match).

## Phase 3 additions

- **API_VERSION = 3.** Phase 0–2 calls keep their meaning. Capabilities add
  `imprint`, `split_body`, `cut`.
- **Booleans.** `union` / `difference` / `intersection` / `xor` with
  `keep_tools` (append the tool body) and `new_body` (Split provenance on
  rebuilt faces). Fast paths: disjoint (curve-aware bbox), AABB, same-direction
  prisms with z-slabs, circular cylinders as prisms. General path: face–face
  intersect → arrange → classify → select → assemble. Failure is
  `BooleanFailed` / `NonManifold` / `Unsupported` with entity ids — never a
  silent non-manifold solid.
- **Analytic pairs.** Plane–plane, plane–cylinder, cylinder–cylinder
  (parallel generators, or equal-radius intersecting axes). Cone–cylinder and
  other missing pairs return `Unsupported` naming both faces.
- **Imprint / cut / split-body.** Same pipeline. AABB plane split is a
  special case. Sheet–solid: union imprints, intersect clips the sheet,
  difference splits the solid or subtracts from the sheet.
- **Predicates.** Filtered f64 + i128 quantized `orient2d` / `orient3d`
  (`PRED_SCALE_2D = 1e12`, `PRED_SCALE_3D = 1e6`). See `TOLERANCES.md`.
- **Still no truck / OCCT Rust / Plasticity.** Still no Cargo dep on
  `cad-kernel`. Editor backend remains OCCT. STEP / fillets / NURBS stay
  Phase 4+.

## Phase 4 additions

- **API_VERSION = 4.** Phase 0–3 calls keep their meaning. Capabilities add
  `export_step` and `import_step`.
- **STEP AP214 export** (`AUTOMOTIVE_DESIGN`) of watertight
  `MANIFOLD_SOLID_BREP` / `BREP_WITH_VOIDS` and sheet
  `OPEN_SHELL` / `SHELL_BASED_SURFACE_MODEL`. Units are millimetres
  (`SI_UNIT(.MILLI.,.METRE.)`). `Body.name` is the `PRODUCT` name.
- **Analytic geometry only:** `PLANE`, `CYLINDRICAL_SURFACE`,
  `CONICAL_SURFACE`, `SPHERICAL_SURFACE`, `TOROIDAL_SURFACE`, `LINE`,
  `CIRCLE`, `ELLIPSE`, plus topology (`EDGE_CURVE`, `ORIENTED_EDGE`,
  `FACE_OUTER_BOUND`, `FACE_BOUND`, `ADVANCED_FACE`, `CLOSED_SHELL`).
  Manifold edges are written once and shared.
- **STEP import** reconstructs the same subset. NURBS/B-splines used as
  face or edge geometry return `ErrorCode::Unsupported` with STEP ids.
  Assemblies, colours, and PMI are warnings, not silent topology. No
  healing. Mapping: `docs/step-mapping.md`.
- **Still no truck / OCCT Rust / Plasticity.** Still no Cargo dep on
  `cad-kernel`. Editor backend remains OCCT. Fillets/shells and NURBS
  stay later phases.

## Phase 5 additions

- **API_VERSION = 5.** Phase 0–4 calls keep their meaning. Capabilities add
  `chamfer`, `fillet`, `shell`, `thicken`, `draft_face`, `delete_face`,
  `remove_redundant_edges`, `offset_edge`, `offset_face_loop`.
- **Chamfer** on a straight edge between planar faces: symmetric or
  two-distance. Replaces the edge with a planar blend face. Returns an
  `IdMap` that includes the source edge → chamfer face id
  (`f:feat/{id}/chamfer/{edge}`).
- **Fillet** constant-radius on a straight edge between planar faces
  (exact cylindrical fillet face). Basic plane/cylinder generators whose
  edge is parallel to the cylinder axis are accepted. Two edges that share
  a vertex return `ErrorCode::Unsupported` (multi-edge corner blends wait
  for Phase 6). Variable-radius fillets are also Unsupported.
- **Shell** offsets every planar face of a solid. Closed inward 2 mm of
  60×40×20 is `15744` mm³ (`15.74` cm³), matching OCCT. Closed outward
  grows the outer skin. `open_face_ids` omit those faces and add rim
  walls. Curved-face shells are Unsupported in this phase.
- **Thicken** extrudes a planar sheet (or coplanar sheet faces) into a
  closed solid. Non-coplanar sheets are Unsupported.
- **Draft face** tilts a planar face about a neutral plane along a pull
  direction. **Delete face** drops a face and returns an open `Sheet`.
  **Remove redundant edges** merges adjacent coplanar / same-surface
  faces after booleans. **Offset edge / offset face loop** reuse the
  in-crate 2D miter offset (no `cad-kernel` Cargo dep).
- **Still no truck / OCCT Rust / Plasticity.** Still no Cargo dep on
  `cad-kernel`. Editor backend remains OCCT. NURBS stays Phase 6.

## Phase 6 additions

- **API_VERSION = 6.** Phase 0–5 calls keep their meaning. Capabilities add
  `loft`, `sweep`, `pipe`, `patch`, `bridge`, `extend_surface`,
  `untrim_face`, `move_control_point`, `insert_knot`, `raise_degree`,
  `rebuild`, `continuity`, `project_curve`, `nurbs`.
- **NURBS math** lives in `cad-geom-curves` (Cox–de Boor, Boehm knot
  insertion, Piegl–Tiller degree elevation, RMF frames, bilinear Coons).
  `Curve2` / `Curve3` / `Surface` are no longer `Copy`.
- **Loft / sweep / pipe** skin matching point-rings into NURBS side
  faces. Closed + capped → solid; otherwise sheet. Pipe uses a 32-gon
  circular section (CW inner ring for annulus). Closed-path sweep/pipe
  is `Unsupported`.
- **Surfacing** — 4-sided G0 Coons `patch`; G1/G2 `Unsupported`.
  `bridge` is a ruled NURBS sheet. CV edits, knot insertion, degree
  elevation, rebuild, G0/G1/G2 queries, and `project_curve` (Newton on
  NURBS; degenerate → `Unsupported` + face id).
- **STEP** — `B_SPLINE_*_WITH_KNOTS` and rational ANDOR
  (`RATIONAL_B_SPLINE_*`) round-trip. Unused / malformed B-splines stay
  structured errors or informational warnings, never silent drops.
- **Booleans** — planar NURBS is treated as a plane for SSI. General
  NURBS–NURBS returns `Unsupported` with both face stable ids.
- **Still no truck / OCCT Rust / Plasticity.** Still no Cargo dep on
  `cad-kernel`. Editor backend remains OCCT.

## Phase 7 additions

- **API_VERSION = 7.** Phase 0–6 calls keep their meaning. Capabilities add
  `heal_body`, `create_assembly`, `add_instance`, `remove_instance`,
  `transform_instance`, `linear_pattern_instances`,
  `circular_pattern_instances`, `flatten_assembly`,
  `assembly_mass_properties`, `assembly_bbox`, `tessellate_assembly`.
- **Per-entity tolerances** on vertex/edge/face are clamped to
  `>= MODEL_TOL_MM`, raised (never shrunk) on STEP import and `heal_body`,
  and rejected by the validator when below the floor.
- **`heal_body`** is the only repair path: sew vertices/open edges within
  `SEW_TOL_MM` (default `1e-3` mm), drop slivers / zero-length edges, fix
  inverted shells, return a structured `HealReport`. Modelling ops never
  heal silently. `StepImportOptions.heal` defaults to `false`.
- **Assemblies / instances** reference `BodyId` or `AssemblyId` plus a
  `Transform3`. Geometry is not copied until `flatten_assembly`. Cyclic
  instance graphs are `InvalidInput`. Mass, bbox, and tessellation apply
  instance transforms; tessellation tags `instance_id` on face groups.
- **Still no truck / OCCT Rust / Plasticity.** Editor backend remains OCCT.
  WASM stays in `crates/cad-kernel-3d` (`wasm.rs`); there is no separate
  `cad-kernel-3d-wasm` crate.

## Phase 7b additions

- **API_VERSION = 8.** Phase 0–7 calls keep their meaning. Capabilities add
  `variable_radius_fillet`, `offset_surface`, `thicken_nurbs`,
  `wrap_curve_to_surface`, `unwrap_face`.
- **Variable-radius fillet** — linear `r(t)` along a straight edge;
  blend face is a NURBS loft of circular sections. Equal radii still
  produce a cylinder.
- **3-edge corner blends** — three selected straight edges meeting at a
  convex or concave box/prism vertex: three trimmed cylindrical fillets
  plus a spherical (or NURBS) patch. Two-edge shared vertices stay
  structured `Unsupported` with entity IDs. Degenerate / oversized
  radius / self-intersecting corners also return `Unsupported` with IDs.
- **Freeform offset / thicken** — NURBS (or planar) sheet faces: Greville-
  style sampled normal offset fitted to a NURBS surface. Folded / focal
  offsets return `SelfIntersecting` with the face id. `thicken_nurbs`
  offsets the sheet and adds ruled sides.
- **Draft** — planar (Phase 5) plus cylindrical, conical, and ruled
  NURBS faces when pull is parallel to the axis / rulings. A cylinder
  drafts to a cone.
- **Wrap / unwrap** — wrap a 2D curve onto a cylindrical, conical,
  planar, or NURBS face by arc-length / parametric mapping. Unwrap /
  develop planar, cylindrical, conical, and developable ruled faces
  (Gaussian |K| < 1e-4) to a 2D profile with area preservation.
  Doubly-curved (sphere, torus, saddle) faces return `Unsupported`.
- **Still no truck / OCCT Rust / Plasticity.** Editor backend remains OCCT.

## WASM output

- Script: `pnpm build:wasm3d`
- Folder: `packages/cad-core/src/kernel3d/pkg/` (committed, like 2D)
- Phase 7 WASM stays in the same folder (`cad_kernel_3d_bg.wasm`; i_overlay,
  no rayon). No new Cargo dependencies.
- Do **not** write into `packages/cad-core/src/kernel/pkg/`
- Do **not** publish an npm package for the 3D WASM in this phase
- Do **not** bump `@materialssystems/cad-core` or `@materialssystems/cad-kernel`
  versions when adding the build script

## API compatibility

`API_VERSION = 8`. `kernel3d_capabilities()` lists Phase 1–7 operations plus
variable-radius fillet, freeform offset/thicken, wrap, and unwrap. Once a
version is released, existing calls keep their meaning; new operations are
added to the capability list.

## Layering

- No UI, DOM, React, or editor imports in either new crate.
- `wasm.rs` is the only wasm-bindgen boundary.
- Topology does not depend on operations.
- Operations (when they exist) use geometry and topology through public
  functions.

## Plasticity

Public docs were used only as a list of expected capabilities. No
Plasticity code, UI, or assets are copied. Plasticity uses Parasolid;
that does not change this plan.
