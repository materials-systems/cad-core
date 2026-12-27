// @vitest-environment node
/**
 * Phase 7b 3D kernel WASM: version, capabilities, eval(extrude), booleans,
 * imprint, split-body, cut, STEP, fillet / chamfer / shell / thicken
 * / draft / delete-face / redundant-edge cleanup, plus NURBS loft / sweep / pipe.
 * The editor uses OCCT as the default 3D backend; `"rust-3d"` is an
 * opt-in slot that routes supported ops through this WASM.
 *
 * Loads WASM bytes from disk because wasm-pack's default `fetch(import.meta.url)`
 * is not implemented in this Vitest/Node environment. Excluded from `tsc`
 * (`tsconfig.json`) so we can use Node `fs` without adding `@types/node`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import init, {
  kernel3d_capabilities,
  kernel3d_eval,
  kernel3d_version,
} from "./pkg/cad_kernel_3d.js";

const here = dirname(fileURLToPath(import.meta.url));

beforeAll(async () => {
  const wasm = readFileSync(join(here, "pkg/cad_kernel_3d_bg.wasm"));
  await init(wasm);
});

function asRecord(value: unknown): Record<string, unknown> {
  if (value instanceof Map) {
    return Object.fromEntries(value) as Record<string, unknown>;
  }
  if (value && typeof value === "object") {
    return value as Record<string, unknown>;
  }
  throw new Error(`expected object, got ${typeof value}`);
}

function boxArgs(featureId: string, w: number, d: number, h: number) {
  return {
    feature_id: featureId,
    profile: {
      frame: {
        origin: [0, 0, 0],
        x_dir: [1, 0, 0],
        y_dir: [0, 1, 0],
        z_dir: [0, 0, 1],
      },
      outer: { points: [[0, 0], [w, 0], [w, d], [0, d]] },
    },
    extent: { kind: "blind", depth: h, offset: 0 },
  };
}

function extrudeBox() {
  return asRecord(kernel3d_eval({ op: "extrude", args: boxArgs("extrude-1", 60, 40, 20) }));
}

function entityId(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const rec = asRecord(value);
    if (typeof rec[0] === "string") return rec[0];
  }
  return String(value);
}

function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value instanceof Map) return [...value.values()];
  return [];
}

function firstIdContaining(items: unknown[], needle: string): string {
  for (const item of items) {
    const id = entityId(asRecord(item).stable_id);
    if (id.includes(needle)) return id;
  }
  throw new Error(`no stable_id containing ${needle}`);
}

function checkModel(model: unknown) {
  return asRecord(kernel3d_eval({ op: "geometry_check", args: { model } }));
}

describe("cad-kernel-3d WASM (Phase 7b)", () => {
  it("reports api version 8", () => {
    const v = asRecord(kernel3d_version());
    expect(v.api).toBe(8);
    expect(v.crate).toBe("0.1.0");
  });

  it("lists Phase 7b blend, offset, and wrap ops", () => {
    const caps = kernel3d_capabilities() as string[];
    for (const op of [
      "extrude",
      "revolve",
      "transform",
      "mirror",
      "linear_pattern",
      "circular_pattern",
      "boolean",
      "imprint",
      "split_body",
      "cut",
      "offset_face",
      "move_face",
      "move_edge",
      "face_frame",
      "tessellate",
      "mass_properties",
      "geometry_check",
      "serialize",
      "export_step",
      "import_step",
      "chamfer",
      "fillet",
      "shell",
      "thicken",
      "draft_face",
      "delete_face",
      "remove_redundant_edges",
      "offset_edge",
      "offset_face_loop",
      "loft",
      "sweep",
      "pipe",
      "patch",
      "bridge",
      "extend_surface",
      "untrim_face",
      "move_control_point",
      "insert_knot",
      "raise_degree",
      "rebuild",
      "continuity",
      "project_curve",
      "nurbs",
      "heal_body",
      "create_assembly",
      "add_instance",
      "flatten_assembly",
      "tessellate_assembly",
      "variable_radius_fillet",
      "offset_surface",
      "thicken_nurbs",
      "wrap_curve_to_surface",
      "unwrap_face",
    ]) {
      expect(caps).toContain(op);
    }
  });

  it("extrudes a 60×40×20 box via kernel3d_eval", () => {
    const resp = extrudeBox();
    expect(resp.model).toBeTruthy();
    const check = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: resp.model },
      }),
    );
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000, 3);
    expect(check.face_count).toBe(6);
  });

  it("tessellates the box with face groups, edge polylines, and vertices", () => {
    const box = extrudeBox();
    const meshResp = asRecord(
      kernel3d_eval({
        op: "tessellate",
        args: {
          model: box.model,
          options: { chord_tol_mm: 0.1, angle_tol_rad: 0.1 },
        },
      }),
    );
    const mesh = asRecord(meshResp.mesh);
    const groups = listOf(mesh.face_groups);
    expect(groups.length).toBe(6);
    for (const g of groups) {
      const id = entityId(asRecord(g).face_id);
      expect(id.startsWith("f:feat/extrude-1/")).toBe(true);
    }
    const edges = listOf(mesh.edge_polylines);
    expect(edges.length).toBeGreaterThan(0);
    for (const e of edges) {
      expect(entityId(asRecord(e).edge_id).startsWith("e:feat/")).toBe(true);
    }
    const verts = listOf(mesh.vertices);
    expect(verts.length).toBeGreaterThan(0);
    for (const v of verts) {
      expect(entityId(asRecord(v).vertex_id).startsWith("v:feat/")).toBe(true);
    }
  });

  it("unions two overlapping boxes via kernel3d_eval", () => {
    const a = asRecord(
      kernel3d_eval({
        op: "extrude",
        args: boxArgs("a", 60, 40, 20),
      }),
    );
    const b = asRecord(
      kernel3d_eval({
        op: "extrude",
        args: boxArgs("b", 30, 30, 30),
      }),
    );
    const union = asRecord(
      kernel3d_eval({
        op: "boolean",
        args: {
          op: "union",
          a: a.model,
          b: b.model,
        },
      }),
    );
    const check = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: union.model },
      }),
    );
    expect(check.watertight).toBe(true);
    // 60×40×20 ∪ 30×30×30 overlapping from the origin: 48000 + 27000 − 18000
    expect(check.volume).toBeCloseTo(57_000, 3);
  });

  it("imprints a curve, splits a box, and cuts a half-volume", () => {
    const box = asRecord(
      kernel3d_eval({
        op: "extrude",
        args: boxArgs("box", 60, 40, 20),
      }),
    );
    const imprinted = asRecord(
      kernel3d_eval({
        op: "imprint",
        args: {
          target: box.model,
          curve: [
            [10, 0, 20],
            [50, 40, 20],
          ],
          feature_id: "imprint-1",
        },
      }),
    );
    const imprintCheck = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: imprinted.model },
      }),
    );
    expect(imprintCheck.watertight).toBe(true);
    expect(imprintCheck.volume).toBeCloseTo(48_000, 3);

    const split = asRecord(
      kernel3d_eval({
        op: "split_body",
        args: {
          model: box.model,
          origin: [30, 0, 0],
          normal: [1, 0, 0],
          feature_id: "split-1",
        },
      }),
    );
    const splitCheck = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: split.model },
      }),
    );
    expect(splitCheck.watertight).toBe(true);
    expect(splitCheck.volume).toBeCloseTo(48_000, 1);

    const cut = asRecord(
      kernel3d_eval({
        op: "cut",
        args: {
          model: box.model,
          origin: [30, 0, 0],
          normal: [1, 0, 0],
          keep_positive: true,
          feature_id: "cut-1",
        },
      }),
    );
    const cutCheck = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: cut.model },
      }),
    );
    expect(cutCheck.watertight).toBe(true);
    expect(cutCheck.volume).toBeCloseTo(24_000, 1);
  });

  it("round-trips a named box through export_step / import_step", () => {
    const resp = extrudeBox();
    const exported = asRecord(
      kernel3d_eval({
        op: "export_step",
        args: { model: resp.model, name: "BoxBody" },
      }),
    );
    const step = String(exported.step);
    expect(step).toContain("MANIFOLD_SOLID_BREP");
    expect(step).toContain("SI_UNIT(.MILLI.,.METRE.)");
    expect(step).toContain("BoxBody");
    const imported = asRecord(
      kernel3d_eval({
        op: "import_step",
        args: { step },
      }),
    );
    expect(imported.model).toBeTruthy();
    const check = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: imported.model },
      }),
    );
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000, 3);
    expect(check.face_count).toBe(6);
  });

  it("chamfers a straight edge and maps provenance", () => {
    const box = extrudeBox();
    const edge = firstIdContaining(listOf(asRecord(box.model).edges), "lateral");
    const resp = asRecord(
      kernel3d_eval({
        op: "chamfer",
        args: {
          model: box.model,
          edge_ids: [edge],
          distance: 5,
          feature_id: "ch-1",
        },
      }),
    );
    const check = checkModel(resp.model);
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000 - 0.5 * 5 * 5 * 20, 3);
    const idMap = asRecord(resp.id_map);
    const faces = listOf(idMap.faces);
    expect(
      faces.some((pair) => {
        const row = listOf(pair).map(String);
        return row.some((s) => s.includes("chamfer") || s.includes("ch-1") || s === edge);
      }),
    ).toBe(true);
  });

  it("fillets a straight edge with a cylindrical volume", () => {
    const box = extrudeBox();
    const edge = firstIdContaining(listOf(asRecord(box.model).edges), "lateral");
    const resp = asRecord(
      kernel3d_eval({
        op: "fillet",
        args: {
          model: box.model,
          edge_ids: [edge],
          radius: 5,
          feature_id: "fil-1",
        },
      }),
    );
    const check = checkModel(resp.model);
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000 - 20 * 25 * (1 - Math.PI / 4), 3);
    expect(
      listOf(asRecord(resp.model).faces).some((f) =>
        entityId(asRecord(f).stable_id).includes("fillet"),
      ),
    ).toBe(true);
  });

  it("returns Unsupported for a multi-edge corner fillet", () => {
    const box = extrudeBox();
    const edges = listOf(asRecord(box.model).edges);
    const lateral = edges.find((e) =>
      entityId(asRecord(e).stable_id).includes("lateral"),
    );
    expect(lateral).toBeTruthy();
    const lat = asRecord(lateral);
    const corner = lat.start;
    const other = edges.find((e) => {
      const rec = asRecord(e);
      if (entityId(rec.stable_id) === entityId(lat.stable_id)) return false;
      return (
        JSON.stringify(rec.start) === JSON.stringify(corner) ||
        JSON.stringify(rec.end) === JSON.stringify(corner)
      );
    });
    expect(other).toBeTruthy();
    let caught: Record<string, unknown> | undefined;
    try {
      kernel3d_eval({
        op: "fillet",
        args: {
          model: box.model,
          edge_ids: [entityId(lat.stable_id), entityId(asRecord(other).stable_id)],
          radius: 2,
          feature_id: "fil-c",
        },
      });
    } catch (err) {
      caught = asRecord(err);
    }
    expect(caught?.code).toBe("unsupported");
    expect(listOf(caught?.entities).length).toBeGreaterThan(0);
  });

  it("shells a 60×40×20 box inward 2 mm to 15.74 cm³", () => {
    const box = extrudeBox();
    const resp = asRecord(
      kernel3d_eval({
        op: "shell",
        args: {
          model: box.model,
          thickness: 2,
          direction: "inward",
          open_face_ids: [],
          feature_id: "sh-1",
        },
      }),
    );
    const check = checkModel(resp.model);
    expect(check.watertight).toBe(true);
    expect(Number(check.volume) / 1000).toBeCloseTo(15.74, 2);
  });

  it("thickens a planar offset sheet into a solid", () => {
    const box = extrudeBox();
    const loop = asRecord(
      kernel3d_eval({
        op: "offset_face_loop",
        args: {
          model: box.model,
          face_id: "f:feat/extrude-1/cap/top",
          distance: 0,
          feature_id: "off-loop",
        },
      }),
    );
    const thick = asRecord(
      kernel3d_eval({
        op: "thicken",
        args: {
          model: loop.model,
          distance: 20,
          feature_id: "th-1",
        },
      }),
    );
    const check = checkModel(thick.model);
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000, 1);
  });

  it("drafts a planar side face and remaps its id", () => {
    const box = extrudeBox();
    const side = firstIdContaining(listOf(asRecord(box.model).faces), "side");
    const resp = asRecord(
      kernel3d_eval({
        op: "draft_face",
        args: {
          model: box.model,
          face_id: side,
          neutral_origin: [0, 0, 0],
          neutral_normal: [0, 0, 1],
          pull_direction: [0, 0, 1],
          angle_deg: 10,
          feature_id: "dr-1",
        },
      }),
    );
    const check = checkModel(resp.model);
    expect(Number(check.volume)).not.toBeCloseTo(48_000, 0);
    const faces = listOf(asRecord(resp.id_map).faces);
    expect(
      faces.some((pair) => {
        const row = listOf(pair).map(String);
        return row[0] === side && row[1] !== side;
      }),
    ).toBe(true);
  });

  it("delete_face yields an open sheet", () => {
    const box = extrudeBox();
    const resp = asRecord(
      kernel3d_eval({
        op: "delete_face",
        args: {
          model: box.model,
          face_id: "f:feat/extrude-1/cap/top",
          feature_id: "del-1",
        },
      }),
    );
    const check = checkModel(resp.model);
    expect(check.watertight).toBe(false);
    expect(check.face_count).toBe(5);
  });

  it("remove_redundant_edges merges an imprinted coplanar split", () => {
    const box = extrudeBox();
    const imprinted = asRecord(
      kernel3d_eval({
        op: "imprint",
        args: {
          target: box.model,
          curve: [
            [10, 0, 20],
            [50, 40, 20],
          ],
          feature_id: "imprint-1",
        },
      }),
    );
    const n0 = listOf(asRecord(box.model).faces).length;
    expect(listOf(asRecord(imprinted.model).faces).length).toBeGreaterThan(n0);
    const merged = asRecord(
      kernel3d_eval({
        op: "remove_redundant_edges",
        args: { model: imprinted.model, feature_id: "mrg-1" },
      }),
    );
    const check = checkModel(merged.model);
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000, 1);
    expect(listOf(asRecord(merged.model).faces).length).toBeLessThanOrEqual(n0 + 1);
  });

  it("lofts two 60×40 rectangles to a 48000 mm³ solid", () => {
    const resp = asRecord(
      kernel3d_eval({
        op: "loft",
        args: {
          feature_id: "loft-1",
          smooth: false,
          cap: true,
          profiles: [
            {
              frame: {
                origin: [0, 0, 0],
                x_dir: [1, 0, 0],
                y_dir: [0, 1, 0],
                z_dir: [0, 0, 1],
              },
              outer: { points: [[0, 0], [60, 0], [60, 40], [0, 40]] },
            },
            {
              frame: {
                origin: [0, 0, 20],
                x_dir: [1, 0, 0],
                y_dir: [0, 1, 0],
                z_dir: [0, 0, 1],
              },
              outer: { points: [[0, 0], [60, 0], [60, 40], [0, 40]] },
            },
          ],
        },
      }),
    );
    const check = checkModel(resp.model);
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000, 1);
    expect(check.face_count).toBe(6);
  });

  it("pipes a Ø20 circle along a 20 mm line near π r² L", () => {
    const resp = asRecord(
      kernel3d_eval({
        op: "pipe",
        args: {
          feature_id: "pipe-1",
          path: { kind: "line", origin: [0, 0, 0], direction: [0, 0, 20] },
          radius: 10,
          cap: true,
        },
      }),
    );
    const check = checkModel(resp.model);
    expect(check.watertight).toBe(true);
    const expectVol = Math.PI * 100 * 20;
    expect(Math.abs(Number(check.volume) - expectVol) / expectVol).toBeLessThan(0.08);
  });

  it("heals a model via heal_body and returns a report", () => {
    const box = extrudeBox();
    const resp = asRecord(
      kernel3d_eval({
        op: "heal_body",
        args: { model: box.model },
      }),
    );
    expect(resp.model).toBeTruthy();
    expect(resp.report).toBeTruthy();
    const check = checkModel(resp.model);
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000, 3);
  });

  it("creates an assembly of two instances without copying B-Rep", () => {
    const box = extrudeBox();
    const nverts = listOf(asRecord(box.model).vertices).length;
    const created = asRecord(
      kernel3d_eval({
        op: "create_assembly",
        args: { model: box.model, name: "root" },
      }),
    );
    const aid = created.assembly_id;
    const instA = asRecord(
      kernel3d_eval({
        op: "add_instance",
        args: {
          model: created.model,
          assembly_id: aid,
          name: "a",
          target: { kind: "body", id: 0 },
          transform: {
            matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          },
        },
      }),
    );
    const instB = asRecord(
      kernel3d_eval({
        op: "add_instance",
        args: {
          model: instA.model,
          assembly_id: aid,
          name: "b",
          target: { kind: "body", id: 0 },
          transform: {
            matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 80, 0, 0, 1],
          },
        },
      }),
    );
    expect(listOf(asRecord(instB.model).vertices).length).toBe(nverts);
    const mass = asRecord(
      kernel3d_eval({
        op: "assembly_mass_properties",
        args: { model: instB.model, assembly_id: aid },
      }),
    );
    expect(Number(mass.volume)).toBeCloseTo(96_000, 3);
    const mesh = asRecord(
      kernel3d_eval({
        op: "tessellate_assembly",
        args: { model: instB.model, assembly_id: aid },
      }),
    );
    const groups = listOf(asRecord(mesh.mesh).face_groups);
    expect(groups.length).toBeGreaterThan(6);
  });

  it("rejects a cyclic assembly reference", () => {
    const box = extrudeBox();
    const created = asRecord(
      kernel3d_eval({
        op: "create_assembly",
        args: { model: box.model, name: "loop" },
      }),
    );
    let caught: Record<string, unknown> | undefined;
    try {
      kernel3d_eval({
        op: "add_instance",
        args: {
          model: created.model,
          assembly_id: created.assembly_id,
          name: "self",
          target: { kind: "assembly", id: created.assembly_id },
          transform: {
            matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          },
        },
      });
    } catch (err) {
      caught = asRecord(err);
    }
    expect(caught?.code).toBe("invalid_input");
  });

  it("unwraps a planar cap with area preservation", () => {
    const box = extrudeBox();
    const faces = listOf(asRecord(box.model).faces);
    const top = firstIdContaining(faces, "cap/top");
    const resp = asRecord(
      kernel3d_eval({
        op: "unwrap_face",
        args: { model: box.model, face_id: top, feature_id: "unwrap-1" },
      }),
    );
    expect(Number(resp.source_area)).toBeCloseTo(2400, 3);
    expect(Number(resp.unwrapped_area)).toBeCloseTo(2400, 3);
    expect(resp.profile).toBeTruthy();
  });

  it("variable-radius fillets a straight edge", () => {
    const box = extrudeBox();
    const edges = listOf(asRecord(box.model).edges);
    const lateral = firstIdContaining(edges, "lateral");
    const resp = asRecord(
      kernel3d_eval({
        op: "variable_radius_fillet",
        args: {
          model: box.model,
          edge_id: lateral,
          r_start: 3,
          r_end: 6,
          feature_id: "vrf-1",
        },
      }),
    );
    const model = resp.model ?? asRecord(resp).model;
    const check = checkModel(model);
    expect(check.watertight).toBe(true);
    expect(Number(check.volume)).toBeLessThan(48_000);
  });
});
