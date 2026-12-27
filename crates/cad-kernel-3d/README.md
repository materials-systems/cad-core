# cad-kernel-3d

3D CAD geometry kernel for cad-core (Apache-2.0), compiled to WASM.

Phase 7: explicit `heal_body`, per-entity tolerances, and assemblies /
instances on top of Phase 0–6 (NURBS, loft/sweep/pipe, analytic B-Rep,
booleans, fillets/shells, STEP). General NURBS–NURBS intersection is
structured `Unsupported`. Entity mapping: `docs/step-mapping.md`.

See `TOLERANCES.md` and `DECISIONS.md`.

```sh
cargo test -p cad-geom-curves -p cad-kernel-3d
cargo test -p cad-kernel
cargo build -p cad-geom-curves --target wasm32-unknown-unknown
pnpm build:wasm3d
```
