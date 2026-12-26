import { describe, expect, it } from "vitest";
import { addEntity, createDefaultDocument } from "./document";
import { addFeature, createExtrudeFeature, createSketchFeature } from "./features";
import { documentToJson, parseDocumentJson } from "../io/json";
import { hashFeatureSolid } from "../viewports/rebuildFeatures";
import { useCadStore } from "../store/cadStore";
import type { CadEntity } from "./types";
import {
  DEFAULT_CAD_MATERIALS,
  entityAcceptsMaterial,
  estimatedBodyMassKg,
  filterMaterials,
  formatMassKg,
  groupMaterialsByCategory,
  isClosedOutlineEntity,
  massKgFromVolumeMm3,
  pruneBodyMaterials,
  resolveAssignedMaterial,
  resolveBodyMaterial,
  resolveEntityMaterial,
  resolveMaterialLibrary,
  setBodyMaterial,
  setEntityMaterial,
  snapshotMaterial,
} from "./materials";

const LEGACY_EXTRUDE_HASH =
  "ex:feat-ex:feat-sk:5:0:positive:5:top:0:none:0:0:R:0,0,10,20:";

function aluminum() {
  return DEFAULT_CAD_MATERIALS.find((m) => m.id === "aluminum-6061")!;
}

function seededSolid() {
  let doc = createDefaultDocument("materials");
  const layerId = doc.layers[0]!.id;
  doc = addEntity(doc, {
    id: "e-rect",
    type: "rect",
    layerId,
    origin: { x: 0, y: 0 },
    width: 10,
    height: 20,
  });
  const sketch = createSketchFeature(["e-rect"]);
  sketch.id = "feat-sk";
  doc = addFeature(doc, sketch);
  const extrude = createExtrudeFeature("feat-sk", 5, "none");
  extrude.id = "feat-ex";
  doc = addFeature(doc, extrude);
  return doc;
}

