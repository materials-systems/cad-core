import { newId } from "./ids";
import type {
  BooleanFeature,
  CadDocument,
  CadFeature,
  ChamferFeature,
  DraftFeature,
  ExtrudeFeature,
  EdgeMoveFeature,
  FaceOffsetFeature,
  FilletFeature,
  ImprintFeature,
  HoleFeature,
  SurfaceFeature,
  LoftFeature,
  MirrorFeature,
  PatternFeature,
  PipeFeature,
  RevolveFeature,
  ShellDirection,
  ShellFeature,
  SketchFeature,
  SketchArray,
  SketchPlaneId,
  SweepFeature,
  ThickenFeature,
  TransformFeature,
  PlaneFrameJson,
} from "./types";
import { pruneBodyMaterials } from "./materials";

export function createSketchFeature(
  profileEntityIds: string[],
): SketchFeature {
  return {
    id: newId("feat"),
    kind: "sketch",
    name: "Sketch",
    profileEntityIds: [...profileEntityIds],
  };
}

export type ExtrudeFeatureOpts = {
  profileMode?: ExtrudeFeature["profileMode"];
  op?: ExtrudeFeature["op"];
  targetFeatureId?: string;
  flip?: boolean;
  throughAll?: boolean;
  array?: SketchArray;
};

export function createExtrudeFeature(
  sketchId: string,
  depthMm: number,
  combine: ExtrudeFeature["combine"] = "none",
  offsetMm = 0,
  opts?: ExtrudeFeatureOpts,
): ExtrudeFeature {
  const feature: ExtrudeFeature = {
    id: newId("feat"),
    kind: "extrude",
    name: "Extrude",
    sketchId,
    depthMm,
    offsetMm: offsetMm || undefined,
    combine,
  };
  if (opts?.profileMode) feature.profileMode = opts.profileMode;
  if (opts?.op && opts.op !== "new") feature.op = opts.op;
  if (opts?.targetFeatureId) feature.targetFeatureId = opts.targetFeatureId;
  if (opts?.flip) feature.flip = true;
  if (opts?.throughAll) feature.throughAll = true;
  if (opts?.array) feature.array = opts.array;
  return feature;
}

export function createRevolveFeature(
  sketchId: string,
  angleDeg: number,
  combine: ExtrudeFeature["combine"] = "none",
  axis?: {
    entityId?: string;
    from?: { x: number; y: number };
    to?: { x: number; y: number };
  },
): RevolveFeature {
  return {
    id: newId("feat"),
    kind: "revolve",
    name: "Revolve",
    sketchId,
    angleDeg,
    axisEntityId: axis?.entityId,
    axisFrom: axis?.from ? { ...axis.from } : undefined,
    axisTo: axis?.to ? { ...axis.to } : undefined,
    // Legacy fallback only when no explicit axis was provided
    axis: axis?.entityId || axis?.from ? undefined : "y",
    combine,
  };
}

export function createFilletFeature(
  sourceFeatureId: string,
  radiusMm: number,
  edgeIndices?: number[],
): FilletFeature {
  return {
    id: newId("feat"),
    kind: "fillet",
    name: "Fillet",
    sourceFeatureId,
    radiusMm,
    edgeIndices:
      edgeIndices && edgeIndices.length > 0 ? [...edgeIndices] : undefined,
  };
}

export function createChamferFeature(
  sourceFeatureId: string,
  distanceMm: number,
  edgeIndices?: number[],
): ChamferFeature {
  return {
    id: newId("feat"),
    kind: "chamfer",
    name: "Chamfer",
    sourceFeatureId,
    distanceMm,
    edgeIndices:
      edgeIndices && edgeIndices.length > 0 ? [...edgeIndices] : undefined,
  };
}

export function createPatternFeature(
  sourceFeatureId: string,
  countX: number,
  countY: number,
  spacingXMm: number,
  spacingYMm: number,
): PatternFeature {
  return {
    id: newId("feat"),
    kind: "pattern",
    name: "Pattern",
    mode: "linear",
    sourceFeatureId,
    countX: Math.max(1, Math.round(countX) || 1),
    countY: Math.max(1, Math.round(countY) || 1),
    spacingXMm,
    spacingYMm,
  };
}

