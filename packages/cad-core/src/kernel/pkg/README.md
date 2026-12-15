# `@materials-systems/cad-kernel`

2D CAD kernel (polygon boolean / offset) compiled to WebAssembly from
`crates/cad-kernel`. Apache-2.0.

This package is the committed `wasm-pack --target web` output. It is
also vendored inside `@materials-systems/cad-core`. Direct consumers can:

```js
import init, { boolean_polygons, offset_polygon } from "@materials-systems/cad-kernel";
await init();
```

The WASM binary is resolved via `new URL('cad_kernel_bg.wasm', import.meta.url)`.

Third-party code linked into the WASM (i_overlay MIT; wasm-bindgen and
serde MIT OR Apache-2.0) is documented in `THIRD_PARTY_NOTICES`.
