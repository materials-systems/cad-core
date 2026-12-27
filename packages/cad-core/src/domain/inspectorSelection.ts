/**
 * Read-only Inspector view-models for a 3D body / face / sketch selection.
 * Appearance and formatting only — no geometry / hash changes.
 */

import {
  DEFAULT_BODY_COLOR,
  bodyColorOf,
  faceColorOf,
  normalizeCssHex,
  resolveFaceDisplayColor,
} from "./appearance";
import {
  estimatedBodyMassKg,
  resolveBodyMaterial,
  type CadMaterial,
} from "./materials";
import {
  featureLabel,
  featureParentId,
  isSolidFeature,
  listFeatures,
} from "./features";
import { layerIsCustom, layerOffsetZMm, layerPlaneId } from "./layers";
import { entityToProfile } from "./profiles";
import { loopsFromEntities } from "./regions";
import {
  sceneSelectionCounts,
  type SceneSelectionItem,
} from "./sceneSelection";
import { faceKeyFromHash, forEachFaceGroup } from "./topology";
import type { FaceRef } from "./topology";
import type {
  CadConstraint,
  CadDocument,
  CadFeature,
  SketchFeature,
  Unit,
} from "./types";

export type MeshLike = {
  positions: ArrayLike<number>;
  indices?: ArrayLike<number>;
  faceGroups?: Int32Array;
  faceKeys?: string[];
};

export type BodyMass = { volumeMm3: number; areaMm2: number };

export type SelectedFaceInfo = {
  planar: boolean;
  kind: string;
  normal?: { x: number; y: number; z: number };
  hitNormal?: { x: number; y: number; z: number };
  continuityHint?: "G0" | "G1" | "G2" | "planar";
  radiusMm?: number;
  /** Planar face frame when OCCT resolved origin + u/v/n. */
  frame?: import("./planeFrame").PlaneFrame;
};

export type InspectorFaceType = "planar" | "cylindrical" | "other";

export type InspectorBodyView = {
  kind: "body";
  featureId: string;
  name: string;
  featureKind: CadFeature["kind"];
  source: { id: string; name: string } | null;
  volumeMm3: number | null;
  areaMm2: number | null;
  bboxMm: { x: number; y: number; z: number } | null;
  faceCount: number | null;
  color: string;
  colorIsCustom: boolean;
  material: CadMaterial | null;
  estimatedMassKg: number | null;
};

export type InspectorFaceView = {
  kind: "face";
  featureId: string;
  faceKey: string;
  type: InspectorFaceType;
  surfaceKind: string;
  areaMm2: number | null;
  normal: { x: number; y: number; z: number } | null;
  radiusMm: number | null;
  parentName: string;
  color: string;
  colorIsCustom: boolean;
  planar: boolean;
};

export type InspectorSketchView = {
  kind: "sketch";
  featureId: string;
  name: string;
  layerName: string;
  plane: "top" | "front" | "side" | "custom";
  offsetMm: number;
  frameOrigin: { x: number; y: number; z: number } | null;
  entityCount: number;
  closedProfileCount: number;
  dimensionCount: number;
  constraintCount: number;
};

export type InspectorMultiView = {
  kind: "multi";
  bodyCount: number;
  faceCount: number;
  sketchCount: number;
  volumeMm3: number | null;
  bboxMm: { x: number; y: number; z: number } | null;
  color: string;
  colorIsCustom: boolean;
  canColor: boolean;
  material: CadMaterial | null;
  estimatedMassKg: number | null;
  canAssignMaterial: boolean;
};

export type InspectorSelectionView =
  | { kind: "none" }
  | InspectorBodyView
  | InspectorFaceView
  | InspectorSketchView
  | InspectorMultiView;

export type InspectorSelectionInput = {
  doc: CadDocument;
  activeFeatureId: string | null;
  selectedFace: FaceRef | null;
  selectedFaceInfo: SelectedFaceInfo | null;
  selectedIds: string[];
  meshes?: Array<{ featureId: string; mesh: MeshLike }>;
  bodyMassById?: Record<string, BodyMass>;
};

export function formatLengthMm(mm: number, unit: Unit): string {
  if (unit === "cm") return `${(mm / 10).toFixed(2)} cm`;
  if (unit === "m") return `${(mm / 1000).toFixed(4)} m`;
  return `${mm.toFixed(2)} mm`;
}

export function formatAreaMm2(mm2: number, unit: Unit): string {
  if (unit === "cm") return `${(mm2 / 100).toFixed(2)} cm²`;
  if (unit === "m") return `${(mm2 / 1e6).toFixed(6)} m²`;
  return `${mm2.toFixed(1)} mm²`;
}

