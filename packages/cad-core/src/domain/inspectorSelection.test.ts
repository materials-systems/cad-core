import { describe, expect, it } from "vitest";
import { addEntity, createDefaultDocument } from "./document";
import {
  addFeature,
  createExtrudeFeature,
  createFilletFeature,
  createSketchFeature,
} from "./features";
import { setBodyColor, setFaceColor } from "./appearance";
import { DEFAULT_CAD_MATERIALS, setBodyMaterial } from "./materials";
import {
  faceAreaFromMesh,
  faceCountFromGroups,
  formatLengthMm,
  formatVolumeMm3,
  inspectMultiSelection,
  inspectSelection,
  meshAabbMm,
} from "./inspectorSelection";
import type { CadEntity } from "./types";

function boxMesh(dx: number, dy: number, dz: number) {
  const positions = new Float32Array([
    0, 0, 0, dx, 0, 0, dx, dy, 0, 0, dy, 0, 0, 0, dz, dx, 0, dz, dx, dy, dz, 0,
    dy, dz,
  ]);
  // Two tris on +Z (face hash 11) and two on +X (face hash 22).
  const indices = new Uint32Array([
    4, 5, 6, 4, 6, 7, 1, 2, 6, 1, 6, 5,
  ]);
  const faceGroups = Int32Array.from([0, 2, 11, 2, 2, 22]);
  return { positions, indices, faceGroups };
}

function seededDoc() {
  let doc = createDefaultDocument("inspect");
  const layerId = doc.layers[0]!.id;
  doc = {
    ...doc,
    layers: doc.layers.map((l) =>
      l.id === layerId ? { ...l, plane: "front", offsetZMm: 16 } : l,
    ),
  };
  const rect: CadEntity = {
    id: "e-rect",
    type: "rect",
    layerId,
    origin: { x: 0, y: 0 },
    width: 10,
    height: 20,
  };
  const dim: CadEntity = {
    id: "e-dim",
    type: "dimension",
    layerId,
    from: { x: 0, y: 0 },
    to: { x: 10, y: 0 },
    offset: 10,
  };
  doc = addEntity(doc, rect);
  doc = addEntity(doc, dim);
  const sketch = createSketchFeature(["e-rect"]);
  sketch.id = "feat-sk";
  sketch.name = "Seat";
  doc = addFeature(doc, sketch);
  const extrude = createExtrudeFeature("feat-sk", 5, "none");
  extrude.id = "feat-ex";
  extrude.name = "Seat pad";
  doc = addFeature(doc, extrude);
  return { doc, layerId };
}

