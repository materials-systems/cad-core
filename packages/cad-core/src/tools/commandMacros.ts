import { entityFromTwoPoints } from "./commitDraft";
import { parseMmInput } from "../domain/expr";
import { listParameters } from "../domain/parameters";
import type { CadDocument, SketchPlaneId, Vec2 } from "../domain/types";

export type MacroStore = {
  doc: CadDocument;
  activeLayerId: string;
  cursorWorld: Vec2 | null;
  selectedIds: string[];
  activeFeatureId: string | null;
  addCommittedEntity: (entity: import("../domain/types").CadEntity) => void;
  setSelected: (ids: string[]) => void;
  setActiveFeatureId: (id: string | null) => void;
  addExtrudeFromSelection: (
    depthMm: number,
    combine: "none" | "union" | "difference" | "intersect" | "xor",
  ) => void;
  addPatternOnActive: (
    countX: number,
    countY: number,
    spacingXMm: number,
    spacingYMm: number,
  ) => void;
  addFilletOnActive: (radiusMm: number) => void;
  addChamferOnActive: (distanceMm: number) => void;
  addMirrorOnActive: (plane?: SketchPlaneId) => void;
  addPipeFromSelection: (pathEntityIds: string[], radiusMm: number) => void;
  setStatusMessage: (msg: string) => void;
  setMode: (mode: "2d" | "3d") => void;
  setTool: (tool: import("../domain/types").ToolId) => void;
};

function scopeFromDoc(doc: CadDocument): Record<string, number> {
  const scope: Record<string, number> = {};
  for (const p of listParameters(doc)) scope[p.name] = p.value;
  return scope;
}

function parseArgs(
  args: string[],
  scope: Record<string, number>,
): { ok: true; nums: number[] } | { ok: false; error: string } {
  const nums: number[] = [];
  for (const a of args) {
    const r = parseMmInput(a, scope);
    if (!r.ok) return { ok: false, error: r.error };
    nums.push(r.value);
  }
  return { ok: true, nums };
}

const MACRO_CMDS = new Set([
  "RECT",
  "RECTANGLE",
  "CIRCLE",
  "EXTRUDE",
  "EXT",
  "PATTERN",
  "PAT",
  "FILLET",
  "CHAMFER",
  "MIRROR",
  "PIPE",
  "HELP",
  "?",
]);

export function looksLikeMacro(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  const first = t.split(/[\s,;]+/)[0]?.toUpperCase() ?? "";
  return MACRO_CMDS.has(first);
}

/**
 * Run semicolon-separated macros. Returns true if handled (even on error).
 */
