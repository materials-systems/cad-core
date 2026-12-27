import { afterEach, describe, expect, it } from "vitest";
import { createDefaultDocument } from "../domain/document";
import {
  addFeature,
  createExtrudeFeature,
  createSketchFeature,
} from "../domain/features";
import { hashFeatureSolid } from "../viewports/rebuildFeatures";
import {
  DEFAULT_KERNEL_3D_BACKEND,
  getKernel3dBackend,
  isKernel3dBackendId,
  kernel3dHashSuffix,
  KERNEL_3D_BACKENDS,
  RUST_3D_API_VERSION,
  setKernel3dBackendValue,
} from "./backend";

describe("3D kernel backend slot", () => {
  afterEach(() => {
    setKernel3dBackendValue("occt");
  });

  it("defaults to occt", () => {
    expect(DEFAULT_KERNEL_3D_BACKEND).toBe("occt");
    expect(getKernel3dBackend()).toBe("occt");
    expect(KERNEL_3D_BACKENDS).toEqual(["occt", "rust-3d"]);
    expect(RUST_3D_API_VERSION).toBe(8);
  });

  it("accepts only occt and rust-3d", () => {
    expect(isKernel3dBackendId("occt")).toBe(true);
    expect(isKernel3dBackendId("rust-3d")).toBe(true);
    expect(isKernel3dBackendId("mesh")).toBe(false);
    expect(isKernel3dBackendId("")).toBe(false);
  });

  it("does not change OCCT feature hashes", () => {
    let doc = createDefaultDocument("hash");
    const sketch = createSketchFeature([]);
    sketch.id = "sk";
    doc = addFeature(doc, sketch);
    const extrude = createExtrudeFeature("sk", 20);
    extrude.id = "ex";
    doc = addFeature(doc, extrude);
    const occt = hashFeatureSolid(doc, extrude);
    expect(occt).toBe(hashFeatureSolid(doc, extrude, "occt"));
    expect(kernel3dHashSuffix("occt")).toBe("");
    expect(hashFeatureSolid(doc, extrude, "rust-3d")).toBe(
      `${occt}:k3d:rust-3d`,
    );
  });
});
