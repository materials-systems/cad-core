import { pruneBrepCache } from "../domain/brepCache";
import {
  isSolidFeature,
  lastGoodSolidId,
  listFeatures,
  listTerminalSolidIds,
} from "../domain/features";
import {
  customFrameHashKey,
  layerCustomFrameHashKey,
  layerFrame,
  layerIsCustom,
  layerOffsetZMm,
  layerPlaneId,
  sketchCustomFrame,
  sketchCustomFrameHashKey,
  sketchPlaneId,
  sketchPlaneZMm,
} from "../domain/layers";
import {
  frameToMatrix,
  frameToWorld,
  isValidFrame,
  remapTopMeshToFrame,
  vecScale,
  type PlaneFrame,
} from "../domain/planeFrame";
import { parametersHash, resolveMm } from "../domain/parameters";
import { entityToPath, entityToProfile } from "../domain/profiles";
import {
  buildRegions,
  formatRegionProblems,
  loopsFromEntities,
} from "../domain/regions";
import { prismAlongNormal } from "../domain/extrudeSpan";
import { sketchArrayHashKey } from "../domain/sketchArray";
import { resolveRevolveAxis } from "../domain/revolveAxis";
import { remapTopMeshToPlane } from "../domain/sketchPlanes";
import type {
  BrepCacheEntry,
  CadDocument,
  CadEntity,
  CadFeature,
  ExtrudeFeature,
  Vec2,
} from "../domain/types";
import type { ShapeHandle } from "occt-wasm";
import {
  occtBooleanShapes,
  occtChamferEdges,
  occtEdgePolylines,
  occtExtrudeRegions,
  occtExtrudeRings,
  occtFilletEdges,
  occtCircularPattern,
  occtLinearPattern,
  occtListEdgeCount,
  occtDraftSolid,
  occtFuseAll,
  occtHoleCut,
  occtLoftProfiles,
  occtMassProperties,
  occtMirrorShape,
  occtExtrudeSurface,
  occtFaceCurvatureSummary,
  occtImprintRegion,
  occtLoftSurface,
  occtMoveEdge,
  occtFillSurface,
  occtNurbsSurface,
  occtOffsetFace,
  occtOffsetSolid,
  occtPipePath,
  occtRevolveRings,
  occtShapeFromBrep,
  occtShapeToBrep,
  occtShellSolid,
  occtSweepProfile,
  occtTransformShape,
  setFeatureShapes,
  setLastOcctSolids,
  type NamedOcctSolid,
  type OcctCombine,
  type OcctEdgePolyline,
  type OcctMassProps,
  type OcctProfileSection,
} from "../kernel/occtClient";
import { uniqueSolidName } from "../kernel/occtGeometry";
import { planeNormal, sketchToWorld } from "../domain/sketchPlanes";
import {
  mat4ToOcct12,
  transformFeatureMatrix,
} from "./gizmos/math";
import {
  DEFAULT_KERNEL_3D_BACKEND,
  getKernel3dBackend,
  kernel3dHashSuffix,
  type Kernel3dBackendId,
} from "../kernel3d/backend";
import {
  createRebuildKernelCtx,
  rustActive,
  rustBridgeToOcct,
  type RebuildKernelCtx,
  type RustSolid,
} from "../kernel3d/dispatcher";
import { rustEdgesToPickPolylines } from "../kernel3d/pick";
import {
  rustMassProperties,
  setLastRustModels,
} from "../kernel3d/rust3dClient";
import {
  extrudeExtent,
  loftProfileForSketch,
  pathToWorld,
  rustBoolean,
  rustChamfer,
  rustCircularPattern,
  rustExtrudeRegions,
  rustExtrudeRings,
  rustFillet,
  rustLinearPattern,
  rustLoft,
  rustMirror,
  rustMoveEdge,
  rustOffsetFace,
  rustPipe,
  rustRevolve,
  rustShell,
  rustSweep,
  rustThicken,
  rustTransform,
  rustModelForShape,
  sketchFrameDto,
} from "../kernel3d/rebuildAdapter";
import { frameDtoFromPlaneFrame, type PolyProfileDto } from "../kernel3d/profiles";
import {
  buildSolid,
  combineProfileRings,
  patternMeshCircular,
  patternMeshLinear,
  translateMeshZ,
  type MeshBuffers,
} from "./meshFromDocument";

export type FeatureSolid = {
  featureId: string;
  label: string;
  mesh: MeshBuffers;
  /** Cache key that produced this mesh */
  hash: string;
  engine: "occt" | "mesh" | "brep-cache" | "rust-3d";
};

export type FeatureStatusKind =
  | "ok"
  | "failed"
  | "pending"
  | "skipped"
  | "suppressed";

export type FeatureRebuildStatus = {
  status: FeatureStatusKind;
  message?: string;
  engine?: FeatureSolid["engine"];
  hash?: string;
};

export type RebuildResult = {
  solids: FeatureSolid[];
  /** Updated BREP cache to persist on the document (OCCT features only). */
  brepCache: Record<string, BrepCacheEntry>;
  /** Edge counts for fillet sources (featureId → count), for UI. */
  edgeCounts: Record<string, number>;
  /** Per-feature rebuild status for Features panel badges. */
  statuses: Record<string, FeatureRebuildStatus>;
  /**
   * Wireframe edges for the active fillet's source solid (pick overlay).
   * Keyed only when a live ShapeHandle was available for that source.
   */
  pickEdges: OcctEdgePolyline[] | null;
  pickSourceFeatureId: string | null;
  /** Mass props for the last terminal solid (when OCCT available). */
  massProps: (OcctMassProps & { featureId: string; bodies: number }) | null;
  /** Per-terminal-body mass for the Inspector (not hashed). */
  bodyMassById: Record<string, OcctMassProps>;
};

const meshCache = new Map<string, FeatureSolid>();

function entityGeomKey(e: CadEntity): string {
  switch (e.type) {
    case "line":
      return `L:${e.start.x},${e.start.y},${e.end.x},${e.end.y}`;
    case "rect":
      return `R:${e.origin.x},${e.origin.y},${e.width},${e.height}`;
    case "circle":
      return `C:${e.center.x},${e.center.y},${e.radius}`;
    case "ellipse":
      return `E:${e.center.x},${e.center.y},${e.radiusX},${e.radiusY}`;
    case "pill":
      return `I:${e.origin.x},${e.origin.y},${e.width},${e.height}`;
    case "polyline":
      return `P:${e.closed ? 1 : 0}:${e.vertices
        .map((v) => `${v.x},${v.y},${v.bulge ?? 0}`)
        .join(";")}`;
    case "arc":
      return `A:${e.center.x},${e.center.y},${e.radius},${e.startAngle},${e.endAngle},${e.ccw ? 1 : 0}`;
    case "dimension":
      return `D:${e.from.x},${e.from.y},${e.to.x},${e.to.y}`;
    case "gdtFrame":
      return `G:${e.origin.x},${e.origin.y}:${e.characteristic}:${e.value}`;
    case "datumTag":
      return `DT:${e.origin.x},${e.origin.y}:${e.letter}`;
    case "text":
      return `T:${e.origin.x},${e.origin.y}:${e.content}:${e.heightMm}`;
    case "spline":
      return `S:${e.closed ? 1 : 0}:${e.controlPoints.map((p) => `${p.x},${p.y}`).join(";")}`;
  }
}

function toOcctCombine(c: ExtrudeFeature["combine"]): OcctCombine {
  return c;
}

/**
 * Stable hash for one solid feature + its sketch geometry.
 * `backend` is optional so existing OCCT snapshots stay byte-identical;
 * rebuild passes the live backend so rust-3d does not reuse OCCT cache.
 */
export function hashFeatureSolid(
  doc: CadDocument,
  f: CadFeature,
  backend: Kernel3dBackendId = DEFAULT_KERNEL_3D_BACKEND,
): string | null {
  const hash = hashFeatureSolidCore(doc, f);
  if (hash == null) return hash;
  return hash + kernel3dHashSuffix(backend);
}