export function createCircularPatternFeature(
  sourceFeatureId: string,
  count: number,
  angleDeg: number,
  axis: "x" | "y" | "z" = "z",
): PatternFeature {
  const n = Math.max(2, Math.round(count) || 2);
  return {
    id: newId("feat"),
    kind: "pattern",
    name: "Circular pattern",
    mode: "circular",
    sourceFeatureId,
    countX: n,
    countY: 1,
    spacingXMm: 0,
    spacingYMm: 0,
    count: n,
    angleDeg,
    axis,
  };
}

export function createBooleanFeature(
  op: BooleanFeature["op"],
  aFeatureId: string,
  bFeatureId: string,
): BooleanFeature {
  return {
    id: newId("feat"),
    kind: "boolean",
    name: op === "fuse" ? "Union" : op === "cut" ? "Cut" : "Intersect",
    op,
    aFeatureId,
    bFeatureId,
  };
}

export function createLoftFeature(
  sketchIds: string[],
  ruled = false,
): LoftFeature {
  return {
    id: newId("feat"),
    kind: "loft",
    name: "Loft",
    sketchIds: [...sketchIds],
    ruled: ruled || undefined,
  };
}

export function createSweepFeature(
  profileSketchId: string,
  pathEntityIds: string[],
): SweepFeature {
  return {
    id: newId("feat"),
    kind: "sweep",
    name: "Sweep",
    profileSketchId,
    pathEntityIds: [...pathEntityIds],
  };
}

export function createPipeFeature(
  pathEntityIds: string[],
  radiusMm: number,
): PipeFeature {
  return {
    id: newId("feat"),
    kind: "pipe",
    name: "Pipe",
    pathEntityIds: [...pathEntityIds],
    radiusMm,
  };
}

export function createMirrorFeature(
  sourceFeatureId: string,
  plane: SketchPlaneId = "front",
): MirrorFeature {
  return {
    id: newId("feat"),
    kind: "mirror",
    name: "Mirror",
    sourceFeatureId,
    plane,
  };
}

export type ShellFeatureOpts = {
  direction?: ShellDirection;
  openFaceKeys?: string[];
  faceIndices?: number[];
};

export function createShellFeature(
  sourceFeatureId: string,
  thicknessMm = 2,
  faceIndicesOrOpts?: number[] | ShellFeatureOpts,
): ShellFeature {
  const opts = Array.isArray(faceIndicesOrOpts)
    ? { faceIndices: faceIndicesOrOpts }
    : (faceIndicesOrOpts ?? {});
  const mag = Math.abs(thicknessMm);
  const feature: ShellFeature = {
    id: newId("feat"),
    kind: "shell",
    name: "Shell",
    sourceFeatureId,
    thicknessMm: mag > 1e-12 ? mag : 2,
    direction: opts.direction === "outward" ? "outward" : "inward",
  };
  if (opts.openFaceKeys && opts.openFaceKeys.length > 0) {
    feature.openFaceKeys = uniqueStrings(opts.openFaceKeys);
  }
  if (opts.faceIndices && opts.faceIndices.length > 0) {
    feature.faceIndices = [...opts.faceIndices];
  }
  return feature;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter((k) => typeof k === "string" && k.length > 0))];
}

export function shellDirectionOf(
  f: Pick<ShellFeature, "direction">,
): ShellDirection {
  return f.direction === "outward" ? "outward" : "inward";
}

/** Signed OCCT thick-solid offset: negative = inward, positive = outward. */
export function shellOffsetMm(
  thicknessMm: number,
  direction: ShellDirection = "inward",
): number {
  const mag = Math.abs(thicknessMm);
  return direction === "outward" ? mag : -mag;
}

function asPositiveMm(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-12) return fallback;
  return Math.abs(n);
}

/**
 * Normalize a shell feature from saved JSON.
 * Maps aliases `targetBodyId` → `sourceFeatureId` and `thickness` → `thicknessMm`.
 */
