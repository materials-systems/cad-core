# cad-kernel-3d

3D CAD geometry kernel for cad-core (Apache-2.0), compiled to WASM.

Phase 7b (API 8): variable-radius fillets, 3-edge corner blends, NURBS
sheet offset/thicken, cylindrical/conical draft, wrap/unwrap — on top of
Phase 0–7 (heal, assemblies, NURBS, loft/sweep/pipe, analytic B-Rep,
booleans, fillets/shells, STEP). General NURBS–NURBS intersection is
structured `Unsupported`. Entity mapping: `docs/step-mapping.md`.

See `TOLERANCES.md` and `DECISIONS.md`.

```sh
cargo test -p cad-geom-curves -p cad-kernel-3d
cargo test -p cad-kernel
cargo test -p cad-kernel-3d --test diff_fuzz --test step_stress
cargo build -p cad-geom-curves --target wasm32-unknown-unknown
pnpm build:wasm3d
pnpm test:diff-fuzz   # Rust 3D vs OCCT scoreboard (seed-reproducible)
```

Parity scoreboard: `docs/rust-3d-parity-scoreboard.md`. Re-run with
`DIFF_FUZZ_SEED=<u64> pnpm test:diff-fuzz`. OCCT stays the default editor
backend.
