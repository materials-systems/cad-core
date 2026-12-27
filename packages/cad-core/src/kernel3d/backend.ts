/**
 * Editor 3D kernel backend slot.
 *
 * OCCT remains the default. `"rust-3d"` is an opt-in experimental path that
 * routes supported ops through `cad-kernel-3d` WASM (`API_VERSION = 7`) and
 * falls back to OCCT on `Unsupported` / `NotImplemented`.
 *
 * Preference is session UI state (localStorage), not a document field, so
 * existing files rebuild identically on OCCT.
 */

export const KERNEL_3D_BACKENDS = ["occt", "rust-3d"] as const;

export type Kernel3dBackendId = (typeof KERNEL_3D_BACKENDS)[number];

export const DEFAULT_KERNEL_3D_BACKEND: Kernel3dBackendId = "occt";

export const KERNEL_3D_BACKEND_STORAGE_KEY = "cad-kernel-3d-backend";

/** Must match `cad_kernel_3d::API_VERSION`. */
export const RUST_3D_API_VERSION = 7;

const HASH_SUFFIX = ":k3d:rust-3d";

let current: Kernel3dBackendId = DEFAULT_KERNEL_3D_BACKEND;

export function isKernel3dBackendId(value: unknown): value is Kernel3dBackendId {
  return value === "occt" || value === "rust-3d";
}

export function getKernel3dBackend(): Kernel3dBackendId {
  return current;
}

export function setKernel3dBackendValue(id: Kernel3dBackendId): void {
  current = id;
  try {
    localStorage.setItem(KERNEL_3D_BACKEND_STORAGE_KEY, id);
  } catch {
    /* private mode / node */
  }
}

export function readStoredKernel3dBackend(): Kernel3dBackendId {
  try {
    const raw = localStorage.getItem(KERNEL_3D_BACKEND_STORAGE_KEY);
    if (isKernel3dBackendId(raw)) return raw;
  } catch {
    /* private mode / node */
  }
  return DEFAULT_KERNEL_3D_BACKEND;
}

/** Call once when the store boots so rebuilds see the persisted choice. */
export function initKernel3dBackendFromStorage(): Kernel3dBackendId {
  current = readStoredKernel3dBackend();
  return current;
}

/**
 * Append a cache-key suffix only for the experimental backend so existing
 * OCCT BREP hashes (saved documents, regression snapshots) stay identical.
 */
export function kernel3dHashSuffix(backend: Kernel3dBackendId): string {
  return backend === "rust-3d" ? HASH_SUFFIX : "";
}

export function shouldRouteToRust3d(backend: Kernel3dBackendId): boolean {
  return backend === "rust-3d";
}