describe("inspector selection selectors", () => {
  it("formats lengths and volumes with the document unit", () => {
    expect(formatLengthMm(25, "mm")).toBe("25.00 mm");
    expect(formatLengthMm(25, "cm")).toBe("2.50 cm");
    expect(formatVolumeMm3(1000, "cm")).toBe("1.00 cm³");
    expect(formatVolumeMm3(1000, "mm")).toBe("1000.0 mm³");
  });

  it("reads AABB and unique face count from a mesh", () => {
    const mesh = boxMesh(10, 20, 5);
    expect(meshAabbMm(mesh)).toEqual({ x: 10, y: 20, z: 5 });
    expect(faceCountFromGroups(mesh.faceGroups)).toBe(2);
    const area = faceAreaFromMesh(mesh, "11");
    expect(area).toBeCloseTo(10 * 20, 5);
  });

  it("builds body details: name, source sketch, mass, bbox, faces, color", () => {
    const { doc: base } = seededDoc();
    const mesh = boxMesh(10, 20, 5);
    const colored = setBodyColor(base, "feat-ex", "#336699");
    const view = inspectSelection({
      doc: colored,
      activeFeatureId: "feat-ex",
      selectedFace: null,
      selectedFaceInfo: null,
      selectedIds: [],
      meshes: [{ featureId: "feat-ex", mesh }],
      bodyMassById: {
        "feat-ex": { volumeMm3: 1000, areaMm2: 700 },
      },
    });
    expect(view.kind).toBe("body");
    if (view.kind !== "body") return;
    expect(view.name).toBe("Seat pad");
    expect(view.source?.id).toBe("feat-sk");
    expect(view.source?.name).toContain("Seat");
    expect(view.volumeMm3).toBe(1000);
    expect(view.areaMm2).toBe(700);
    expect(view.bboxMm).toEqual({ x: 10, y: 20, z: 5 });
    expect(view.faceCount).toBe(2);
    expect(view.color).toBe("#336699");
    expect(view.colorIsCustom).toBe(true);
    expect(view.material).toBeNull();
    expect(view.estimatedMassKg).toBeNull();
  });

  it("includes assigned material and estimated mass on a body", () => {
    const { doc: base } = seededDoc();
    const aluminum = DEFAULT_CAD_MATERIALS.find((m) => m.id === "aluminum-6061")!;
    const assigned = setBodyMaterial(base, "feat-ex", aluminum);
    const view = inspectSelection({
      doc: assigned,
      activeFeatureId: "feat-ex",
      selectedFace: null,
      selectedFaceInfo: null,
      selectedIds: [],
      bodyMassById: {
        "feat-ex": { volumeMm3: 1000, areaMm2: 700 },
      },
    });
    expect(view.kind).toBe("body");
    if (view.kind !== "body") return;
    expect(view.material?.id).toBe("aluminum-6061");
    expect(view.color).toBe("#c0c5c9");
    expect(view.colorIsCustom).toBe(false);
    expect(view.estimatedMassKg).toBeCloseTo(0.0027, 8);
  });

  it("builds face details: type, area, normal, parent, color override", () => {
    const { doc: base } = seededDoc();
    const mesh = boxMesh(10, 20, 5);
    const colored = setFaceColor(base, "feat-ex", "11", "#ff0000");
    const view = inspectSelection({
      doc: colored,
      activeFeatureId: "feat-ex",
      selectedFace: { featureId: "feat-ex", faceKey: "11" },
      selectedFaceInfo: {
        planar: true,
        kind: "plane",
        normal: { x: 0, y: 0, z: 1 },
      },
      selectedIds: [],
      meshes: [{ featureId: "feat-ex", mesh }],
    });
    expect(view.kind).toBe("face");
    if (view.kind !== "face") return;
    expect(view.type).toBe("planar");
    expect(view.planar).toBe(true);
    expect(view.normal).toEqual({ x: 0, y: 0, z: 1 });
    expect(view.radiusMm).toBeNull();
    expect(view.areaMm2).toBeCloseTo(200, 5);
    expect(view.parentName).toContain("Seat pad");
    expect(view.color).toBe("#ff0000");
    expect(view.colorIsCustom).toBe(true);
  });

  it("uses cylindrical type and radius; face wins over body", () => {
    const { doc } = seededDoc();
    const view = inspectSelection({
      doc,
      activeFeatureId: "feat-ex",
      selectedFace: { featureId: "feat-ex", faceKey: "22" },
      selectedFaceInfo: {
        planar: false,
        kind: "cylinder",
        radiusMm: 4,
      },
      selectedIds: [],
    });
    expect(view.kind).toBe("face");
    if (view.kind !== "face") return;
    expect(view.type).toBe("cylindrical");
    expect(view.radiusMm).toBe(4);
    expect(view.normal).toBeNull();
    expect(view.planar).toBe(false);
  });

  it("builds sketch details: layer/plane, entities, closed profiles, dimensions", () => {
    const { doc } = seededDoc();
    const withC = {
      ...doc,
      constraints: [
        {
          id: "c1",
          type: "horizontal" as const,
          entityId: "e-rect",
        },
      ],
    };
    const view = inspectSelection({
      doc: withC,
      activeFeatureId: null,
      selectedFace: null,
      selectedFaceInfo: null,
      selectedIds: ["e-rect"],
    });
    expect(view.kind).toBe("sketch");
    if (view.kind !== "sketch") return;
    expect(view.name).toBe("Seat");
    expect(view.plane).toBe("front");
    expect(view.offsetMm).toBe(16);
    expect(view.entityCount).toBe(1);
    expect(view.closedProfileCount).toBeGreaterThanOrEqual(1);
    expect(view.dimensionCount).toBe(1);
    expect(view.constraintCount).toBe(1);
    expect(view.frameOrigin).toBeNull();
  });

  it("reports a custom plane origin on a sketch layer", () => {
    const { doc, layerId } = seededDoc();
    const custom = {
      ...doc,
      layers: doc.layers.map((l) =>
        l.id === layerId
          ? {
              ...l,
              plane: "custom" as const,
              offsetZMm: 0,
              frame: {
                origin: { x: 1, y: 2, z: 3 },
                u: { x: 1, y: 0, z: 0 },
                v: { x: 0, y: 1, z: 0 },
                n: { x: 0, y: 0, z: 1 },
              },
            }
          : l,
      ),
    };
    const view = inspectSelection({
      doc: custom,
      activeFeatureId: "feat-sk",
      selectedFace: null,
      selectedFaceInfo: null,
      selectedIds: [],
    });
    expect(view.kind).toBe("sketch");
    if (view.kind !== "sketch") return;
    expect(view.plane).toBe("custom");
    expect(view.frameOrigin).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("uses fillet source as the body source feature", () => {
    let { doc } = seededDoc();
    const fillet = createFilletFeature("feat-ex", 1);
    fillet.id = "feat-fil";
    doc = addFeature(doc, fillet);
    const view = inspectSelection({
      doc,
      activeFeatureId: "feat-fil",
      selectedFace: null,
      selectedFaceInfo: null,
      selectedIds: [],
    });
    expect(view.kind).toBe("body");
    if (view.kind !== "body") return;
    expect(view.source?.id).toBe("feat-ex");
  });

  it("multi-selection summary: counts, total volume, combined bbox", () => {
    const { doc } = seededDoc();
    const meshA = boxMesh(10, 20, 5);
    const meshB = {
      positions: new Float32Array([
        10, 0, 0, 20, 0, 0, 20, 10, 0, 10, 10, 0, 10, 0, 8, 20, 0, 8, 20, 10, 8,
        10, 10, 8,
      ]),
    };
    const view = inspectMultiSelection(
      [
        { kind: "body", featureId: "feat-ex" },
        { kind: "body", featureId: "feat-other" },
        { kind: "face", featureId: "feat-ex", faceKey: "11" },
        { kind: "sketch", featureId: "feat-sk" },
      ],
      {
        doc,
        activeFeatureId: "feat-ex",
        selectedFace: null,
        selectedFaceInfo: null,
        selectedIds: [],
        meshes: [
          { featureId: "feat-ex", mesh: meshA },
          { featureId: "feat-other", mesh: meshB },
        ],
        bodyMassById: {
          "feat-ex": { volumeMm3: 1000, areaMm2: 700 },
          "feat-other": { volumeMm3: 400, areaMm2: 200 },
        },
      },
    );
    expect(view.kind).toBe("multi");
    expect(view.bodyCount).toBe(2);
    expect(view.faceCount).toBe(1);
    expect(view.sketchCount).toBe(1);
    expect(view.volumeMm3).toBe(1400);
    expect(view.bboxMm).toEqual({ x: 20, y: 20, z: 8 });
    expect(view.canColor).toBe(true);
  });
});