export function formatVolumeMm3(mm3: number, unit: Unit): string {
  if (unit === "cm") return `${(mm3 / 1000).toFixed(2)} cm³`;
  if (unit === "m") return `${(mm3 / 1e9).toFixed(6)} m³`;
  return `${mm3.toFixed(1)} mm³`;
}

export function formatVec3(
  v: { x: number; y: number; z: number },
  digits = 2,
): string {
  return `(${v.x.toFixed(digits)}, ${v.y.toFixed(digits)}, ${v.z.toFixed(digits)})`;
}

export type MeshBoundsMm = {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
};

export function meshBoundsMm(mesh: MeshLike): MeshBoundsMm | null {
  const p = mesh.positions;
  if (p.length < 3) return null;
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i + 2 < p.length; i += 3) {
    const x = p[i]!,
      y = p[i + 1]!,
      z = p[i + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      continue;
    }
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) return null;
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
  };
}

export function meshAabbMm(mesh: MeshLike): { x: number; y: number; z: number } | null {
  const b = meshBoundsMm(mesh);
  if (!b) return null;
  return {
    x: b.max.x - b.min.x,
    y: b.max.y - b.min.y,
    z: b.max.z - b.min.z,
  };
}

export function unionBoundsSizeMm(
  boxes: readonly MeshBoundsMm[],
): { x: number; y: number; z: number } | null {
  if (boxes.length === 0) return null;
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.min.x);
    minY = Math.min(minY, b.min.y);
    minZ = Math.min(minZ, b.min.z);
    maxX = Math.max(maxX, b.max.x);
    maxY = Math.max(maxY, b.max.y);
    maxZ = Math.max(maxZ, b.max.z);
  }
  if (!Number.isFinite(minX)) return null;
  return { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
}

export function faceCountFromGroups(
  faceGroups?: Int32Array | null,
  faceKeys?: string[] | null,
): number | null {
  if (faceKeys && faceKeys.length > 0) return new Set(faceKeys).size;
  if (!faceGroups || faceGroups.length < 3) return null;
  const keys = new Set<string>();
  for (let i = 0; i + 2 < faceGroups.length; i += 3) {
    keys.add(faceKeyFromHash(faceGroups[i + 2]!));
  }
  return keys.size;
}

export function faceAreaFromMesh(mesh: MeshLike, faceKey: string): number | null {
  const groups = mesh.faceGroups;
  const idx = mesh.indices;
  const pos = mesh.positions;
  if (!groups || !idx || pos.length < 9) return null;
  const want = Number(faceKey);
  const wantHash = Number.isFinite(want) ? want >>> 0 : null;
  let area = 0;
  let any = false;
  const nTri = idx ? Math.floor(idx.length / 3) : 0;
  forEachFaceGroup(
    groups,
    (triStart, triCount, hash, groupIndex) => {
    const key = mesh.faceKeys?.[groupIndex];
    const match =
      (key != null && key === faceKey) ||
      (wantHash != null && (hash >>> 0) === wantHash);
    if (!match) return;
    for (let t = 0; t < triCount; t++) {
      const base = (triStart + t) * 3;
      const ia = idx[base]!,
        ib = idx[base + 1]!,
        ic = idx[base + 2]!;
      const ax = pos[ia * 3]!,
        ay = pos[ia * 3 + 1]!,
        az = pos[ia * 3 + 2]!;
      const bx = pos[ib * 3]!,
        by = pos[ib * 3 + 1]!,
        bz = pos[ib * 3 + 2]!;
      const cx = pos[ic * 3]!,
        cy = pos[ic * 3 + 1]!,
        cz = pos[ic * 3 + 2]!;
      const abx = bx - ax,
        aby = by - ay,
        abz = bz - az;
      const acx = cx - ax,
        acy = cy - ay,
        acz = cz - az;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      area += 0.5 * Math.hypot(nx, ny, nz);
      any = true;
    }
    },
    nTri,
  );
  return any ? area : null;
}

export function faceTypeFromInfo(
  info: SelectedFaceInfo | null,
): InspectorFaceType {
  if (!info) return "other";
  const kind = info.kind.toLowerCase();
  if (info.planar || kind === "plane") return "planar";
  if (kind === "cylinder" || kind === "cylindrical") return "cylindrical";
  return "other";
}

export function sketchOwningEntity(
  doc: CadDocument,
  entityId: string,
): SketchFeature | null {
  for (const f of listFeatures(doc)) {
    if (f.kind === "sketch" && f.profileEntityIds.includes(entityId)) return f;
  }
  return null;
}

