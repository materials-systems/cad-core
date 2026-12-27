import { describe, expect, it } from "vitest";
import {
  AXIS_X,
  AXIS_Y,
  AXIS_Z,
  gizmoWorldScale,
  mat4ToOcct12,
  mat4TransformPoint,
  planeDragAlongAxis,
  projectPointOnAxis,
  radiusFromPointToAxis,
  rayAxisClosestT,
  rayPlaneHit,
  signedAngleDegAroundAxis,
  snapAngleDeg,
  snapDistanceMm,
  snapIncrement,
  snapRadiusMm,
  transformFeatureMatrix,
  vec,
} from "./math";

describe("rayAxisClosestT", () => {
  it("projects a perpendicular ray onto X", () => {
    const t = rayAxisClosestT(
      { origin: vec(4, 10, 0), direction: vec(0, -1, 0) },
      vec(0, 0, 0),
      AXIS_X,
    );
    expect(t).toBeCloseTo(4, 10);
  });

  it("returns null when the ray is parallel to the axis", () => {
    expect(
      rayAxisClosestT(
        { origin: vec(0, 1, 0), direction: AXIS_X },
        vec(0, 0, 0),
        AXIS_X,
      ),
    ).toBeNull();
  });

  it("handles a skewed ray (shortest segment)", () => {
    const t = rayAxisClosestT(
      { origin: vec(0, 5, 3), direction: vec(0, 0, -1) },
      vec(0, 0, 0),
      AXIS_X,
    );
    expect(t).toBeCloseTo(0, 10);
  });
});

describe("rayPlaneHit / planeDragAlongAxis", () => {
  it("hits the XY plane along −Z", () => {
    const p = rayPlaneHit(
      { origin: vec(2, 3, 10), direction: vec(0, 0, -1) },
      vec(0, 0, 0),
      AXIS_Z,
    );
    expect(p).toEqual({ x: 2, y: 3, z: 0 });
  });

  it("drags along face normal from a camera-facing plane", () => {
    // Camera looks along −X so the Z axis is on-screen; the ray through
    // (0, 0, 0) hits the YZ drag plane at z = 0 → t = −10 from z = 10.
    const t = planeDragAlongAxis(
      { origin: vec(20, 0, 0), direction: vec(-1, 0, 0) },
      vec(0, 0, 10),
      AXIS_Z,
      vec(-1, 0, 0),
    );
    expect(t).toBeCloseTo(-10, 8);
  });
});

describe("radiusFromPointToAxis", () => {
  it("is the perpendicular distance", () => {
    expect(
      radiusFromPointToAxis(vec(0, 4, 0), vec(0, 0, 0), AXIS_X),
    ).toBeCloseTo(4, 10);
    expect(
      radiusFromPointToAxis(vec(3, 0, 0), vec(0, 0, 0), AXIS_X),
    ).toBeCloseTo(0, 10);
  });
});

describe("signedAngleDegAroundAxis", () => {
  it("measures XY rotation about Z", () => {
    const a = signedAngleDegAroundAxis(
      vec(1, 0, 0),
      vec(0, 1, 0),
      vec(0, 0, 0),
      AXIS_Z,
    );
    expect(a).toBeCloseTo(90, 8);
    const b = signedAngleDegAroundAxis(
      vec(1, 0, 0),
      vec(0, -1, 0),
      vec(0, 0, 0),
      AXIS_Z,
    );
    expect(b).toBeCloseTo(-90, 8);
  });
});

describe("snapping", () => {
  it("snaps to the nearest increment", () => {
    expect(snapIncrement(3.6, 1)).toBe(4);
    expect(snapIncrement(3.4, 1)).toBe(3);
    expect(snapIncrement(1.24, 0.1)).toBeCloseTo(1.2, 10);
    expect(snapIncrement(5, 0)).toBe(5);
  });

  it("uses Shift for fine distance / radius / angle", () => {
    expect(snapDistanceMm(3.6, false)).toBe(4);
    expect(snapDistanceMm(3.14, true)).toBeCloseTo(3.1, 10);
    expect(snapRadiusMm(1.24, false)).toBeCloseTo(1.0, 10);
    expect(snapRadiusMm(1.24, true)).toBeCloseTo(1.2, 10);
    expect(snapRadiusMm(-2, false)).toBe(0);
    expect(snapAngleDeg(13, false)).toBe(15);
    expect(snapAngleDeg(13.4, true)).toBe(13);
  });
});

describe("transformFeatureMatrix", () => {
  it("translates a point", () => {
    const m = transformFeatureMatrix({
      translationMm: vec(10, 0, 2),
    });
    expect(mat4TransformPoint(m, vec(1, 1, 1))).toEqual({
      x: 11,
      y: 1,
      z: 3,
    });
  });

  it("rotates 90° about Z through a pivot", () => {
    const m = transformFeatureMatrix({
      translationMm: vec(0, 0, 0),
      rotationDeg: vec(0, 0, 90),
      pivotMm: vec(10, 0, 0),
    });
    const p = mat4TransformPoint(m, vec(10, 1, 0));
    expect(p.x).toBeCloseTo(9, 8);
    expect(p.y).toBeCloseTo(0, 8);
    expect(p.z).toBeCloseTo(0, 8);
  });

  it("emits OCCT 3×4 with translation in the last column of each row", () => {
    const m = transformFeatureMatrix({ translationMm: vec(5, 6, 7) });
    expect(mat4ToOcct12(m)).toEqual([1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7]);
  });
});

describe("gizmoWorldScale", () => {
  it("grows with camera distance and ortho height", () => {
    expect(gizmoWorldScale(100)).toBeCloseTo(8, 8);
    expect(gizmoWorldScale(200)).toBeCloseTo(16, 8);
    expect(gizmoWorldScale(10, 100)).toBeCloseTo(12, 8);
  });
});

describe("projectPointOnAxis", () => {
  it("returns signed distance along Y", () => {
    expect(projectPointOnAxis(vec(3, 8, -1), vec(0, 2, 0), AXIS_Y)).toBeCloseTo(
      6,
      10,
    );
  });
});
