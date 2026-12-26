/**
 * Region extrude + sketch-plane array join/cut (occt-wasm in Node).
 */
import { OcctKernel } from "occt-wasm";
import { beforeAll, describe, expect, it } from "vitest";
import { addEntity, createDefaultDocument } from "../domain/document";
import {
  addFeature,
  createExtrudeFeature,
  createSketchFeature,
} from "../domain/features";
import { buildRegions, loopsFromEntities } from "../domain/regions";
import type { CadEntity } from "../domain/types";
import { frameFromThreePoints, frameToMatrix } from "../domain/planeFrame";
import { hashFeatureSolid } from "../viewports/rebuildFeatures";
import {
  extrudeRegionsOnKernel,
  lastRegionBooleanOps,
} from "./occtRegionExtrude";

/** Recorded on main 5331ef2 before this change (legacy extrude, no new fields). */
const LEGACY_EXTRUDE_HASH =
  "ex:feat-ex:feat-sk:5:0:positive:5:top:0:none:0:0:R:0,0,10,20:";

const LAYER = "L";

function rect(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
): CadEntity {
  return {
    id,
    type: "rect",
    layerId: LAYER,
    origin: { x, y },
    width: w,
    height: h,
  };
}

function circle(
  id: string,
  x: number,
  y: number,
  r: number,
): CadEntity {
  return {
    id,
    type: "circle",
    layerId: LAYER,
    center: { x, y },
    radius: r,
  };
}

function pegboardEntities(nu: number, nv: number): CadEntity[] {
  const entities: CadEntity[] = [rect("panel", 0, 0, 400, 300)];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      entities.push(circle(`h-${i}-${j}`, 10 + i * 20, 15 + j * 30, 4));
    }
  }
  return entities;
}

function regionsOf(entities: CadEntity[]) {
  const { loops, problems: p1 } = loopsFromEntities(entities);
  const { regions, problems: p2 } = buildRegions(loops);
  expect(p1).toEqual([]);
  expect(p2).toEqual([]);
  return regions;
}

function withinPct(actual: number, expected: number, pct: number): void {
  const rel = Math.abs(actual - expected) / Math.abs(expected);
  expect(rel, `volume ${actual} vs ${expected} (rel ${rel})`).toBeLessThan(
    pct / 100,
  );
}

function legacyHashDoc() {
  let doc = createDefaultDocument("legacy-hash");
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
  return { doc, extrude };
}

let kernel: OcctKernel;

beforeAll(async () => {
  kernel = await OcctKernel.init();
}, 120_000);

