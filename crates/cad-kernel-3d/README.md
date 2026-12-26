# cad-kernel-3d

3D CAD geometry kernel for cad-core (Apache-2.0), compiled to WASM.

Phase 3: general B-rep booleans (`union` / `difference` / `intersection` /
`xor`) on planar and analytic (cylinder/plane, cylinder/cylinder) solids,
plus imprint, cut, and split-body. Phase 2 exact circles/cylinders remain.
STEP, fillets and NURBS stay later.

See `TOLERANCES.md` and `DECISIONS.md`.

```sh
cargo test -p cad-geom-curves -p cad-kernel-3d
cargo test -p cad-kernel
cargo build -p cad-geom-curves --target wasm32-unknown-unknown
pnpm build:wasm3d
```
