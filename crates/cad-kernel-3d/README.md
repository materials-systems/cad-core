# cad-kernel-3d

3D CAD geometry kernel for cad-core (Apache-2.0), compiled to WASM.

Phase 5: constant-radius fillets, chamfers, shells, thicken, and planar
direct-edit cleanup (`draft_face`, `delete_face`, `remove_redundant_edges`,
`offset_edge` / `offset_face_loop`) on top of Phase 0–4 analytic B-Rep and
STEP. Variable-radius fillets, multi-edge corner blends, and NURBS stay
Phase 6+. Entity mapping: `docs/step-mapping.md`.

See `TOLERANCES.md` and `DECISIONS.md`.

```sh
cargo test -p cad-geom-curves -p cad-kernel-3d
cargo test -p cad-kernel
cargo build -p cad-geom-curves --target wasm32-unknown-unknown
pnpm build:wasm3d
```
