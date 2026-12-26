# cad-kernel-3d

3D CAD geometry kernel for cad-core (Apache-2.0), compiled to WASM.

Phase 4: STEP AP214/AP242 analytic B-Rep import and export (`export_step` /
`import_step`) on top of planar/analytic solids and Phase 3 booleans
(circles, cylinders, cones, spheres, tori; imprint / cut / split-body).
Fillets/shells and NURBS stay later. Entity mapping: `docs/step-mapping.md`.

See `TOLERANCES.md` and `DECISIONS.md`.

```sh
cargo test -p cad-geom-curves -p cad-kernel-3d
cargo test -p cad-kernel
cargo build -p cad-geom-curves --target wasm32-unknown-unknown
pnpm build:wasm3d
```
