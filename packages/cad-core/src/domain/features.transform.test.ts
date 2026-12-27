import { describe, expect, it } from "vitest";
import {
  addFeature,
  createExtrudeFeature,
  createSketchFeature,
  createTransformFeature,
  featureLabel,
  isSolidFeature,
  listTerminalSolidIds,
} from "./features";
import { createDefaultDocument } from "./document";

describe("createTransformFeature", () => {
  it("names Move vs Rotate and consumes the source body", () => {
    const move = createTransformFeature("src", { x: 10, y: 0, z: 0 });
    expect(move.kind).toBe("transform");
    expect(move.name).toBe("Move");
    expect(isSolidFeature(move)).toBe(true);
    expect(featureLabel(move)).toContain("10");

    const rot = createTransformFeature(
      "src",
      { x: 0, y: 0, z: 0 },
      { rotationDeg: { x: 0, y: 0, z: 45 }, pivotMm: { x: 1, y: 2, z: 3 } },
    );
    expect(rot.name).toBe("Rotate");
    expect(featureLabel(rot)).toContain("45");

    let doc = createDefaultDocument();
    const sk = createSketchFeature([]);
    const ex = createExtrudeFeature(sk.id, 10);
    const xf = createTransformFeature(ex.id, { x: 5, y: 0, z: 0 });
    doc = addFeature(doc, sk);
    doc = addFeature(doc, ex);
    doc = addFeature(doc, xf);
    expect(listTerminalSolidIds(doc)).toEqual([xf.id]);
  });
});
