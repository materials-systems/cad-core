/**
 * Direct-modeling gizmo math (clean-room).
 * Ray/axis projection, plane drag, radius, snap, and rigid 4×4 matrices.
 */

export type Vec3 = { x: number; y: number; z: number };

export type Ray3 = {
  origin: Vec3;
  /** Need not be unit length; zero-length rays return null. */
  direction: Vec3;
};

export const AXIS_X: Vec3 = { x: 1, y: 0, z: 0 };
export const AXIS_Y: Vec3 = { x: 0, y: 1, z: 0 };
export const AXIS_Z: Vec3 = { x: 0, y: 0, z: 1 };

const EPS = 1e-12;

export function vec(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vecSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vecScale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vecDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vecCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vecLength(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function vecNormalize(a: Vec3): Vec3 | null {
  const len = vecLength(a);
  if (len < EPS) return null;
  return vecScale(a, 1 / len);
}

/** Parameter t on the axis of the closest point to `point`. */
export function projectPointOnAxis(
  point: Vec3,
  axisOrigin: Vec3,
  axisDir: Vec3,
): number | null {
  const dir = vecNormalize(axisDir);
  if (!dir) return null;
  return vecDot(vecSub(point, axisOrigin), dir);
}

/**
 * Closest point on an infinite axis to a ray, as signed distance along
 * the axis from `axisOrigin`. Null when the ray is parallel to the axis
 * (or either direction is degenerate).
 */
export function rayAxisClosestT(
  ray: Ray3,
  axisOrigin: Vec3,
  axisDir: Vec3,
): number | null {
  const a = vecNormalize(axisDir);
  const r = vecNormalize(ray.direction);
  if (!a || !r) return null;
  const w0 = vecSub(ray.origin, axisOrigin);
  const d = vecDot(r, a);
  const den = 1 - d * d;
  if (Math.abs(den) < 1e-10) return null;
  const tAxis = (vecDot(w0, a) - vecDot(w0, r) * d) / den;
  return tAxis;
}

/** Intersection of a ray with a plane. Null if parallel / degenerate. */
export function rayPlaneHit(
  ray: Ray3,
  planeOrigin: Vec3,
  planeNormal: Vec3,
): Vec3 | null {
  const n = vecNormalize(planeNormal);
  const d = vecNormalize(ray.direction);
  if (!n || !d) return null;
  const denom = vecDot(d, n);
  if (Math.abs(denom) < 1e-10) return null;
  const t = vecDot(vecSub(planeOrigin, ray.origin), n) / denom;
  return vecAdd(ray.origin, vecScale(d, t));
}

/**
 * Drag in the plane spanned by `axis` and a camera-facing vector: project the
 * hit onto `axis` and return signed distance from `axisOrigin`.
 */
export function planeDragAlongAxis(
  ray: Ray3,
  axisOrigin: Vec3,
  axisDir: Vec3,
  cameraForward: Vec3,
): number | null {
  const axis = vecNormalize(axisDir);
  if (!axis) return null;
  const side = vecCross(axis, cameraForward);
  const planeN = vecCross(side, axis);
  const n = vecNormalize(planeN) ?? vecNormalize(cameraForward);
  if (!n) return null;
  const hit = rayPlaneHit(ray, axisOrigin, n);
  if (!hit) return rayAxisClosestT(ray, axisOrigin, axis);
  return projectPointOnAxis(hit, axisOrigin, axis);
}

/** Distance from a point to an infinite axis (radius of a cylinder). */
export function radiusFromPointToAxis(
  point: Vec3,
  axisOrigin: Vec3,
  axisDir: Vec3,
): number | null {
  const dir = vecNormalize(axisDir);
  if (!dir) return null;
  const w = vecSub(point, axisOrigin);
  const cross = vecCross(w, dir);
  return vecLength(cross);
}

/**
 * Signed angle (degrees) around `axis` from `from` to `to`, both measured
 * from `origin`. Range (−180, 180].
 */
export function signedAngleDegAroundAxis(
  from: Vec3,
  to: Vec3,
  origin: Vec3,
  axisDir: Vec3,
): number | null {
  const axis = vecNormalize(axisDir);
  if (!axis) return null;
  const a = vecSub(from, origin);
  const b = vecSub(to, origin);
  const aProj = vecSub(a, vecScale(axis, vecDot(a, axis)));
  const bProj = vecSub(b, vecScale(axis, vecDot(b, axis)));
  const na = vecNormalize(aProj);
  const nb = vecNormalize(bProj);
  if (!na || !nb) return null;
  const cr = vecCross(na, nb);
  const sin = vecDot(cr, axis);
  const cos = vecDot(na, nb);
  return (Math.atan2(sin, cos) * 180) / Math.PI;
}

export const DEFAULT_SNAP_MM = 1;
export const FINE_SNAP_MM = 0.1;
export const DEFAULT_SNAP_DEG = 5;
export const FINE_SNAP_DEG = 1;
export const DEFAULT_RADIUS_SNAP_MM = 0.5;

/** Snap `value` to the nearest multiple of `increment` (no-op if increment ≤ 0). */
export function snapIncrement(value: number, increment: number): number {
  if (!Number.isFinite(value)) return value;
  if (!Number.isFinite(increment) || increment <= 0) return value;
  return Math.round(value / increment) * increment;
}

/**
 * Shift = fine snap. Without Shift, coarse snap.
 * Passing `shift: false` still snaps to the coarse increment (tactile CAD).
 */
export function snapWithShift(
  value: number,
  opts: { shift: boolean; coarse: number; fine: number },
): number {
  return snapIncrement(value, opts.shift ? opts.fine : opts.coarse);
}

export function snapDistanceMm(value: number, shift: boolean): number {
  return snapWithShift(value, {
    shift,
    coarse: DEFAULT_SNAP_MM,
    fine: FINE_SNAP_MM,
  });
}

export function snapRadiusMm(value: number, shift: boolean): number {
  const snapped = snapWithShift(value, {
    shift,
    coarse: DEFAULT_RADIUS_SNAP_MM,
    fine: FINE_SNAP_MM,
  });
  return Math.max(0, snapped);
}

export function snapAngleDeg(value: number, shift: boolean): number {
  return snapWithShift(value, {
    shift,
    coarse: DEFAULT_SNAP_DEG,
    fine: FINE_SNAP_DEG,
  });
}

/** Column-major 4×4 (translation in m[12], m[13], m[14]) — matches cad-kernel-3d. */
export type Mat4 = number[];

export function mat4Identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function mat4Translation(t: Vec3): Mat4 {
  const m = mat4Identity();
  m[12] = t.x;
  m[13] = t.y;
  m[14] = t.z;
  return m;
}

/** Rodrigues rotation about a unit axis, radians, about the origin. */
export function mat4Rotation(axisDir: Vec3, angleRad: number): Mat4 {
  const k = vecNormalize(axisDir);
  if (!k) return mat4Identity();
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const t = 1 - c;
  const { x, y, z } = k;
  const m = mat4Identity();
  m[0] = t * x * x + c;
  m[1] = t * x * y + s * z;
  m[2] = t * x * z - s * y;
  m[4] = t * x * y - s * z;
  m[5] = t * y * y + c;
  m[6] = t * y * z + s * x;
  m[8] = t * x * z + s * y;
  m[9] = t * y * z - s * x;
  m[10] = t * z * z + c;
  return m;
}

export function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[row]! * b[col * 4]! +
        a[4 + row]! * b[col * 4 + 1]! +
        a[8 + row]! * b[col * 4 + 2]! +
        a[12 + row]! * b[col * 4 + 3]!;
    }
  }
  return out;
}

