import type { PlaneFrame } from "../domain/planeFrame";
import { principalPlaneFrame } from "../domain/planeFrame";
import type { SketchPlaneId } from "../domain/sketchPlanes";
import type { Vec2 } from "../domain/types";

export type FrameDto = {
  origin: [number, number, number];
  x_dir: [number, number, number];
  y_dir: [number, number, number];
  z_dir: [number, number, number];
};

export type PolyLoopDto = {
  points: Array<[number, number]>;
};

export type PolyProfileDto = {
  frame: FrameDto;
  outer: PolyLoopDto;
  holes?: PolyLoopDto[];
};

export type Curve3Dto =
  | { kind: "line"; origin: [number, number, number]; direction: [number, number, number] }
  | {
      kind: "nurbs";
      degree: number;
      knots: number[];
      control_points: Array<[number, number, number]>;
    };

export function frameDtoFromPlaneFrame(frame: PlaneFrame): FrameDto {
  return {
    origin: [frame.origin.x, frame.origin.y, frame.origin.z],
    x_dir: [frame.u.x, frame.u.y, frame.u.z],
    y_dir: [frame.v.x, frame.v.y, frame.v.z],
    z_dir: [frame.n.x, frame.n.y, frame.n.z],
  };
}

export function frameDtoFromSketchPlane(
  plane: SketchPlaneId | undefined,
  offsetAlongNormal = 0,
): FrameDto {
  return frameDtoFromPlaneFrame(principalPlaneFrame(plane, offsetAlongNormal));
}

function loopPoints(ring: Vec2[]): Array<[number, number]> {
  const pts: Array<[number, number]> = ring.map((p) => [p.x, p.y]);
  if (pts.length >= 2) {
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) pts.pop();
  }
  return pts;
}

export function polyProfileFromRings(
  rings: Vec2[][],
  frame: FrameDto,
): PolyProfileDto | null {
  const loops = rings
    .map(loopPoints)
    .filter((pts) => pts.length >= 3);
  const outer = loops[0];
  if (!outer) return null;
  return {
    frame,
    outer: { points: outer },
    holes: loops.slice(1).map((points) => ({ points })),
  };
}

export function curve3FromWorldPath(
  points: Array<{ x: number; y: number; z: number }>,
): Curve3Dto | null {
  if (points.length < 2) return null;
  if (points.length === 2) {
    const a = points[0]!;
    const b = points[1]!;
    return {
      kind: "line",
      origin: [a.x, a.y, a.z],
      direction: [b.x - a.x, b.y - a.y, b.z - a.z],
    };
  }
  const control_points = points.map((p) => [p.x, p.y, p.z] as [number, number, number]);
  const n = control_points.length;
  const knots = [0, 0, ...Array.from({ length: n - 1 }, (_, i) => i + 1), n - 1];
  return { kind: "nurbs", degree: 1, knots, control_points };
}

export type ExtrudeExtentDto =
  | { kind: "blind"; depth: number; offset: number }
  | { kind: "midplane"; depth: number; offset: number }
  | { kind: "two_direction"; positive: number; negative: number; offset: number };
