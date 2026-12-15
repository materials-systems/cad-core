import type { CadDocument } from "../../domain/types";
import type {
  CadExtension,
  DocLifecycleKind,
  DocumentNormalizer,
  StoreSliceFactory,
} from "./types";

const extensions: CadExtension[] = [];
const listeners = new Set<() => void>();
/**
 * Set when `mergeStoreSlices` runs (cadStore `create()`).
 * Hosts must register `storeSlice` extensions before any module that
 * evaluates `cadStore`, so slices are registered first.
 */
let storeCreated = false;

function notify(): void {
  for (const listener of listeners) listener();
}

export function registerExtension(extension: CadExtension): void {
  if (extension.storeSlice && storeCreated) {
    const message =
      "storeSlice must be registered before cadStore is created. Register storeSlice extensions before any module that imports cadStore.";
    if (import.meta.env.DEV) {
      throw new Error(message);
    }
    console.error(message);
  }
  const idx = extensions.findIndex((e) => e.id === extension.id);
  if (idx >= 0) extensions[idx] = extension;
  else extensions.push(extension);
  notify();
}

export function unregisterExtension(id: string): void {
  const idx = extensions.findIndex((e) => e.id === id);
  if (idx < 0) return;
  extensions.splice(idx, 1);
  notify();
}

export function getExtensions(): readonly CadExtension[] {
  return extensions;
}

/** True when a host registered a floating panel (cloud project drawer). */
export function hasCloudDrawer(): boolean {
  return extensions.some((ext) => ext.ShellExtras != null);
}

export function subscribeExtensions(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function applyDocumentNormalizers(doc: CadDocument): CadDocument {
  let next = doc;
  for (const ext of extensions) {
    const normalize: DocumentNormalizer | undefined = ext.persist?.normalize;
    if (normalize) next = normalize(next);
  }
  return next;
}

export function applyDocumentPruneRefs(doc: CadDocument): CadDocument {
  let next = doc;
  for (const ext of extensions) {
    const prune = ext.persist?.pruneRefs;
    if (prune) next = prune(next);
  }
  return next;
}

export function mergeDocLifecycle(
  kind: DocLifecycleKind,
  get: () => unknown,
): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  for (const ext of extensions) {
    const patch = ext.onDocumentMutate?.(kind, get);
    if (patch) Object.assign(extra, patch);
  }
  return extra;
}

export function runEnter3d(): void {
  for (const ext of extensions) ext.onEnter3d?.();
}

/** First registered 3D overlay/picking hook, if any. */
export function getViewport3dHooks(): import("./types").Viewport3dHooks | undefined {
  for (const ext of extensions) {
    if (ext.viewport3d) return ext.viewport3d;
  }
  return undefined;
}

/**
 * Merge `storeSlice` factories from every registered extension.
 * Called once inside `cadStore` `create()`. Register slices before that
 * module evaluates. The demo app never registers extra slices.
 */
export function mergeStoreSlices(
  set: Parameters<StoreSliceFactory>[0],
  get: Parameters<StoreSliceFactory>[1],
): Record<string, unknown> {
  storeCreated = true;
  const extra: Record<string, unknown> = {};
  for (const ext of extensions) {
    const slice = ext.storeSlice?.(set, get);
    if (slice) Object.assign(extra, slice);
  }
  return extra;
}

/** Test-only. */
export function resetExtensions(): void {
  extensions.length = 0;
  storeCreated = false;
  notify();
}
