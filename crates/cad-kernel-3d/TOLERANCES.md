# Tolerances and robustness

Phase 0 policy. Update this file when a later phase adds a named constant.
Do not introduce magic epsilons in code; name them here first.

Units are **millimetres** and **radians**. Coordinates are right-handed, same
as the rest of cad-core.

## Model tolerance (linear)

| Name | Value | Use |
|---|---|---|
| `MODEL_TOL_MM` | `1e-6` mm | Default for exact kernel computations: coincident points, zero-length tests, “on curve / on surface” once solids exist. |

This is tighter than several existing cad-core constants:

- `SHELL_TOL_MM = 1e-3` in `occtGeometry.ts` (OCCT shell/offset).
- Region loop tolerance `1e-3` in `domain/regions.ts`.
- 2D kernel duplicate-vertex drop at `1e-12` in `crates/cad-kernel`.

**Relationship:** sketch and UI input may be noisier than `MODEL_TOL_MM`.
Operations that ingest editor geometry must state the input tolerance they
assume (Phase 1: polygonal profiles use the chord tolerance they were
sampled with, not `MODEL_TOL_MM`). The kernel never silently snaps input
down to `MODEL_TOL_MM`. Points closer than model tolerance are merged only
by an explicit, logged step inside an operation.

## Angular tolerance

| Name | Value | Use |
|---|---|---|
| `ANGLE_TOL_RAD` | `1e-9` rad | Parallel / perpendicular tests on unit directions. |

Do not use the linear model tolerance for angles.

## Entity tolerance

Each vertex, edge and face may carry its own `tolerance`, never smaller
than `MODEL_TOL_MM`. `topo::clamp_tolerance` / `clamp_model_tolerances`
enforce this. The validator rejects non-finite values and any tolerance
below `MODEL_TOL_MM` (`code: "tolerance"`).

| Name | Value | Use |
|---|---|---|
| default (`default_tolerance`) | `MODEL_TOL_MM` | Native construction (`ModelBuilder`). |
| raised (import) | `max(entity, vertex–curve gap, MODEL_TOL_MM)` | STEP import measures start/end vertex distance to the stored curve and raises vertex, edge, and incident-face tolerances to cover it. |
| raised (heal) | `max(entity, cluster span, sew distance)` | `heal_body` merged vertices / sewn edges take the max of the cluster. |

Never shrink a stored tolerance. Healing and STEP import only raise.

## Sewing (explicit heal only)

| Name | Value | Use |
|---|---|---|
| `SEW_TOL_MM` | `1e-3` mm | Default `HealOptions.sew_tolerance`. Vertices and unmatched boundary edges closer than this are merged by `heal_body`. |
| `SLIVER_AREA_MM2` | `1e-8` mm² | Default `HealOptions.min_face_area`. Faces below this area are removed. |
| min edge length | `MODEL_TOL_MM` | Default `HealOptions.min_edge_length`. Zero-length (non-closed) edges are dropped. |

Sewing is **never** a hidden side effect of extrude / boolean / transform.
Call `heal_body` (or `StepImportOptions.heal = true`) explicitly. The
sewing tolerance itself is clamped to `>= MODEL_TOL_MM`.

## Chord tessellation tolerance

Chord height for curve tessellation is an **input**, not the model
tolerance. `cad-geom-curves` `tessellate_curve2` / `tessellate_curve3`
take `chord_tol` in millimetres. The stored curve remains the source of
truth; the polyline is derived.

Default display/export chord and angle options live on
`mesh::TessellateOptions` (recorded on the mesh request). Phase 2 curved
faces and circular edges are sampled to these tolerances; planar faces
do not subdivide further:

- `chord_tol_mm = 0.1`
- `angle_tol_rad = 0.1`

## Predicates vs distances

Geometric **decisions** (orientation, in/out, intersection classification)
use robust predicates, not raw float comparisons.

| Name | Value | Use |
|---|---|---|
| `PRED_SCALE_2D` | `1e12` | Exact `i128` 2D orientation grid (1 unit = `1e-12` mm). |
| `PRED_SCALE_3D` | `1e6` | Exact `i128` 3D orientation grid (1 unit = `MODEL_TOL_MM`). |

`math::predicates::orient2d` / `orient3d` apply an f64 filter
(Shewchuk `ccwerrboundA` / `o3derrboundA`) then the integer determinant.
`orient2d_naive` / `orient3d_naive` remain for non-topology math tests only.

Plain tolerances apply to **distances** (how far, how thick), not to
“which side of a plane is this point”. Boolean classification samples a
neighborhood along the face normal (`MODEL_TOL_MM * 200`) so intersection
curves are not mis-tagged `On`.

## Snapping

Points closer than tolerance are merged only by explicit, logged steps in
an operation, never as a hidden global side effect.

## Failure over repair

If an operation cannot produce a valid solid, it returns `KernelError`.
Healing is a separate, explicit operation (`heal_body`). No partial or
“best effort” solid without a [`HealReport`]. STEP import defaults to
`heal: false` so strict reconstruct-and-validate behaviour is preserved.

## Determinism

Same input, same output, including ids, on native and WASM. Do not iterate
unordered maps when building results. Native JSON serialization uses serde
struct field order, not `HashMap`.

## Degenerate geometry (curve layer)

Zero radius, zero-length direction, zero sweep, and non-finite coordinates
are errors (`CurveError::Degenerate` / `NonFinite`), not clamped values.
