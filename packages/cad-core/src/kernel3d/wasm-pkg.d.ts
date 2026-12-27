declare module "./pkg/cad_kernel_3d.js" {
  const init: (module?: unknown) => Promise<unknown>;
  export default init;
  export function kernel3d_eval(input: unknown): unknown;
  export function kernel3d_version(): unknown;
  export function kernel3d_capabilities(): unknown;
}
