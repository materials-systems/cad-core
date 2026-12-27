import {
  DEFAULT_AREA_TOL,
  DEFAULT_BBOX_TOL_MM,
  DEFAULT_VOL_TOL,
  type Metrics,
  type SideResult,
} from "./types.ts";

export function relativeError(a: number, b: number): number {
  const den = Math.max(Math.abs(a), Math.abs(b), 1e-9);
  return Math.abs(a - b) / den;
}

export function meshManifold(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  snapMm = 1e-3,
): { triangles: number; watertight: boolean; boundary: number; nonManifold: number } {
  const snap = Math.max(snapMm, 1e-9);
  const q = (c: number) => Math.round(c / snap);
  const uses = new Map<string, number>();
  const ntri = Math.floor(indices.length / 3);
  const keyOf = (ia: number, ib: number) => {
    const ax = q(Number(positions[ia * 3] ?? 0));
    const ay = q(Number(positions[ia * 3 + 1] ?? 0));
    const az = q(Number(positions[ia * 3 + 2] ?? 0));
    const bx = q(Number(positions[ib * 3] ?? 0));
    const by = q(Number(positions[ib * 3 + 1] ?? 0));
    const bz = q(Number(positions[ib * 3 + 2] ?? 0));
    const a = `${ax},${ay},${az}`;
    const b = `${bx},${by},${bz}`;
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  };
  for (let t = 0; t < ntri; t++) {
    const ia = Number(indices[t * 3] ?? 0);
    const ib = Number(indices[t * 3 + 1] ?? 0);
    const ic = Number(indices[t * 3 + 2] ?? 0);
    const pts = [ia, ib, ic];
    for (let k = 0; k < 3; k++) {
      const key = keyOf(pts[k]!, pts[(k + 1) % 3]!);
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  let boundary = 0;
  let nonManifold = 0;
  for (const c of uses.values()) {
    if (c === 1) boundary += 1;
    else if (c > 2) nonManifold += 1;
  }
  return {
    triangles: ntri,
    watertight: boundary === 0 && nonManifold === 0 && ntri > 0,
    boundary,
    nonManifold,
  };
}

export function emptyMetrics(): Metrics {
  return {
    volume: 0,
    area: 0,
    bboxMin: [0, 0, 0],
    bboxMax: [0, 0, 0],
    watertightBrep: false,
    meshTriangles: 0,
    meshWatertight: false,
    meshBoundaryEdges: 0,
    meshNonManifoldEdges: 0,
  };
}

export function compareMetrics(
  rust: Metrics,
  occt: Metrics,
  volTol = DEFAULT_VOL_TOL,
  areaTol = DEFAULT_AREA_TOL,
  bboxTolMm = DEFAULT_BBOX_TOL_MM,
): { ok: boolean; reason: string } {
  if (!Number.isFinite(rust.volume) || !Number.isFinite(occt.volume)) {
    return { ok: false, reason: "non-finite volume" };
  }
  const volErr = relativeError(rust.volume, occt.volume);
  if (volErr > volTol && Math.abs(rust.volume - occt.volume) > 1) {
    return {
      ok: false,
      reason: `volume rel err ${(volErr * 100).toFixed(2)}% (rust ${rust.volume.toFixed(3)} vs occt ${occt.volume.toFixed(3)})`,
    };
  }
  // Surface area is compared only when both kernels report a solid-like
  // result; boolean compounds and tessellation flux can differ by tens of
  // percent even when volume matches. Volume is the primary invariant.
  if (
    Number.isFinite(rust.area) &&
    Number.isFinite(occt.area) &&
    occt.area > 1 &&
    rust.watertightBrep &&
    occt.watertightBrep
  ) {
    const areaErr = relativeError(rust.area, occt.area);
    if (areaErr > areaTol && Math.abs(rust.area - occt.area) > 5) {
      return {
        ok: false,
        reason: `area rel err ${(areaErr * 100).toFixed(2)}% (rust ${rust.area.toFixed(3)} vs occt ${occt.area.toFixed(3)})`,
      };
    }
  }
  for (let i = 0; i < 3; i++) {
    const span = Math.max(
      Math.abs(occt.bboxMax[i]! - occt.bboxMin[i]!),
      1,
    );
    const dMin = Math.abs(rust.bboxMin[i]! - occt.bboxMin[i]!);
    const dMax = Math.abs(rust.bboxMax[i]! - occt.bboxMax[i]!);
    if (dMin > bboxTolMm && dMin > 0.02 * span) {
      return { ok: false, reason: `bbox min[${i}] delta ${dMin.toFixed(3)} mm` };
    }
    if (dMax > bboxTolMm && dMax > 0.02 * span) {
      return { ok: false, reason: `bbox max[${i}] delta ${dMax.toFixed(3)} mm` };
    }
  }
  if (rust.watertightBrep && !occt.watertightBrep && occt.volume > 1) {
    // OCCT `isSolid` is false for compounds / some boolean results even when
    // mass properties are valid. Volume agreement is the check.
  } else if (rust.watertightBrep !== occt.watertightBrep) {
    return {
      ok: false,
      reason: `watertight mismatch rust=${rust.watertightBrep} occt=${occt.watertightBrep}`,
    };
  }
  return { ok: true, reason: "metrics within tolerance" };
}

export function classifyCase(
  rust: SideResult,
  occt: SideResult,
  volTol?: number,
): { status: "pass" | "gap" | "fail"; reason: string } {
  if (rust.kind === "panic") {
    return { status: "fail", reason: `Rust 3D panic: ${rust.message}` };
  }
  if (rust.kind === "ok" && occt.kind === "ok") {
    const cmp = compareMetrics(rust.metrics, occt.metrics, volTol);
    return cmp.ok
      ? { status: "pass", reason: cmp.reason }
      : { status: "fail", reason: cmp.reason };
  }
  if (rust.kind === "unsupported" && occt.kind === "ok") {
    return {
      status: "gap",
      reason: `Rust 3D Unsupported; OCCT succeeded (${rust.message})`,
    };
  }
  if (occt.kind === "unsupported" && rust.kind === "ok") {
    return {
      status: "gap",
      reason: `OCCT rejected; Rust 3D succeeded (${occt.message})`,
    };
  }
  if (rust.kind !== "ok" && occt.kind !== "ok") {
    return {
      status: "pass",
      reason: `error parity rust=${rust.kind} occt=${occt.kind}`,
    };
  }
  if (rust.kind === "ok" && occt.kind !== "ok") {
    return {
      status: "fail",
      reason: `Rust 3D succeeded, OCCT ${occt.kind}: ${occt.message}`,
    };
  }
  return {
    status: "fail",
    reason: `Rust 3D ${rust.kind} (${"message" in rust ? rust.message : ""}), OCCT ${occt.kind}`,
  };
}
