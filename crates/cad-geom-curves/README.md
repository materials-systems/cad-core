# cad-geom-curves

Shared curve layer for cad-core (Apache-2.0).

Lines, arcs, circles, ellipses, and NURBS in the plane (`Curve2` /
`NurbsCurve2`) and in space (`Curve3` / `NurbsCurve3` / `NurbsSurface`),
orthonormal frames, placing a 2D curve on a plane, evaluation and
derivatives, tessellation with a chord-height tolerance, closed
`CurveProfile` loops, `CircleLoop`, and AutoCAD-style bulge arcs.

This crate does not own topology, solids, or polygon booleans.

It is an `rlib` and is compiled into `cad-kernel-3d` WASM. It has no
`wasm-bindgen` of its own and no dependency on `cad-kernel`.
