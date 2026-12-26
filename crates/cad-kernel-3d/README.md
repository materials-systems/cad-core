# cad-kernel-3d

3D CAD geometry kernel for cad-core (Apache-2.0), compiled to WASM.

Phase 6: NURBS curves/surfaces, loft/sweep/pipe, Coons patch / bridge /
extend / untrim / CV edits / continuity / project_curve, and STEP
`B_SPLINE_*` / `RATIONAL_B_SPLINE_*` I/O on top of Phase 0–5 analytic
B-Rep, booleans, fillets/shells, and STEP. General NURBS–NURBS
intersection is structured `Unsupported`. Entity mapping:
`docs/step-mapping.md`.

See `TOLERANCES.md` and `DECISIONS.md`.

```sh
cargo test -p cad-geom-curves -p cad-kernel-3d
cargo test -p cad-kernel
cargo build -p cad-geom-curves --target wasm32-unknown-unknown
pnpm build:wasm3d
```
