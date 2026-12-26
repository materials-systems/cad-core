# cad-geom-curves

Shared curve layer for cad-core (Apache-2.0).

Lines, arcs, circles and ellipses in the plane (`Curve2`) and in space
(`Curve3`), orthonormal frames, placing a 2D curve on a plane, evaluation
and derivatives, tessellation with a chord-height tolerance, closed
`CurveProfile` loops, `CircleLoop`, and AutoCAD-style bulge arcs. Phase 2
keeps these curves as exact circular edges on extruded/revolved solids.

This crate does not own topology, solids, or polygon booleans. Splines are
out of scope until Phase 6 of the 3D kernel plan.

It is an `rlib` and is compiled into `cad-kernel-3d` WASM. It has no
`wasm-bindgen` of its own and no dependency on `cad-kernel`.
