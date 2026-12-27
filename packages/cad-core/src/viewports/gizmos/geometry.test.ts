import { describe, expect, it } from "vitest";
import {
  bodyCentroidFromPositions,
  combineEdgeAnchors,
  edgeAnchorFromPolyline,
  faceAnchorFromMesh,
} from "./geometry";

describe("faceAnchorFromMesh", () => {
  it("returns the centroid and +Z normal of a unit square in XY", () => {
    const positions = new Float32Array([
      0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0,
    ]);
    const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
    // [triStart, triCount, hash] in triangle units (scale 1).
    const faceGroups = Int32Array.from([0, 2, 0]);
    const a = faceAnchorFromMesh(
      { positions, indices, faceGroups, faceKeys: ["f:cap"] },
      "f:cap",
    );
    expect(a).not.toBeNull();
    expect(a!.centroid.x).toBeCloseTo(1, 8);
    expect(a!.centroid.y).toBeCloseTo(1, 8);
    expect(a!.centroid.z).toBeCloseTo(0, 8);
    expect(a!.normal.z).toBeCloseTo(1, 8);
  });
});

describe("edgeAnchorFromPolyline", () => {
  it("takes the midpoint of a straight segment", () => {
    const pts = new Float32Array([0, 0, 0, 10, 0, 0]);
    const a = edgeAnchorFromPolyline(pts);
    expect(a).not.toBeNull();
    expect(a!.midpoint).toEqual({ x: 5, y: 0, z: 0 });
    expect(a!.tangent.x).toBeCloseTo(1, 8);
    expect(a!.length).toBeCloseTo(10, 8);
  });
});

describe("bodyCentroidFromPositions / combineEdgeAnchors", () => {
  it("averages vertices and edge midpoints", () => {
    const pos = new Float32Array([0, 0, 0, 6, 0, 0, 0, 6, 0]);
    expect(bodyCentroidFromPositions(pos)).toEqual({ x: 2, y: 2, z: 0 });
    const combined = combineEdgeAnchors([
      {
        midpoint: { x: 0, y: 0, z: 0 },
        tangent: { x: 1, y: 0, z: 0 },
        length: 2,
      },
      {
        midpoint: { x: 4, y: 0, z: 0 },
        tangent: { x: 1, y: 0, z: 0 },
        length: 2,
      },
    ]);
    expect(combined!.midpoint).toEqual({ x: 2, y: 0, z: 0 });
  });
});