export function normalizeShellFeature(
  raw: CadFeature | Record<string, unknown>,
): ShellFeature | null {
  if (!raw || (raw as { kind?: unknown }).kind !== "shell") return null;
  const r = raw as Record<string, unknown>;
  const sourceFeatureId =
    (typeof r.sourceFeatureId === "string" && r.sourceFeatureId) ||
    (typeof r.targetBodyId === "string" && r.targetBodyId) ||
    "";
  const openFaceKeys = Array.isArray(r.openFaceKeys)
    ? uniqueStrings(r.openFaceKeys as string[])
    : [];
  const faceIndices = Array.isArray(r.faceIndices)
    ? (r.faceIndices as unknown[])
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 0)
    : [];
  const feature: ShellFeature = {
    id: typeof r.id === "string" ? r.id : "",
    kind: "shell",
    name: typeof r.name === "string" ? r.name : "Shell",
    sourceFeatureId,
    thicknessMm: asPositiveMm(r.thicknessMm ?? r.thickness, 2),
    direction: r.direction === "outward" ? "outward" : "inward",
  };
  if (typeof r.thicknessParamId === "string" && r.thicknessParamId) {
    feature.thicknessParamId = r.thicknessParamId;
  }
  if (openFaceKeys.length > 0) feature.openFaceKeys = openFaceKeys;
  if (faceIndices.length > 0) feature.faceIndices = faceIndices;
  if (r.suppressed) feature.suppressed = true;
  return feature;
}

export function normalizeDocumentShellFeatures(doc: CadDocument): CadDocument {
  if (!doc.features) return doc;
  let changed = false;
  const features = { ...doc.features };
  for (const [id, f] of Object.entries(features)) {
    if (f.kind !== "shell") continue;
    const next = normalizeShellFeature(f);
    if (!next) continue;
    next.id = f.id || id;
    const same =
      next.sourceFeatureId === f.sourceFeatureId &&
      next.thicknessMm === f.thicknessMm &&
      (next.direction ?? "inward") === (f.direction ?? "inward") &&
      JSON.stringify(next.openFaceKeys ?? []) ===
        JSON.stringify(f.openFaceKeys ?? []) &&
      JSON.stringify(next.faceIndices ?? []) ===
        JSON.stringify(f.faceIndices ?? []) &&
      !!next.suppressed === !!f.suppressed &&
      next.thicknessParamId === f.thicknessParamId &&
      (next.name ?? "Shell") === (f.name ?? "Shell");
    if (same) continue;
    features[id] = { ...f, ...next };
    changed = true;
  }
  return changed ? { ...doc, features } : doc;
}

export function createThickenFeature(
  sourceFeatureId: string,
  distanceMm: number,
): ThickenFeature {
  return {
    id: newId("feat"),
    kind: "thicken",
    name: "Thicken",
    sourceFeatureId,
    distanceMm,
  };
}

export function createDraftFeature(
  sourceFeatureId: string,
  angleDeg: number,
  direction: SketchPlaneId = "top",
): DraftFeature {
  return {
    id: newId("feat"),
    kind: "draft",
    name: "Draft",
    sourceFeatureId,
    angleDeg,
    direction,
  };
}

export function createHoleFeature(
  sourceFeatureId: string,
  diameterMm: number,
  depthMm: number,
  centerU = 0,
  centerV = 0,
  plane: SketchPlaneId = "top",
  offsetMm = 0,
  frame?: PlaneFrameJson,
): HoleFeature {
  return {
    id: newId("feat"),
    kind: "hole",
    name: "Hole",
    sourceFeatureId,
    diameterMm,
    depthMm,
    centerU,
    centerV,
    plane,
    offsetMm: offsetMm || undefined,
    ...(frame ? { frame } : {}),
  };
}

export function createFaceOffsetFeature(
  sourceFeatureId: string,
  faceKey: string,
  distanceMm: number,
  opts?: {
    op?: FaceOffsetFeature["op"];
    faceIndex?: number;
  },
): FaceOffsetFeature {
  return {
    id: newId("feat"),
    kind: "faceOffset",
    name: opts?.op === "move" ? "Face move" : "Face offset",
    sourceFeatureId,
    op: opts?.op ?? "offset",
    faceKey,
    faceIndex: opts?.faceIndex,
    distanceMm,
  };
}

export function createEdgeMoveFeature(
  sourceFeatureId: string,
  edgeKey: string,
  delta: { x: number; y: number; z: number },
  edgeIndex?: number,
): EdgeMoveFeature {
  return {
    id: newId("feat"),
    kind: "edgeMove",
    name: "Edge move",
    sourceFeatureId,
    edgeKey,
    edgeIndex,
    deltaXMm: delta.x,
    deltaYMm: delta.y,
    deltaZMm: delta.z,
  };
}