describe("occt region extrude", () => {
  it("rect 400×300 with one Ø8 hole, depth 16: volume and cylindrical hole", async () => {
    const regions = regionsOf([
      rect("panel", 0, 0, 400, 300),
      circle("h", 50, 50, 4),
    ]);
    expect(regions).toHaveLength(1);
    expect(regions[0]!.holes).toHaveLength(1);
    const { shape } = await extrudeRegionsOnKernel(kernel, {
      regions,
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
    });
    const expected = 400 * 300 * 16 - Math.PI * 4 * 4 * 16;
    withinPct(kernel.getVolume(shape), expected, 0.1);
    const faces = kernel.getSubShapes(shape, "face");
    const kinds = faces.map((f) => kernel.surfaceType(f));
    expect(kinds).toContain("cylinder");
  });

  it("rect with 20×10 circles via profileMode regions: pegboard volume", async () => {
    const regions = regionsOf(pegboardEntities(20, 10));
    expect(regions).toHaveLength(1);
    expect(regions[0]!.holes).toHaveLength(200);
    const { shape } = await extrudeRegionsOnKernel(kernel, {
      regions,
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
    });
    const expected = 400 * 300 * 16 - 200 * Math.PI * 4 * 4 * 16;
    withinPct(kernel.getVolume(shape), expected, 0.1);
  });

  it(
    "plate + linear 20×10 cut array: same volume, one boolean, < 30s",
    async () => {
    const plateRegions = regionsOf([rect("panel", 0, 0, 400, 300)]);
    const plate = await extrudeRegionsOnKernel(kernel, {
      regions: plateRegions,
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
    });
    const holeRegions = regionsOf([circle("h", 10, 15, 4)]);
    const t0 = performance.now();
    const cut = await extrudeRegionsOnKernel(kernel, {
      regions: holeRegions,
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
      op: "cut",
      target: plate.shape,
      array: {
        kind: "linear",
        countU: 20,
        countV: 10,
        spacingU: 20,
        spacingV: 30,
      },
    });
    const elapsedMs = performance.now() - t0;
    console.log(
      `pegboard array cut: ${elapsedMs.toFixed(0)} ms, compound=${cut.usedCompound}, booleanOps=${cut.booleanOps}`,
    );
    expect(cut.booleanOps).toBe(1);
    expect(lastRegionBooleanOps).toBe(1);
    expect(elapsedMs).toBeLessThan(30_000);
    const expected = 400 * 300 * 16 - 200 * Math.PI * 4 * 4 * 16;
    withinPct(kernel.getVolume(cut.shape), expected, 0.1);
    },
    30_000,
  );

  it("circular array of 8 holes", async () => {
    const plate = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([rect("panel", 0, 0, 400, 300)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
    });
    const cut = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([circle("h", 250, 150, 4)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
      op: "cut",
      target: plate.shape,
      array: {
        kind: "circular",
        count: 8,
        angleDeg: 360,
        centerU: 200,
        centerV: 150,
      },
    });
    expect(cut.booleanOps).toBe(1);
    const expected = 400 * 300 * 16 - 8 * Math.PI * 4 * 4 * 16;
    withinPct(kernel.getVolume(cut.shape), expected, 0.1);
  });

  it("join extrude of a small box on top of a plate: volume = sum, one solid", async () => {
    const plate = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([rect("panel", 0, 0, 400, 300)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
    });
    const joined = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([rect("boss", 20, 20, 10, 10)]),
      plane: "top",
      offsetMm: 16,
      depthMm: 5,
      op: "join",
      target: plate.shape,
    });
    expect(joined.booleanOps).toBe(1);
    const expected = 400 * 300 * 16 + 10 * 10 * 5;
    withinPct(kernel.getVolume(joined.shape), expected, 0.1);
    expect(kernel.getSubShapes(joined.shape, "solid").length).toBe(1);
  });

  it("cut that overlaps the panel edge does not throw", async () => {
    const plate = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([rect("panel", 0, 0, 400, 300)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
    });
    const cut = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([circle("h", 0, 50, 8)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
      op: "cut",
      target: plate.shape,
    });
    expect(cut.booleanOps).toBe(1);
    expect(kernel.getVolume(cut.shape)).toBeGreaterThan(0);
    expect(kernel.getVolume(cut.shape)).toBeLessThan(400 * 300 * 16);
  });

  it("cut through all punches a 16 mm plate from depthMm=1", async () => {
    const plate = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([rect("panel", 0, 0, 400, 300)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
    });
    const cut = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([circle("h", 50, 50, 4)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 1,
      op: "cut",
      target: plate.shape,
      throughAll: true,
    });
    expect(cut.booleanOps).toBe(1);
    const expected = 400 * 300 * 16 - Math.PI * 4 * 4 * 16;
    withinPct(kernel.getVolume(cut.shape), expected, 0.1);
  });

  it("legacy extrude without new fields keeps the main 5331ef2 hash", () => {
    const { doc, extrude } = legacyHashDoc();
    expect(hashFeatureSolid(doc, extrude)).toBe(LEGACY_EXTRUDE_HASH);
  });

  it("legacy rect extrude volume is 10×20×5 = 1000 mm³", async () => {
    const { shape } = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([rect("r", 0, 0, 10, 20)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 5,
    });
    expect(kernel.getVolume(shape)).toBeCloseTo(1000, 5);
  });

  it("profileMode regions appends to the hash; legacy stays unchanged", () => {
    const { doc, extrude } = legacyHashDoc();
    expect(hashFeatureSolid(doc, extrude)).toBe(LEGACY_EXTRUDE_HASH);
    const next = { ...extrude, profileMode: "regions" as const };
    const h = hashFeatureSolid(doc, next);
    expect(h).not.toBe(LEGACY_EXTRUDE_HASH);
    expect(h).toContain(":reg:regions:");
  });

  it("flip x midplane occupies the same extent about the sketch plane", async () => {
    const regions = regionsOf([rect("r", 0, 0, 10, 10)]);
    const a = await extrudeRegionsOnKernel(kernel, {
      regions,
      plane: "top",
      offsetMm: 0,
      depthMm: 20,
      direction: "midplane",
    });
    const b = await extrudeRegionsOnKernel(kernel, {
      regions,
      plane: "top",
      offsetMm: 0,
      depthMm: 20,
      direction: "midplane",
      flip: true,
    });
    const ba = kernel.getBoundingBox(a.shape);
    const bb = kernel.getBoundingBox(b.shape);
    expect(ba.zmin).toBeCloseTo(-10, 5);
    expect(ba.zmax).toBeCloseTo(10, 5);
    expect(bb.zmin).toBeCloseTo(-10, 5);
    expect(bb.zmax).toBeCloseTo(10, 5);
    expect(kernel.getVolume(a.shape)).toBeCloseTo(2000, 5);
    expect(kernel.getVolume(b.shape)).toBeCloseTo(2000, 5);
  });

  it("3×4 linear cut array: 12 cylindrical holes, one boolean", async () => {
    const plate = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([rect("panel", 0, 0, 120, 80)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 10,
    });
    const cut = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([circle("h", 10, 10, 3)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 10,
      op: "cut",
      target: plate.shape,
      array: {
        kind: "linear",
        countU: 3,
        countV: 4,
        spacingU: 20,
        spacingV: 15,
      },
    });
    expect(cut.booleanOps).toBe(1);
    expect(lastRegionBooleanOps).toBe(1);
    const expected = 120 * 80 * 10 - 12 * Math.PI * 9 * 10;
    withinPct(kernel.getVolume(cut.shape), expected, 0.2);
    const faces = kernel.getSubShapes(cut.shape, "face");
    const cylinders = faces.filter((f) => kernel.surfaceType(f) === "cylinder");
    expect(cylinders).toHaveLength(12);
  });

  it("1D linear array hash omits Y; 2D hash stays lin:20x10:20:30", () => {
    const { doc, extrude } = legacyHashDoc();
    expect(hashFeatureSolid(doc, extrude)).toBe(LEGACY_EXTRUDE_HASH);
    const oneD = {
      ...extrude,
      profileMode: "regions" as const,
      array: { kind: "linear" as const, countU: 5, spacingU: 20 },
    };
    const h1 = hashFeatureSolid(doc, oneD);
    expect(h1).toContain("lin:5:20");
    expect(h1).not.toContain("lin:5x1");
    const twoD = {
      ...extrude,
      profileMode: "regions" as const,
      array: {
        kind: "linear" as const,
        countU: 20,
        countV: 10,
        spacingU: 20,
        spacingV: 30,
      },
    };
    expect(hashFeatureSolid(doc, twoD)).toContain("lin:20x10:20:30");
  });

  it("custom-plane 3×4 cut array on a box top: 12 holes, one boolean", async () => {
    const box = kernel.makeBox(120, 80, 16);
    const vol0 = kernel.getVolume(box);
    const frame = {
      origin: { x: 0, y: 0, z: 16 },
      u: { x: 1, y: 0, z: 0 },
      v: { x: 0, y: 1, z: 0 },
      n: { x: 0, y: 0, z: 1 },
    };
    const cut = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([circle("h", 10, 10, 3)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 16,
      flip: true,
      op: "cut",
      target: box,
      array: {
        kind: "linear",
        countU: 3,
        countV: 4,
        spacingU: 20,
        spacingV: 15,
      },
      placementMatrix: frameToMatrix(frame),
    });
    expect(cut.booleanOps).toBe(1);
    const expected = vol0 - 12 * Math.PI * 9 * 16;
    withinPct(kernel.getVolume(cut.shape), expected, 0.5);
    const faces = kernel.getSubShapes(cut.shape, "face");
    const cylinders = faces.filter((f) => kernel.surfaceType(f) === "cylinder");
    expect(cylinders).toHaveLength(12);
  });

  it("custom-plane 3×4 grid follows a 30° frame (volume = 12 tools)", async () => {
    const tilt = (30 * Math.PI) / 180;
    const built = frameFromThreePoints(
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 0 },
      { x: 0, y: Math.cos(tilt) * 10, z: Math.sin(tilt) * 10 },
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const grid = await extrudeRegionsOnKernel(kernel, {
      regions: regionsOf([circle("h", 5, 5, 2)]),
      plane: "top",
      offsetMm: 0,
      depthMm: 6,
      array: {
        kind: "linear",
        countU: 3,
        countV: 4,
        spacingU: 12,
        spacingV: 10,
      },
      placementMatrix: frameToMatrix(built.frame),
    });
    const expected = 12 * Math.PI * 4 * 6;
    withinPct(kernel.getVolume(grid.shape), expected, 0.5);
  });

  it("flip x two-direction swaps the two sides about the sketch plane", async () => {
    const regions = regionsOf([rect("r", 0, 0, 10, 10)]);
    const a = await extrudeRegionsOnKernel(kernel, {
      regions,
      plane: "top",
      offsetMm: 0,
      depthMm: 10,
      depth2Mm: 5,
      direction: "twoDir",
    });
    const b = await extrudeRegionsOnKernel(kernel, {
      regions,
      plane: "top",
      offsetMm: 0,
      depthMm: 10,
      depth2Mm: 5,
      direction: "twoDir",
      flip: true,
    });
    const ba = kernel.getBoundingBox(a.shape);
    const bb = kernel.getBoundingBox(b.shape);
    expect(ba.zmin).toBeCloseTo(-5, 5);
    expect(ba.zmax).toBeCloseTo(10, 5);
    expect(bb.zmin).toBeCloseTo(-10, 5);
    expect(bb.zmax).toBeCloseTo(5, 5);
    expect(kernel.getVolume(a.shape)).toBeCloseTo(1500, 5);
    expect(kernel.getVolume(b.shape)).toBeCloseTo(1500, 5);
  });
});
