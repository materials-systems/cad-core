# cad-kernel-3d

3D CAD geometry kernel for cad-core (Apache-2.0), compiled to WASM.

Phase 1: planar faces and straight edges — extrude (with holes, midplane,
two-direction), faceted revolve, curve-profile tessellation with recorded
chord tolerance, rigid transform / mirror / patterns, simple booleans
(disjoint, AABB boxes, same-direction prisms), planar `offset_face` /
`move_face` / `move_edge`, tessellation with provenance, mass properties,
and a geometry-check report.

See `TOLERANCES.md` and `DECISIONS.md`.

```sh
cargo test -p cad-geom-curves -p cad-kernel-3d
cargo test -p cad-kernel
cargo build -p cad-geom-curves --target wasm32-unknown-unknown
pnpm build:wasm3d
```