export function createImprintFeature(
  sourceFeatureId: string,
  faceKey: string,
  sketchId: string,
  distanceMm: number,
  faceIndex?: number,
): ImprintFeature {
  return {
    id: newId("feat"),
    kind: "imprint",
    name: "Imprint",
    sourceFeatureId,
    faceKey,
    faceIndex,
    sketchId,
    distanceMm,
  };
}

export function createTransformFeature(
  sourceFeatureId: string,
  translationMm: { x: number; y: number; z: number },
  opts?: {
    rotationDeg?: { x: number; y: number; z: number };
    pivotMm?: { x: number; y: number; z: number };
    name?: string;
  },
): TransformFeature {
  const hasRot =
    opts?.rotationDeg &&
    (Math.abs(opts.rotationDeg.x) > 1e-12 ||
      Math.abs(opts.rotationDeg.y) > 1e-12 ||
      Math.abs(opts.rotationDeg.z) > 1e-12);
  return {
    id: newId("feat"),
    kind: "transform",
    name: opts?.name ?? (hasRot ? "Rotate" : "Move"),
    sourceFeatureId,
    translationMm: { ...translationMm },
    rotationDeg: opts?.rotationDeg ? { ...opts.rotationDeg } : undefined,
    pivotMm: opts?.pivotMm ? { ...opts.pivotMm } : undefined,
  };
}

export function createSurfaceFeature(
  mode: SurfaceFeature["mode"],
  opts: {
    sketchIds?: string[];
    sketchId?: string;
    depthMm?: number;
    thicknessMm?: number;
    ruled?: boolean;
    fillDegree?: number;
    fillContinuity?: SurfaceFeature["fillContinuity"];
    supportFaces?: SurfaceFeature["supportFaces"];
    nurbs?: SurfaceFeature["nurbs"];
  },
): SurfaceFeature {
  return {
    id: newId("feat"),
    kind: "surface",
    name:
      mode === "ruled"
        ? "Ruled surface"
        : mode === "extrude"
          ? "Extrude surface"
          : mode === "nurbs"
            ? "NURBS surface"
            : mode === "fill"
              ? "Fill surface"
              : "Loft surface",
    mode,
    sketchIds: opts.sketchIds ? [...opts.sketchIds] : undefined,
    sketchId: opts.sketchId,
    depthMm: opts.depthMm,
    thicknessMm: opts.thicknessMm,
    ruled: opts.ruled ?? mode === "ruled",
    fillDegree: opts.fillDegree,
    fillContinuity: opts.fillContinuity,
    supportFaces: opts.supportFaces ? [...opts.supportFaces] : undefined,
    nurbs: opts.nurbs,
  };
}

export function addFeature(
  doc: CadDocument,
  feature: CadFeature,
): CadDocument {
  const features = { ...(doc.features ?? {}), [feature.id]: feature };
  const featureOrder = [...(doc.featureOrder ?? []), feature.id];
  return { ...doc, version: 2, features, featureOrder };
}

export function updateFeature(
  doc: CadDocument,
  feature: CadFeature,
): CadDocument {
  if (!doc.features?.[feature.id]) return doc;
  return {
    ...doc,
    features: { ...doc.features, [feature.id]: feature },
  };
}

export function removeFeature(
  doc: CadDocument,
  id: string,
): CadDocument {
  const features = { ...(doc.features ?? {}) };
  delete features[id];
  // Drop dependents that pointed at a removed feature
  for (const [fid, f] of Object.entries(features)) {
    if (
      (f.kind === "extrude" || f.kind === "revolve") &&
      f.sketchId === id
    ) {
      delete features[fid];
    }
    if (
      (f.kind === "fillet" ||
        f.kind === "chamfer" ||
        f.kind === "pattern" ||
        f.kind === "mirror" ||
        f.kind === "shell" ||
        f.kind === "thicken" ||
        f.kind === "draft" ||
        f.kind === "hole" ||
        f.kind === "faceOffset" ||
        f.kind === "edgeMove" ||
        f.kind === "imprint" ||
        f.kind === "transform") &&
      f.sourceFeatureId === id
    ) {
      delete features[fid];
    }
    if (f.kind === "imprint" && f.sketchId === id) {
      delete features[fid];
    }
    if (f.kind === "surface") {
      if (f.sketchId === id) delete features[fid];
      if (f.sketchIds?.includes(id)) delete features[fid];
    }
    if (f.kind === "sweep" && f.profileSketchId === id) {
      delete features[fid];
    }
    if (f.kind === "loft" && f.sketchIds.includes(id)) {
      delete features[fid];
    }
    if (
      f.kind === "boolean" &&
      (f.aFeatureId === id || f.bFeatureId === id)
    ) {
      delete features[fid];
    }
    if (f.kind === "extrude" && f.targetFeatureId === id) {
      delete features[fid];
    }
  }
  const featureOrder = (doc.featureOrder ?? []).filter(
    (x) => features[x],
  );
  const next: CadDocument = { ...doc, features, featureOrder };
  return pruneBodyMaterials(next);
}