function constraintTouchesIds(c: CadConstraint, ids: Set<string>): boolean {
  if (c.type === "coincident" || c.type === "distance") {
    return ids.has(c.a.entityId) || ids.has(c.b.entityId);
  }
  if (c.type === "horizontal" || c.type === "vertical") {
    return ids.has(c.entityId);
  }
  if (c.type === "tangent") {
    return ids.has(c.lineEntityId) || ids.has(c.circleEntityId);
  }
  return ids.has(c.aEntityId) || ids.has(c.bEntityId);
}

function meshFor(
  meshes: InspectorSelectionInput["meshes"],
  featureId: string,
): MeshLike | undefined {
  return meshes?.find((m) => m.featureId === featureId)?.mesh;
}

function sourceOf(doc: CadDocument, f: CadFeature): InspectorBodyView["source"] {
  const parentId = featureParentId(f, doc.featureOrder ?? []);
  if (!parentId) return null;
  const parent = doc.features?.[parentId];
  if (!parent) return { id: parentId, name: parentId };
  return { id: parent.id, name: featureLabel(parent) };
}

export function inspectBody(
  doc: CadDocument,
  featureId: string,
  opts?: {
    meshes?: InspectorSelectionInput["meshes"];
    bodyMassById?: Record<string, BodyMass>;
  },
): InspectorBodyView | null {
  const f = doc.features?.[featureId];
  if (!f || !isSolidFeature(f)) return null;
  const mesh = meshFor(opts?.meshes, featureId);
  const mass = opts?.bodyMassById?.[featureId];
  const material = resolveBodyMaterial(doc, featureId);
  const custom = bodyColorOf(doc, featureId);
  const color =
    custom ??
    (material ? (normalizeCssHex(material.color) ?? material.color) : DEFAULT_BODY_COLOR);
  return {
    kind: "body",
    featureId,
    name: f.name?.trim() || featureLabel(f),
    featureKind: f.kind,
    source: sourceOf(doc, f),
    volumeMm3: mass?.volumeMm3 ?? null,
    areaMm2: mass?.areaMm2 ?? null,
    bboxMm: mesh ? meshAabbMm(mesh) : null,
    faceCount: mesh
      ? faceCountFromGroups(mesh.faceGroups, mesh.faceKeys)
      : null,
    color,
    colorIsCustom: !!custom,
    material,
    estimatedMassKg: estimatedBodyMassKg(mass?.volumeMm3 ?? null, material),
  };
}

export function inspectFace(
  doc: CadDocument,
  face: FaceRef,
  info: SelectedFaceInfo | null,
  opts?: { meshes?: InspectorSelectionInput["meshes"] },
): InspectorFaceView {
  const parent = doc.features?.[face.featureId];
  const mesh = meshFor(opts?.meshes, face.featureId);
  const type = faceTypeFromInfo(info);
  const custom = !!faceColorOf(doc, face.featureId, face.faceKey);
  const normal =
    type === "planar" ? (info?.normal ?? info?.hitNormal ?? null) : null;
  return {
    kind: "face",
    featureId: face.featureId,
    faceKey: face.faceKey,
    type,
    surfaceKind: info?.kind ?? "unknown",
    areaMm2: mesh ? faceAreaFromMesh(mesh, face.faceKey) : null,
    normal,
    radiusMm: type === "cylindrical" ? (info?.radiusMm ?? null) : null,
    parentName: parent ? featureLabel(parent) : face.featureId,
    color: resolveFaceDisplayColor(doc, face.featureId, face.faceKey),
    colorIsCustom: custom,
    planar: type === "planar",
  };
}

export function inspectSketch(
  doc: CadDocument,
  sketch: SketchFeature,
): InspectorSketchView {
  const entities = sketch.profileEntityIds
    .map((id) => doc.entities[id])
    .filter((e): e is NonNullable<typeof e> => !!e);
  const layerId = entities[0]?.layerId ?? doc.layers[0]?.id;
  const layer = doc.layers.find((l) => l.id === layerId);
  const custom = layerIsCustom(doc, layerId);
  const plane = custom ? "custom" : layerPlaneId(doc, layerId);
  const ids = new Set(sketch.profileEntityIds);
  const { loops } = loopsFromEntities(entities);
  const closedFromLoops = loops.length;
  const closedFromProfiles = entities.filter((e) => !!entityToProfile(e)).length;
  const closedProfileCount = Math.max(closedFromLoops, closedFromProfiles);
  const dimensionCount = (doc.entityOrder ?? []).reduce((n, id) => {
    const e = doc.entities[id];
    if (!e || e.type !== "dimension") return n;
    if (layerId && e.layerId === layerId) return n + 1;
    if (ids.has(e.id)) return n + 1;
    return n;
  }, 0);
  const constraintCount = (doc.constraints ?? []).filter((c) =>
    constraintTouchesIds(c, ids),
  ).length;
  return {
    kind: "sketch",
    featureId: sketch.id,
    name: sketch.name?.trim() || "Sketch",
    layerName: layer?.name ?? "Layer",
    plane,
    offsetMm: layerOffsetZMm(doc, layerId),
    frameOrigin: custom && layer?.frame ? { ...layer.frame.origin } : null,
    entityCount: sketch.profileEntityIds.length,
    closedProfileCount,
    dimensionCount,
    constraintCount,
  };
}

