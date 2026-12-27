# cad-kernel-3d WASM

3D CAD kernel (Phase 7b / API 8: advanced blends, freeform offsets,
wrap/unwrap, plus heal, assemblies, NURBS, loft/sweep/pipe, fillets,
analytic solids, and STEP) compiled to WebAssembly from
`crates/cad-kernel-3d`. Apache-2.0.

This is the committed `wasm-pack --target web` output of `pnpm build:wasm3d`.
It is **not** an npm package (do not publish). The 2D kernel WASM in
`src/kernel/pkg` is unchanged. The editor still uses OCCT as the default
3D backend.

```js
import init, {
  kernel3d_version,
  kernel3d_capabilities,
  kernel3d_eval,
} from "./cad_kernel_3d.js";
await init();
kernel3d_version();        // { api: 8, crate: "0.1.0" }
kernel3d_capabilities();   // ["extrude", …, "variable_radius_fillet", "unwrap_face", …]
kernel3d_eval({ op: "extrude", args: { /* ExtrudeInput */ } });
kernel3d_eval({ op: "shell", args: { model, thickness: 2, direction: "inward", feature_id: "sh" } });
kernel3d_eval({ op: "export_step", args: { model, name: "Solid" } });
kernel3d_eval({ op: "import_step", args: { step } });
```

Requests are `{ op, args }`. Unsupported analytic pairs return
`{ code: "unsupported", entities: [faceIds] }` rather than a silent
approximation.

The WASM binary is resolved via `new URL('cad_kernel_3d_bg.wasm', import.meta.url)`.
Third-party crates linked into the WASM are documented in
`THIRD_PARTY_NOTICES` (repo root and this folder).