export function runCommandMacros(line: string, store: MacroStore): boolean {
  const trimmed = line.trim();
  if (!looksLikeMacro(trimmed)) return false;

  // Don't steal interactive tool numeric entry (pure numbers / length-angle)
  if (/^[+-]?(\d+(\.\d*)?|\.\d+)(<[+-]?\d+(\.\d*)?)?$/.test(trimmed)) {
    return false;
  }
  if (/^\d+(\s+\d+)+$/.test(trimmed) && store.selectedIds.length > 0) {
    // "2 2 50 50" while pattern tool active — leave to tool handler
    return false;
  }

  const parts = trimmed
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;

  const scope = scopeFromDoc(store.doc);
  const messages: string[] = [];

  for (const part of parts) {
    const tokens = part.split(/[\s,]+/).filter(Boolean);
    const cmd = (tokens[0] ?? "").toUpperCase();
    const args = tokens.slice(1);

    if (cmd === "RECT" || cmd === "RECTANGLE") {
      const parsed = parseArgs(args.slice(0, 2), scope);
      if (!parsed.ok || parsed.nums.length < 2) {
        store.setStatusMessage(`RECT needs width height (${parsed.ok ? "args" : parsed.error})`);
        return true;
      }
      const [w, h] = parsed.nums;
      if (w! <= 0 || h! <= 0) {
        store.setStatusMessage("RECT sizes must be > 0");
        return true;
      }
      const origin = store.cursorWorld ?? { x: 0, y: 0 };
      const ent = entityFromTwoPoints(
        "rect",
        origin,
        { x: origin.x + w!, y: origin.y + h! },
        store.activeLayerId,
      );
      if (!ent) {
        store.setStatusMessage("RECT failed");
        return true;
      }
      store.addCommittedEntity(ent);
      store.setSelected([ent.id]);
      store.setMode("2d");
      messages.push(`Rect ${w}×${h}`);
      continue;
    }

    if (cmd === "CIRCLE") {
      const parsed = parseArgs(args.slice(0, 1), scope);
      if (!parsed.ok || parsed.nums.length < 1) {
        store.setStatusMessage(`CIRCLE needs radius`);
        return true;
      }
      const r = parsed.nums[0]!;
      if (r <= 0) {
        store.setStatusMessage("CIRCLE radius must be > 0");
        return true;
      }
      const c = store.cursorWorld ?? { x: 0, y: 0 };
      const ent = entityFromTwoPoints(
        "circle",
        c,
        { x: c.x + r, y: c.y },
        store.activeLayerId,
      );
      if (!ent) {
        store.setStatusMessage("CIRCLE failed");
        return true;
      }
      store.addCommittedEntity(ent);
      store.setSelected([ent.id]);
      store.setMode("2d");
      messages.push(`Circle R${r}`);
      continue;
    }

    if (cmd === "EXTRUDE" || cmd === "EXT") {
      const parsed = parseArgs(args.slice(0, 1), scope);
      if (!parsed.ok || parsed.nums.length < 1) {
        store.setStatusMessage("EXTRUDE needs depth");
        return true;
      }
      store.addExtrudeFromSelection(parsed.nums[0]!, "none");
      messages.push(`Extrude ${parsed.nums[0]}`);
      continue;
    }

    if (cmd === "PATTERN" || cmd === "PAT") {
      const parsed = parseArgs(args, scope);
      if (!parsed.ok) {
        store.setStatusMessage(parsed.error);
        return true;
      }
      const n = parsed.nums;
      if (n.length >= 4) {
        store.addPatternOnActive(
          Math.max(1, Math.round(n[0]!)),
          Math.max(1, Math.round(n[1]!)),
          n[2]!,
          n[3]!,
        );
      } else if (n.length >= 2) {
        store.addPatternOnActive(
          Math.max(1, Math.round(n[0]!)),
          Math.max(1, Math.round(n[1]!)),
          50,
          50,
        );
      } else {
        store.setStatusMessage("PATTERN needs cols rows [sx sy]");
        return true;
      }
      messages.push("Pattern");
      continue;
    }

    if (cmd === "FILLET") {
      const parsed = parseArgs(args.slice(0, 1), scope);
      if (!parsed.ok || parsed.nums.length < 1) {
        store.setStatusMessage("FILLET needs radius");
        return true;
      }
      store.addFilletOnActive(parsed.nums[0]!);
      messages.push(`Fillet R${parsed.nums[0]}`);
      continue;
    }

    if (cmd === "CHAMFER") {
      const parsed = parseArgs(args.slice(0, 1), scope);
      if (!parsed.ok || parsed.nums.length < 1) {
        store.setStatusMessage("CHAMFER needs distance");
        return true;
      }
      store.addChamferOnActive(parsed.nums[0]!);
      messages.push(`Chamfer ${parsed.nums[0]}`);
      continue;
    }

    if (cmd === "MIRROR") {
      const planeRaw = (args[0] ?? "front").toLowerCase();
      const plane: SketchPlaneId =
        planeRaw === "top" || planeRaw === "side" || planeRaw === "front"
          ? planeRaw
          : "front";
      store.addMirrorOnActive(plane);
      messages.push(`Mirror ${plane}`);
      continue;
    }

    if (cmd === "PIPE") {
      const parsed = parseArgs(args.slice(0, 1), scope);
      if (!parsed.ok || parsed.nums.length < 1) {
        store.setStatusMessage("PIPE needs radius");
        return true;
      }
      store.addPipeFromSelection(store.selectedIds, parsed.nums[0]!);
      messages.push(`Pipe R${parsed.nums[0]}`);
      continue;
    }

    if (cmd === "HELP" || cmd === "?") {
      store.setStatusMessage(
        "Macros: RECT w h · CIRCLE r · EXTRUDE d · PATTERN cx cy [sx sy] · FILLET r · CHAMFER d · MIRROR [top|front|side] · PIPE r — chain with ;",
      );
      return true;
    }

    // Unknown command word — if first token looks like a tool name, don't claim it
    store.setStatusMessage(`Unknown macro '${cmd}' — try HELP`);
    return true;
  }

  if (messages.length > 0) {
    store.setStatusMessage(messages.join(" · "));
    store.setTool("select");
  }
  return true;
}