export function listFeatures(doc: CadDocument): CadFeature[] {
  const order = doc.featureOrder ?? [];
  const map = doc.features ?? {};
  return order.map((id) => map[id]).filter((f): f is CadFeature => !!f);
}

/**
 * Exclusive owner in the feature tree:
 * sketch→solid, solid→fillet, later boolean operand→boolean.
 */
export function featureParentId(
  f: CadFeature,
  order: string[] = [],
): string | null {
  if (f.kind === "extrude") {
    if ((f.op === "join" || f.op === "cut") && f.targetFeatureId) {
      return f.targetFeatureId;
    }
    return f.sketchId;
  }
  if (f.kind === "revolve") return f.sketchId;
  if (f.kind === "sweep") return f.profileSketchId;
  if (f.kind === "loft" && f.sketchIds.length > 0) return f.sketchIds[0]!;
  if (f.kind === "surface") {
    if (f.sketchId) return f.sketchId;
    if (f.sketchIds && f.sketchIds.length > 0) return f.sketchIds[0]!;
    return null;
  }
  if (
    f.kind === "fillet" ||
    f.kind === "chamfer" ||
    f.kind === "pattern" ||
    f.kind === "mirror" ||
    f.kind === "shell" ||
    f.kind === "thicken" ||
    f.kind === "draft" ||
    f.kind === "hole" ||
    f.kind === "faceOffset" ||
    f.kind === "edgeMove" ||
    f.kind === "imprint" ||
    f.kind === "transform"
  ) {
    return f.sourceFeatureId;
  }
  if (f.kind === "boolean") {
    const ia = order.indexOf(f.aFeatureId);
    const ib = order.indexOf(f.bFeatureId);
    if (ia < 0 && ib < 0) return null;
    if (ia < 0) return f.bFeatureId;
    if (ib < 0) return f.aFeatureId;
    // Nest under the later operand (result continues that branch).
    return ia >= ib ? f.aFeatureId : f.bFeatureId;
  }
  return null;
}

export type FeatureTreeNode = {
  feature: CadFeature;
  children: FeatureTreeNode[];
};

/**
 * Nest features by dependency while keeping siblings in featureOrder.
 * Extrude/Revolve under Sketch; Fillet under source; Boolean under later input.
 */
export function buildFeatureTree(features: CadFeature[]): FeatureTreeNode[] {
  const order = features.map((f) => f.id);
  const byId = new Map(features.map((f) => [f.id, f] as const));
  const childMap = new Map<string, CadFeature[]>();
  const roots: CadFeature[] = [];
  for (const f of features) {
    const p = featureParentId(f, order);
    if (p && byId.has(p)) {
      const list = childMap.get(p) ?? [];
      list.push(f);
      childMap.set(p, list);
    } else {
      roots.push(f);
    }
  }
  const toNode = (f: CadFeature): FeatureTreeNode => ({
    feature: f,
    children: (childMap.get(f.id) ?? []).map(toNode),
  });
  return roots.map(toNode);
}

/** Flip root and sibling order (parent still precedes its children). */
export function reverseFeatureTreeRoots(
  nodes: FeatureTreeNode[],
): FeatureTreeNode[] {
  const rev = (list: FeatureTreeNode[]): FeatureTreeNode[] =>
    [...list].reverse().map((n) => ({
      feature: n.feature,
      children: rev(n.children),
    }));
  return rev(nodes);
}