/** OCCT 3×4 row-major: [xx xy xz x0; yx yy yz y0; zx zy zz z0]. */
export function mat4ToOcct12(m: Mat4): number[] {
  return [
    m[0]!,
    m[4]!,
    m[8]!,
    m[12]!,
    m[1]!,
    m[5]!,
    m[9]!,
    m[13]!,
    m[2]!,
    m[6]!,
    m[10]!,
    m[14]!,
  ];
}

export function mat4TransformPoint(m: Mat4, p: Vec3): Vec3 {
  return {
    x: m[0]! * p.x + m[4]! * p.y + m[8]! * p.z + m[12]!,
    y: m[1]! * p.x + m[5]! * p.y + m[9]! * p.z + m[13]!,
    z: m[2]! * p.x + m[6]! * p.y + m[10]! * p.z + m[14]!,
  };
}

/**
 * Rigid transform: rotate about `pivot` (Euler XYZ degrees), then translate.
 * Used to rebuild a Transform feature on both OCCT and rust-3d.
 */
export function transformFeatureMatrix(opts: {
  translationMm: Vec3;
  rotationDeg?: Vec3;
  pivotMm?: Vec3;
}): Mat4 {
  const t = mat4Translation(opts.translationMm);
  const rot = opts.rotationDeg;
  if (
    !rot ||
    (Math.abs(rot.x) < 1e-12 &&
      Math.abs(rot.y) < 1e-12 &&
      Math.abs(rot.z) < 1e-12)
  ) {
    return t;
  }
  const pivot = opts.pivotMm ?? { x: 0, y: 0, z: 0 };
  const toLocal = mat4Translation(vecScale(pivot, -1));
  const toWorld = mat4Translation(pivot);
  const deg = Math.PI / 180;
  let r = mat4Identity();
  if (Math.abs(rot.x) > 1e-12) {
    r = mat4Multiply(mat4Rotation(AXIS_X, rot.x * deg), r);
  }
  if (Math.abs(rot.y) > 1e-12) {
    r = mat4Multiply(mat4Rotation(AXIS_Y, rot.y * deg), r);
  }
  if (Math.abs(rot.z) > 1e-12) {
    r = mat4Multiply(mat4Rotation(AXIS_Z, rot.z * deg), r);
  }
  return mat4Multiply(t, mat4Multiply(toWorld, mat4Multiply(r, toLocal)));
}

/** Keep gizmos roughly constant on screen (perspective: ~8% of distance). */
export function gizmoWorldScale(
  cameraDistance: number,
  orthoHeight?: number,
): number {
  if (orthoHeight != null && Number.isFinite(orthoHeight) && orthoHeight > 0) {
    return Math.max(8, orthoHeight * 0.12);
  }
  const d = Math.max(1, cameraDistance);
  return Math.max(8, d * 0.08);
}
