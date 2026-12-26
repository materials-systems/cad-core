# STEP entity mapping (Phase 4)

`cad-kernel-3d` reads and writes ISO 10303-21 physical files. Export is
**AP214** (`AUTOMOTIVE_DESIGN`) with length unit
`SI_UNIT(.MILLI.,.METRE.)`. Import accepts AP214 and AP242 files that use
the same analytic B-Rep subset. Assemblies, colours, PMI, fillets, and
NURBS are out of scope.

Kernel coordinates are millimetres. Files whose length unit is metres
(or another SI prefix) are scaled on import.

## Product structure

| STEP | Kernel |
|---|---|
| `PRODUCT` id / name | `Body.name` |
| `PRODUCT_DEFINITION_SHAPE` → `SHAPE_DEFINITION_REPRESENTATION` | one body |
| `ADVANCED_BREP_SHAPE_REPRESENTATION` | solid body items |
| `MANIFOLD_SURFACE_SHAPE_REPRESENTATION` | sheet body items |

## Solids and shells

| STEP | Kernel |
|---|---|
| `MANIFOLD_SOLID_BREP` | `Solid` with `outer` `CLOSED_SHELL` |
| `BREP_WITH_VOIDS` | `Solid.outer` + `Solid.voids` |
| `CLOSED_SHELL` | `Shell { closed: true }` |
| `OPEN_SHELL` | `Shell { closed: false }` |
| `SHELL_BASED_SURFACE_MODEL` | `Sheet` |
| `ORIENTED_CLOSED_SHELL` | void shell (followed to the underlying shell) |

## Faces, loops, edges, vertices

| STEP | Kernel |
|---|---|
| `ADVANCED_FACE` / `FACE_SURFACE` / `FACE` | `Face` |
| last boolean (`same_sense`) | planar: flip plane `y_dir`/`z_dir` so UV matches the face; analytic: `Face.reversed` (`.F.` → `true`) |
| `FACE_OUTER_BOUND` | `LoopKind::Outer` |
| `FACE_BOUND` | `LoopKind::Inner`, or `Outer` if it is the first bound (OCCT often omits `FACE_OUTER_BOUND`) |
| bound orientation `.F.` | loop coedges reversed |
| `EDGE_LOOP` | ordered `Coedge` cycle |
| `ORIENTED_EDGE` orientation `.F.` | `Coedge.reversed = true` |
| `EDGE_CURVE` | `Edge` (interned by STEP id so manifold mates share it) |
| `VERTEX_POINT` → `CARTESIAN_POINT` | `Vertex` |

Every manifold edge is written once as `EDGE_CURVE` and referenced by two
`ORIENTED_EDGE`s of opposite use. Import rebuilds `Coedge.mate` from that
sharing; it does not heal gaps.

## Surfaces

| STEP | `SurfaceRec` |
|---|---|
| `PLANE` | `Plane` |
| `CYLINDRICAL_SURFACE` | `Cylinder` |
| `CONICAL_SURFACE` | `Cone` (`semi_angle` radians) |
| `SPHERICAL_SURFACE` | `Sphere` |
| `TOROIDAL_SURFACE` | `Torus` |
| `RECTANGULAR_TRIMMED_SURFACE` | unwrapped to the basis surface |
| `SURFACE_OF_LINEAR_EXTRUSION` of a line | `Plane` |
| `SURFACE_OF_LINEAR_EXTRUSION` of a circle | `Cylinder` |
| `B_SPLINE_SURFACE_WITH_KNOTS` | `Nurbs` (non-rational) |
| `RATIONAL_B_SPLINE_SURFACE` (ANDOR with `B_SPLINE_SURFACE_WITH_KNOTS`) | `Nurbs` (weights) |
| `B_SPLINE_SURFACE` without knots, Bézier / uniform | **error** `Unsupported` |

`AXIS2_PLACEMENT_3D` maps to `Frame` (origin × millimetre scale, axis →
`z_dir`, ref-direction → `x_dir`).

## Curves

| STEP | `CurveRec` |
|---|---|
| `LINE` + `VECTOR` + `DIRECTION` | `Line` |
| `CIRCLE` | `Circle` (closed edges) or circular arc (`t_start`/`t_end`) |
| `ELLIPSE` | `Ellipse` |
| `TRIMMED_CURVE` / `SURFACE_CURVE` / `SEAM_CURVE` | 3D basis curve |
| `B_SPLINE_CURVE_WITH_KNOTS` | `Nurbs` (non-rational) |
| `RATIONAL_B_SPLINE_CURVE` (ANDOR with `B_SPLINE_CURVE_WITH_KNOTS`) | `Nurbs` (weights) |
| `B_SPLINE_CURVE` without knots, Bézier / uniform | **error** `Unsupported` if used as edge geometry |

A kernel `CurveRec::Arc` is exported as a `CIRCLE` (STEP has no arc
entity); vertices and parameters carry the sweep.

## Units and context

Export always writes:

```
(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))
(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))
(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())
```

plus `GEOMETRIC_REPRESENTATION_CONTEXT(3)` and
`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-6), …)`.

Import: `SI_UNIT(.MILLI.,.METRE.)` → scale 1; `SI_UNIT($,.METRE.)` →
scale 1000; other SI prefixes convert to millimetres. Missing unit →
scale 1 and a `unit` warning.

## Unsupported entities (structured)

These never silently become topology:

| Kind | `ErrorCode` / warning `code` | When |
|---|---|---|
| NURBS/B-spline as face or edge geometry | `Unsupported` | import of that B-Rep |
| Unused NURBS in the file | warning `unsupported_nurbs` | skipped |
| Assemblies (`NEXT_ASSEMBLY_USAGE_OCCURRENCE`, …) | warning `assembly` | parts imported in place coords |
| Colours / presentation | warning `colour` | ignored |
| PMI / GD&T | warning `pmi` | ignored |

No healing: a file that is not a closed manifold analytic solid fails
validation instead of being repaired.
