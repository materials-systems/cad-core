import { Rng } from "./rng.ts";
import type { Primitive, Scenario } from "./types.ts";

const BOX: Primitive = { kind: "box", dx: 60, dy: 40, dz: 20 };
const CYL: Primitive = { kind: "cylinder", r: 10, h: 20 };

function boxAt(
  dx: number,
  dy: number,
  dz: number,
  origin?: [number, number, number],
): Primitive {
  return { kind: "box", dx, dy, dz, origin };
}

export function buildScenarios(seed: number, randomPerFamily = 4): Scenario[] {
  const rng = new Rng(seed);
  const out: Scenario[] = [];

  out.push(
    { id: "prim-box-60x40x20", family: "primitives_booleans", kind: "primitive", shape: BOX },
    { id: "prim-cyl-r10-h20", family: "primitives_booleans", kind: "primitive", shape: CYL },
    {
      id: "bool-union-overlap",
      family: "primitives_booleans",
      kind: "boolean",
      op: "union",
      a: BOX,
      b: boxAt(30, 30, 30),
    },
    {
      id: "bool-difference-inner",
      family: "primitives_booleans",
      kind: "boolean",
      op: "difference",
      a: BOX,
      b: boxAt(20, 20, 20, [20, 10, 0]),
    },
    {
      id: "bool-intersect-overlap",
      family: "primitives_booleans",
      kind: "boolean",
      op: "intersect",
      a: BOX,
      b: boxAt(30, 30, 30),
    },
    {
      id: "bool-union-coplanar-face",
      family: "primitives_booleans",
      kind: "boolean",
      op: "union",
      a: boxAt(20, 20, 20),
      b: boxAt(20, 20, 20, [20, 0, 0]),
    },
    {
      id: "bool-union-tangent-edge",
      family: "primitives_booleans",
      kind: "boolean",
      op: "union",
      a: boxAt(20, 20, 20),
      b: boxAt(20, 20, 20, [20, 20, 0]),
    },
    {
      id: "bool-cut-cylinder",
      family: "primitives_booleans",
      kind: "boolean",
      op: "difference",
      a: BOX,
      b: { kind: "cylinder", r: 5, h: 20, origin: [30, 20, 0] },
    },
  );
  for (let i = 0; i < randomPerFamily; i++) {
    const op = rng.pick(["union", "difference", "intersect"] as const);
    out.push({
      id: `bool-rand-${i}-${op}`,
      family: "primitives_booleans",
      kind: "boolean",
      op,
      a: BOX,
      b: boxAt(
        rng.float(8, 50),
        rng.float(8, 50),
        rng.float(8, 40),
        [rng.float(-10, 40), rng.float(-10, 30), rng.float(-5, 10)],
      ),
    });
  }

  out.push(
    {
      id: "fillet-first-vertical-r5",
      family: "fillets_chamfers",
      kind: "fillet",
      shape: BOX,
      radius: 5,
      selection: "first-vertical",
    },
    {
      id: "chamfer-first-vertical-d5",
      family: "fillets_chamfers",
      kind: "chamfer",
      shape: BOX,
      distance: 5,
    },
    {
      id: "chamfer-two-distance",
      family: "fillets_chamfers",
      kind: "chamfer",
      shape: BOX,
      distance: 3,
      distance2: 4,
    },
    {
      id: "variable-fillet-3-7",
      family: "fillets_chamfers",
      kind: "variable-fillet",
      shape: BOX,
      rStart: 3,
      rEnd: 7,
      expectGap: true,
    },
    {
      id: "fillet-three-corner",
      family: "fillets_chamfers",
      kind: "fillet",
      shape: BOX,
      radius: 5,
      selection: "three-corner",
    },
    {
      id: "fillet-two-corner-unsupported",
      family: "fillets_chamfers",
      kind: "fillet",
      shape: BOX,
      radius: 2,
      selection: "two-corner",
      expectGap: true,
    },
  );
  for (let i = 0; i < randomPerFamily; i++) {
    out.push({
      id: `fillet-rand-${i}`,
      family: "fillets_chamfers",
      kind: "fillet",
      shape: BOX,
      radius: rng.float(1, 6),
      selection: "first-vertical",
    });
  }

  out.push(
    {
      id: "shell-inward-2",
      family: "shell_thicken_offset_draft",
      kind: "shell",
      shape: BOX,
      thickness: 2,
      direction: "inward",
    },
    {
      id: "shell-outward-2",
      family: "shell_thicken_offset_draft",
      kind: "shell",
      shape: BOX,
      thickness: 2,
      direction: "outward",
    },
    {
      id: "shell-open-top-inward-2",
      family: "shell_thicken_offset_draft",
      kind: "shell",
      shape: BOX,
      thickness: 2,
      direction: "inward",
      openTop: true,
    },
    {
      id: "thicken-deleted-top-4",
      family: "shell_thicken_offset_draft",
      kind: "thicken",
      shape: BOX,
      distance: 4,
    },
    {
      id: "draft-side-10",
      family: "shell_thicken_offset_draft",
      kind: "draft",
      shape: BOX,
      angleDeg: 10,
    },
    {
      id: "offset-solid-2",
      family: "shell_thicken_offset_draft",
      kind: "offset",
      shape: BOX,
      distance: 2,
    },
  );

  out.push(
    {
      id: "loft-box",
      family: "nurbs_loft_sweep_pipe",
      kind: "loft",
      w: 60,
      d: 40,
      h: 20,
    },
    {
      id: "loft-taper-smooth",
      family: "nurbs_loft_sweep_pipe",
      kind: "loft",
      w: 40,
      d: 30,
      h: 20,
      topScale: 0.7,
      smooth: true,
    },
    {
      id: "sweep-rect-line",
      family: "nurbs_loft_sweep_pipe",
      kind: "sweep",
      w: 20,
      d: 10,
      length: 30,
    },
    {
      id: "pipe-line-r10",
      family: "nurbs_loft_sweep_pipe",
      kind: "pipe",
      radius: 10,
      length: 20,
    },
    {
      id: "pipe-annulus",
      family: "nurbs_loft_sweep_pipe",
      kind: "pipe",
      radius: 10,
      inner: 5,
      length: 20,
    },
  );
  for (let i = 0; i < randomPerFamily; i++) {
    out.push({
      id: `loft-rand-${i}`,
      family: "nurbs_loft_sweep_pipe",
      kind: "loft",
      w: rng.float(12, 40),
      d: rng.float(10, 30),
      h: rng.float(8, 30),
      topScale: rng.float(0.6, 1.2),
      smooth: rng.int(2) === 1,
    });
  }

  const files = [
    "box-60x40x20.step",
    "box-through-hole-d10.step",
    "cylinder.step",
    "boolean-cut.step",
    "nurbs-loft.step",
    "annular-pipe.step",
    "two-body-boxes.step",
    "flattened-assembly.step",
    "gappy-box.step",
  ];
  for (const file of files) {
    out.push({
      id: `step-${file.replace(".step", "")}`,
      family: "step_stress",
      kind: "step-file",
      file,
      heal: file.includes("gappy"),
      expectVolume: file.startsWith("box-60")
        ? 48000
        : file.startsWith("boolean")
          ? 40000
          : undefined,
      volTol: file.includes("pipe") || file.includes("nurbs") ? 0.1 : 0.03,
    });
  }

  return out;
}
