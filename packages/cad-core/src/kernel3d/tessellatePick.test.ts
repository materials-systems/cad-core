import { describe, expect, it } from "vitest";
import { faceRefFromHit } from "../viewports/facePick";
import {
  edgeRefFromPick,
  faceRefFromRustHit,
  pickVertexIndex,
  rustEdgesToPickPolylines,
  trianglesForFaceKey,
  vertexRefFromPick,
} from "./pick";
import { meshFromRustTessellation } from "./tessellate";

const rustMeshRaw = {
  positions: [0, 0, 0, 60, 0, 0, 60, 40, 0, 0, 40, 0, 0, 0, 20, 60, 0, 20],
  indices: [0, 1, 2, 0, 2, 3, 0, 1, 4],
  face_groups: [
    { tri_start: 0, tri_count: 2, face_id: "f:feat/ex/cap/bottom" },
    { tri_start: 2, tri_count: 1, face_id: "f:feat/ex/side/e0" },
  ],
  edge_polylines: [
    { positions: [0, 0, 0, 60, 0, 0], edge_id: "e:feat/ex/profile/e0" },
    { positions: [60, 0, 0, 60, 40, 0], edge_id: "e:feat/ex/profile/e1" },
  ],
  vertices: [
    { position: [0, 0, 0], vertex_id: "v:feat/ex/profile/v0" },
    { position: [60, 0, 0], vertex_id: "v:feat/ex/profile/v1" },
  ],
};

describe("direct rust 3D tessellation parse", () => {
  it("packs face groups, edge polylines, and vertex provenance ids", () => {
    const mesh = meshFromRustTessellation(rustMeshRaw);
    expect(mesh).not.toBeNull();
    expect(mesh!.faceKeys).toEqual([
      "f:feat/ex/cap/bottom",
      "f:feat/ex/side/e0",
    ]);
    expect(mesh!.faceGroups).toEqual(Int32Array.from([0, 2, 0, 2, 1, 1]));
    expect(mesh!.edgePolylines?.map((e) => e.edgeKey)).toEqual([
      "e:feat/ex/profile/e0",
      "e:feat/ex/profile/e1",
    ]);
    expect(mesh!.vertices?.map((v) => v.vertexKey)).toEqual([
      "v:feat/ex/profile/v0",
      "v:feat/ex/profile/v1",
    ]);
  });
});

describe("native rust 3D picking", () => {
  it("maps a triangle hit to a provenance faceKey", () => {
    const mesh = meshFromRustTessellation(rustMeshRaw)!;
    const bottom = faceRefFromRustHit("ex", mesh, 0);
    expect(bottom).toEqual({
      featureId: "ex",
      faceKey: "f:feat/ex/cap/bottom",
      faceIndex: 0,
    });
    const side = faceRefFromHit(
      "ex",
      mesh.faceGroups,
      2,
      mesh.faceKeys,
    );
    expect(side?.faceKey).toBe("f:feat/ex/side/e0");
    expect(trianglesForFaceKey(mesh, "f:feat/ex/cap/bottom")).toEqual([0, 1]);
  });

  it("maps edge polylines to provenance edgeKeys", () => {
    const mesh = meshFromRustTessellation(rustMeshRaw)!;
    const pick = rustEdgesToPickPolylines(mesh.edgePolylines);
    expect(pick).toHaveLength(2);
    expect(pick[0]?.edgeKey).toBe("e:feat/ex/profile/e0");
    const ref = edgeRefFromPick("ex", mesh.edgePolylines, 1);
    expect(ref).toEqual({
      featureId: "ex",
      edgeKey: "e:feat/ex/profile/e1",
      edgeIndex: 1,
    });
  });

  it("maps a nearby point to a provenance vertexKey", () => {
    const mesh = meshFromRustTessellation(rustMeshRaw)!;
    const idx = pickVertexIndex(mesh.vertices, { x: 0.1, y: 0, z: 0 });
    const ref = vertexRefFromPick("ex", mesh.vertices, idx);
    expect(ref).toEqual({
      featureId: "ex",
      vertexKey: "v:feat/ex/profile/v0",
      vertexIndex: 0,
    });
    expect(pickVertexIndex(mesh.vertices, { x: 100, y: 100, z: 100 })).toBeNull();
  });
});