/** Move a feature up (delta=-1) or down (delta=+1) in the rebuild order. */
export function moveFeature(
  doc: CadDocument,
  id: string,
  delta: -1 | 1,
): CadDocument {
  const order = [...(doc.featureOrder ?? [])];
  const i = order.indexOf(id);
  if (i < 0) return doc;
  const j = i + delta;
  if (j < 0 || j >= order.length) return doc;
  const tmp = order[i]!;
  order[i] = order[j]!;
  order[j] = tmp;
  return { ...doc, featureOrder: order };
}

export function featureLabel(f: CadFeature): string {
  if (f.kind === "sketch")
    return `${f.name ?? "Sketch"} (${f.profileEntityIds.length})`;
  if (f.kind === "extrude") {
    const off = f.offsetMm ?? 0;
    const op =
      f.op === "cut" ? " cut" : f.op === "join" ? " join" : "";
    const arr =
      f.array?.kind === "linear"
        ? ` ${f.array.countU}x${f.array.countV ?? 1}`
        : f.array?.kind === "circular"
          ? ` ${f.array.count}×`
          : "";
    return `${f.name ?? "Extrude"}${op} ${f.depthMm} mm${off ? ` @${off}` : ""}${arr}`;
  }
  if (f.kind === "revolve")
    return `${f.name ?? "Revolve"} ${f.angleDeg}°`;
  if (f.kind === "fillet")
    return `${f.name ?? "Fillet"} R${f.radiusMm}`;
  if (f.kind === "chamfer")
    return `${f.name ?? "Chamfer"} ${f.distanceMm} mm`;
  if (f.kind === "pattern") {
    if (f.mode === "circular") {
      return `${f.name ?? "Circular pattern"} ${f.count ?? f.countX}×${f.angleDeg ?? 360}°`;
    }
    return `${f.name ?? "Pattern"} ${f.countX}×${f.countY}`;
  }
  if (f.kind === "loft")
    return `${f.name ?? "Loft"} ${f.sketchIds.length} profiles`;
  if (f.kind === "sweep") return f.name ?? "Sweep";
  if (f.kind === "pipe") return `${f.name ?? "Pipe"} Ø${f.radiusMm * 2}`;
  if (f.kind === "mirror") return `${f.name ?? "Mirror"} ${f.plane}`;
  if (f.kind === "shell") {
    const dir = f.direction === "outward" ? " out" : "";
    const n = f.openFaceKeys?.length || f.faceIndices?.length || 0;
    const open = n > 0 ? ` ${n} open` : "";
    return `${f.name ?? "Shell"} ${f.thicknessMm} mm${dir}${open}`;
  }
  if (f.kind === "thicken")
    return `${f.name ?? "Thicken"} ${f.distanceMm} mm`;
  if (f.kind === "draft")
    return `${f.name ?? "Draft"} ${f.angleDeg}°`;
  if (f.kind === "hole")
    return `${f.name ?? "Hole"} Ø${f.diameterMm}`;
  if (f.kind === "faceOffset")
    return `${f.name ?? (f.op === "move" ? "Face move" : "Face offset")} ${f.distanceMm} mm`;
  if (f.kind === "edgeMove")
    return `${f.name ?? "Edge move"} (${f.deltaXMm},${f.deltaYMm},${f.deltaZMm})`;
  if (f.kind === "imprint")
    return `${f.name ?? "Imprint"} ${f.distanceMm} mm`;
  if (f.kind === "transform") {
    const t = f.translationMm;
    const r = f.rotationDeg;
    if (r && (r.x || r.y || r.z)) {
      const axis = Math.abs(r.x) >= Math.abs(r.y) && Math.abs(r.x) >= Math.abs(r.z)
        ? `X ${r.x}°`
        : Math.abs(r.y) >= Math.abs(r.z)
          ? `Y ${r.y}°`
          : `Z ${r.z}°`;
      return `${f.name ?? "Rotate"} ${axis}`;
    }
    return `${f.name ?? "Move"} (${t.x},${t.y},${t.z})`;
  }
  if (f.kind === "surface") {
    const t = f.thicknessMm;
    const thick =
      t != null && Math.abs(t) > 1e-9 ? ` · ${t} mm thick` : "";
    return `${f.name ?? "Surface"}${thick}`;
  }
  return `${f.name ?? f.op} boolean`;
}