function hashFeatureSolidCore(doc: CadDocument, f: CadFeature): string | null {
  if (f.kind === "sketch") return null;
  const params = parametersHash(doc);
  if (f.kind === "fillet") {
    const edges =
      f.edgeIndices && f.edgeIndices.length > 0
        ? f.edgeIndices.join(",")
        : "all";
    const r = resolveMm(doc, f.radiusMm, f.radiusParamId);
    return `fil:${f.id}:${f.sourceFeatureId}:${r}:${edges}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "chamfer") {
    const edges =
      f.edgeIndices && f.edgeIndices.length > 0
        ? f.edgeIndices.join(",")
        : "all";
    const d = resolveMm(doc, f.distanceMm, f.distanceParamId);
    return `ch:${f.id}:${f.sourceFeatureId}:${d}:${edges}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "pattern") {
    if (f.mode === "circular") {
      return `patc:${f.id}:${f.sourceFeatureId}:${f.count ?? f.countX}:${f.angleDeg ?? 360}:${f.axis ?? "z"}:${f.suppressed ? 1 : 0}:${params}`;
    }
    const sx = resolveMm(doc, f.spacingXMm, f.spacingXParamId);
    const sy = resolveMm(doc, f.spacingYMm, f.spacingYParamId);
    return `pat:${f.id}:${f.sourceFeatureId}:${f.countX}x${f.countY}:${sx}:${sy}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "boolean") {
    return `bool:${f.id}:${f.op}:${f.aFeatureId}:${f.bFeatureId}:${f.suppressed ? 1 : 0}`;
  }
  if (f.kind === "mirror") {
    return `mir:${f.id}:${f.sourceFeatureId}:${f.plane}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "transform") {
    const t = f.translationMm;
    const r = f.rotationDeg ?? { x: 0, y: 0, z: 0 };
    const p = f.pivotMm ?? { x: 0, y: 0, z: 0 };
    return `xf:${f.id}:${f.sourceFeatureId}:${t.x},${t.y},${t.z}:${r.x},${r.y},${r.z}:${p.x},${p.y},${p.z}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "shell") {
    const t = resolveMm(doc, f.thicknessMm, f.thicknessParamId);
    const keys = (f.openFaceKeys ?? []).filter(Boolean).join(",");
    const faces =
      f.faceIndices && f.faceIndices.length > 0
        ? f.faceIndices.join(",")
        : "closed";
    const dir = f.direction === "outward" ? "out" : "in";
    // Legacy hash: inward + no face keys (saved BREP caches still hit).
    if (dir === "in" && !keys) {
      return `sh:${f.id}:${f.sourceFeatureId}:${t}:${faces}:${f.suppressed ? 1 : 0}:${params}`;
    }
    return `sh:${f.id}:${f.sourceFeatureId}:${t}:${dir}:${keys}:${faces}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "thicken") {
    const d = resolveMm(doc, f.distanceMm, f.distanceParamId);
    return `th:${f.id}:${f.sourceFeatureId}:${d}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "draft") {
    return `dr:${f.id}:${f.sourceFeatureId}:${f.angleDeg}:${f.direction}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "hole") {
    const dia = resolveMm(doc, f.diameterMm, f.diameterParamId);
    const depth = resolveMm(doc, f.depthMm, f.depthParamId);
    return `hole:${f.id}:${f.sourceFeatureId}:${dia}:${depth}:${f.plane ?? "top"}:${f.centerU},${f.centerV}:${f.offsetMm ?? 0}:${f.suppressed ? 1 : 0}:${params}${customFrameHashKey(f.frame)}`;
  }
  if (f.kind === "faceOffset") {
    const d = resolveMm(doc, f.distanceMm, f.distanceParamId);
    return `fo:${f.id}:${f.sourceFeatureId}:${f.op}:${f.faceKey}:${d}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "edgeMove") {
    return `em:${f.id}:${f.sourceFeatureId}:${f.edgeKey}:${f.deltaXMm},${f.deltaYMm},${f.deltaZMm}:${f.suppressed ? 1 : 0}:${params}`;
  }
  if (f.kind === "imprint") {
    const d = resolveMm(doc, f.distanceMm, f.distanceParamId);
    const sk = doc.features?.[f.sketchId];
    const geom =
      sk && sk.kind === "sketch"
        ? sk.profileEntityIds
            .map((id) => {
              const e = doc.entities[id];
              return e ? entityGeomKey(e) : `gone:${id}`;
            })
            .join("|")
        : "gone";
    return `im:${f.id}:${f.sourceFeatureId}:${f.faceKey}:${f.sketchId}:${d}:${geom}:${f.suppressed ? 1 : 0}:${params}${sketchCustomFrameHashKey(doc, f.sketchId)}`;
  }
  if (f.kind === "surface") {
    const thick = resolveMm(doc, f.thicknessMm ?? 0, f.thicknessParamId);
    const depth = resolveMm(doc, f.depthMm ?? 0, f.depthParamId);
    const ids = f.sketchIds?.length
      ? f.sketchIds
      : f.sketchId
        ? [f.sketchId]
        : [];
    const sections = ids
      .map((sid) => {
        const sk = doc.features?.[sid];
        if (!sk || sk.kind !== "sketch") return `gone:${sid}`;
        const geom = sk.profileEntityIds
          .map((id) => {
            const e = doc.entities[id];
            return e ? entityGeomKey(e) : `gone:${id}`;
          })
          .join("|");
        return `${sid}:${sketchPlaneId(doc, sid)}:${sketchPlaneZMm(doc, sid)}:${geom}`;
      })
      .join(";");
    const nurbs =
      f.mode === "nurbs" && f.nurbs
        ? `${f.nurbs.degreeU}x${f.nurbs.degreeV}:${f.nurbs.poles
            .flatMap((row) => row.map((p) => `${p.x},${p.y},${p.z}`))
            .join(";")}`
        : "";
    const fill =
      f.mode === "fill"
        ? `d${f.fillDegree ?? 3}:${f.fillContinuity ?? "G0"}:${(f.supportFaces ?? [])
            .map((s) => `${s.featureId}:${s.faceKey}`)
            .join(",")}`
        : "";
    return `surf:${f.id}:${f.mode}:${f.ruled ? 1 : 0}:${depth}:${thick}:${f.suppressed ? 1 : 0}:${sections}:${nurbs}:${fill}:${params}${ids.map((sid) => sketchCustomFrameHashKey(doc, sid)).join("")}`;
  }
  if (f.kind === "loft") {
    const sections = f.sketchIds
      .map((sid) => {
        const sk = doc.features?.[sid];
        if (!sk || sk.kind !== "sketch") return `gone:${sid}`;
        const geom = sk.profileEntityIds
          .map((id) => {
            const e = doc.entities[id];
            return e ? entityGeomKey(e) : `gone:${id}`;
          })
          .join("|");
        return `${sid}:${sketchPlaneId(doc, sid)}:${sketchPlaneZMm(doc, sid)}:${geom}`;
      })
      .join(";");
    return `loft:${f.id}:${f.ruled ? 1 : 0}:${f.suppressed ? 1 : 0}:${sections}:${params}${f.sketchIds.map((sid) => sketchCustomFrameHashKey(doc, sid)).join("")}`;
  }
  if (f.kind === "sweep") {
    const pathGeom = f.pathEntityIds
      .map((id) => {
        const e = doc.entities[id];
        return e ? entityGeomKey(e) : `gone:${id}`;
      })
      .join("|");
    const pathLayerId = f.pathEntityIds[0]
      ? doc.entities[f.pathEntityIds[0]!]?.layerId
      : undefined;
    const pathPlane = f.pathEntityIds[0]
      ? layerPlaneId(doc, pathLayerId)
      : "top";
    const pathOff = f.pathEntityIds[0]
      ? layerOffsetZMm(doc, pathLayerId)
      : 0;
    return `sw:${f.id}:${f.profileSketchId}:${pathGeom}:${pathPlane}:${pathOff}:${sketchPlaneId(doc, f.profileSketchId)}:${sketchPlaneZMm(doc, f.profileSketchId)}:${f.suppressed ? 1 : 0}:${params}${sketchCustomFrameHashKey(doc, f.profileSketchId)}${layerCustomFrameHashKey(doc, pathLayerId)}`;
  }
  if (f.kind === "pipe") {
    const pathGeom = f.pathEntityIds
      .map((id) => {
        const e = doc.entities[id];
        return e ? entityGeomKey(e) : `gone:${id}`;
      })
      .join("|");
    const r = resolveMm(doc, f.radiusMm, f.radiusParamId);
    const pathLayerId = f.pathEntityIds[0]
      ? doc.entities[f.pathEntityIds[0]!]?.layerId
      : undefined;
    const pathPlane = f.pathEntityIds[0]
      ? layerPlaneId(doc, pathLayerId)
      : "top";
    const pathOff = f.pathEntityIds[0]
      ? layerOffsetZMm(doc, pathLayerId)
      : 0;
    return `pipe:${f.id}:${r}:${pathGeom}:${pathPlane}:${pathOff}:${f.suppressed ? 1 : 0}:${params}${layerCustomFrameHashKey(doc, pathLayerId)}`;
  }
  if (f.kind !== "extrude" && f.kind !== "revolve") {
    return `unsupported:${(f as CadFeature).id}:${(f as CadFeature).kind}`;
  }
  const sketch = doc.features?.[f.sketchId];
  if (!sketch || sketch.kind !== "sketch") return `missing:${f.id}`;
  const geom = sketch.profileEntityIds
    .map((id) => {
      const e = doc.entities[id];
      return e ? entityGeomKey(e) : `gone:${id}`;
    })
    .join("|");
  const planeZ = sketchPlaneZMm(doc, f.sketchId);
  const plane = sketchPlaneId(doc, f.sketchId);
  if (f.kind === "extrude") {
    const depth = resolveMm(doc, f.depthMm, f.depthParamId);
    const off = resolveMm(doc, f.offsetMm ?? 0, f.offsetParamId);
    const dir = f.direction ?? "positive";
    const d2 = resolveMm(doc, f.depth2Mm ?? depth, f.depth2ParamId);
    let h = `ex:${f.id}:${f.sketchId}:${depth}:${off}:${dir}:${d2}:${plane}:${planeZ}:${f.combine}:${f.suppressed ? 1 : 0}:${sketch.suppressed ? 1 : 0}:${geom}:${params}`;
    const hasNew =
      f.profileMode != null ||
      f.op != null ||
      f.targetFeatureId != null ||
      !!f.flip ||
      !!f.throughAll ||
      f.array != null;
    if (hasNew) {
      let arrayKey = "";
      if (f.array?.kind === "linear") {
        const su = resolveMm(doc, f.array.spacingU, f.array.spacingUParamId);
        const sv = resolveMm(doc, f.array.spacingV ?? 0, f.array.spacingVParamId);
        arrayKey = sketchArrayHashKey({ ...f.array, spacingU: su, spacingV: sv });
      } else if (f.array) {
        arrayKey = sketchArrayHashKey(f.array);
      }
      h += `:reg:${f.profileMode ?? ""}:${f.op ?? ""}:${f.targetFeatureId ?? ""}:${f.flip ? 1 : 0}:${f.throughAll ? 1 : 0}:${arrayKey}`;
    }
    return h + sketchCustomFrameHashKey(doc, f.sketchId);
  }
  const combine = f.combine ?? "none";
  const axisKey = f.axisEntityId
    ? `e:${f.axisEntityId}`
    : f.axisFrom && f.axisTo
      ? `p:${f.axisFrom.x},${f.axisFrom.y}:${f.axisTo.x},${f.axisTo.y}`
      : `leg:${f.axis ?? "y"}`;
  return `rv:${f.id}:${f.sketchId}:${f.angleDeg}:${combine}:${axisKey}:${plane}:${planeZ}:${f.suppressed ? 1 : 0}:${sketch.suppressed ? 1 : 0}:${geom}:${params}${sketchCustomFrameHashKey(doc, f.sketchId)}`;
}

/**
 * Resolve extrude start offset + depth along +Z from the sketch plane.
 * Legacy rings ignore `flip` so old documents keep the same solid.
 */
function extrudeSpan(
  doc: CadDocument,
  f: ExtrudeFeature,
): { z0: number; depth: number } {
  const planeZ = sketchPlaneZMm(doc, f.sketchId);
  const depth = resolveMm(doc, f.depthMm, f.depthParamId);
  const off = resolveMm(doc, f.offsetMm ?? 0, f.offsetParamId);
  return prismAlongNormal({
    planeOffsetMm: planeZ + off,
    depthMm: depth,
    depth2Mm: resolveMm(doc, f.depth2Mm ?? Math.max(0.01, depth), f.depth2ParamId),
    direction: f.direction,
  });
}

export function clearFeatureMeshCache(): void {
  meshCache.clear();
}

export function failedFeatureIds(
  statuses: Record<string, FeatureRebuildStatus>,
): string[] {
  return Object.entries(statuses)
    .filter(([, s]) => s.status === "failed")
    .map(([id]) => id);
}

/** Feature meshes that are independent bodies (not consumed by a later op). */
export function terminalFeatureSolids(
  doc: CadDocument,
  solids: FeatureSolid[],
  statuses?: Record<string, FeatureRebuildStatus>,
): FeatureSolid[] {
  const skipIds = statuses ? failedFeatureIds(statuses) : [];
  const ids = new Set(listTerminalSolidIds(doc, { skipIds }));
  const byId = new Map(solids.map((s) => [s.featureId, s]));
  const out: FeatureSolid[] = [];
  const used = new Set<string>();
  for (const terminalId of ids) {
    const goodId = lastGoodSolidId(doc, terminalId, (id) => byId.has(id));
    if (!goodId || used.has(goodId)) continue;
    used.add(goodId);
    const solid = byId.get(goodId);
    if (solid) out.push(solid);
  }
  return out;
}

async function ringsForSketch(
  doc: CadDocument,
  sketchId: string,
  combine: ExtrudeFeature["combine"],
): Promise<Vec2[][] | null> {
  const sketch = doc.features?.[sketchId];
  if (!sketch || sketch.kind !== "sketch" || sketch.suppressed) return null;
  const rings = sketch.profileEntityIds
    .map((id) => doc.entities[id])
    .map((e) => (e ? entityToProfile(e) : null))
    .filter((r): r is Vec2[] => !!r && r.length >= 3);
  if (rings.length === 0) return null;
  if (combine === "none" || rings.length === 1) return rings;
  return combineProfileRings(rings, combine);
}

/** Open path from entity ids (first continuous polyline/line path). */
function pathFromEntityIds(
  doc: CadDocument,
  entityIds: string[],
): {
  path: Vec2[];
  plane: ReturnType<typeof layerPlaneId>;
  offsetMm: number;
  frame?: PlaneFrame;
} | null {
  const pts: Vec2[] = [];
  let layerId: string | undefined;
  for (const id of entityIds) {
    const e = doc.entities[id];
    if (!e) continue;
    layerId ??= e.layerId;
    const path = entityToPath(e) ?? entityToProfile(e);
    if (!path || path.length < 2) continue;
    if (pts.length === 0) {
      pts.push(...path.map((p) => ({ ...p })));
    } else {
      const last = pts[pts.length - 1]!;
      const first = path[0]!;
      const end = path[path.length - 1]!;
      if (Math.hypot(last.x - first.x, last.y - first.y) < 1e-6) {
        pts.push(...path.slice(1).map((p) => ({ ...p })));
      } else if (Math.hypot(last.x - end.x, last.y - end.y) < 1e-6) {
        pts.push(
          ...[...path]
            .reverse()
            .slice(1)
            .map((p) => ({ ...p })),
        );
      } else {
        pts.push(...path.map((p) => ({ ...p })));
      }
    }
  }
  if (pts.length < 2) return null;
  if (layerIsCustom(doc, layerId)) {
    return {
      path: pts,
      plane: "top",
      offsetMm: 0,
      frame: layerFrame(doc, layerId),
    };
  }
  return {
    path: pts,
    plane: layerPlaneId(doc, layerId),
    offsetMm: layerOffsetZMm(doc, layerId),
  };
}

function occtSectionForSketch(
  doc: CadDocument,
  sketchId: string,
  ring: Vec2[],
): OcctProfileSection {
  const custom = sketchCustomFrame(doc, sketchId);
  if (custom) {
    return { ring, plane: "top", offsetMm: 0, frame: custom };
  }
  return {
    ring,
    plane: sketchPlaneId(doc, sketchId),
    offsetMm: sketchPlaneZMm(doc, sketchId),
  };
}

function remapMesh(
  mesh: MeshBuffers,
  plane: ReturnType<typeof sketchPlaneId>,
): MeshBuffers {
  if (plane === "top") return mesh;
  return {
    positions: remapTopMeshToPlane(mesh.positions, plane),
    indices: mesh.indices,
  };
}

function remapMeshToCustom(
  mesh: MeshBuffers,
  frame: NonNullable<ReturnType<typeof sketchCustomFrame>>,
): MeshBuffers {
  return {
    positions: remapTopMeshToFrame(mesh.positions, frame),
    indices: mesh.indices,
  };
}

/** Cut on a custom (outward) frame goes into the material unless Flip is on. */
function customCutFlip(
  f: ExtrudeFeature,
  custom: boolean,
): boolean | undefined {
  if (!custom || (f.op ?? "new") !== "cut") return f.flip;
  return !f.flip;
}

/**
 * Rebuild solids from feature tree (OCCT when available; mesh fallback for Extrude/Revolve).
 * Persists BREP strings when hash matches for faster reloads; prunes cache size.
 */
export async function rebuildFeatureSolids(
  doc: CadDocument,
  opts?: {
    pickSourceFeatureId?: string | null;
    backend?: Kernel3dBackendId;
  },
): Promise<RebuildResult> {
  const out: FeatureSolid[] = [];
  const used = new Set<string>();
  const shapes = new Map<string, ShapeHandle>();
  let brepCache: Record<string, BrepCacheEntry> = {
    ...(doc.brepCache ?? {}),
  };
  const edgeCounts: Record<string, number> = {};
  const statuses: Record<string, FeatureRebuildStatus> = {};
  const features = listFeatures(doc);
  const needsLiveShapes = features.some(
    (f) =>
      !f.suppressed &&
      (f.kind === "fillet" ||
        f.kind === "chamfer" ||
        f.kind === "pattern" ||
        f.kind === "boolean" ||
        f.kind === "mirror" ||
        f.kind === "shell" ||
        f.kind === "thicken" ||
        f.kind === "draft" ||
        f.kind === "hole" ||
        f.kind === "faceOffset" ||
        f.kind === "edgeMove" ||
        f.kind === "imprint" ||
        f.kind === "surface" ||
        f.kind === "transform"),
  );
  const pickSourceFeatureId = opts?.pickSourceFeatureId ?? null;
  const backend = opts?.backend ?? getKernel3dBackend();
  const ctx = createRebuildKernelCtx(backend);

  for (const f of features) {
    if (f.suppressed) {
      statuses[f.id] = { status: "suppressed", message: "Suppressed" };
      continue;
    }
    if (f.kind === "sketch") {
      const rings = await ringsForSketch(doc, f.id, "none");
      statuses[f.id] = rings
        ? {
            status: "ok",
            message: `${rings.length} profile(s)`,
          }
        : {
            status: "failed",
            message: "No closed profile",
          };
      continue;
    }
    if (!isSolidFeature(f)) continue;

    const hash = hashFeatureSolid(doc, f, backend);
    if (!hash) {
      statuses[f.id] = { status: "failed", message: "Invalid feature" };
      continue;
    }
    used.add(hash);

    // Try BREP cache first (restores ShapeHandle for dependents)
    const cachedBrep = brepCache[f.id];
    if (cachedBrep && cachedBrep.hash === hash) {
      const restored = await occtShapeFromBrep(cachedBrep.brep);
      if (restored) {
        shapes.set(f.id, restored.shape);
        const n = await occtListEdgeCount(restored.shape);
        if (n > 0) edgeCounts[f.id] = n;
        const solid: FeatureSolid = {
          featureId: f.id,
          label: labelFor(f, "brep-cache"),
          mesh: restored.mesh,
          hash,
          engine: "brep-cache",
        };
        meshCache.set(hash, solid);
        out.push(solid);
        statuses[f.id] = {
          status: "ok",
          engine: "brep-cache",
          hash,
          message: "Cached BREP",
        };
        continue;
      }
    }

    if (
      !needsLiveShapes &&
      (f.kind === "extrude" || f.kind === "revolve") &&
      meshCache.has(hash)
    ) {
      const cached = meshCache.get(hash)!;
      out.push(cached);
      statuses[f.id] = {
        status: "ok",
        engine: cached.engine,
        hash,
        message: "Mesh cache",
      };
      continue;
    }

    const built = await solidFromFeatureDetailed(
      doc,
      f,
      hash,
      shapes,
      edgeCounts,
      ctx,
    );
    if (built.solid) {
      meshCache.set(hash, built.solid);
      out.push(built.solid);
      const sh = shapes.get(f.id);
      if (sh) {
        const brep = await occtShapeToBrep(sh);
        if (brep) brepCache[f.id] = { hash, brep };
        if (!edgeCounts[f.id]) {
          const n = await occtListEdgeCount(sh);
          if (n > 0) edgeCounts[f.id] = n;
        }
      }
      let message = engineStatusMessage(built.solid.engine, built.warning);
      if (f.kind === "surface") {
        const sh = shapes.get(f.id);
        if (sh) {
          const curv = await occtFaceCurvatureSummary(sh, 0);
          if (curv) {
            message = `${message} · ${curv.continuityHint} · ${curv.kind}`;
          } else if (Math.abs(f.thicknessMm ?? 0) < 1e-9) {
            message = `${message} · surface`;
          }
        }
      }
      statuses[f.id] = {
        status: "ok",
        engine: built.solid.engine,
        hash,
        message,
      };
    } else {
      statuses[f.id] = {
        status: "failed",
        hash,
        message: built.error ?? "Rebuild failed",
      };
    }
  }

  for (const key of [...meshCache.keys()]) {
    if (!used.has(key)) meshCache.delete(key);
  }
  // Drop brep entries for removed/changed features
  for (const id of Object.keys(brepCache)) {
    const f = doc.features?.[id];
    if (!f || f.suppressed || !isSolidFeature(f)) {
      delete brepCache[id];
      continue;
    }
    const h = hashFeatureSolid(doc, f, backend);
    if (!h || brepCache[id]?.hash !== h) {
      // keep only if still matching after this rebuild
      if (!used.has(brepCache[id]?.hash ?? "")) {
        // if we didn't produce this hash this pass and feature still exists with different hash, drop
        if (h && brepCache[id]!.hash !== h) delete brepCache[id];
      }
    }
  }

  brepCache = pruneBrepCache(doc, brepCache);

  let pickEdges: OcctEdgePolyline[] | null = null;
  if (pickSourceFeatureId) {
    const rustSolid = out.find((s) => s.featureId === pickSourceFeatureId);
    const rustPick = rustEdgesToPickPolylines(rustSolid?.mesh.edgePolylines);
    if (rustPick.length > 0) {
      pickEdges = rustPick;
      edgeCounts[pickSourceFeatureId] = Math.max(
        edgeCounts[pickSourceFeatureId] ?? 0,
        rustPick.length,
      );
    } else {
      const src = shapes.get(pickSourceFeatureId);
      if (src) {
        pickEdges = await occtEdgePolylines(src);
        if (pickEdges && pickEdges.length > 0) {
          edgeCounts[pickSourceFeatureId] = Math.max(
            edgeCounts[pickSourceFeatureId] ?? 0,
            pickEdges.length,
          );
        }
      }
    }
  }

  setFeatureShapes(shapes);

  let massProps: RebuildResult["massProps"] = null;
  const bodyMassById: Record<string, OcctMassProps> = {};
  const skipIds = failedFeatureIds(statuses);
  const terminals = listTerminalSolidIds(doc, { skipIds });
  const usedNames = new Set<string>();
  const namedSolids: NamedOcctSolid[] = [];
  const usedBodyIds = new Set<string>();
  for (let i = 0; i < terminals.length; i++) {
    const terminalId = terminals[i]!;
    const id = lastGoodSolidId(
      doc,
      terminalId,
      (fid) =>
        (shapes.has(fid) || ctx.rustModels.has(fid)) &&
        out.some((s) => s.featureId === fid),
    );
    if (!id || usedBodyIds.has(id)) continue;
    usedBodyIds.add(id);
    const shape = shapes.get(id);
    const solid = out.find((s) => s.featureId === id);
    if (!solid) continue;
    const name = uniqueSolidName(solid.label, i, usedNames);
    if (shape) {
      namedSolids.push({
        featureId: id,
        name,
        shape,
        mesh: solid.mesh,
      });
    }
  }
  setLastOcctSolids(namedSolids);
  setLastRustModels(
    [...usedBodyIds]
      .filter((id) => ctx.rustModels.has(id))
      .map((featureId, i) => {
        const solid = out.find((s) => s.featureId === featureId);
        return {
          featureId,
          name: solid?.label ?? `solid_${i + 1}`,
          model: ctx.rustModels.get(featureId)!,
        };
      }),
  );
  let volumeMm3 = 0;
  let areaMm2 = 0;
  let bodies = 0;
  let massId: string | null = null;
  for (const named of namedSolids) {
    const shape = named.shape;
    const m = await occtMassProperties(shape);
    if (!m) continue;
    volumeMm3 += m.volumeMm3;
    areaMm2 += m.areaMm2;
    bodies += 1;
    massId = named.featureId;
    bodyMassById[named.featureId] = m;
  }
  for (const id of usedBodyIds) {
    if (bodyMassById[id]) continue;
    const model = ctx.rustModels.get(id);
    if (!model) continue;
    const m = await rustMassProperties(model);
    if (!m) continue;
    volumeMm3 += m.volumeMm3;
    areaMm2 += m.areaMm2;
    bodies += 1;
    massId = id;
    bodyMassById[id] = m;
  }
  if (bodies > 0 && massId) {
    massProps = { featureId: massId, volumeMm3, areaMm2, bodies };
  }

  return {
    solids: out,
    brepCache,
    edgeCounts,
    statuses,
    pickEdges,
    pickSourceFeatureId: pickEdges ? pickSourceFeatureId : null,
    massProps,
    bodyMassById,
  };
}

function labelFor(
  f: CadFeature,
  engine: FeatureSolid["engine"],
): string {
  const tag =
    engine === "occt"
      ? " · OCCT"
      : engine === "rust-3d"
        ? " · Rust 3D"
        : engine === "brep-cache"
          ? " · cache"
          : "";
  if (f.kind === "extrude") {
    const off = f.offsetMm ?? 0;
    const offTag = off ? ` @${off}` : "";
    const op =
      f.op === "cut" ? " cut" : f.op === "join" ? " join" : "";
    const arr =
      f.array?.kind === "linear"
        ? ` ${f.array.countU}x${f.array.countV ?? 1}`
        : f.array?.kind === "circular"
          ? ` ${f.array.count}×`
          : "";
    return `${f.name ?? "Extrude"}${op} ${f.depthMm} mm${offTag}${arr}${tag}`;
  }
  if (f.kind === "revolve") return `${f.name ?? "Revolve"} ${f.angleDeg}°${tag}`;
  if (f.kind === "fillet") return `${f.name ?? "Fillet"} R${f.radiusMm}${tag}`;
  if (f.kind === "chamfer")
    return `${f.name ?? "Chamfer"} ${f.distanceMm} mm${tag}`;
  if (f.kind === "pattern") {
    if (f.mode === "circular") {
      return `${f.name ?? "Circular pattern"} ${f.count ?? f.countX}×${f.angleDeg ?? 360}°${tag}`;
    }
    return `${f.name ?? "Pattern"} ${f.countX}×${f.countY}${tag}`;
  }
  if (f.kind === "loft")
    return `${f.name ?? "Loft"} ${f.sketchIds.length}p${tag}`;
  if (f.kind === "sweep") return `${f.name ?? "Sweep"}${tag}`;
  if (f.kind === "pipe")
    return `${f.name ?? "Pipe"} Ø${f.radiusMm * 2}${tag}`;
  if (f.kind === "mirror")
    return `${f.name ?? "Mirror"} ${f.plane}${tag}`;
  if (f.kind === "transform") {
    const t = f.translationMm;
    const r = f.rotationDeg;
    if (r && (Math.abs(r.x) + Math.abs(r.y) + Math.abs(r.z) > 1e-9)) {
      return `${f.name ?? "Rotate"}${tag}`;
    }
    return `${f.name ?? "Move"} (${t.x},${t.y},${t.z})${tag}`;
  }
  if (f.kind === "shell") {
    const dir = f.direction === "outward" ? " out" : "";
    const n = f.openFaceKeys?.length || f.faceIndices?.length || 0;
    const open = n > 0 ? ` ${n} open` : "";
    return `${f.name ?? "Shell"} ${f.thicknessMm} mm${dir}${open}${tag}`;
  }
  if (f.kind === "thicken")
    return `${f.name ?? "Thicken"} ${f.distanceMm} mm${tag}`;
  if (f.kind === "draft")
    return `${f.name ?? "Draft"} ${f.angleDeg}°${tag}`;
  if (f.kind === "hole")
    return `${f.name ?? "Hole"} Ø${f.diameterMm}${tag}`;
  if (f.kind === "faceOffset")
    return `${f.name ?? (f.op === "move" ? "Face move" : "Face offset")} ${f.distanceMm} mm${tag}`;
  if (f.kind === "edgeMove")
    return `${f.name ?? "Edge move"} (${f.deltaXMm},${f.deltaYMm},${f.deltaZMm})${tag}`;
  if (f.kind === "imprint")
    return `${f.name ?? "Imprint"} ${f.distanceMm} mm${tag}`;
  if (f.kind === "surface") {
    const t = f.thicknessMm;
    const thick =
      t != null && Math.abs(t) > 1e-9 ? ` · ${t} mm` : " · surface";
    return `${f.name ?? "Surface"}${thick}${tag}`;
  }
  if (f.kind === "boolean") return `${f.name ?? f.op}${tag}`;
  return f.kind;
}

function engineStatusMessage(
  engine: FeatureSolid["engine"],
  warning?: string,
): string {
  const tag =
    engine === "occt"
      ? "OCCT"
      : engine === "rust-3d"
        ? "Rust 3D"
        : engine === "brep-cache"
          ? "Cached BREP"
          : "Mesh";
  if (warning) return `${tag} · ${warning}`;
  return engine === "mesh" ? "Mesh fallback" : tag;
}

function recordRustShape(
  shapes: Map<string, ShapeHandle>,
  featureId: string,
  rust: Pick<RustSolid, "shape">,
): void {
  if (rust.shape) shapes.set(featureId, rust.shape);
}

async function rustSourceModel(
  ctx: RebuildKernelCtx,
  shapes: Map<string, ShapeHandle>,
  featureId: string,
): Promise<unknown | null> {
  return rustModelForShape(ctx, featureId, shapes.get(featureId));
}

async function occtSourceShape(
  ctx: RebuildKernelCtx,
  shapes: Map<string, ShapeHandle>,
  featureId: string,
): Promise<ShapeHandle | undefined> {
  const existing = shapes.get(featureId);
  if (existing) return existing;
  const bridged = await rustBridgeToOcct(ctx, featureId);
  if (bridged) {
    shapes.set(featureId, bridged);
    return bridged;
  }
  return undefined;
}

function rustBuilt(
  f: CadFeature,
  hash: string,
  rust: { mesh: FeatureSolid["mesh"]; engine: "rust-3d" },
): { solid: FeatureSolid; warning?: string } {
  return {
    solid: {
      featureId: f.id,
      label: labelFor(f, "rust-3d"),
      mesh: rust.mesh,
      hash,
      engine: "rust-3d",
    },
  };
}

function withRustFallbackWarning(
  ctx: RebuildKernelCtx,
  built: { solid: FeatureSolid | null; error?: string; warning?: string },
): { solid: FeatureSolid | null; error?: string; warning?: string } {
  if (!built.solid || built.solid.engine !== "occt" || !ctx.fallbackReason) {
    return built;
  }
  const prefix = `rust-3d fallback: ${ctx.fallbackReason}`;
  return {
    ...built,
    warning: built.warning ? `${prefix}; ${built.warning}` : prefix,
  };
}

async function solidFromRegionExtrude(
  doc: CadDocument,
  f: ExtrudeFeature,
  hash: string,
  shapes: Map<string, ShapeHandle>,
  ctx: RebuildKernelCtx,
): Promise<{ solid: FeatureSolid | null; error?: string; warning?: string }> {
  try {
    const sketch = doc.features?.[f.sketchId];
    if (!sketch || sketch.kind !== "sketch" || sketch.suppressed) {
      return { solid: null, error: "Sketch has no closed region" };
    }
    const entities = sketch.profileEntityIds
      .map((id) => doc.entities[id])
      .filter((e): e is CadEntity => !!e);
    const { loops, problems: loopProblems } = loopsFromEntities(entities);
    const { regions, problems: nestProblems } = buildRegions(loops);
    const problems = [...loopProblems, ...nestProblems];
    if (regions.length === 0) {
      const detail = formatRegionProblems(problems);
      return {
        solid: null,
        error: detail
          ? `No closed region: ${detail}`
          : "Sketch has no closed region",
      };
    }
    const op = f.op ?? "new";
    if (op === "join" || op === "cut") {
      if (!f.targetFeatureId) {
        return {
          solid: null,
          error:
            op === "cut"
              ? "Cut needs a target body earlier in the feature tree"
              : "Join needs a target body earlier in the feature tree",
        };
      }
      const order = doc.featureOrder ?? [];
      const ti = order.indexOf(f.targetFeatureId);
      const fi = order.indexOf(f.id);
      if (ti < 0 || (fi >= 0 && ti >= fi)) {
        return {
          solid: null,
          error: "Target body must come earlier in the feature tree",
        };
      }
      if (!shapes.get(f.targetFeatureId)) {
        return {
          solid: null,
          error: "Missing target solid (rebuild failed upstream)",
        };
      }
    }
    const custom = sketchCustomFrame(doc, f.sketchId);
    const plane = custom ? "top" : sketchPlaneId(doc, f.sketchId);
    const featureOff = resolveMm(doc, f.offsetMm ?? 0, f.offsetParamId);
    const planeOffsetMm = custom
      ? featureOff
      : sketchPlaneZMm(doc, f.sketchId) + featureOff;
    const depthMm = resolveMm(doc, f.depthMm, f.depthParamId);
    const array =
      f.array?.kind === "linear"
        ? {
            ...f.array,
            spacingU: resolveMm(doc, f.array.spacingU, f.array.spacingUParamId),
            spacingV: resolveMm(doc, f.array.spacingV ?? 0, f.array.spacingVParamId),
          }
        : f.array;
    if (
      rustActive(ctx) &&
      !f.throughAll &&
      !array &&
      regions.length === 1
    ) {
      const targetModel =
        (op === "join" || op === "cut") && f.targetFeatureId
          ? await rustModelForShape(
              ctx,
              f.targetFeatureId,
              shapes.get(f.targetFeatureId),
            )
          : undefined;
      const rust = await rustExtrudeRegions(ctx, {
        featureId: f.id,
        outer: regions[0]!.outer,
        holes: regions[0]!.holes,
        frame: custom
          ? frameDtoFromPlaneFrame(custom)
          : sketchFrameDto(doc, f.sketchId),
        extent: extrudeExtent(
          f,
          planeOffsetMm,
          depthMm,
          resolveMm(doc, f.depth2Mm ?? depthMm, f.depth2ParamId),
        ),
        booleanOp: op === "join" || op === "cut" ? op : undefined,
        targetModel: targetModel ?? undefined,
      });
      if (rust) {
        recordRustShape(shapes, f.id, rust);
        const warning = formatRegionProblems(problems);
        return {
          ...rustBuilt(f, hash, rust),
          warning: warning || undefined,
        };
      }
    }
    const occt = await occtExtrudeRegions({
      regions,
      plane,
      offsetMm: planeOffsetMm,
      depthMm,
      depth2Mm: resolveMm(
        doc,
        f.depth2Mm ?? depthMm,
        f.depth2ParamId,
      ),
      direction: f.direction,
      flip: customCutFlip(f, !!custom),
      array,
      op,
      target: f.targetFeatureId ? shapes.get(f.targetFeatureId) : undefined,
      throughAll: f.throughAll,
      placementMatrix: custom ? frameToMatrix(custom) : undefined,
    });
    if (!occt.ok) {
      return { solid: null, error: occt.error };
    }
    shapes.set(f.id, occt.shape);
    const warning = formatRegionProblems(problems);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: occt.mesh,
        hash,
        engine: "occt",
      },
      warning: warning || undefined,
    });
  } catch (err) {
    return {
      solid: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function solidFromFeatureDetailed(
  doc: CadDocument,
  f: CadFeature,
  hash: string,
  shapes: Map<string, ShapeHandle>,
  edgeCounts: Record<string, number>,
  ctx: RebuildKernelCtx,
): Promise<{ solid: FeatureSolid | null; error?: string; warning?: string }> {
  if (f.kind === "extrude") {
    if (f.profileMode === "regions") {
      return solidFromRegionExtrude(doc, f, hash, shapes, ctx);
    }
    const raw = await ringsForSketch(doc, f.sketchId, "none");
    if (!raw) return { solid: null, error: "Sketch has no closed profile" };
    // Rings ignore op/flip/array so legacy hashes and solids stay unchanged.
    const custom = sketchCustomFrame(doc, f.sketchId);
    const { z0, depth } = custom
      ? prismAlongNormal({
          planeOffsetMm: resolveMm(doc, f.offsetMm ?? 0, f.offsetParamId),
          depthMm: resolveMm(doc, f.depthMm, f.depthParamId),
          depth2Mm: resolveMm(
            doc,
            f.depth2Mm ?? Math.max(0.01, f.depthMm),
            f.depth2ParamId,
          ),
          direction: f.direction,
        })
      : extrudeSpan(doc, f);
    const plane = custom ? "top" : sketchPlaneId(doc, f.sketchId);

    if (rustActive(ctx) && (f.combine ?? "none") === "none") {
      const rust = await rustExtrudeRings(ctx, {
        featureId: f.id,
        rings: raw,
        frame: custom
          ? frameDtoFromPlaneFrame(custom)
          : sketchFrameDto(doc, f.sketchId),
        extent: { kind: "blind", depth, offset: z0 },
      });
      if (rust) {
        recordRustShape(shapes, f.id, rust);
        return rustBuilt(f, hash, rust);
      }
    }

    let occt = await occtExtrudeRings(
      raw,
      depth,
      toOcctCombine(f.combine),
      z0,
      plane,
    );
    if (occt && custom) {
      occt = await occtTransformShape(occt.shape, frameToMatrix(custom));
    }
    if (occt) {
      shapes.set(f.id, occt.shape);
      return withRustFallbackWarning(ctx, {
        solid: {
          featureId: f.id,
          label: labelFor(f, "occt"),
          mesh: occt.mesh,
          hash,
          engine: "occt",
        },
      });
    }

    const meshRings =
      f.combine === "none"
        ? raw
        : ((await ringsForSketch(doc, f.sketchId, f.combine)) ?? raw);
    const meshTop = buildSolid(doc, {
      mode: "extrude",
      depthMm: depth,
      revolveDeg: 360,
      selectedIds: [],
      rings: meshRings,
      offsetMm: z0,
    });
    if (!meshTop) return { solid: null, error: "Mesh extrude failed" };
    const mesh = custom
      ? remapMeshToCustom(meshTop, custom)
      : remapMesh(meshTop, plane);
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "mesh"),
        mesh,
        hash,
        engine: "mesh",
      },
    };
  }

  if (f.kind === "revolve") {
    const combine = f.combine ?? "none";
    const raw = await ringsForSketch(doc, f.sketchId, "none");
    if (!raw) return { solid: null, error: "Sketch has no closed profile" };
    const axis = resolveRevolveAxis(doc, f);
    if (!axis) {
      return {
        solid: null,
        error: "Revolve needs an axis — pick a sketch line",
      };
    }
    const custom = sketchCustomFrame(doc, f.sketchId);
    const planeZ = custom ? 0 : sketchPlaneZMm(doc, f.sketchId);
    const plane = custom ? "top" : sketchPlaneId(doc, f.sketchId);
    if (rustActive(ctx) && combine === "none") {
      const rust = await rustRevolve(ctx, {
        featureId: f.id,
        rings: raw,
        frame: custom
          ? frameDtoFromPlaneFrame(custom)
          : sketchFrameDto(doc, f.sketchId, planeZ),
        axis,
        angleDeg: f.angleDeg,
      });
      if (rust) {
        recordRustShape(shapes, f.id, rust);
        return rustBuilt(f, hash, rust);
      }
    }
    let occt = await occtRevolveRings(
      raw,
      f.angleDeg,
      toOcctCombine(combine),
      { origin: axis.origin, direction: axis.direction },
      plane,
      planeZ,
    );
    if (occt && custom) {
      occt = await occtTransformShape(occt.shape, frameToMatrix(custom));
    }
    if (occt) {
      shapes.set(f.id, occt.shape);
      return withRustFallbackWarning(ctx, {
        solid: {
          featureId: f.id,
          label: labelFor(f, "occt"),
          mesh: occt.mesh,
          hash,
          engine: "occt",
        },
      });
    }
    const meshRings =
      combine === "none"
        ? raw
        : ((await ringsForSketch(doc, f.sketchId, combine)) ?? raw);
    const meshRaw = buildSolid(doc, {
      mode: "revolve",
      depthMm: 1,
      revolveDeg: f.angleDeg,
      selectedIds: [],
      rings: meshRings,
      revolveAxis: { origin: axis.origin, direction: axis.direction },
    });
    if (!meshRaw) return { solid: null, error: "Mesh revolve failed" };
    const mesh = custom
      ? remapMeshToCustom(translateMeshZ(meshRaw, planeZ), custom)
      : remapMesh(translateMeshZ(meshRaw, planeZ), plane);
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "mesh"),
        mesh,
        hash,
        engine: "mesh",
      },
    };
  }

  if (f.kind === "fillet") {
    const radius = resolveMm(doc, f.radiusMm, f.radiusParamId);
    if (rustActive(ctx)) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustFillet(ctx, {
          featureId: f.id,
          model,
          radius,
          edgeIndices: f.edgeIndices,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) {
      return { solid: null, error: "Missing source solid (rebuild failed upstream)" };
    }
    const result = await occtFilletEdges(src, radius, f.edgeIndices);
    if (!result) return { solid: null, error: "OCCT fillet failed" };
    shapes.set(f.id, result.shape);
    edgeCounts[f.sourceFeatureId] = result.edgeCount;
    edgeCounts[f.id] = result.edgeCount;
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "chamfer") {
    const dist = resolveMm(doc, f.distanceMm, f.distanceParamId);
    if (rustActive(ctx)) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustChamfer(ctx, {
          featureId: f.id,
          model,
          distance: dist,
          edgeIndices: f.edgeIndices,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) {
      return { solid: null, error: "Missing source solid (rebuild failed upstream)" };
    }
    const result = await occtChamferEdges(src, dist, f.edgeIndices);
    if (!result) return { solid: null, error: "OCCT chamfer failed" };
    shapes.set(f.id, result.shape);
    edgeCounts[f.sourceFeatureId] = result.edgeCount;
    edgeCounts[f.id] = result.edgeCount;
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "pattern") {
    const src = shapes.get(f.sourceFeatureId);
    if (f.mode === "circular") {
      const count = Math.max(2, Math.round(f.count ?? f.countX) || 2);
      const angleDeg = f.angleDeg ?? 360;
      const axis = f.axis === "x" || f.axis === "y" || f.axis === "z" ? f.axis : "z";
      if (rustActive(ctx)) {
        const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
        if (model) {
          const rust = await rustCircularPattern(ctx, {
            featureId: f.id,
            model,
            count,
            angleDeg,
            axis,
          });
          if (rust) {
            recordRustShape(shapes, f.id, rust);
            return rustBuilt(f, hash, rust);
          }
        }
      }
      const occtSrc =
        src ?? (await occtSourceShape(ctx, shapes, f.sourceFeatureId));
      if (occtSrc) {
        const result = await occtCircularPattern(occtSrc, count, angleDeg, axis);
        if (result) {
          shapes.set(f.id, result.shape);
          return withRustFallbackWarning(ctx, {
            solid: {
              featureId: f.id,
              label: labelFor(f, "occt"),
              mesh: result.mesh,
              hash,
              engine: "occt",
            },
          });
        }
      }
      const srcFeat = doc.features?.[f.sourceFeatureId];
      const srcHash = srcFeat ? hashFeatureSolid(doc, srcFeat, ctx.backend) : null;
      const srcSolid = srcHash ? meshCache.get(srcHash) : undefined;
      if (!srcSolid) {
        return {
          solid: null,
          error: src
            ? "Circular pattern fuse failed"
            : "Missing source solid for circular pattern",
        };
      }
      const mesh = patternMeshCircular(srcSolid.mesh, count, angleDeg, axis);
      return {
        solid: {
          featureId: f.id,
          label: labelFor(f, "mesh"),
          mesh,
          hash,
          engine: "mesh",
        },
      };
    }
    const sx = resolveMm(doc, f.spacingXMm, f.spacingXParamId);
    const sy = resolveMm(doc, f.spacingYMm, f.spacingYParamId);
    if (rustActive(ctx)) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustLinearPattern(ctx, {
          featureId: f.id,
          model,
          countX: f.countX,
          countY: f.countY,
          spacingX: sx,
          spacingY: sy,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const linearSrc =
      src ?? (await occtSourceShape(ctx, shapes, f.sourceFeatureId));
    if (linearSrc) {
      const result = await occtLinearPattern(
        linearSrc,
        f.countX,
        f.countY,
        sx,
        sy,
      );
      if (result) {
        shapes.set(f.id, result.shape);
        return withRustFallbackWarning(ctx, {
          solid: {
            featureId: f.id,
            label: labelFor(f, "occt"),
            mesh: result.mesh,
            hash,
            engine: "occt",
          },
        });
      }
    }
    const srcFeat = doc.features?.[f.sourceFeatureId];
    const srcHash = srcFeat ? hashFeatureSolid(doc, srcFeat, ctx.backend) : null;
    const srcSolid = srcHash ? meshCache.get(srcHash) : undefined;
    if (!srcSolid) {
      return {
        solid: null,
        error: src
          ? "Pattern fuse failed"
          : "Missing source solid for pattern",
      };
    }
    const mesh = patternMeshLinear(
      srcSolid.mesh,
      f.countX,
      f.countY,
      sx,
      sy,
    );
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "mesh"),
        mesh,
        hash,
        engine: "mesh",
      },
    };
  }

  if (f.kind === "boolean") {
    if (rustActive(ctx)) {
      const am = await rustSourceModel(ctx, shapes, f.aFeatureId);
      const bm = await rustSourceModel(ctx, shapes, f.bFeatureId);
      if (am && bm) {
        const rust = await rustBoolean(ctx, {
          featureId: f.id,
          op: f.op,
          a: am,
          b: bm,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const a = await occtSourceShape(ctx, shapes, f.aFeatureId);
    const b = await occtSourceShape(ctx, shapes, f.bFeatureId);
    if (!a || !b) {
      return {
        solid: null,
        error: !a && !b
          ? "Missing both boolean inputs"
          : !a
            ? "Missing boolean input A"
            : "Missing boolean input B",
      };
    }
    const result = await occtBooleanShapes(f.op, a, b);
    if (!result) return { solid: null, error: `OCCT ${f.op} failed` };
    shapes.set(f.id, result.shape);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "loft") {
    if (f.sketchIds.length < 2) {
      return { solid: null, error: "Loft needs ≥2 sketches" };
    }
    const sections: OcctProfileSection[] = [];
    const rustProfiles: PolyProfileDto[] = [];
    for (const sid of f.sketchIds) {
      const rings = await ringsForSketch(doc, sid, "none");
      if (!rings?.[0]) {
        return { solid: null, error: `Loft sketch missing profile` };
      }
      sections.push(occtSectionForSketch(doc, sid, rings[0]));
      const profile = loftProfileForSketch(doc, sid, rings[0]);
      if (profile) rustProfiles.push(profile);
    }
    if (rustActive(ctx) && rustProfiles.length === f.sketchIds.length) {
      const rust = await rustLoft(ctx, {
        featureId: f.id,
        profiles: rustProfiles,
        ruled: f.ruled,
      });
      if (rust) {
        recordRustShape(shapes, f.id, rust);
        return rustBuilt(f, hash, rust);
      }
    }
    const result = await occtLoftProfiles(sections, !!f.ruled);
    if (!result) return { solid: null, error: "OCCT loft failed" };
    shapes.set(f.id, result.shape);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "sweep") {
    const rings = await ringsForSketch(doc, f.profileSketchId, "none");
    if (!rings?.[0]) {
      return { solid: null, error: "Sweep needs a closed profile sketch" };
    }
    const path = pathFromEntityIds(doc, f.pathEntityIds);
    if (!path) return { solid: null, error: "Sweep needs an open path" };
    if (rustActive(ctx)) {
      const profile = loftProfileForSketch(doc, f.profileSketchId, rings[0]);
      if (profile) {
        const rust = await rustSweep(ctx, {
          featureId: f.id,
          profile,
          path: pathToWorld(path.path, path.plane, path.offsetMm, path.frame),
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const result = await occtSweepProfile(
      occtSectionForSketch(doc, f.profileSketchId, rings[0]),
      {
        ring: path.path,
        plane: path.plane,
        offsetMm: path.offsetMm,
        frame: path.frame,
      },
    );
    if (!result) return { solid: null, error: "OCCT sweep failed" };
    shapes.set(f.id, result.shape);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "pipe") {
    const path = pathFromEntityIds(doc, f.pathEntityIds);
    if (!path) return { solid: null, error: "Pipe needs an open path" };
    const radius = resolveMm(doc, f.radiusMm, f.radiusParamId);
    if (rustActive(ctx)) {
      const rust = await rustPipe(ctx, {
        featureId: f.id,
        path: pathToWorld(path.path, path.plane, path.offsetMm, path.frame),
        radius,
      });
      if (rust) {
        recordRustShape(shapes, f.id, rust);
        return rustBuilt(f, hash, rust);
      }
    }
    const result = await occtPipePath(
      {
        ring: path.path,
        plane: path.plane,
        offsetMm: path.offsetMm,
        frame: path.frame,
      },
      radius,
    );
    if (!result) return { solid: null, error: "OCCT pipe failed" };
    shapes.set(f.id, result.shape);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "transform") {
    const matrix = transformFeatureMatrix({
      translationMm: f.translationMm,
      rotationDeg: f.rotationDeg,
      pivotMm: f.pivotMm,
    });
    if (rustActive(ctx)) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustTransform(ctx, {
          featureId: f.id,
          model,
          matrix,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) {
      return { solid: null, error: "Missing source solid for transform" };
    }
    const result = await occtTransformShape(src, mat4ToOcct12(matrix));
    if (!result) return { solid: null, error: "OCCT transform failed" };
    shapes.set(f.id, result.shape);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "mirror") {
    if (rustActive(ctx)) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustMirror(ctx, {
          featureId: f.id,
          model,
          plane: f.plane,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) {
      return {
        solid: null,
        error: "Missing source solid for mirror",
      };
    }
    const result = await occtMirrorShape(src, f.plane);
    if (!result) return { solid: null, error: "OCCT mirror failed" };
    shapes.set(f.id, result.shape);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "shell") {
    const t = resolveMm(doc, f.thicknessMm, f.thicknessParamId);
    if (rustActive(ctx)) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustShell(ctx, {
          featureId: f.id,
          model,
          thickness: t,
          direction: f.direction === "outward" ? "outward" : "inward",
          faceIndices: f.faceIndices,
          openFaceKeys: f.openFaceKeys,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) return { solid: null, error: "Missing source solid for shell" };
    const result = await occtShellSolid(src, t, {
      faceIndices: f.faceIndices,
      openFaceKeys: f.openFaceKeys,
      direction: f.direction === "outward" ? "outward" : "inward",
    });
    if (!result) {
      return {
        solid: null,
        error: "OCCT shell failed (thickness, direction, or open faces)",
      };
    }
    shapes.set(f.id, result.shape);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "thicken") {
    const d = resolveMm(doc, f.distanceMm, f.distanceParamId);
    if (rustActive(ctx)) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustThicken(ctx, {
          featureId: f.id,
          model,
          distance: d,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) return { solid: null, error: "Missing source solid for thicken" };
    const result = await occtOffsetSolid(src, d);
    if (!result) return { solid: null, error: "OCCT thicken failed" };
    shapes.set(f.id, result.shape);
    return withRustFallbackWarning(ctx, {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    });
  }

  if (f.kind === "draft") {
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) return { solid: null, error: "Missing source solid for draft" };
    const result = await occtDraftSolid(src, f.angleDeg, f.direction);
    if (!result) return { solid: null, error: "OCCT draft failed" };
    shapes.set(f.id, result.shape);
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    };
  }

  if (f.kind === "hole") {
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) return { solid: null, error: "Missing source solid for hole" };
    const dia = resolveMm(doc, f.diameterMm, f.diameterParamId);
    const depth = resolveMm(doc, f.depthMm, f.depthParamId);
    const plane = f.plane ?? "top";
    const off = f.offsetMm ?? 0;
    let center = sketchToWorld(plane, f.centerU, f.centerV, off);
    let direction = planeNormal(plane);
    if (isValidFrame(f.frame)) {
      center = frameToWorld(f.frame, f.centerU, f.centerV, 0);
      // Outward custom frames (sketch-on-face) cut into the body, like extrude cut.
      direction = vecScale(f.frame.n, -1);
    }
    const result = await occtHoleCut(src, {
      center,
      direction,
      radiusMm: dia / 2,
      depthMm: depth,
    });
    if (!result) return { solid: null, error: "OCCT hole failed" };
    shapes.set(f.id, result.shape);
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    };
  }

  if (f.kind === "faceOffset") {
    const distanceMm = resolveMm(doc, f.distanceMm, f.distanceParamId);
    if (rustActive(ctx) && f.faceKey) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustOffsetFace(ctx, {
          featureId: f.id,
          model,
          faceKey: f.faceKey,
          distance: distanceMm,
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) {
      return { solid: null, error: "Missing source solid for face offset" };
    }
    const result = await occtOffsetFace(src, {
      faceKey: f.faceKey,
      faceIndex: f.faceIndex,
      distanceMm,
    });
    if (!result.ok) {
      return { solid: null, error: result.error };
    }
    shapes.set(f.id, result.shape);
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    };
  }

  if (f.kind === "edgeMove") {
    if (rustActive(ctx) && f.edgeKey) {
      const model = await rustSourceModel(ctx, shapes, f.sourceFeatureId);
      if (model) {
        const rust = await rustMoveEdge(ctx, {
          featureId: f.id,
          model,
          edgeKey: f.edgeKey,
          translation: [f.deltaXMm, f.deltaYMm, f.deltaZMm],
        });
        if (rust) {
          recordRustShape(shapes, f.id, rust);
          return rustBuilt(f, hash, rust);
        }
      }
    }
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) {
      return { solid: null, error: "Missing source solid for edge move" };
    }
    const result = await occtMoveEdge(src, {
      edgeKey: f.edgeKey,
      edgeIndex: f.edgeIndex,
      delta: { x: f.deltaXMm, y: f.deltaYMm, z: f.deltaZMm },
    });
    if (!result.ok) {
      return { solid: null, error: result.error };
    }
    shapes.set(f.id, result.shape);
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    };
  }

  if (f.kind === "imprint") {
    const src = await occtSourceShape(ctx, shapes, f.sourceFeatureId);
    if (!src) {
      return { solid: null, error: "Missing source solid for imprint" };
    }
    const rings = await ringsForSketch(doc, f.sketchId, "none");
    if (!rings?.[0]) {
      return { solid: null, error: "Imprint needs a closed sketch profile" };
    }
    const distanceMm = resolveMm(doc, f.distanceMm, f.distanceParamId);
    const custom = sketchCustomFrame(doc, f.sketchId);
    const plane = custom ? "top" : sketchPlaneId(doc, f.sketchId);
    const result = await occtImprintRegion(src, {
      faceKey: f.faceKey,
      faceIndex: f.faceIndex,
      ring: rings[0],
      plane,
      distanceMm,
      frame: custom ?? undefined,
    });
    if (!result.ok) {
      return { solid: null, error: result.error };
    }
    shapes.set(f.id, result.shape);
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    };
  }

  if (f.kind === "surface") {
    const thicknessMm = resolveMm(doc, f.thicknessMm ?? 0, f.thicknessParamId);
    const thickOpt =
      Math.abs(thicknessMm) > 1e-9 ? thicknessMm : undefined;
    if (f.mode === "nurbs") {
      if (!f.nurbs) {
        return { solid: null, error: "NURBS surface missing CV net" };
      }
      const result = await occtNurbsSurface(f.nurbs, thickOpt);
      if (!result.ok) return { solid: null, error: result.error };
      shapes.set(f.id, result.shape);
      return {
        solid: {
          featureId: f.id,
          label: labelFor(f, "occt"),
          mesh: result.mesh,
          hash,
          engine: "occt",
        },
      };
    }
    if (f.mode === "fill") {
      const ids =
        f.sketchIds?.length
          ? f.sketchIds
          : f.sketchId
            ? [f.sketchId]
            : [];
      const continuity = f.fillContinuity ?? "G0";
      const supportRefs = f.supportFaces ?? [];
      const supports = [];
      for (const ref of supportRefs) {
        const src = await occtSourceShape(ctx, shapes, ref.featureId);
        if (!src) {
          return {
            solid: null,
            error: `Fill support solid missing (${ref.featureId})`,
          };
        }
        supports.push({
          shape: src,
          faceKey: ref.faceKey,
          faceIndex: ref.faceIndex,
        });
      }
      const sections = [];
      for (const sid of ids) {
        const rings = await ringsForSketch(doc, sid, "none");
        if (!rings?.[0] || rings[0].length < 2) {
          if (continuity === "G0") {
            return { solid: null, error: "Fill sketch missing boundary" };
          }
          continue;
        }
        sections.push(occtSectionForSketch(doc, sid, rings[0]));
      }
      if (
        continuity === "G0" &&
        sections.length < 1 &&
        supports.length < 1
      ) {
        return { solid: null, error: "Fill surface needs a boundary sketch" };
      }
      if (
        (continuity === "G1" || continuity === "G2") &&
        supports.length < 1
      ) {
        return {
          solid: null,
          error: "G1/G2 fill needs support faces — pick faces then Add support",
        };
      }
      const result = await occtFillSurface(sections, {
        degree: f.fillDegree ?? 3,
        thicknessMm: thickOpt,
        closed: ids.length === 1,
        continuity,
        supports: supports.length ? supports : undefined,
      });
      if (!result.ok) return { solid: null, error: result.error };
      shapes.set(f.id, result.shape);
      return {
        solid: {
          featureId: f.id,
          label: labelFor(f, "occt"),
          mesh: result.mesh,
          hash,
          engine: "occt",
        },
      };
    }
    if (f.mode === "extrude") {
      const sid = f.sketchId;
      if (!sid) return { solid: null, error: "Extrude surface needs a sketch" };
      const rings = await ringsForSketch(doc, sid, "none");
      // Open path: prefer entity path if ring is closed-only; use first ring.
      const ring = rings?.[0];
      if (!ring || ring.length < 2) {
        return { solid: null, error: "Extrude surface needs a path" };
      }
      const depth = resolveMm(doc, f.depthMm ?? 10, f.depthParamId);
      const result = await occtExtrudeSurface(
        occtSectionForSketch(doc, sid, ring),
        depth,
        thickOpt,
      );
      if (!result.ok) return { solid: null, error: result.error };
      shapes.set(f.id, result.shape);
      return {
        solid: {
          featureId: f.id,
          label: labelFor(f, "occt"),
          mesh: result.mesh,
          hash,
          engine: "occt",
        },
      };
    }
    const ids = f.sketchIds ?? [];
    if (ids.length < 2) {
      return { solid: null, error: "Surface loft/ruled needs ≥2 sketches" };
    }
    const sections = [];
    for (const sid of ids) {
      const rings = await ringsForSketch(doc, sid, "none");
      if (!rings?.[0]) {
        return { solid: null, error: "Surface sketch missing profile" };
      }
      sections.push(occtSectionForSketch(doc, sid, rings[0]));
    }
    const result = await occtLoftSurface(sections, {
      ruled: f.ruled ?? f.mode === "ruled",
      closed: true,
      thicknessMm: thickOpt,
    });
    if (!result.ok) return { solid: null, error: result.error };
    shapes.set(f.id, result.shape);
    return {
      solid: {
        featureId: f.id,
        label: labelFor(f, "occt"),
        mesh: result.mesh,
        hash,
        engine: "occt",
      },
    };
  }

  return { solid: null, error: "Unsupported feature" };
}

export type { OcctMassProps };

/** Mass props for the active / last terminal solid after a rebuild. */
export async function massPropsForFeature(
  shapes: Map<string, import("occt-wasm").ShapeHandle>,
  featureId: string | null,
): Promise<OcctMassProps | null> {
  if (!featureId) return null;
  const shape = shapes.get(featureId);
  if (!shape) return null;
  return occtMassProperties(shape);
}

/** Fuse all terminal solid bodies (for multi-body cleanup). */
export async function fuseTerminalSolids(
  doc: CadDocument,
  shapes: Map<string, import("occt-wasm").ShapeHandle>,
): Promise<{ mesh: MeshBuffers; shape: import("occt-wasm").ShapeHandle } | null> {
  const ids = listTerminalSolidIds(doc, {
    skipIds: Object.keys(doc.features ?? {}).filter(
      (id) => !shapes.has(id) && isSolidFeature(doc.features![id]!),
    ),
  });
  const list = ids
    .map((id) => shapes.get(id))
    .filter((s): s is import("occt-wasm").ShapeHandle => !!s);
  if (list.length < 2) return null;
  return occtFuseAll(list);
}
