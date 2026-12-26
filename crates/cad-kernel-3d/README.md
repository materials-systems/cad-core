# cad-kernel-3d

3D CAD geometry kernel for cad-core (Apache-2.0), compiled to WASM.

Phase 2: exact circles, arcs, cylinders, cones, spheres and tori on extrude
and revolve; curved-face tessellation with chord/angle tolerance; analytic
`offset_face` / `move_face` / `move_edge` on cylindrical faces. Planar Phase 1
operations remain. General curved booleans, STEP, fillets and NURBS stay later.

See `TOLERANCES.md` and `DECISIONS.md`.

```sh
cargo test -p cad-geom-curves -p cad-kernel-3d
cargo test -p cad-kernel
cargo build -p cad-geom-curves --target wasm32-unknown-unknown
pnpm build:wasm3d
```
