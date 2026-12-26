# cad-geom-curves

Shared curve layer for cad-core (Apache-2.0).

Lines, arcs, circles and ellipses in the plane (`Curve2`) and in space
(`Curve3`), orthonormal frames, placing a 2D curve on a plane, evaluation
and derivatives, tessellation with a chord-height tolerance, and closed
`CurveProfile` loops (Phase 1 tessellates these to polygons; the curves
stay the source of truth for later exact cylinders/circles).

This crate does not own topology, solids, or polygon booleans. Splines are
out of scope until Phase 6 of the 3D kernel plan.

It is an `rlib` and is compiled into `cad-kernel-3d` WASM. It has no
`wasm-bindgen` of its own and no dependency on `cad-kernel`.