describe("closed vs open 2D eligibility", () => {
  const layerId = "layer-1";

  it("accepts circles, rectangles, polygons, ellipses, pills, closed polylines", () => {
    const closed: CadEntity[] = [
      { id: "r", type: "rect", layerId, origin: { x: 0, y: 0 }, width: 10, height: 10 },
      { id: "c", type: "circle", layerId, center: { x: 0, y: 0 }, radius: 5 },
      { id: "e", type: "ellipse", layerId, center: { x: 0, y: 0 }, radiusX: 4, radiusY: 2 },
      { id: "p", type: "pill", layerId, origin: { x: 0, y: 0 }, width: 12, height: 4 },
      {
        id: "pl",
        type: "polyline",
        layerId,
        closed: true,
        vertices: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      },
      {
        id: "sp",
        type: "spline",
        layerId,
        closed: true,
        controlPoints: [
          { x: 0, y: 0 },
          { x: 5, y: 4 },
          { x: 10, y: 0 },
        ],
      },
    ];
    for (const e of closed) {
      expect(isClosedOutlineEntity(e), e.type).toBe(true);
      expect(entityAcceptsMaterial(e), e.type).toBe(true);
    }
  });

  it("rejects open lines, arcs, open polylines, dimensions, and text", () => {
    const open: CadEntity[] = [
      { id: "l", type: "line", layerId, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      {
        id: "a",
        type: "arc",
        layerId,
        center: { x: 0, y: 0 },
        radius: 5,
        startAngle: 0,
        endAngle: 1,
        ccw: true,
      },
      {
        id: "pl",
        type: "polyline",
        layerId,
        closed: false,
        vertices: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      },
      { id: "d", type: "dimension", layerId, from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, offset: 10 },
      { id: "t", type: "text", layerId, origin: { x: 0, y: 0 }, content: "Hi", heightMm: 3 },
      {
        id: "g",
        type: "gdtFrame",
        layerId,
        origin: { x: 0, y: 0 },
        characteristic: "flatness",
        value: 0.1,
      },
      { id: "dt", type: "datumTag", layerId, origin: { x: 1, y: 1 }, letter: "A" },
    ];
    for (const e of open) {
      expect(isClosedOutlineEntity(e), e.type).toBe(false);
      expect(entityAcceptsMaterial(e), e.type).toBe(false);
    }
  });
});

describe("material assignment", () => {
  it("assigns a catalog material to a 3D body with a portable snapshot", () => {
    const mat = aluminum();
    const doc = setBodyMaterial(seededSolid(), "feat-ex", mat);
    const rec = doc.materials?.["feat-ex"];
    expect(rec?.materialId).toBe("aluminum-6061");
    expect(rec?.materialSnapshot).toEqual(snapshotMaterial(mat));
    const resolved = resolveBodyMaterial(doc, "feat-ex");
    expect(resolved?.name).toBe("Aluminum 6061");
    expect(resolved?.color).toBe("#c0c5c9");
    expect(resolved?.densityKgM3).toBe(2700);
  });

  it("clears a body material and preserves host plugin extras", () => {
    let doc = seededSolid();
    doc = {
      ...doc,
      materials: {
        "feat-ex": { presetId: "steel-generic", note: "keep-if-unhooked" },
      },
    };
    doc = setBodyMaterial(doc, "feat-ex", aluminum());
    expect(doc.materials?.["feat-ex"]?.presetId).toBe("steel-generic");
    expect(doc.materials?.["feat-ex"]?.note).toBe("keep-if-unhooked");
    expect(doc.materials?.["feat-ex"]?.materialId).toBe("aluminum-6061");
    doc = setBodyMaterial(doc, "feat-ex", null);
    expect(doc.materials?.["feat-ex"]?.materialId).toBeUndefined();
    expect(doc.materials?.["feat-ex"]?.presetId).toBe("steel-generic");
  });

  it("assigns a material to a closed outline and refuses open curves", () => {
    let doc = createDefaultDocument("2d");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "e-rect",
      type: "rect",
      layerId,
      origin: { x: 0, y: 0 },
      width: 10,
      height: 10,
    });
    doc = addEntity(doc, {
      id: "e-line",
      type: "line",
      layerId,
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
    });
    const withRect = setEntityMaterial(doc, "e-rect", aluminum());
    expect(withRect.entities["e-rect"]?.materialId).toBe("aluminum-6061");
    expect(resolveEntityMaterial(withRect.entities["e-rect"]!)?.name).toBe(
      "Aluminum 6061",
    );
    const withLine = setEntityMaterial(doc, "e-line", aluminum());
    expect(withLine.entities["e-line"]?.materialId).toBeUndefined();
    const cleared = setEntityMaterial(withRect, "e-rect", null);
    expect(cleared.entities["e-rect"]?.materialId).toBeUndefined();
    expect(cleared.entities["e-rect"]?.materialSnapshot).toBeUndefined();
  });

  it("does not change the solid hash (appearance, not geometry)", () => {
    const doc = seededSolid();
    const extrude = doc.features!["feat-ex"]!;
    expect(hashFeatureSolid(doc, extrude)).toBe(LEGACY_EXTRUDE_HASH);
    const assigned = setBodyMaterial(doc, "feat-ex", aluminum());
    expect(hashFeatureSolid(assigned, extrude)).toBe(LEGACY_EXTRUDE_HASH);
  });
});

describe("persistence + undo", () => {
  it("round-trips materialId / materialSnapshot through JSON", () => {
    const assigned = setBodyMaterial(seededSolid(), "feat-ex", aluminum());
    const json = documentToJson(assigned);
    expect(json).toContain("aluminum-6061");
    expect(json).toContain("materialSnapshot");
    const loaded = parseDocumentJson(json);
    expect(resolveBodyMaterial(loaded, "feat-ex")?.densityKgM3).toBe(2700);
    expect(loaded.materials?.["feat-ex"]?.materialSnapshot?.color).toBe("#c0c5c9");
  });

  it("round-trips closed-outline materials on entities", () => {
    let doc = createDefaultDocument("2d");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "e-circle",
      type: "circle",
      layerId,
      center: { x: 0, y: 0 },
      radius: 8,
    });
    doc = setEntityMaterial(doc, "e-circle", aluminum());
    const loaded = parseDocumentJson(documentToJson(doc));
    expect(loaded.entities["e-circle"]?.materialId).toBe("aluminum-6061");
    expect(loaded.entities["e-circle"]?.materialSnapshot?.name).toBe(
      "Aluminum 6061",
    );
  });

  it("keeps legacy plugin material maps as plain data", () => {
    const raw = {
      ...createDefaultDocument("parts"),
      materials: {
        "feat-1": { presetId: "steel-generic", note: "keep-if-unhooked" },
      },
    };
    const parsed = parseDocumentJson(JSON.stringify(raw));
    expect(parsed.materials?.["feat-1"]?.presetId).toBe("steel-generic");
    expect(parsed.materials?.["feat-1"]?.note).toBe("keep-if-unhooked");
  });

  it("undo restores a body material via the document history path", () => {
    const store = useCadStore.getState();
    store.replaceDoc(seededSolid());
    store.setBodyMaterial("feat-ex", aluminum());
    expect(resolveBodyMaterial(useCadStore.getState().doc, "feat-ex")?.id).toBe(
      "aluminum-6061",
    );
    store.undo();
    expect(resolveBodyMaterial(useCadStore.getState().doc, "feat-ex")).toBeNull();
    store.redo();
    expect(resolveBodyMaterial(useCadStore.getState().doc, "feat-ex")?.id).toBe(
      "aluminum-6061",
    );
    store.replaceDoc(createDefaultDocument("reset"));
  });
});