export function isSolidFeature(f: CadFeature): boolean {
  return (
    f.kind === "extrude" ||
    f.kind === "revolve" ||
    f.kind === "fillet" ||
    f.kind === "chamfer" ||
    f.kind === "pattern" ||
    f.kind === "boolean" ||
    f.kind === "loft" ||
    f.kind === "sweep" ||
    f.kind === "pipe" ||
    f.kind === "mirror" ||
    f.kind === "shell" ||
    f.kind === "thicken" ||
    f.kind === "draft" ||
    f.kind === "hole" ||
    f.kind === "faceOffset" ||
    f.kind === "edgeMove" ||
    f.kind === "imprint" ||
    f.kind === "surface" ||
    f.kind === "transform"
  );
}

/** True when a surface feature has been thickened into a solid body. */
export function isThickSurface(f: CadFeature): boolean {
  return (
    f.kind === "surface" &&
    f.thicknessMm != null &&
    Math.abs(f.thicknessMm) > 1e-9
  );
}

/**
 * Solid features that are not consumed as an input of a later feature
 * (independent bodies available for fuse-all / mass).
 *
 * `skipIds` (failed rebuilds): those features are not terminals and do not
 * consume their sources, so the last good body stays exportable.
 */
export function listTerminalSolidIds(
  doc: CadDocument,
  opts?: { skipIds?: Iterable<string> },
): string[] {
  const skip = new Set(opts?.skipIds ?? []);
  const features = listFeatures(doc);
  const consumed = new Set<string>();
  for (const f of features) {
    if (f.suppressed || skip.has(f.id)) continue;
    if (
      f.kind === "fillet" ||
      f.kind === "chamfer" ||
      f.kind === "pattern" ||
      f.kind === "mirror" ||
      f.kind === "shell" ||
      f.kind === "thicken" ||
      f.kind === "draft" ||
      f.kind === "hole" ||
      f.kind === "faceOffset" ||
      f.kind === "edgeMove" ||
      f.kind === "imprint" ||
      f.kind === "transform"
    ) {
      consumed.add(f.sourceFeatureId);
    }
    if (f.kind === "boolean") {
      consumed.add(f.aFeatureId);
      consumed.add(f.bFeatureId);
    }
    if (
      f.kind === "extrude" &&
      (f.op === "join" || f.op === "cut") &&
      f.targetFeatureId
    ) {
      consumed.add(f.targetFeatureId);
    }
  }
  return features
    .filter(
      (f) =>
        isSolidFeature(f) &&
        !f.suppressed &&
        !skip.has(f.id) &&
        !consumed.has(f.id) &&
        // Pure (zero-thickness) surfaces are display-only, not fuse/mass bodies.
        !(f.kind === "surface" && !isThickSurface(f)),
    )
    .map((f) => f.id);
}

/** Walk source chain until `hasBody` is true (failed step → previous solid). */
export function lastGoodSolidId(
  doc: CadDocument,
  startId: string,
  hasBody: (id: string) => boolean,
): string | null {
  let id: string | null = startId;
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    if (hasBody(id)) return id;
    const f = doc.features?.[id];
    if (!f) return null;
    id = featureParentId(f);
  }
  return null;
}

/**
 * Suppress every feature after `id` in featureOrder (keep `id` active).
 * Features at/before `id` are un-suppressed.
 */
export function suppressAfterFeature(
  doc: CadDocument,
  id: string,
): CadDocument {
  const order = doc.featureOrder ?? [];
  const idx = order.indexOf(id);
  if (idx < 0 || !doc.features) return doc;
  const features = { ...doc.features };
  for (let i = 0; i < order.length; i++) {
    const fid = order[i]!;
    const f = features[fid];
    if (!f) continue;
    features[fid] = {
      ...f,
      suppressed: i > idx ? true : false,
    };
  }
  return { ...doc, features };
}

/**
 * Roll back to `id`: unsuppress through `id`, suppress everything after.
 * Same as suppressAfterFeature for the current model (named for UI clarity).
 */
export function rollbackToFeature(
  doc: CadDocument,
  id: string,
): CadDocument {
  return suppressAfterFeature(doc, id);
}

/** Clear all suppress flags (full tree active again). */
export function clearFeatureSuppression(doc: CadDocument): CadDocument {
  if (!doc.features) return doc;
  const features = { ...doc.features };
  for (const [fid, f] of Object.entries(features)) {
    if (f.suppressed) {
      features[fid] = { ...f, suppressed: false };
    }
  }
  return { ...doc, features };
}