/**
 * Face wins over body wins over sketch. 2D entity selection alone does not
 * produce a 3D inspector view (the existing entity cards still apply).
 */
export function inspectSelection(
  input: InspectorSelectionInput,
): InspectorSelectionView {
  const { doc, selectedFace, selectedFaceInfo, activeFeatureId, selectedIds } =
    input;
  if (selectedFace) {
    return inspectFace(doc, selectedFace, selectedFaceInfo, input);
  }
  if (activeFeatureId) {
    const body = inspectBody(doc, activeFeatureId, input);
    if (body) return body;
    const f = doc.features?.[activeFeatureId];
    if (f?.kind === "sketch") return inspectSketch(doc, f);
  }
  for (const id of selectedIds) {
    const sk = sketchOwningEntity(doc, id);
    if (sk) return inspectSketch(doc, sk);
  }
  return { kind: "none" };
}

/**
 * Summary for a 3D multi-selection. Volume and bbox are summed/unioned from
 * selected bodies only. Color is the shared display color when every
 * colorable item agrees, otherwise the default.
 */
export function inspectMultiSelection(
  items: readonly SceneSelectionItem[],
  input: InspectorSelectionInput,
): InspectorMultiView {
  const { doc } = input;
  const counts = sceneSelectionCounts(items);
  const bodyIds = [
    ...new Set(
      items.filter((i) => i.kind === "body").map((i) => i.featureId),
    ),
  ];
  let volume = 0;
  let anyVol = false;
  const boxes: MeshBoundsMm[] = [];
  for (const id of bodyIds) {
    const mass = input.bodyMassById?.[id];
    if (mass) {
      volume += mass.volumeMm3;
      anyVol = true;
    }
    const mesh = meshFor(input.meshes, id);
    if (mesh) {
      const b = meshBoundsMm(mesh);
      if (b) boxes.push(b);
    }
  }
  const colorables = items.filter(
    (i): i is Extract<SceneSelectionItem, { kind: "body" | "face" }> =>
      i.kind === "body" || i.kind === "face",
  );
  const colors = colorables.map((i) =>
    i.kind === "body"
      ? bodyColorOf(doc, i.featureId) ?? DEFAULT_BODY_COLOR
      : resolveFaceDisplayColor(doc, i.featureId, i.faceKey),
  );
  const custom = colorables.some((i) =>
    i.kind === "body"
      ? !!bodyColorOf(doc, i.featureId)
      : !!faceColorOf(doc, i.featureId, i.faceKey),
  );
  const shared = colors.length > 0 && colors.every((c) => c === colors[0]);
  const bodyMaterials = bodyIds.map((id) => resolveBodyMaterial(doc, id));
  const sharedMat =
    bodyMaterials.length > 0 &&
    bodyMaterials.every((m) => (m?.id ?? null) === (bodyMaterials[0]?.id ?? null))
      ? bodyMaterials[0]!
      : null;
  let estimatedMassKg: number | null = null;
  if (bodyIds.length > 0) {
    let sum = 0;
    let any = false;
    for (const id of bodyIds) {
      const kg = estimatedBodyMassKg(
        input.bodyMassById?.[id]?.volumeMm3 ?? null,
        resolveBodyMaterial(doc, id),
      );
      if (kg != null) {
        sum += kg;
        any = true;
      }
    }
    estimatedMassKg = any ? sum : null;
  }
  return {
    kind: "multi",
    ...counts,
    volumeMm3: anyVol ? volume : null,
    bboxMm: unionBoundsSizeMm(boxes),
    color: shared ? colors[0]! : DEFAULT_BODY_COLOR,
    colorIsCustom: custom && shared,
    canColor: colorables.length > 0,
    material: sharedMat,
    estimatedMassKg,
    canAssignMaterial: bodyIds.length > 0,
  };
}