describe("mass calculation", () => {
  it("converts mm³ × kg/m³ into kilograms", () => {
    // 1e9 mm³ = 1 m³ of 2700 kg/m³ aluminum → 2700 kg
    expect(massKgFromVolumeMm3(1e9, 2700)).toBeCloseTo(2700, 6);
    // 1000 mm³ box of aluminum → 2.7 g
    expect(massKgFromVolumeMm3(1000, 2700)).toBeCloseTo(0.0027, 8);
  });

  it("estimates mass only when volume and density are known", () => {
    const mat = aluminum();
    expect(estimatedBodyMassKg(1000, mat)).toBeCloseTo(0.0027, 8);
    expect(formatMassKg(0.0027)).toBe("2.70 g");
    expect(formatMassKg(2.5)).toBe("2.50 kg");
    expect(estimatedBodyMassKg(1000, { ...mat, densityKgM3: undefined })).toBeNull();
    expect(estimatedBodyMassKg(null, mat)).toBeNull();
    expect(estimatedBodyMassKg(0, mat)).toBeNull();
  });
});

describe("catalog + provider", () => {
  it("ships a built-in engineering catalog with no network config", () => {
    const ids = DEFAULT_CAD_MATERIALS.map((m) => m.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "aluminum-6061",
        "mild-steel",
        "stainless-steel-304",
        "brass",
        "oak-wood",
        "birch-plywood",
        "abs-plastic",
        "polycarbonate",
        "clear-glass",
        "concrete",
        "silicone-rubber",
      ]),
    );
    const resolved = resolveMaterialLibrary();
    expect(resolved.catalog).toHaveLength(DEFAULT_CAD_MATERIALS.length);
    expect(resolved.libraryUrl).toBeUndefined();
  });

  it("lets a host replace the catalog and attach a library link", () => {
    const custom = {
      id: "host-foam",
      name: "Host Foam",
      category: "polymer" as const,
      color: "#ffcc00",
      roughness: 0.8,
      metalness: 0,
      densityKgM3: 40,
      libraryUrl: "https://example.com/library/host-foam",
    };
    const resolved = resolveMaterialLibrary({
      materials: [custom],
      libraryUrl: "https://example.com/library",
      libraryLabel: "Browse Material Library",
    });
    expect(resolved.catalog).toEqual([custom]);
    expect(resolved.libraryUrl).toBe("https://example.com/library");
  });

  it("filters and groups by category", () => {
    const metals = filterMaterials(DEFAULT_CAD_MATERIALS, "steel");
    expect(metals.map((m) => m.id)).toEqual(
      expect.arrayContaining(["mild-steel", "stainless-steel-304"]),
    );
    const groups = groupMaterialsByCategory(DEFAULT_CAD_MATERIALS);
    expect(groups.map((g) => g.category)).toContain("metal");
    expect(groups.find((g) => g.category === "wood")?.items.length).toBe(2);
  });

  it("prefers a stored snapshot over a later catalog edit (portability)", () => {
    const snap = snapshotMaterial(aluminum());
    const assignment = {
      materialId: "aluminum-6061",
      materialSnapshot: { ...snap, name: "Al 6061 (saved)", color: "#aabbcc" },
    };
    const catalog = [{ ...aluminum(), color: "#000000", name: "Renamed" }];
    const resolved = resolveAssignedMaterial(assignment, catalog);
    expect(resolved?.name).toBe("Al 6061 (saved)");
    expect(resolved?.color).toBe("#aabbcc");
  });

  it("prunes body materials when the feature is gone", () => {
    const assigned = setBodyMaterial(seededSolid(), "feat-ex", aluminum());
    const dropped = {
      ...assigned,
      features: {},
      featureOrder: [] as string[],
    };
    const pruned = pruneBodyMaterials(dropped);
    expect(pruned.materials).toBeUndefined();
  });
});
