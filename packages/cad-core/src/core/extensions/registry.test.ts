import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CadDocument } from "../../domain/types";
import {
  applyDocumentNormalizers,
  getExtensions,
  hasCloudDrawer,
  mergeDocLifecycle,
  mergeStoreSlices,
  registerExtension,
  resetExtensions,
  runEnter3d,
} from "./registry";

let snapshot: ReturnType<typeof getExtensions> = [];

beforeEach(() => {
  snapshot = [...getExtensions()];
  resetExtensions();
});

afterEach(() => {
  resetExtensions();
  for (const ext of snapshot) registerExtension(ext);
});

function stubDoc(extra: Record<string, unknown> = {}): CadDocument {
  return {
    version: 2,
    name: "t",
    unit: "mm",
    layers: [],
    entities: {},
    entityOrder: [],
    ...extra,
  } as CadDocument;
}

describe("extension registry", () => {
  it("registers, replaces by id, and resets", () => {
    registerExtension({ id: "a" });
    registerExtension({ id: "b" });
    expect(getExtensions().map((e) => e.id)).toEqual(["a", "b"]);
    registerExtension({ id: "a", toolbar: [] });
    expect(getExtensions()).toHaveLength(2);
    expect(getExtensions()[0]?.toolbar).toEqual([]);
    resetExtensions();
    expect(getExtensions()).toEqual([]);
  });

  it("applies persist normalizers in registration order", () => {
    registerExtension({
      id: "one",
      persist: {
        normalize: (doc) => ({ ...doc, name: `${doc.name}-1` }),
      },
    });
    registerExtension({
      id: "two",
      persist: {
        normalize: (doc) => ({ ...doc, name: `${doc.name}-2` }),
      },
    });
    expect(applyDocumentNormalizers(stubDoc({ name: "doc" })).name).toBe(
      "doc-1-2",
    );
  });

  it("merges document lifecycle patches from every extension", () => {
    registerExtension({
      id: "sim",
      onDocumentMutate: (kind) => ({ kind, cleared: true }),
    });
    registerExtension({
      id: "flag",
      onDocumentMutate: () => ({ flag: 1 }),
    });
    expect(mergeDocLifecycle("replace", () => ({}))).toEqual({
      kind: "replace",
      cleared: true,
      flag: 1,
    });
  });

  it("runs onEnter3d hooks", () => {
    const calls: string[] = [];
    registerExtension({
      id: "sim",
      onEnter3d: () => {
        calls.push("sim");
      },
    });
    runEnter3d();
    expect(calls).toEqual(["sim"]);
  });

  it("merges storeSlice factories in registration order", () => {
    const set = (_partial: never) => undefined;
    const get = (): unknown => ({});
    registerExtension({
      id: "bom",
      storeSlice: () => ({ addBomItem: "bom" }),
    });
    registerExtension({
      id: "sim",
      storeSlice: () => ({ simulation: { open: false }, addBomItem: "sim" }),
    });
    expect(mergeStoreSlices(set, get)).toEqual({
      addBomItem: "sim",
      simulation: { open: false },
    });
  });

  it("throws in DEV if storeSlice is registered after mergeStoreSlices", () => {
    mergeStoreSlices(
      () => undefined,
      () => ({}),
    );
    expect(() =>
      registerExtension({
        id: "late",
        storeSlice: () => ({ extra: 1 }),
      }),
    ).toThrow(/storeSlice must be registered before cadStore is created/);
  });

  it("hasCloudDrawer is false until an extension provides ShellExtras", () => {
    expect(hasCloudDrawer()).toBe(false);
    registerExtension({ id: "header", Header: () => null });
    expect(hasCloudDrawer()).toBe(false);
    registerExtension({ id: "cloud", ShellExtras: () => null });
    expect(hasCloudDrawer()).toBe(true);
  });
});
