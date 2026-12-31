import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import { documentDrawingBounds } from "../domain/bounds";
import { visibleEntities } from "../domain/document";
import {
  featureLabel,
  isSolidFeature,
  listFeatures,
} from "../domain/features";
import {
  layerFrame,
  layerIsCustom,
  layerOffsetZMm,
  layerPlaneId,
  layerPlaneRect,
  layerShowsSketchPlaneRect,
} from "../domain/layers";
import {
  frameFromFace,
  frameToWorld,
  longestStraightEdgeDir,
  uvOriginFromBounds,
  type Vec3 as FrameVec3,
} from "../domain/planeFrame";
import { entityToPath, entityToProfile } from "../domain/profiles";
import {
  MATERIAL_FILL_ALPHA,
  resolveEntityMaterial,
} from "../domain/materials";
import { sheetExtentMm } from "../domain/sheet";
import type { Vec2 } from "../domain/types";
import { DEFAULT_SHEET } from "../domain/types";
import type { BooleanOp } from "../kernel/booleanFallback";
import { formatLineSvg } from "../io/svgLineExport";
import {
  exportLastGlb,
  exportLastHlrPolylines,
  exportLastStep,
  getFeatureShape,
  getLastOcctSolids,
  importStepToMesh,
  occtEdgeKey,
  occtEdgePolylines,
  occtFaceCurvatureSummary,
  occtFaceInfo,
  occtFaceUvBounds,
  setLastOcctShape,
  type OcctEdgePolyline,
} from "../kernel/occtClient";
import { shouldRouteToRust3d } from "../kernel3d/backend";
import { createRebuildKernelCtx, importStepPreferRust } from "../kernel3d/dispatcher";
import {
  exportLastRustStep,
  getLastRustModels,
  rustFaceInfo,
  setLastRustModels,
} from "../kernel3d/rust3dClient";
import {
  edgeRefFromPick,
  pickVertexIndex,
  rustEdgesToPickPolylines,
  vertexRefFromPick,
} from "../kernel3d/pick";
import type { MeshEdgePolyline, MeshVertex } from "./meshFromDocument";
import { formatLengthMm, sketchOwningEntity } from "../domain/inspectorSelection";
import {
  regionDragBlocksCamera,
  regionDragShouldDrawOverlay,
  type RegionShape,
} from "../domain/regionSelect";
import {
  bodyClickSelectsFace,
  selectedSolidFeatureIds,
  shouldHoverFace,
} from "../domain/sceneSelection";
import type { FaceRef } from "../domain/topology";
import { pickItemsInRegion } from "./regionPick";
import {
  DEFAULT_BODY_COLOR,
  bodyColorOf,
  cssHexToNumber,
  faceColorOf,
} from "../domain/appearance";
import { useCadStore } from "../store/cadStore";
import {
  buildEdgeLine,
  distToPolylinePx,
  EDGE_COLOR_DIM,
  EDGE_COLOR_OFF,
  EDGE_COLOR_ON,
  pickEdgeIndex,
} from "./edgePick";
import {
  buildFaceHighlightMesh,
  buildFaceOffsetGhostMesh,
  faceRefFromHit,
} from "./facePick";
import {
  createPlanePickSession,
  edgeEndpoints,
  nearestPointWithinPx,
  reservePlanePickSlot,
  resolvePlanePickSnap,
  setPlanePickSlot,
  uniquePoints,
  PLANE_PICK_PX,
} from "./planePick";
import {
  CONTEXT_MENU_DRAG_PX,
  beginContextMenuSession,
  createContextMenuSession,
  faceContextMenuKind,
  faceContextMenuSketchCaption,
  invalidateContextMenuSession,
  isLiveContextMenuSession,
  isRightClickWithoutDrag,
} from "./contextMenuGesture";
import {
  buildSolid,
  combineSelectedProfiles,
  meshesToStl,
  meshToStl,
  type MeshBuffers,
  type SolidMode,
} from "./meshFromDocument";
import { meshXyPlanProjection } from "./meshPlanProjection";
import { rebuildFeatureSolids, terminalFeatureSolids } from "./rebuildFeatures";

const EMPTY_SHELL_KEYS: string[] = [];
import { triggerDownload } from "../io/json";
import {
  disposeLineObjects,
  makeLineViewEdgeObject,
  restoreLineViewMaterials,
  setObjectsVisible,
  swapToLineViewMaterials,
} from "./lineView";
import { meshBoundsMm } from "../domain/inspectorSelection";
import {
  applyFeatureMeasurement,
  formatFeatureCalloutText,
  measurementsForBodies,
  type BodyBounds,
  type FeatureMeasurement,
} from "../domain/featureMeasurements";
import {
  MeasurementCallouts,
  nudgeCalloutScreens,
  type CalloutItem,
  type CalloutWorld,
} from "../ui/MeasurementCallouts";
import {
  applySolidHover,
  applyWireframe,
  paintSolidMeshes,
  SOLID_COLOR,
} from "./solidAppearance";
import { getViewport3dHooks } from "../core";
import { useViewportChromeHost } from "../ui/ChromeMenu";
import { Viewport3DChrome } from "./Viewport3DChrome";
import { ViewportGizmos } from "./gizmos/controller";
import { NumericHud } from "./gizmos/NumericHud";
import type { BlendKind, GizmoCommit, GizmoHudView } from "./gizmos/types";
import {
  DEFAULT_VIEW_DIR,
  DEFAULT_VIEW_UP,
  VIEW_PRESET_LABEL,
  nextIsoCorner,
  applyZUpOrbit,
  viewDirection,
  viewFileStem,
  viewUp,
  type ViewPresetId,
} from "./viewPresets";
import {
  explodedOffsets,
  type Vec3 as ExplosionVec3,
} from "./explodedView";
import {
  sectionOffset,
  unionBoxes,
  type Box3 as SectionBox,
} from "./sectionSlice";
import {
  applyClippingToObject,
  applyExplosionOffset,
  clipPlaneFromBox,
  createSliceIndicator,
  disposeObjectTree,
} from "./viewInspectionThree";

const SKETCH_COLOR = 0x111827;
const SKETCH_SELECTED = 0x0b5fff;
const SKETCH_Z = 0.12;

const REBUILD_DEBOUNCE_MS = 80;
const CLICK_DRAG_PX = 5;

function applyGizmoCommit(commit: GizmoCommit, setHint: (s: string) => void): void {
  const store = useCadStore.getState();
  if (commit.kind === "face-push") {
    if (
      !store.selectedFace ||
      store.selectedFace.featureId !== commit.featureId ||
      store.selectedFace.faceKey !== commit.faceKey
    ) {
      store.setSelectedFace({
        featureId: commit.featureId,
        faceKey: commit.faceKey,
      });
    }
    store.addFaceOffsetOnSelected(commit.distanceMm, "offset");
    setHint(`Face push/pull ${commit.distanceMm} mm`);
    return;
  }
  if (commit.kind === "edge-blend") {
    store.addBlendOnSelectedEdges(
      commit.blend,
      commit.valueMm,
      commit.edgeIndices.length > 0 ? commit.edgeIndices : undefined,
    );
    setHint(
      commit.blend === "fillet"
        ? `Fillet R${commit.valueMm} mm`
        : `Chamfer ${commit.valueMm} mm`,
    );
    return;
  }
  if (commit.kind === "translate") {
    store.addTransformOnSelected({ translationMm: commit.translationMm });
    setHint(
      `Move (${commit.translationMm.x}, ${commit.translationMm.y}, ${commit.translationMm.z}) mm`,
    );
    return;
  }
  store.addTransformOnSelected({
    translationMm: { x: 0, y: 0, z: 0 },
    rotationDeg: {
      x: commit.axis === "x" ? commit.angleDeg : 0,
      y: commit.axis === "y" ? commit.angleDeg : 0,
      z: commit.axis === "z" ? commit.angleDeg : 0,
    },
    pivotMm: commit.pivotMm,
  });
  setHint(`Rotate ${commit.axis.toUpperCase()} ${commit.angleDeg}°`);
}

type SimulationPickStore = {
  addContactPickedFace?: (face: {
    featureId: string;
    faceKey: string;
    faceIndex?: number;
  }) => void;
  addFemFixedFace?: (face: {
    featureId: string;
    faceKey: string;
    faceIndex?: number;
  }) => void;
  addFemLoadFace?: (face: {
    featureId: string;
    faceKey: string;
    faceIndex?: number;
  }) => void;
  addSimulationGate?: (gate: {
    bodyId: string;
    point: { x: number; y: number; z: number };
    triangleIndex?: number;
  }) => void;
  setSimulationPullFromNormal?: (n: {
    x: number;
    y: number;
    z: number;
  }) => void;
};

function simulationPickStore(
  store: ReturnType<typeof useCadStore.getState>,
): SimulationPickStore {
  return store as typeof store & SimulationPickStore;
}

function applySimOverlays(
  meshes: THREE.Mesh[],
  sim: ReturnType<typeof useCadStore.getState>["simulation"],
) {
  const hooks = getViewport3dHooks();
  if (!hooks?.applyOverlays) return;
  hooks.applyOverlays(
    meshes,
    sim.overlay,
    sim.result,
    sim.bodyId,
    hooks.overlayOpts?.(sim) ?? {
      minThicknessMm: sim.minThicknessMm,
      maxThicknessMm: sim.maxThicknessMm,
      fillProgress: sim.fillProgress,
      fem: sim.femResult,
      deformScale:
        sim.overlay === "displacement" || sim.overlay === "vonMises"
          ? sim.deformScale
          : 0,
    },
  );
}

function makeViewportGradient(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 2;
  c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#f0eeea");
  grad.addColorStop(0.55, "#e2e0da");
  grad.addColorStop(1, "#cfcbc3");
  g.fillStyle = grad;
  g.fillRect(0, 0, 2, 256);
  return c;
}

type PreviewCombine = "off" | BooleanOp;
type PlaneMode = "off" | "active" | "all";

const PLANE_MODE_KEY = "cad:3d-planes";
const FOG_KEY = "cad:3d-fog";
const LOCK_ROT_KEY = "cad:3d-lock-rotation";
const REGION_SELECT_KEY = "cad:3d-region-select";

type RegionSelectMode = "rect" | "lasso";
type RegionOverlay = {
  mode: RegionSelectMode;
  points: Array<{ x: number; y: number }>;
};

function readRegionSelectMode(): RegionSelectMode {
  try {
    const raw = localStorage.getItem(REGION_SELECT_KEY);
    if (raw === "lasso") return "lasso";
  } catch {
    /* private mode */
  }
  return "rect";
}

function writeRegionSelectMode(mode: RegionSelectMode) {
  try {
    localStorage.setItem(REGION_SELECT_KEY, mode);
  } catch {
    /* private mode */
  }
}

function overlayToShape(overlay: RegionOverlay): RegionShape | null {
  if (overlay.mode === "rect") {
    const a = overlay.points[0];
    const b = overlay.points[1] ?? overlay.points[0];
    if (!a || !b) return null;
    return { kind: "rect", x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  }
  if (overlay.points.length < 3) return null;
  return { kind: "lasso", points: overlay.points };
}

function readPlaneMode(): PlaneMode {
  try {
    const raw = localStorage.getItem(PLANE_MODE_KEY);
    if (raw === "off" || raw === "active" || raw === "all") return raw;
  } catch {
    /* private mode */
  }
  return "active";
}

function readFogEnabled(): boolean {
  try {
    const raw = localStorage.getItem(FOG_KEY);
    if (raw === "0" || raw === "false" || raw === "off") return false;
  } catch {
    /* private mode */
  }
  return true;
}

function writeFogEnabled(on: boolean) {
  try {
    localStorage.setItem(FOG_KEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
}

function readLockRotation(): boolean {
  try {
    const raw = localStorage.getItem(LOCK_ROT_KEY);
    if (raw === "1" || raw === "true" || raw === "on") return true;
  } catch {
    /* private mode */
  }
  return false;
}

function writeLockRotation(on: boolean) {
  try {
    localStorage.setItem(LOCK_ROT_KEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
}

function frameCamera(
  camera: THREE.Camera,
  target: THREE.Vector3,
  radius: number,
  aspect = 1,
  dir?: THREE.Vector3,
  up?: THREE.Vector3,
) {
  const dist = Math.max(40, radius * 2.6);
  const direction = dir
    ? dir.clone().normalize()
    : new THREE.Vector3(
        DEFAULT_VIEW_DIR.x,
        DEFAULT_VIEW_DIR.y,
        DEFAULT_VIEW_DIR.z,
      );
  if (up) camera.up.copy(up);
  else if (!dir) {
    camera.up.set(DEFAULT_VIEW_UP.x, DEFAULT_VIEW_UP.y, DEFAULT_VIEW_UP.z);
  }
  camera.position.copy(target).addScaledVector(direction, dist);
  if (camera instanceof THREE.PerspectiveCamera) {
    camera.near = Math.max(0.05, dist / 200);
    camera.far = Math.max(5000, dist * 20);
    camera.updateProjectionMatrix();
  } else if (camera instanceof THREE.OrthographicCamera) {
    const half = Math.max(radius * 1.15, 20);
    const a = Math.max(0.2, aspect);
    camera.left = -half * a;
    camera.right = half * a;
    camera.top = half;
    camera.bottom = -half;
    camera.near = Math.max(0.05, dist / 200);
    camera.far = Math.max(5000, dist * 20);
    camera.updateProjectionMatrix();
  }
  camera.lookAt(target);
}

function meshBounds(buffers: MeshBuffers): {
  center: THREE.Vector3;
  radius: number;
} {
  const { positions } = buffers;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  const center = new THREE.Vector3(
    (minX + maxX) / 2,
    (minY + maxY) / 2,
    (minZ + maxZ) / 2,
  );
  const radius =
    Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 || 20;
  return { center, radius };
}

function addMesh(
  scene: THREE.Scene,
  buffers: MeshBuffers,
  color: number,
  featureId?: string,
): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.BufferAttribute(buffers.positions, 3),
  );
  geo.setIndex(new THREE.BufferAttribute(buffers.indices, 1));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshPhysicalMaterial({
      color,
      metalness: 0.22,
      roughness: 0.38,
      clearcoat: 0.35,
      clearcoatRoughness: 0.4,
      side: THREE.DoubleSide,
      wireframe: false,
      emissive: 0x000000,
      emissiveIntensity: 0,
    }),
  );
  mesh.userData.baseColor = color;
  if (featureId) mesh.userData.featureId = featureId;
  if (buffers.faceGroups) mesh.userData.faceGroups = buffers.faceGroups;
  if (buffers.faceKeys) mesh.userData.faceKeys = buffers.faceKeys;
  if (buffers.edgePolylines) mesh.userData.edgePolylines = buffers.edgePolylines;
  if (buffers.vertices) mesh.userData.vertices = buffers.vertices;
  scene.add(mesh);
  return mesh;
}

function faceKeysOf(obj: THREE.Object3D): string[] | undefined {
  return obj.userData.faceKeys as string[] | undefined;
}

async function resolvePickedFaceInfo(
  featureId: string,
  faceKey: string,
  faceIndex?: number,
) {
  const rust = getLastRustModels().find((m) => m.featureId === featureId);
  if (rust) {
    const info = await rustFaceInfo(rust.model, faceKey);
    if (info) return info;
  }
  const shape = getFeatureShape(featureId);
  if (!shape) return null;
  return occtFaceInfo(shape, { faceKey, faceIndex });
}

const paintHoverRef = { current: null as string | null };
const sectionClipPlaneRef = { current: null as THREE.Plane | null };
const explosionOffsetRef = { current: {} as Record<string, ExplosionVec3> };

function applyInspectionToObject(obj: THREE.Object3D) {
  const id = obj.userData.featureId as string | undefined;
  applyExplosionOffset(obj, id ? explosionOffsetRef.current[id] : undefined);
  applyClippingToObject(obj, sectionClipPlaneRef.current);
}

function applyInspectionToMeshes(meshes: readonly THREE.Mesh[]) {
  for (const mesh of meshes) applyInspectionToObject(mesh);
}

function paintSelection(
  meshes: THREE.Mesh[],
  wireframe = false,
) {
  const store = useCadStore.getState();
  const selected = new Set(selectedSolidFeatureIds(store.sceneSelection));
  paintSolidMeshes(meshes, store.doc, selected);
  applyWireframe(meshes, wireframe);
  applySolidHover(meshes, paintHoverRef.current, selected);
  applyInspectionToMeshes(meshes);
}

function geometryBox(mesh: THREE.Mesh): SectionBox | null {
  const attr = mesh.geometry.getAttribute("position");
  if (!attr) return null;
  const b = meshBoundsMm({ positions: attr.array as ArrayLike<number> });
  if (!b) return null;
  return { min: b.min, max: b.max };
}

function boundsFromMesh(mesh: THREE.Mesh): BodyBounds | null {
  const id = mesh.userData.featureId as string | undefined;
  if (!id) return null;
  const box = geometryBox(mesh);
  if (!box) return null;
  return { featureId: id, min: box.min, max: box.max };
}

function projectWorldToViewport(
  camera: THREE.Camera,
  width: number,
  height: number,
  p: CalloutWorld,
): { x: number; y: number } | null {
  const v = new THREE.Vector3(p.x, p.y, p.z).project(camera);
  if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || v.z > 1) return null;
  return {
    x: (v.x * 0.5 + 0.5) * width,
    y: (-v.y * 0.5 + 0.5) * height,
  };
}

function disposeObject3D(obj: THREE.Object3D | null, scene: THREE.Scene | null) {
  if (!obj) return;
  scene?.remove(obj);
  obj.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    const mat = child.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat.dispose();
  });
}

export function Viewport3D() {
  const chromeHost = useViewportChromeHost();
  const hostRef = useRef<HTMLDivElement>(null);
  const doc = useCadStore((s) => s.doc);
  const kernel3dBackend = useCadStore((s) => s.kernel3dBackend);
  const selectedIds = useCadStore((s) => s.selectedIds);
  const activeLayerId = useCadStore((s) => s.activeLayerId);
  const activeFeatureId = useCadStore((s) => s.activeFeatureId);
  const activeFeatureIdRef = useRef(activeFeatureId);
  activeFeatureIdRef.current = activeFeatureId;
  const activeLayerIdRef = useRef(activeLayerId);
  activeLayerIdRef.current = activeLayerId;
  const viewFocusNonce = useCadStore((s) => s.viewFocusNonce);
  const sectionSlice = useCadStore((s) => s.sectionSlice);
  const explodedView = useCadStore((s) => s.explodedView);
  const patchSectionSlice = useCadStore((s) => s.patchSectionSlice);
  const resetSectionSlice = useCadStore((s) => s.resetSectionSlice);
  const patchExplodedView = useCadStore((s) => s.patchExplodedView);
  const selectionFilter = useCadStore((s) => s.selectionFilter);
  const sceneSelection = useCadStore((s) => s.sceneSelection);
  const selectedFace = useCadStore((s) => s.selectedFace);
  const selectedFaceInfo = useCadStore((s) => s.selectedFaceInfo);
  const selectedEdge = useCadStore((s) => s.selectedEdge);
  const selectedEdges = useCadStore((s) => s.selectedEdges);
  const transformMode = useCadStore((s) => s.transformMode);
  const setTransformMode = useCadStore((s) => s.setTransformMode);
  const addLayerOnFace = useCadStore((s) => s.addLayerOnFace);
  const setBodyColor = useCadStore((s) => s.setBodyColor);
  const setFaceColor = useCadStore((s) => s.setFaceColor);
  const resetAppearanceColor = useCadStore((s) => s.resetAppearanceColor);
  const patchFeature = useCadStore((s) => s.patchFeature);
  const setViewportMode = useCadStore((s) => s.setMode);
  const setSelectionFilter = useCadStore((s) => s.setSelectionFilter);
  const simulation = useCadStore((s) => s.simulation);
  const layerCreatePick = useCadStore((s) => s.layerCreatePick);
  const clearLayerCreatePick = useCadStore((s) => s.clearLayerCreatePick);
  const pendingSketchOnFace = useCadStore((s) => s.pendingSketchOnFace);
  const layerCreatePickRef = useRef(layerCreatePick);
  layerCreatePickRef.current = layerCreatePick;
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    kind: "planar" | "nonPlanar";
    face: FaceRef;
    hitNormal?: FrameVec3;
    normal?: FrameVec3;
  } | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement | null>(null);
  const ctxMenuStateRef = useRef(ctxMenu);
  ctxMenuStateRef.current = ctxMenu;
  const ctxMenuSessionRef = useRef(createContextMenuSession());
  const dismissCtxMenu = () => {
    invalidateContextMenuSession(ctxMenuSessionRef.current);
    setCtxMenu(null);
  };
  const createLayerOnFaceRef = useRef<
    (
      face?: FaceRef | null,
      info?: {
        planar?: boolean;
        hitNormal?: FrameVec3;
        normal?: FrameVec3;
      } | null,
    ) => Promise<void>
  >(async () => {});
  const startThreePointPickRef = useRef<() => void>(() => {});
  const [, setPlanePickPoints] = useState<FrameVec3[]>([]);
  const planePickSessionRef = useRef(createPlanePickSession());
  const snapWorldPointsRef = useRef<FrameVec3[] | null>(null);
  const snapCachePromiseRef = useRef<Promise<FrameVec3[]> | null>(null);
  const [planePickActive, setPlanePickActive] = useState(false);
  const planePickActiveRef = useRef(false);
  planePickActiveRef.current = planePickActive;
  const planePickMarkersRef = useRef<Map<number, THREE.Mesh>>(new Map());
  const selectionFilterRef = useRef(selectionFilter);
  selectionFilterRef.current = selectionFilter;
  const sceneSelectionRef = useRef(sceneSelection);
  sceneSelectionRef.current = sceneSelection;
  const selectedFaceRef = useRef(selectedFace);
  selectedFaceRef.current = selectedFace;
  const simulationPlacingGateRef = useRef(false);
  simulationPlacingGateRef.current = simulation.placingGate;
  const simulationPickingPullRef = useRef(false);
  simulationPickingPullRef.current = simulation.pickingPullFace;
  const simulationPickingFemFixRef = useRef(false);
  simulationPickingFemFixRef.current = simulation.pickingFemFix;
  const simulationPickingFemLoadRef = useRef(false);
  simulationPickingFemLoadRef.current = simulation.pickingFemLoad;
  const simulationPickingContactRef = useRef(simulation.pickingContact);
  simulationPickingContactRef.current = simulation.pickingContact;
  const simMarkerGroupRef = useRef<THREE.Group | null>(null);
  const [depth, setDepth] = useState(20);
  const [revolveDeg, setRevolveDeg] = useState(360);
  const [mode, setMode] = useState<SolidMode>("extrude");
  const [previewCombine, setPreviewCombine] = useState<PreviewCombine>("off");
  const [occtBuffers, setOcctBuffers] = useState<MeshBuffers | null>(null);
  const [occtBusy, setOcctBusy] = useState(false);
  const [regionSelectMode, setRegionSelectMode] = useState<RegionSelectMode>(
    () => readRegionSelectMode(),
  );
  const regionSelectModeRef = useRef(regionSelectMode);
  regionSelectModeRef.current = regionSelectMode;
  const [regionOverlay, setRegionOverlay] = useState<RegionOverlay | null>(null);
  const regionOverlayRef = useRef(regionOverlay);
  regionOverlayRef.current = regionOverlay;
  const regionDragRef = useRef<{
    mode: RegionSelectMode;
    cancelled: boolean;
  } | null>(null);
  const setRegionOverlayRef = useRef(setRegionOverlay);
  setRegionOverlayRef.current = setRegionOverlay;
  const [wireframe, setWireframe] = useState(false);
  const [planeMode, setPlaneMode] = useState<PlaneMode>(() => readPlaneMode());
  const [fogEnabled, setFogEnabled] = useState(() => readFogEnabled());
  const [lockRotation, setLockRotation] = useState(() => readLockRotation());
  const [lineView, setLineView] = useState(false);
  const [lineViewSketch, setLineViewSketch] = useState(false);
  const [activeView, setActiveView] = useState<ViewPresetId | null>(null);
  const [isoCorner, setIsoCorner] = useState(0);
  const [exportingSvg, setExportingSvg] = useState(false);
  const [hint, setHint] = useState("Select a closed profile, then extrude");
  const [hoverFeatureId, setHoverFeatureId] = useState<string | null>(null);
  const hoverFeatureIdRef = useRef<string | null>(null);
  hoverFeatureIdRef.current = hoverFeatureId;
  const [bodyBounds, setBodyBounds] = useState<BodyBounds[]>([]);
  const setBodyBoundsRef = useRef(setBodyBounds);
  setBodyBoundsRef.current = setBodyBounds;
  useEffect(() => {
    paintHoverRef.current = hoverFeatureId;
  }, [hoverFeatureId]);
  const lookAtRef = useRef(new THREE.Vector3(0, 0, 0));
  const cameraRef = useRef<THREE.Camera | null>(null);
  const aspectRef = useRef(1);
  const [projMode, setProjMode] = useState<"perspective" | "orthographic">(
    "perspective",
  );
  const projModeRef = useRef(projMode);
  projModeRef.current = projMode;
  const planeModeRef = useRef(planeMode);
  planeModeRef.current = planeMode;
  const measureARef = useRef<THREE.Vector3 | null>(null);
  const measureLineRef = useRef<THREE.Line | null>(null);
  const solidMeshesRef = useRef<THREE.Mesh[]>([]);
  const sketchLinesRef = useRef<THREE.Line[]>([]);
  const faceHighlightRef = useRef<THREE.Object3D | null>(null);
  const faceHoverRef = useRef<THREE.Object3D | null>(null);
  const hoveredFaceKeyRef = useRef<string | null>(null);
  const cvNetGroupRef = useRef<THREE.Group | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const frameRadiusRef = useRef(60);
  /** Survives effect remounts so selection does not re-center the camera. */
  const framedOnceRef = useRef(false);
  /** Solid set that was last framed — reframe when feature meshes change. */
  const lastFramedSolidSigRef = useRef("");
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const scheduleRebuildRef = useRef<(() => void) | null>(null);
  const wireframeRef = useRef(false);
  wireframeRef.current = wireframe;
  const fogEnabledRef = useRef(fogEnabled);
  fogEnabledRef.current = fogEnabled;
  const lockRotationRef = useRef(lockRotation);
  lockRotationRef.current = lockRotation;
  const lineViewRef = useRef(lineView);
  lineViewRef.current = lineView;
  const lineViewSketchRef = useRef(lineViewSketch);
  lineViewSketchRef.current = lineViewSketch;
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const isoCornerRef = useRef(isoCorner);
  isoCornerRef.current = isoCorner;
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const viewportBgRef = useRef<THREE.Texture | null>(null);
  const gridHelperRef = useRef<THREE.Object3D | null>(null);
  const axesHelperRef = useRef<THREE.Object3D | null>(null);
  const layerPlaneObjsRef = useRef<THREE.Object3D[]>([]);
  const sheetMeshRef = useRef<THREE.Mesh | null>(null);
  const lineViewLinesRef = useRef<THREE.Line[]>([]);
  const applyLineViewNowRef = useRef<() => void>(() => {});
  const lineViewTokenRef = useRef(0);
  const sliceIndicatorRef = useRef<THREE.Group | null>(null);
  const gizmoRuntimeRef = useRef<ViewportGizmos | null>(null);
  const [blendKind, setBlendKind] = useState<BlendKind>("fillet");
  const blendKindRef = useRef(blendKind);
  blendKindRef.current = blendKind;
  const [gizmoHud, setGizmoHud] = useState<GizmoHudView | null>(null);
  const setGizmoHudRef = useRef(setGizmoHud);
  setGizmoHudRef.current = setGizmoHud;

  const hasSolidFeatures = listFeatures(doc).some(
    (f) => isSolidFeature(f) && !f.suppressed,
  );
  const activeFeature = activeFeatureId
    ? doc.features?.[activeFeatureId]
    : undefined;
  const edgePickActive =
    activeFeature?.kind === "fillet" || activeFeature?.kind === "chamfer";
  const filletPickSourceId = edgePickActive
    ? activeFeature.sourceFeatureId
    : null;
  const filletEdgeIndices = edgePickActive
    ? activeFeature.edgeIndices
    : undefined;
  const filletFeatureId = edgePickActive ? activeFeature.id : null;
  const edgePickLabel =
    activeFeature?.kind === "chamfer" ? "chamfer" : "fillet";
  const shellPickActive = activeFeature?.kind === "shell";
  const shellPickSourceId = shellPickActive
    ? activeFeature.sourceFeatureId
    : null;
  const shellOpenFaceKeys = shellPickActive
    ? (activeFeature.openFaceKeys ?? EMPTY_SHELL_KEYS)
    : EMPTY_SHELL_KEYS;
  const shellFeatureId = shellPickActive ? activeFeature.id : null;
  const stepInputRef = useRef<HTMLInputElement>(null);

  /** Exclude brepCache so writing cache after rebuild does not remount WebGL. */
  const docRebuildSig = useMemo(
    () =>
      JSON.stringify({
        entityOrder: doc.entityOrder,
        entities: doc.entities,
        features: doc.features,
        featureOrder: doc.featureOrder,
        layers: doc.layers,
        parameters: doc.parameters,
        sheet: doc.sheet,
      }),
    [doc],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // Always read latest doc (includes brepCache) inside async rebuild.
    const liveDoc = () => useCadStore.getState().doc;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    // Light grey gradient so 2D plan sketches remain readable under solids
    const bg = new THREE.CanvasTexture(makeViewportGradient());
    bg.colorSpace = THREE.SRGBColorSpace;
    scene.background = bg;
    viewportBgRef.current = bg;
    scene.fog =
      fogEnabledRef.current && !lineViewRef.current
        ? new THREE.Fog(0xd8d6d0, 1200, 5000)
        : null;

    const persp = new THREE.PerspectiveCamera(48, 1, 0.1, 10000);
    persp.up.set(0, 0, 1);
    const ortho = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 10000);
    ortho.up.set(0, 0, 1);
    perspCamRef.current = persp;
    orthoCamRef.current = ortho;
    const pickCamera = () =>
      projModeRef.current === "orthographic" ? ortho : persp;
    // Restore prior framing after remount; do not snap to a new selection center.
    frameCamera(
      persp,
      lookAtRef.current,
      framedOnceRef.current ? frameRadiusRef.current : 60,
      aspectRef.current,
    );
    frameCamera(
      ortho,
      lookAtRef.current,
      framedOnceRef.current ? frameRadiusRef.current : 60,
      aspectRef.current,
    );
    cameraRef.current = pickCamera();

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
      // Keep the last frame readable for feedback screenshots (toBlob / toDataURL).
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.localClippingEnabled = true;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    rendererRef.current = renderer;
    host.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xffffff, 0xb0aaa0, 0.85));
    const key = new THREE.DirectionalLight(0xffffff, 0.95);
    key.position.set(80, -120, 160);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xe8e4dc, 0.45);
    fill.position.set(-90, 60, 40);
    scene.add(fill);

    const axes = new THREE.AxesHelper(30);
    axesHelperRef.current = axes;
    scene.add(axes);
    const grid = new THREE.GridHelper(400, 40, 0xb8b4aa, 0xd0ccc4);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -0.05;
    gridHelperRef.current = grid;
    scene.add(grid);

    const meshes: THREE.Mesh[] = [];
    const edgeLines: THREE.Line[] = [];
    const sketchLines: THREE.Line[] = [];
    const sketchFills: THREE.Mesh[] = [];
    const shellFaceOverlays: THREE.Mesh[] = [];
    let sheetMesh: THREE.Mesh | null = null;
    const layerPlaneObjs: THREE.Object3D[] = [];
    layerPlaneObjsRef.current = layerPlaneObjs;
    let pickEdges: OcctEdgePolyline[] | null = null;
    let pickFilletId: string | null = null;
    let pickShellId: string | null = null;
    let pickShellSourceId: string | null = null;
    let sketchDrag:
      | { startY: number; mode: "extrude" | "revolve"; previewId: string }
      | null = null;
    /** Face-offset tool: drag after a face is selected to set distance. */
    let faceOffsetDrag: { startY: number } | null = null;
    let faceOffsetGhost: THREE.Mesh | null = null;
    /** NURBS CV drag when a nurbs surface feature is active. */
    let cvDrag: {
      i: number;
      j: number;
      plane: THREE.Plane;
    } | null = null;
    const gizmos = new ViewportGizmos(scene);
    gizmoRuntimeRef.current = gizmos;
    const publishHud = () => setGizmoHudRef.current(gizmos.hudView());
    const disposeFaceOffsetGhost = () => {
      if (!faceOffsetGhost) return;
      scene.remove(faceOffsetGhost);
      faceOffsetGhost.geometry.dispose();
      (faceOffsetGhost.material as THREE.Material).dispose();
      faceOffsetGhost = null;
    };
    let rebuildToken = 0;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const disposeSheet = () => {
      if (!sheetMesh) return;
      scene.remove(sheetMesh);
      sheetMesh.geometry.dispose();
      (sheetMesh.material as THREE.Material).dispose();
      sheetMesh = null;
      sheetMeshRef.current = null;
    };

    const disposeLayerPlanes = () => {
      for (const obj of layerPlaneObjs) {
        scene.remove(obj);
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mat = obj.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else (mat as THREE.Material).dispose();
        } else if (obj instanceof THREE.Line) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      }
      layerPlaneObjs.length = 0;
    };

    const disposeMeshes = () => {
      restoreLineViewMaterials(meshes);
      for (const mesh of meshes) {
        scene.remove(mesh);
        mesh.geometry.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
      meshes.length = 0;
      for (const line of edgeLines) {
        scene.remove(line);
        line.geometry.dispose();
        (line.material as THREE.Material).dispose();
      }
      edgeLines.length = 0;
      for (const overlay of shellFaceOverlays) {
        scene.remove(overlay);
        overlay.geometry.dispose();
        (overlay.material as THREE.Material).dispose();
      }
      shellFaceOverlays.length = 0;
      pickShellId = null;
      pickShellSourceId = null;
      for (const line of sketchLines) {
        scene.remove(line);
        line.geometry.dispose();
        (line.material as THREE.Material).dispose();
      }
      sketchLines.length = 0;
      for (const fill of sketchFills) {
        scene.remove(fill);
        fill.geometry.dispose();
        (fill.material as THREE.Material).dispose();
      }
      sketchFills.length = 0;
      disposeLayerPlanes();
      disposeSheet();
      pickEdges = null;
      pickFilletId = null;
      solidMeshesRef.current = [];
    };

    /** SolidWorks-style translucent square for each relevant sketch layer. */
    const addLayerPlanes = () => {
      disposeLayerPlanes();
      const mode = planeModeRef.current;
      if (mode === "off") return;
      const d = liveDoc();
      const { cx, cy, half } = layerPlaneRect(d);
      const activeId = activeLayerIdRef.current;
      for (const layer of d.layers) {
        if (!layerShowsSketchPlaneRect(layer)) continue;
        const offset = layerOffsetZMm(d, layer.id);
        const plane = layerPlaneId(d, layer.id);
        const custom = layerIsCustom(d, layer.id);
        const isActive = layer.id === activeId;
        if (mode === "active" && !isActive) continue;
        if (
          mode === "all" &&
          !isActive &&
          Math.abs(offset) < 1e-6 &&
          plane === "top" &&
          !custom
        ) {
          continue;
        }

        let color = 0x6b9bd1;
        try {
          color = new THREE.Color(layer.color).getHex();
        } catch {
          /* keep default */
        }

        const frame = layerFrame(d, layer.id);
        const corners = [
          frameToWorld(frame, cx - half, cy - half, 0),
          frameToWorld(frame, cx + half, cy - half, 0),
          frameToWorld(frame, cx + half, cy + half, 0),
          frameToWorld(frame, cx - half, cy + half, 0),
        ];
        const center = frameToWorld(frame, cx, cy, 0);

        const geo = new THREE.PlaneGeometry(half * 2, half * 2);
        const mat = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: isActive ? 0.22 : 0.1,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(center.x, center.y, center.z);
        if (custom) {
          const basis = new THREE.Matrix4().makeBasis(
            new THREE.Vector3(frame.u.x, frame.u.y, frame.u.z),
            new THREE.Vector3(frame.v.x, frame.v.y, frame.v.z),
            new THREE.Vector3(frame.n.x, frame.n.y, frame.n.z),
          );
          mesh.quaternion.setFromRotationMatrix(basis);
        } else if (plane === "front") mesh.rotation.x = -Math.PI / 2;
        else if (plane === "side") {
          mesh.rotation.y = Math.PI / 2;
          mesh.rotation.z = Math.PI / 2;
        }
        mesh.renderOrder = isActive ? 3 : 2;
        scene.add(mesh);
        layerPlaneObjs.push(mesh);

        const borderPts = new Float32Array([
          corners[0]!.x,
          corners[0]!.y,
          corners[0]!.z,
          corners[1]!.x,
          corners[1]!.y,
          corners[1]!.z,
          corners[2]!.x,
          corners[2]!.y,
          corners[2]!.z,
          corners[3]!.x,
          corners[3]!.y,
          corners[3]!.z,
          corners[0]!.x,
          corners[0]!.y,
          corners[0]!.z,
        ]);
        const border = buildEdgeLine(
          borderPts,
          isActive ? 0x0b5fff : color,
          isActive ? 1.5 : 1,
        );
        const bmat = border.material as THREE.LineBasicMaterial;
        bmat.depthTest = false;
        bmat.transparent = true;
        bmat.opacity = isActive ? 0.95 : 0.55;
        border.renderOrder = isActive ? 9 : 7;
        scene.add(border);
        layerPlaneObjs.push(border);
      }
    };

    const addDocumentSheet = () => {
      disposeSheet();
      const sheet = liveDoc().sheet ?? DEFAULT_SHEET();
      if (sheet.mode !== "document") return;
      const { width, height } = sheetExtentMm(
        sheet.size,
        sheet.orientation ?? "portrait",
      );
      const geo = new THREE.PlaneGeometry(width, height);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      // Sheet origin is bottom-left in 2D; plane is centered — offset to match.
      mesh.position.set(width / 2, height / 2, -0.02);
      mesh.renderOrder = 1;
      scene.add(mesh);
      sheetMesh = mesh;
      sheetMeshRef.current = mesh;

      // Subtle sheet border
      const borderPts = new Float32Array([
        0, 0, SKETCH_Z * 0.5,
        width, 0, SKETCH_Z * 0.5,
        width, height, SKETCH_Z * 0.5,
        0, height, SKETCH_Z * 0.5,
        0, 0, SKETCH_Z * 0.5,
      ]);
      const border = buildEdgeLine(borderPts, 0x9a968c, 1);
      (border.material as THREE.LineBasicMaterial).depthTest = false;
      (border.material as THREE.LineBasicMaterial).opacity = 0.7;
      border.renderOrder = 8;
      scene.add(border);
      sketchLines.push(border);
    };

    const addSketchOverlays = () => {
      addDocumentSheet();
      addLayerPlanes();
      // Always show the full 2D drawing in 3D; selection is highlighted.
      const d = liveDoc();
      for (const e of visibleEntities(d)) {
        const path = entityToPath(e) ?? entityToProfile(e);
        if (!path || path.length < 2) continue;
        const frame = layerFrame(d, e.layerId);
        const closed = e.type === "polyline" ? e.closed : !!entityToProfile(e);
        const n = closed ? path.length + 1 : path.length;
        const pts = new Float32Array(n * 3);
        for (let i = 0; i < path.length; i++) {
          const w = frameToWorld(frame, path[i]!.x, path[i]!.y, SKETCH_Z);
          pts[i * 3] = w.x;
          pts[i * 3 + 1] = w.y;
          pts[i * 3 + 2] = w.z;
        }
        if (closed && path.length >= 2) {
          const w0 = frameToWorld(frame, path[0]!.x, path[0]!.y, SKETCH_Z);
          pts[(n - 1) * 3] = w0.x;
          pts[(n - 1) * 3 + 1] = w0.y;
          pts[(n - 1) * 3 + 2] = w0.z;
        }
        const selected = selectedIdsRef.current.includes(e.id);
        const line = buildEdgeLine(
          pts,
          selected ? SKETCH_SELECTED : SKETCH_COLOR,
          selected ? 2.5 : 2,
        );
        const mat = line.material as THREE.LineBasicMaterial;
        mat.depthTest = false;
        mat.transparent = true;
        mat.opacity = selected ? 1 : 0.92;
        line.renderOrder = selected ? 12 : 11;
        line.userData.sketchEntityId = e.id;
        line.userData.isProfile = !!entityToProfile(e);
        scene.add(line);
        sketchLines.push(line);

        const assigned = closed ? resolveEntityMaterial(e) : null;
        if (assigned && path.length >= 3) {
          const shape = new THREE.Shape();
          shape.moveTo(path[0]!.x, path[0]!.y);
          for (let i = 1; i < path.length; i++) {
            shape.lineTo(path[i]!.x, path[i]!.y);
          }
          shape.closePath();
          const fillGeo = new THREE.ShapeGeometry(shape);
          const fillMat = new THREE.MeshBasicMaterial({
            color: cssHexToNumber(assigned.color),
            transparent: true,
            opacity: MATERIAL_FILL_ALPHA,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const fill = new THREE.Mesh(fillGeo, fillMat);
          const origin = frameToWorld(frame, 0, 0, SKETCH_Z * 0.5);
          fill.position.set(origin.x, origin.y, origin.z);
          const basis = new THREE.Matrix4().makeBasis(
            new THREE.Vector3(frame.u.x, frame.u.y, frame.u.z),
            new THREE.Vector3(frame.v.x, frame.v.y, frame.v.z),
            new THREE.Vector3(frame.n.x, frame.n.y, frame.n.z),
          );
          fill.quaternion.setFromRotationMatrix(basis);
          fill.renderOrder = selected ? 10 : 9;
          fill.userData.sketchEntityId = e.id;
          scene.add(fill);
          sketchFills.push(fill);
        }
      }
      sketchLinesRef.current = sketchLines;
    };

    const frameFromDrawing = (force = false) => {
      const box = documentDrawingBounds(liveDoc());
      if (!box) return;
      const center = new THREE.Vector3(
        (box.minX + box.maxX) / 2,
        (box.minY + box.maxY) / 2,
        0,
      );
      const radius =
        Math.hypot(box.maxX - box.minX, box.maxY - box.minY) / 2 || 40;
      // Only frame on first view / explicit Focus — never on selection or rebuild.
      if (!force && framedOnceRef.current) return;
      lookAtRef.current.copy(center);
      frameRadiusRef.current = radius;
      frameCamera(camera, center, radius);
      framedOnceRef.current = true;
    };

    const paintEdgeSelection = (indices: number[] | undefined) => {
      const allOn = !indices || indices.length === 0;
      for (const line of edgeLines) {
        const idx = line.userData.edgeIndex as number;
        const on = allOn || indices!.includes(idx);
        const mat = line.material as THREE.LineBasicMaterial;
        mat.color.setHex(on ? EDGE_COLOR_ON : EDGE_COLOR_OFF);
        mat.opacity = on ? 0.95 : 0.55;
      }
    };

    const frameSolids = (force = false, solidSig = "") => {
      const list = solidMeshesRef.current;
      if (list.length === 0) return false;
      if (
        !force &&
        framedOnceRef.current &&
        solidSig &&
        solidSig === lastFramedSolidSigRef.current
      ) {
        return false;
      }
      const box = new THREE.Box3();
      for (const mesh of list) {
        mesh.updateWorldMatrix(true, false);
        box.expandByObject(mesh);
      }
      if (box.isEmpty()) return false;
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const radius = Math.max(size.length() / 2, 20);
      lookAtRef.current.copy(center);
      frameRadiusRef.current = radius;
      frameCamera(camera, center, radius, aspectRef.current);
      framedOnceRef.current = true;
      if (solidSig) lastFramedSolidSigRef.current = solidSig;
      return true;
    };

    const frameFrom = (buffers: MeshBuffers, force = false) => {
      const { center, radius } = meshBounds(buffers);
      if (!force && framedOnceRef.current) return;
      lookAtRef.current.copy(center);
      frameRadiusRef.current = radius;
      frameCamera(camera, center, radius);
      framedOnceRef.current = true;
    };

    const registerMeshes = () => {
      solidMeshesRef.current = [...meshes];
      applyWireframe(meshes, wireframeRef.current);
      applyLineViewNowRef.current();
      const sim = useCadStore.getState().simulation;
      if (sim.open) applySimOverlays(meshes, sim);
      applyInspectionToMeshes(meshes);
      setBodyBoundsRef.current(
        meshes
          .map(boundsFromMesh)
          .filter((b): b is BodyBounds => !!b),
      );
    };

    const applySolid = async (token: number) => {
      if (token !== rebuildToken) return;
      disposeMeshes();

      if (occtBuffers) {
        meshes.push(addMesh(scene, occtBuffers, 0xe8a87c));
        registerMeshes();
        addSketchOverlays();
        setHint(`OCCT B-Rep · ${occtBuffers.indices.length / 3} tris`);
        if (!frameSolids(false, `import:${occtBuffers.indices.length}`)) {
          frameFrom(occtBuffers);
        }
        return;
      }

      if (hasSolidFeatures) {
        setHint("Rebuilding features…");
        useCadStore.getState().markFeaturesPending();
        const currentDoc = liveDoc();
        const {
          solids,
          brepCache,
          edgeCounts,
          statuses,
          pickEdges: edges,
          massProps,
          bodyMassById,
        } = await rebuildFeatureSolids(currentDoc, {
          pickSourceFeatureId: filletPickSourceId,
        });
        if (token !== rebuildToken) return;
        useCadStore.getState().setBrepCache(brepCache);
        useCadStore.getState().setEdgeCounts(edgeCounts);
        useCadStore.getState().setFeatureStatuses(statuses);
        const failedId = Object.keys(statuses).find(
          (id) => statuses[id]?.status === "failed",
        );
        if (failedId) {
          const msg = statuses[failedId]?.message ?? "Rebuild failed";
          useCadStore.getState().setStatusMessage(`Feature failed: ${msg}`);
        }
        useCadStore.getState().setMassProps(massProps);
        useCadStore.getState().setBodyMassById(bodyMassById);
        useCadStore.getState().setPlanViewMeshes(
          solids.map((s) => ({
            featureId: s.featureId,
            label: s.label,
            mesh: s.mesh,
          })),
        );
        useCadStore.getState().setPlanSolidOverlays(
          solids.map((s) => {
            const proj = meshXyPlanProjection(s.mesh);
            return {
              featureId: s.featureId,
              label: s.label,
              edges: proj.edges,
              fillTris: proj.fillTris,
            };
          }),
        );
        addSketchOverlays();
        const bodies = terminalFeatureSolids(currentDoc, solids, statuses);
        const visible = bodies.length > 0 ? bodies : solids;
        if (visible.length === 0) {
          setHint("No active Extrude/Revolve features — sketch shown on sheet");
          frameFromDrawing();
          return;
        }
        let tris = 0;
        let occtN = 0;
        let rustN = 0;
        for (const s of visible) {
          meshes.push(addMesh(scene, s.mesh, SOLID_COLOR, s.featureId));
          tris += s.mesh.indices.length / 3;
          if (s.engine === "rust-3d") rustN += 1;
          else if (s.engine !== "mesh") occtN += 1;
        }
        if (shellFeatureId && shellPickSourceId) {
          const srcSolid = solids.find(
            (s) => s.featureId === shellPickSourceId,
          );
          if (srcSolid) {
            let pickMesh = meshes.find(
              (m) => m.userData.featureId === shellPickSourceId,
            );
            if (!pickMesh) {
              pickMesh = addMesh(
                scene,
                srcSolid.mesh,
                0x93c5fd,
                srcSolid.featureId,
              );
              const mat = pickMesh.material as THREE.MeshPhysicalMaterial;
              mat.transparent = true;
              mat.opacity = 0.001;
              mat.depthWrite = false;
              pickMesh.renderOrder = 18;
              pickMesh.userData.isShellPickOverlay = true;
              meshes.push(pickMesh);
            }
            pickShellId = shellFeatureId;
            pickShellSourceId = shellPickSourceId;
            for (const key of shellOpenFaceKeys) {
              const hl = buildFaceHighlightMesh(
                pickMesh,
                pickMesh.userData.faceGroups as Int32Array | undefined,
                key,
                false,
              );
              if (!hl) continue;
              hl.userData.isShellOpenFace = true;
              hl.userData.featureId = pickMesh.userData.featureId;
              applyInspectionToObject(hl);
              scene.add(hl);
              shellFaceOverlays.push(hl);
            }
          }
        }
        registerMeshes();
        paintSelection(meshes, wireframeRef.current);
        if (edges && edges.length > 0 && filletFeatureId) {
          pickEdges = edges;
          pickFilletId = filletFeatureId;
          for (const e of edges) {
            const line = buildEdgeLine(e.points, EDGE_COLOR_DIM);
            line.userData.edgeIndex = e.index;
            if (filletPickSourceId) {
              line.userData.featureId = filletPickSourceId;
            }
            applyInspectionToObject(line);
            scene.add(line);
            edgeLines.push(line);
          }
          paintEdgeSelection(filletEdgeIndices);
          setHint(
            `${visible.length} feature(s) · ${tris} tris · click edges to ${edgePickLabel} (${edges.length})`,
          );
        } else if (pickShellId) {
          setHint(
            `Shell: click faces to open (${shellOpenFaceKeys.length} open)`,
          );
        } else {
          const failN = Object.values(statuses).filter(
            (s) => s.status === "failed",
          ).length;
          setHint(
            `${visible.length} feature(s) · ${tris} tris${occtN ? ` · ${occtN} OCCT` : ""}${rustN ? ` · ${rustN} Rust 3D` : ""}${failN ? ` · ${failN} failed` : ""}`,
          );
        }
        const solidSig = visible.map((s) => `${s.featureId}:${s.hash}`).join("|");
        if (!frameSolids(false, solidSig)) {
          frameFrom(visible[0]!.mesh);
        }
        return;
      }

      addSketchOverlays();

      const sel = selectedIdsRef.current;
      if (sel.length === 0) {
        setHint(
          "Select a closed sketch in 2D, or click a blue profile here and drag up to extrude",
        );
        frameFromDrawing();
        return;
      }

      let rings: Vec2[][] | undefined;
      if (previewCombine !== "off") {
        setHint(`${previewCombine} preview…`);
        const combined = await combineSelectedProfiles(
          liveDoc(),
          sel,
          previewCombine,
        );
        if (token !== rebuildToken) return;
        if (!combined) {
          setHint(`${previewCombine} preview empty`);
          return;
        }
        rings = combined;
      }

      const buffers = buildSolid(liveDoc(), {
        mode,
        depthMm: depth,
        revolveDeg,
        selectedIds: sel,
        rings,
      });
      if (token !== rebuildToken) return;
      if (!buffers) {
        setHint("Selection has no closed profile");
        frameFromDrawing();
        return;
      }

      const label =
        mode === "revolve"
          ? `revolve ${revolveDeg}°`
          : `extrude ${depth} mm`;
      setHint(
        `${sel.length} sel · ${buffers.indices.length / 3} tris · ${label}${previewCombine !== "off" ? ` · ${previewCombine}` : ""}`,
      );
      meshes.push(
        addMesh(
          scene,
          buffers,
          previewCombine !== "off" ? 0x6bcf8e : 0x7aa2e3,
        ),
      );
      registerMeshes();
      frameFrom(buffers);
    };

    const scheduleRebuild = () => {
      const token = ++rebuildToken;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void applySolid(token);
      }, REBUILD_DEBOUNCE_MS);
    };
    scheduleRebuildRef.current = scheduleRebuild;

    scheduleRebuild();

    let camera: THREE.Camera = pickCamera();
    cameraRef.current = camera;

    let raf = 0;
    const syncCamera = () => {
      camera = pickCamera();
      cameraRef.current = camera;
    };
    const onResize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      const aspect = w / Math.max(1, h);
      aspectRef.current = aspect;
      syncCamera();
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      } else if (camera instanceof THREE.OrthographicCamera) {
        const dir = camera.position.clone().sub(lookAtRef.current);
        if (dir.lengthSq() < 1e-12) {
          dir.set(DEFAULT_VIEW_DIR.x, DEFAULT_VIEW_DIR.y, DEFAULT_VIEW_DIR.z);
        } else {
          dir.normalize();
        }
        frameCamera(
          camera,
          lookAtRef.current,
          frameRadiusRef.current,
          aspect,
          dir,
          camera.up,
        );
      }
      renderer.setSize(w, h, false);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(host);
    onResize();

    let dragging = false;
    let moved = false;
    /** Middle / right / Pan tool — screen-space pan. */
    let panDrag = false;
    /** Shift+LMB: wait for CLICK_DRAG_PX so a click can toggle; drag starts region select. */
    let regionPending = false;
    let regionMode: RegionSelectMode = "rect";
    let downX = 0;
    let downY = 0;
    let lx = 0;
    let ly = 0;
    const onDown = (e: PointerEvent) => {
      dragging = true;
      moved = false;
      downX = e.clientX;
      downY = e.clientY;
      lx = e.clientX;
      ly = e.clientY;
      sketchDrag = null;
      faceOffsetDrag = null;
      cvDrag = null;
      disposeFaceOffsetGhost();
      const tool = useCadStore.getState().activeTool;
      panDrag =
        e.button === 1 ||
        e.button === 2 ||
        (e.button === 0 && !e.altKey && tool === "pan");
      regionPending = false;
      regionDragRef.current = null;
      if (
        !panDrag &&
        e.button === 0 &&
        !e.altKey &&
        gizmos.pointerDown(e, camera, renderer.domElement, meshes)
      ) {
        publishHud();
        host.setPointerCapture(e.pointerId);
        return;
      }
      // Alt+drag on a selected profile = extrude/revolve (Shift = revolve)
      if (!panDrag && e.altKey && !filletFeatureId) {
        const store = useCadStore.getState();
        const hasProfile = store.selectedIds.some((id) => {
          const ent = store.doc.entities[id];
          return ent && entityToProfile(ent);
        });
        if (hasProfile) {
          sketchDrag = {
            startY: e.clientY,
            mode: e.shiftKey ? "revolve" : "extrude",
            previewId: store.selectedIds[0]!,
          };
        }
      }
      const filter = selectionFilterRef.current;
      if (
        !panDrag &&
        !sketchDrag &&
        e.button === 0 &&
        e.shiftKey &&
        tool !== "pan" &&
        !layerCreatePickRef.current &&
        !planePickActiveRef.current &&
        (filter === "body" || filter === "face" || filter === "sketch")
      ) {
        regionPending = true;
        regionMode =
          e.altKey || regionSelectModeRef.current === "lasso"
            ? "lasso"
            : "rect";
      }
      // Face offset: drag with a face already selected → live distance preview
      if (
        !panDrag &&
        !sketchDrag &&
        !regionPending &&
        e.button === 0 &&
        !e.altKey &&
        tool === "faceOffset"
      ) {
        const store = useCadStore.getState();
        if (store.selectedFace) {
          faceOffsetDrag = { startY: e.clientY };
          const source = meshes.find(
            (m) => m.userData.featureId === store.selectedFace!.featureId,
          );
          if (source) {
            const ghost = buildFaceOffsetGhostMesh(
              source,
              source.userData.faceGroups as Int32Array | undefined,
              store.selectedFace.faceKey,
            );
            if (ghost) {
              ghost.userData.featureId = store.selectedFace.featureId;
              applyInspectionToObject(ghost);
              scene.add(ghost);
              faceOffsetGhost = ghost;
            }
          }
        }
      }
      // NURBS CV drag: nearest orange control point in screen space
      if (
        !panDrag &&
        !sketchDrag &&
        !faceOffsetDrag &&
        !regionPending &&
        e.button === 0 &&
        !e.altKey
      ) {
        const store = useCadStore.getState();
        const af =
          store.activeFeatureId != null
            ? store.doc.features?.[store.activeFeatureId]
            : null;
        if (
          af &&
          af.kind === "surface" &&
          af.mode === "nurbs" &&
          af.nurbs
        ) {
          const rect = renderer.domElement.getBoundingClientRect();
          const w = renderer.domElement.clientWidth;
          const h = renderer.domElement.clientHeight;
          let best: { i: number; j: number; dist: number; p: THREE.Vector3 } | null =
            null;
          const poles = af.nurbs.poles;
          for (let i = 0; i < poles.length; i++) {
            const row = poles[i]!;
            for (let j = 0; j < row.length; j++) {
              const pole = row[j]!;
              const p = new THREE.Vector3(pole.x, pole.y, pole.z);
              const ndc = p.clone().project(camera);
              const sx = (ndc.x * 0.5 + 0.5) * w + rect.left;
              const sy = (-ndc.y * 0.5 + 0.5) * h + rect.top;
              const dist = Math.hypot(e.clientX - sx, e.clientY - sy);
              if (dist < 14 && (!best || dist < best.dist)) {
                best = { i, j, dist, p };
              }
            }
          }
          if (best) {
            const camDir = new THREE.Vector3();
            camera.getWorldDirection(camDir);
            cvDrag = {
              i: best.i,
              j: best.j,
              plane: new THREE.Plane().setFromNormalAndCoplanarPoint(
                camDir.negate(),
                best.p,
              ),
            };
          }
        }
      }
      host.setPointerCapture(e.pointerId);
    };
    const onUp = (e: PointerEvent) => {
      const wasClick =
        dragging &&
        !moved &&
        !panDrag &&
        Math.hypot(e.clientX - downX, e.clientY - downY) < CLICK_DRAG_PX;
      dragging = false;
      const wasPan = panDrag;
      panDrag = false;
      const regionSession = regionDragRef.current;
      regionPending = false;
      try {
        host.releasePointerCapture(e.pointerId);
      } catch {
        /* */
      }
      if (gizmos.dragging) {
        const commit = gizmos.pointerUp();
        publishHud();
        if (commit) applyGizmoCommit(commit, setHint);
        else setHint("Gizmo cancelled");
        return;
      }
      if (regionSession) {
        const overlay = regionOverlayRef.current;
        setRegionOverlayRef.current(null);
        regionDragRef.current = null;
        if (!regionSession.cancelled && overlay && moved) {
          const shape = overlayToShape(overlay);
          if (shape) {
            syncCamera();
            try {
              const items = pickItemsInRegion(
                renderer,
                scene,
                camera,
                solidMeshesRef.current,
                sketchLinesRef.current,
                shape,
                selectionFilterRef.current,
                useCadStore.getState().doc,
              );
              if (items.length > 0) {
                useCadStore.getState().addSceneItems(items);
                paintSelection(solidMeshesRef.current, wireframeRef.current);
                const n = useCadStore.getState().sceneSelection.length;
                setHint(n > 1 ? `${n} selected` : "1 selected");
              }
            } catch {
              setHint("Region select failed");
            }
          }
        }
        return;
      }
      if (e.button === 2) {
        if (
          isRightClickWithoutDrag(
            { x: downX, y: downY },
            { x: e.clientX, y: e.clientY },
          )
        ) {
          const rect = renderer.domElement.getBoundingClientRect();
          const ndcPick = new THREE.Vector2(
            ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
            -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
          );
          const raycasterPick = new THREE.Raycaster();
          syncCamera();
          raycasterPick.setFromCamera(ndcPick, camera);
          const solidHitsPick = raycasterPick.intersectObjects(
            solidMeshesRef.current,
            false,
          );
          const solidHitPick = solidHitsPick.find(
            (h) => typeof h.object.userData.featureId === "string",
          );
          if (!solidHitPick) {
            invalidateContextMenuSession(ctxMenuSessionRef.current);
            setCtxMenu(null);
            return;
          }
          const fid = solidHitPick.object.userData.featureId as string;
          const groups = solidHitPick.object.userData.faceGroups as
            | Int32Array
            | undefined;
          const faceRef = faceRefFromHit(
            fid,
            groups,
            solidHitPick.faceIndex ?? undefined,
            faceKeysOf(solidHitPick.object),
          );
          if (!faceRef) {
            invalidateContextMenuSession(ctxMenuSessionRef.current);
            setCtxMenu(null);
            return;
          }
          const hitN = (() => {
            const face = solidHitPick.face;
            if (!face) return undefined;
            const n = face.normal.clone();
            const nm = new THREE.Matrix3().getNormalMatrix(
              solidHitPick.object.matrixWorld,
            );
            n.applyMatrix3(nm).normalize();
            return { x: n.x, y: n.y, z: n.z };
          })();
          const root = host.parentElement ?? host;
          const rootRect = root.getBoundingClientRect();
          const menuToken = beginContextMenuSession(ctxMenuSessionRef.current);
          void (async () => {
            const info = await resolvePickedFaceInfo(
              fid,
              faceRef.faceKey,
              faceRef.faceIndex,
            );
            if (
              !isLiveContextMenuSession(ctxMenuSessionRef.current, menuToken)
            ) {
              return;
            }
            const planar = info?.planar ?? false;
            const kind = faceContextMenuKind({ hasFace: true, planar });
            if (kind === "none") {
              setCtxMenu(null);
              return;
            }
            setCtxMenu({
              x: e.clientX - rootRect.left,
              y: e.clientY - rootRect.top,
              kind,
              face: {
                ...faceRef,
                faceIndex: info?.faceIndex ?? faceRef.faceIndex,
              },
              hitNormal: hitN,
              normal: info?.frame?.n,
            });
          })();
        }
        return;
      }
      if (wasPan) return;
      if (sketchDrag && moved) {
        const dy = sketchDrag.startY - e.clientY;
        const store = useCadStore.getState();
        if (Math.abs(dy) > 8) {
          if (sketchDrag.mode === "extrude") {
            const depthMm = Math.max(1, Math.round(Math.abs(dy) * 0.25));
            store.addExtrudeFromSelection(depthMm, "none");
            setHint(`Extruded ${depthMm} mm (Alt-drag sketch)`);
          } else {
            const ang = Math.max(
              1,
              Math.min(360, Math.round(Math.abs(dy) * 0.5)),
            );
            store.addRevolveFromSelection(ang, "none");
            setHint(`Revolved ${ang}° (Alt+Shift-drag sketch)`);
          }
        }
        sketchDrag = null;
      } else if (faceOffsetDrag && moved) {
        const dy = faceOffsetDrag.startY - e.clientY;
        const store = useCadStore.getState();
        if (Math.abs(dy) > 8 && store.selectedFace) {
          // Up = positive offset along normal; 0.25 mm per px (matches extrude).
          const distanceMm = Math.round(dy * 0.25 * 10) / 10;
          if (Math.abs(distanceMm) >= 0.1) {
            store.addFaceOffsetOnSelected(distanceMm, "offset");
            setHint(`Face offset ${distanceMm} mm (drag)`);
          }
        }
        faceOffsetDrag = null;
        disposeFaceOffsetGhost();
      } else if (cvDrag) {
        if (moved) setHint("CV moved");
        cvDrag = null;
        return;
      } else {
        faceOffsetDrag = null;
        disposeFaceOffsetGhost();
      }
      if (wasClick && !moved) {
        const rect = renderer.domElement.getBoundingClientRect();
        const store = useCadStore.getState();

        if (
          simulationPlacingGateRef.current ||
          simulationPickingPullRef.current ||
          simulationPickingFemFixRef.current ||
          simulationPickingFemLoadRef.current ||
          simulationPickingContactRef.current
        ) {
          const ndcSim = new THREE.Vector2(
            ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
            -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
          );
          const raySim = new THREE.Raycaster();
          syncCamera();
          raySim.setFromCamera(ndcSim, camera);
          const hits = raySim.intersectObjects(solidMeshesRef.current, false);
          const hit = hits.find(
            (h) => typeof h.object.userData.featureId === "string",
          );
          if (!hit) {
            setHint("Click a solid body");
            return;
          }
          const fid = hit.object.userData.featureId as string;
          if (
            simulationPickingFemFixRef.current ||
            simulationPickingFemLoadRef.current ||
            simulationPickingContactRef.current
          ) {
            const groups = hit.object.userData.faceGroups as
              | Int32Array
              | undefined;
            const face = faceRefFromHit(
              fid,
              groups,
              hit.faceIndex ?? undefined,
              faceKeysOf(hit.object),
            );
            if (!face) {
              setHint("Click a CAD face");
              return;
            }
            const simStore = simulationPickStore(store);
            if (simulationPickingContactRef.current) {
              simStore.addContactPickedFace?.(face);
              setHint(`Contact face ${face.faceKey}`);
              return;
            }
            if (simulationPickingFemFixRef.current) {
              simStore.addFemFixedFace?.(face);
              setHint(`Fixed face ${face.faceKey}`);
            } else {
              simStore.addFemLoadFace?.(face);
              setHint(`Load face ${face.faceKey}`);
            }
            return;
          }
          if (simulationPlacingGateRef.current) {
            simulationPickStore(store).addSimulationGate?.({
              bodyId: fid,
              point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
              triangleIndex: hit.faceIndex ?? undefined,
            });
            setHint("Gate placed — Analyze to compute fill");
            return;
          }
          const face = hit.face;
          if (face) {
            const n = face.normal.clone();
            const nm = new THREE.Matrix3().getNormalMatrix(
              hit.object.matrixWorld,
            );
            n.applyMatrix3(nm).normalize();
            simulationPickStore(store).setSimulationPullFromNormal?.({
              x: n.x,
              y: n.y,
              z: n.z,
            });
            setHint(
              `Pull n=(${n.x.toFixed(2)}, ${n.y.toFixed(2)}, ${n.z.toFixed(2)})`,
            );
          }
          return;
        }

        if (planePickActiveRef.current) {
          const ndcPick = new THREE.Vector2(
            ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
            -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
          );
          const raycasterPick = new THREE.Raycaster();
          syncCamera();
          raycasterPick.setFromCamera(ndcPick, camera);
          const solidHitsPick = raycasterPick.intersectObjects(
            solidMeshesRef.current,
            false,
          );
          const solidHitPick = solidHitsPick.find(
            (h) => typeof h.object.userData.featureId === "string",
          );
          const session = planePickSessionRef.current;
          const slotId = reservePlanePickSlot(session);
          if (slotId == null) return;
          const surface = solidHitPick
            ? {
                x: solidHitPick.point.x,
                y: solidHitPick.point.y,
                z: solidHitPick.point.z,
              }
            : null;
          const upsertMarker = (id: number, p: FrameVec3) => {
            let marker = planePickMarkersRef.current.get(id);
            if (!marker) {
              const geo = new THREE.SphereGeometry(1.2, 12, 12);
              const mat = new THREE.MeshBasicMaterial({ color: 0x0b5fff });
              marker = new THREE.Mesh(geo, mat);
              marker.renderOrder = 30;
              scene.add(marker);
              planePickMarkersRef.current.set(id, marker);
            }
            marker.position.set(p.x, p.y, p.z);
          };
          const clearMarkers = () => {
            for (const o of planePickMarkersRef.current.values()) {
              scene.remove(o);
              o.geometry.dispose();
              (o.material as THREE.Material).dispose();
            }
            planePickMarkersRef.current.clear();
          };
          const finishIfComplete = (points: FrameVec3[], complete: boolean) => {
            setPlanePickPoints(points);
            if (!complete) {
              setHint(
                points.length < 3
                  ? `Pick point ${Math.min(points.length + 1, 3)}/3 (Esc cancels)`
                  : "Snapping points…",
              );
              return;
            }
            const result = store.addLayerFromPoints(
              points[0]!,
              points[1]!,
              points[2]!,
            );
            clearMarkers();
            planePickSessionRef.current = createPlanePickSession();
            planePickActiveRef.current = false;
            setPlanePickActive(false);
            setPlanePickPoints([]);
            useCadStore.getState().clearLayerCreatePick();
            if (!result.ok) {
              setHint(result.error);
              return;
            }
            setHint(
              "Custom plane from 3 points — sketch in 2D, then Back to 3D",
            );
          };
          if (surface) {
            upsertMarker(slotId, surface);
            finishIfComplete(setPlanePickSlot(session, slotId, surface), false);
          }
          const projectCandidates = (pts: FrameVec3[]) => {
            const w = renderer.domElement.clientWidth;
            const h = renderer.domElement.clientHeight;
            return pts.map((p) => {
              const ndc = new THREE.Vector3(p.x, p.y, p.z).project(camera);
              return {
                point: p,
                sx: (ndc.x * 0.5 + 0.5) * w + rect.left,
                sy: (-ndc.y * 0.5 + 0.5) * h + rect.top,
              };
            });
          };
          const cached = snapWorldPointsRef.current;
          if (cached) {
            const snapped = nearestPointWithinPx(
              e.clientX,
              e.clientY,
              projectCandidates(cached),
              PLANE_PICK_PX,
            );
            const picked = snapped ?? surface;
            if (picked) upsertMarker(slotId, picked);
            else {
              const marker = planePickMarkersRef.current.get(slotId);
              if (marker) {
                scene.remove(marker);
                marker.geometry.dispose();
                (marker.material as THREE.Material).dispose();
                planePickMarkersRef.current.delete(slotId);
              }
            }
            const resolved = resolvePlanePickSnap(session, slotId, picked);
            if (!picked && resolved.points.length === 0) {
              setHint("Pick a vertex, edge end, or surface (Esc cancels)");
            }
            finishIfComplete(resolved.points, resolved.complete);
            return;
          }
          void (async () => {
            if (!snapCachePromiseRef.current) {
              snapCachePromiseRef.current = (async () => {
                const pts: FrameVec3[] = [];
                for (const mesh of solidMeshesRef.current) {
                  const verts = mesh.userData.vertices as MeshVertex[] | undefined;
                  if (verts) {
                    for (const v of verts) {
                      pts.push({
                        x: v.position[0],
                        y: v.position[1],
                        z: v.position[2],
                      });
                    }
                  }
                  const edges = rustEdgesToPickPolylines(
                    mesh.userData.edgePolylines as MeshEdgePolyline[] | undefined,
                  );
                  for (const edge of edges) {
                    pts.push(...edgeEndpoints(edge.points));
                  }
                }
                for (const s of getLastOcctSolids()) {
                  const edges = await occtEdgePolylines(s.shape);
                  if (!edges) continue;
                  for (const edge of edges) {
                    pts.push(...edgeEndpoints(edge.points));
                  }
                }
                const unique = uniquePoints(pts);
                snapWorldPointsRef.current = unique;
                return unique;
              })();
            }
            const pts = await snapCachePromiseRef.current;
            if (!planePickActiveRef.current) return;
            const snapped = nearestPointWithinPx(
              e.clientX,
              e.clientY,
              projectCandidates(pts),
              PLANE_PICK_PX,
            );
            const picked = snapped ?? surface;
            if (picked) upsertMarker(slotId, picked);
            else {
              const marker = planePickMarkersRef.current.get(slotId);
              if (marker) {
                scene.remove(marker);
                marker.geometry.dispose();
                (marker.material as THREE.Material).dispose();
                planePickMarkersRef.current.delete(slotId);
              }
            }
            const resolved = resolvePlanePickSnap(session, slotId, picked);
            if (!picked && resolved.points.length === 0) {
              setHint("Pick a vertex, edge end, or surface (Esc cancels)");
            }
            finishIfComplete(resolved.points, resolved.complete);
          })();
          return;
        }

        // Fillet edge pick takes priority when a fillet is active.
        if (pickEdges && pickFilletId && pickEdges.length > 0) {
          const idx = pickEdgeIndex(
            pickEdges,
            camera,
            renderer.domElement.clientWidth,
            renderer.domElement.clientHeight,
            e.clientX,
            e.clientY,
            rect,
          );
          if (idx !== null) {
            const count = Math.max(
              store.edgeCounts[filletPickSourceId ?? ""] ?? 0,
              store.edgeCounts[pickFilletId] ?? 0,
              pickEdges.length,
            );
            store.toggleFilletEdge(pickFilletId, idx, count);
            setHint(`Edge ${idx} toggled for ${edgePickLabel}`);
            return;
          }
        }

        // Click a solid body → select its feature / measure distance.
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
          -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
        );
        const raycaster = new THREE.Raycaster();
        syncCamera();
        raycaster.setFromCamera(ndc, camera);
        if (pickShellId && pickShellSourceId) {
          const overlayMeshes = solidMeshesRef.current.filter(
            (m) =>
              m.userData.isShellPickOverlay === true ||
              m.userData.featureId === pickShellSourceId,
          );
          const overlayHits = raycaster.intersectObjects(overlayMeshes, false);
          const overlayHit = overlayHits.find(
            (h) => typeof h.object.userData.featureId === "string",
          );
          if (overlayHit) {
            const groups = overlayHit.object.userData.faceGroups as
              | Int32Array
              | undefined;
            const faceRef = faceRefFromHit(
              pickShellSourceId,
              groups,
              overlayHit.faceIndex ?? undefined,
              faceKeysOf(overlayHit.object),
            );
            if (faceRef) {
              store.toggleShellOpenFace(
                pickShellId,
                faceRef.faceKey,
                faceRef.faceIndex,
              );
              setHint(`Face ${faceRef.faceKey} toggled for shell`);
              return;
            }
          }
        }
        const solidHits = raycaster.intersectObjects(
          solidMeshesRef.current,
          false,
        );
        const solidHit = solidHits.find(
          (h) => typeof h.object.userData.featureId === "string",
        );

        if (store.activeTool === "measure") {
          let point: THREE.Vector3 | null = solidHit
            ? solidHit.point.clone()
            : null;
          if (!point) {
            const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
            const hit = new THREE.Vector3();
            if (raycaster.ray.intersectPlane(plane, hit)) point = hit;
          }
          if (!point) {
            setHint("Measure: click a solid or the XY plane");
            return;
          }
          if (!measureARef.current) {
            measureARef.current = point;
            if (measureLineRef.current) {
              scene.remove(measureLineRef.current);
              measureLineRef.current.geometry.dispose();
              (measureLineRef.current.material as THREE.Material).dispose();
              measureLineRef.current = null;
            }
            setHint(
              `Measure A (${point.x.toFixed(1)}, ${point.y.toFixed(1)}, ${point.z.toFixed(1)}) — click B`,
            );
            return;
          }
          const a = measureARef.current;
          const dist = a.distanceTo(point);
          const geo = new THREE.BufferGeometry().setFromPoints([a, point]);
          const line = new THREE.Line(
            geo,
            new THREE.LineBasicMaterial({ color: 0x0b5fff }),
          );
          if (measureLineRef.current) {
            scene.remove(measureLineRef.current);
            measureLineRef.current.geometry.dispose();
            (measureLineRef.current.material as THREE.Material).dispose();
          }
          measureLineRef.current = line;
          scene.add(line);
          setHint(`Distance ${dist.toFixed(2)} mm`);
          store.setStatusMessage(`Measure: ${dist.toFixed(2)} mm`);
          measureARef.current = null;
          return;
        }

        const filter = selectionFilterRef.current;
        const solidFid = solidHit
          ? (solidHit.object.userData.featureId as string)
          : "";
        const pickAsFace =
          !!solidHit &&
          (filter === "face" ||
            layerCreatePickRef.current === "face" ||
            bodyClickSelectsFace(filter, store.sceneSelection, solidFid));
        if (pickAsFace && filter === "body") {
          store.setSelectionFilter("face");
        }

        // Sketch filter: only profile lines; ignore solids.
        if (filter === "sketch") {
          // fall through to sketch pick below
        } else if (solidHit && pickAsFace) {
          const fid = solidHit.object.userData.featureId as string;
          const groups = solidHit.object.userData.faceGroups as
            | Int32Array
            | undefined;
          const faceRef = faceRefFromHit(
            fid,
            groups,
            solidHit.faceIndex ?? undefined,
            faceKeysOf(solidHit.object),
          );
          if (!faceRef) {
            setHint("Face pick needs face groups — rebuild features");
            return;
          }
          const additive =
            e.shiftKey &&
            !layerCreatePickRef.current &&
            store.activeTool !== "faceOffset";
          store.pickSceneItem(
            {
              kind: "face",
              featureId: fid,
              faceKey: faceRef.faceKey,
              faceIndex: faceRef.faceIndex,
            },
            additive,
          );
          paintSelection(solidMeshesRef.current, wireframeRef.current);
          const shape = getFeatureShape(fid);
          void (async () => {
            const info = await resolvePickedFaceInfo(
              fid,
              faceRef.faceKey,
              faceRef.faceIndex,
            );
            const planar = info?.planar ?? false;
            const kind = info?.kind ?? "unknown";
            const faceIndex = info?.faceIndex ?? faceRef.faceIndex ?? 0;
            const curv = shape
              ? await occtFaceCurvatureSummary(shape, faceIndex)
              : null;
            const continuityHint = curv?.continuityHint;
            const hitN = (() => {
              const face = solidHit.face;
              if (!face) return undefined;
              const n = face.normal.clone();
              const nm = new THREE.Matrix3().getNormalMatrix(
                solidHit.object.matrixWorld,
              );
              n.applyMatrix3(nm).normalize();
              return { x: n.x, y: n.y, z: n.z };
            })();
            const st = useCadStore.getState();
            const stillSelected = st.sceneSelection.some(
              (item) =>
                item.kind === "face" &&
                item.featureId === faceRef.featureId &&
                item.faceKey === faceRef.faceKey,
            );
            if (!stillSelected) return;
            if (
              st.selectedFace &&
              st.selectedFace.featureId === faceRef.featureId &&
              st.selectedFace.faceKey === faceRef.faceKey
            ) {
              store.setSelectedFace(
                {
                  ...faceRef,
                  faceIndex,
                },
                {
                  planar,
                  kind,
                  normal: info?.frame?.n,
                  hitNormal: hitN,
                  continuityHint,
                  radiusMm: info?.radius,
                  frame: info?.frame ?? undefined,
                },
              );
            }
            const nSel = st.sceneSelection.length;
            const n = info?.frame?.n;
            const nTxt = n
              ? ` n=(${n.x.toFixed(2)}, ${n.y.toFixed(2)}, ${n.z.toFixed(2)})`
              : "";
            const gTxt = continuityHint ? ` · ${continuityHint}` : "";
            const faceTool = store.activeTool === "faceOffset";
            setHint(
              nSel > 1
                ? `${nSel} selected`
                : faceTool
                  ? `Face ${faceRef.faceKey} · ${kind}${gTxt} — enter distance (mm)`
                  : planar
                    ? `Face ${faceRef.faceKey} · planar${nTxt}${gTxt}`
                    : `Face ${faceRef.faceKey} · ${kind}${gTxt}`,
            );
            store.setStatusMessage(
              nSel > 1
                ? `${nSel} selected`
                : faceTool
                  ? `Face offset (${kind}${gTxt}): enter distance (mm)${nTxt}`
                  : planar
                    ? `Face planar${nTxt}${gTxt}`
                    : `Face ${kind}${gTxt}`,
            );
            if (layerCreatePickRef.current === "face") {
              if (!planar) {
                setHint("Face is not flat — pick a planar face (Esc cancels)");
                return;
              }
              await createLayerOnFaceRef.current(
                { ...faceRef, faceIndex },
                { planar, hitNormal: hitN, normal: info?.frame?.n },
              );
            }
          })();
          return;
        } else if (solidHit && filter === "edge") {
          const fid = solidHit.object.userData.featureId as string;
          store.setActiveFeatureId(fid);
          store.setSelectedFace(null);
          paintSelection(solidMeshesRef.current, wireframeRef.current);
          const rustEdges = solidHit.object.userData.edgePolylines as
            | MeshEdgePolyline[]
            | undefined;
          const rustVerts = solidHit.object.userData.vertices as
            | MeshVertex[]
            | undefined;
          if (solidHit.point && rustVerts && rustVerts.length > 0) {
            const vIdx = pickVertexIndex(rustVerts, solidHit.point);
            const vRef = vertexRefFromPick(fid, rustVerts, vIdx);
            if (vRef) {
              setHint(`Vertex ${vRef.vertexKey}`);
              store.setStatusMessage(`Vertex · ${vRef.vertexKey}`);
            }
          }
          if (rustEdges && rustEdges.length > 0) {
            const edges = rustEdgesToPickPolylines(rustEdges);
            const idx = pickEdgeIndex(
              edges,
              camera,
              renderer.domElement.clientWidth,
              renderer.domElement.clientHeight,
              e.clientX,
              e.clientY,
              rect,
            );
            const edge = edgeRefFromPick(fid, rustEdges, idx);
            if (!edge) {
              setHint(
                `Solid selected · ${rustEdges.length} edges — click nearer an edge`,
              );
              return;
            }
            store.setSelectedEdge(edge, { additive: e.shiftKey });
            const edgeTool = store.activeTool === "edgeMove";
            setHint(
              edgeTool
                ? `Edge ${edge.edgeKey} · enter dx dy dz (mm)`
                : `Edge ${edge.edgeKey} on ${fid}`,
            );
            store.setStatusMessage(
              edgeTool
                ? `Edge move: enter dx dy dz (mm)`
                : `Edge ${edge.edgeIndex ?? 0} · key ${edge.edgeKey}`,
            );
            return;
          }
          const shape = getFeatureShape(fid);
          void (async () => {
            if (!shape) {
              setHint("Edge pick: no live edges — rebuild features");
              return;
            }
            const edges = await occtEdgePolylines(shape);
            if (!edges || edges.length === 0) {
              setHint("Edge pick: no edges on this solid");
              return;
            }
            const idx = pickEdgeIndex(
              edges,
              camera,
              renderer.domElement.clientWidth,
              renderer.domElement.clientHeight,
              e.clientX,
              e.clientY,
              rect,
            );
            if (idx == null) {
              setHint(`Solid selected · ${edges.length} edges — click nearer an edge`);
              return;
            }
            const edgeKey = (await occtEdgeKey(shape, idx)) ?? String(idx);
            store.setSelectedEdge(
              {
                featureId: fid,
                edgeKey,
                edgeIndex: idx,
              },
              { additive: e.shiftKey },
            );
            const edgeTool = store.activeTool === "edgeMove";
            setHint(
              edgeTool
                ? `Edge ${idx} · enter dx dy dz (mm)`
                : `Edge ${idx} on ${fid}`,
            );
            store.setStatusMessage(
              edgeTool
                ? `Edge move: enter dx dy dz (mm)`
                : `Edge ${idx} · key ${edgeKey}`,
            );
          })();
          return;
        } else if (solidHit && filter === "body") {
          const fid = solidHit.object.userData.featureId as string;
          const additive = e.shiftKey && !layerCreatePickRef.current;
          store.pickSceneItem({ kind: "body", featureId: fid }, additive);
          paintSelection(solidMeshesRef.current, wireframeRef.current);
          const nSel = useCadStore.getState().sceneSelection.length;
          const feat = store.doc.features?.[fid];
          setHint(
            nSel > 1
              ? `${nSel} selected`
              : feat
                ? `Selected ${featureLabel(feat)}`
                : `Selected feature`,
          );
          return;
        }

        if (filter !== "sketch" && filter !== "body") {
          // face/edge with no solid hit — fall through
        }

        // Click sketch profile to select for extrude/revolve drag
        let best: { id: string; dist: number } | null = null;
        for (const line of sketchLines) {
          if (!line.userData.isProfile) continue;
          const id = line.userData.sketchEntityId as string;
          const pos = line.geometry.getAttribute("position");
          if (!pos) continue;
          const arr = pos.array as Float32Array;
          const d = distToPolylinePx(
            arr,
            camera,
            renderer.domElement.clientWidth,
            renderer.domElement.clientHeight,
            e.clientX,
            e.clientY,
            rect,
          );
          if (d < 12 && (!best || d < best.dist)) best = { id, dist: d };
        }
        if (best) {
          const sk = sketchOwningEntity(store.doc, best.id);
          if (filter !== "sketch") {
            // Sketch geometry is not a body/face/edge pick — leave selection.
            return;
          }
          if (sk) {
            const additive = e.shiftKey && !layerCreatePickRef.current;
            store.pickSceneItem(
              { kind: "sketch", featureId: sk.id },
              additive,
            );
            paintSelection(solidMeshesRef.current, wireframeRef.current);
            const nSel = useCadStore.getState().sceneSelection.length;
            setHint(
              nSel > 1
                ? `${nSel} selected`
                : "Sketch selected — Alt-drag up to extrude (Alt+Shift: revolve)",
            );
            return;
          }
          store.setSelected([best.id]);
          store.setSelectedFace(null);
          setHint(
            "Sketch selected — Alt-drag up to extrude (Alt+Shift: revolve)",
          );
          return;
        }

        // Empty click without Shift clears; Shift+empty keeps the set.
        store.pickSceneItem({ kind: "empty" }, e.shiftKey);
        paintSelection(solidMeshesRef.current, wireframeRef.current);
      }
    };
    const clearFaceHover = () => {
      disposeObject3D(faceHoverRef.current, scene);
      faceHoverRef.current = null;
      hoveredFaceKeyRef.current = null;
    };
    const updateFaceHover = (clientX: number, clientY: number) => {
      const filter = selectionFilterRef.current;
      const items = sceneSelectionRef.current;
      const allowFacePick = layerCreatePickRef.current === "face";
      if (
        filter !== "face" &&
        filter !== "body" &&
        !allowFacePick
      ) {
        clearFaceHover();
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      syncCamera();
      raycaster.setFromCamera(ndc, camera);
      const solidHits = raycaster.intersectObjects(
        solidMeshesRef.current,
        false,
      );
      const solidHit = solidHits.find(
        (h) => typeof h.object.userData.featureId === "string",
      );
      if (!solidHit) {
        clearFaceHover();
        return;
      }
      const fid = solidHit.object.userData.featureId as string;
      if (
        !allowFacePick &&
        !shouldHoverFace(filter, items, fid)
      ) {
        clearFaceHover();
        return;
      }
      const groups = solidHit.object.userData.faceGroups as
        | Int32Array
        | undefined;
      const faceRef = faceRefFromHit(
        fid,
        groups,
        solidHit.faceIndex ?? undefined,
        faceKeysOf(solidHit.object),
      );
      if (!faceRef) {
        clearFaceHover();
        return;
      }
      const selected = selectedFaceRef.current;
      if (
        selected &&
        selected.featureId === faceRef.featureId &&
        selected.faceKey === faceRef.faceKey
      ) {
        clearFaceHover();
        return;
      }
      const key = `${faceRef.featureId}:${faceRef.faceKey}`;
      if (hoveredFaceKeyRef.current === key) return;
      clearFaceHover();
      const overlay = buildFaceHighlightMesh(
        solidHit.object as THREE.Mesh,
        groups,
        faceRef.faceKey,
        false,
        "hover",
      );
      if (!overlay) return;
      overlay.userData.featureId = faceRef.featureId;
      applyInspectionToObject(overlay);
      scene.add(overlay);
      faceHoverRef.current = overlay;
      hoveredFaceKeyRef.current = key;
    };
    const onMove = (e: PointerEvent) => {
      if (gizmos.dragging) {
        gizmos.pointerMove(e, camera, renderer.domElement);
        publishHud();
        moved = true;
        return;
      }
      if (!dragging) {
        gizmos.pointerMoveHover(e, camera, renderer.domElement);
        const store = useCadStore.getState();
        if (
          planePickActiveRef.current ||
          store.activeTool === "measure" ||
          regionDragRef.current
        ) {
          if (hoverFeatureIdRef.current) {
            hoverFeatureIdRef.current = null;
            paintHoverRef.current = null;
            setHoverFeatureId(null);
            paintSelection(solidMeshesRef.current, wireframeRef.current);
          }
          clearFaceHover();
          return;
        }
        const rect = renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
          -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
        );
        const raycaster = new THREE.Raycaster();
        syncCamera();
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(solidMeshesRef.current, false);
        const hit = hits.find(
          (h) => typeof h.object.userData.featureId === "string",
        );
        const next = hit
          ? (hit.object.userData.featureId as string)
          : null;
        if (hoverFeatureIdRef.current !== next) {
          hoverFeatureIdRef.current = next;
          paintHoverRef.current = next;
          setHoverFeatureId(next);
          paintSelection(solidMeshesRef.current, wireframeRef.current);
        }
        updateFaceHover(e.clientX, e.clientY);
        return;
      }
      const dx = e.clientX - lx;
      const dy = e.clientY - ly;
      if (
        Math.hypot(e.clientX - downX, e.clientY - downY) >= CLICK_DRAG_PX
      ) {
        moved = true;
      }
      if (regionPending && moved) {
        regionPending = false;
        regionDragRef.current = { mode: regionMode, cancelled: false };
        const rect = renderer.domElement.getBoundingClientRect();
        setRegionOverlayRef.current({
          mode: regionMode,
          points: [
            { x: downX - rect.left, y: downY - rect.top },
            { x: e.clientX - rect.left, y: e.clientY - rect.top },
          ],
        });
      }
      lx = e.clientX;
      ly = e.clientY;
      if (sketchDrag) {
        // Vertical drag drives depth; skip orbit while Alt-extruding
        if (moved) {
          setHint(
            sketchDrag.mode === "extrude"
              ? `Extrude preview ~${Math.max(1, Math.round(Math.abs(sketchDrag.startY - e.clientY) * 0.25))} mm`
              : `Revolve preview ~${Math.max(1, Math.min(360, Math.round(Math.abs(sketchDrag.startY - e.clientY) * 0.5)))}°`,
          );
        }
        return;
      }
      if (faceOffsetDrag) {
        if (moved) {
          const distanceMm =
            Math.round((faceOffsetDrag.startY - e.clientY) * 0.25 * 10) / 10;
          setHint(`Face offset preview ~${distanceMm} mm (release to apply)`);
          useCadStore
            .getState()
            .setStatusMessage(`Face offset preview ~${distanceMm} mm`);
          if (faceOffsetGhost) {
            const n =
              useCadStore.getState().selectedFaceInfo?.normal ?? {
                x: 0,
                y: 0,
                z: 1,
              };
            faceOffsetGhost.position.set(
              n.x * distanceMm,
              n.y * distanceMm,
              n.z * distanceMm,
            );
          }
        }
        return;
      }
      if (regionDragBlocksCamera(regionDragRef.current)) {
        if (regionDragShouldDrawOverlay(regionDragRef.current)) {
          const rect = renderer.domElement.getBoundingClientRect();
          const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
          const prev = regionOverlayRef.current;
          if (regionDragRef.current!.mode === "rect") {
            const origin = prev?.points[0] ?? pt;
            setRegionOverlayRef.current({
              mode: "rect",
              points: [origin, pt],
            });
          } else {
            const pts = prev?.points ? [...prev.points] : [pt];
            const last = pts[pts.length - 1];
            if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 2) {
              pts.push(pt);
            }
            setRegionOverlayRef.current({ mode: "lasso", points: pts });
          }
        }
        return;
      }
      if (cvDrag) {
        if (moved) {
          const rect = renderer.domElement.getBoundingClientRect();
          const w = renderer.domElement.clientWidth;
          const h = renderer.domElement.clientHeight;
          const ndc = new THREE.Vector2(
            ((e.clientX - rect.left) / w) * 2 - 1,
            -(((e.clientY - rect.top) / h) * 2 - 1),
          );
          const raycaster = new THREE.Raycaster();
          raycaster.setFromCamera(ndc, camera);
          const hit = new THREE.Vector3();
          if (raycaster.ray.intersectPlane(cvDrag.plane, hit)) {
            const store = useCadStore.getState();
            const af =
              store.activeFeatureId != null
                ? store.doc.features?.[store.activeFeatureId]
                : null;
            if (
              af &&
              af.kind === "surface" &&
              af.mode === "nurbs" &&
              af.nurbs
            ) {
              const poles = af.nurbs.poles.map((row) =>
                row.map((p) => ({ ...p })),
              );
              const cell = poles[cvDrag.i]?.[cvDrag.j];
              if (cell) {
                cell.x = Math.round(hit.x * 100) / 100;
                cell.y = Math.round(hit.y * 100) / 100;
                cell.z = Math.round(hit.z * 100) / 100;
                store.patchFeature({
                  ...af,
                  nurbs: { ...af.nurbs, poles },
                });
                setHint(
                  `CV[${cvDrag.i},${cvDrag.j}] → ${cell.x}, ${cell.y}, ${cell.z}`,
                );
              }
            }
          }
        }
        return;
      }
      if (!moved && Math.hypot(dx, dy) < 1) return;
      const target = lookAtRef.current;
      if (
        panDrag &&
        (e.buttons & 2) === 2 &&
        Math.hypot(e.clientX - downX, e.clientY - downY) < CONTEXT_MENU_DRAG_PX
      ) {
        return;
      }
      if (panDrag) {
        syncCamera();
        const h = Math.max(1, renderer.domElement.clientHeight);
        let worldPerPx: number;
        if (camera instanceof THREE.OrthographicCamera) {
          worldPerPx = (camera.top - camera.bottom) / h;
        } else if (camera instanceof THREE.PerspectiveCamera) {
          const dist = camera.position.distanceTo(target);
          const vFov = (camera.fov * Math.PI) / 180;
          worldPerPx = (2 * dist * Math.tan(vFov / 2)) / h;
        } else {
          return;
        }
        const right = new THREE.Vector3()
          .setFromMatrixColumn(camera.matrixWorld, 0)
          .normalize();
        const up = new THREE.Vector3()
          .setFromMatrixColumn(camera.matrixWorld, 1)
          .normalize();
        const pan = right
          .multiplyScalar(-dx * worldPerPx)
          .add(up.multiplyScalar(dy * worldPerPx));
        camera.position.add(pan);
        target.add(pan);
        camera.lookAt(target);
        return;
      }
      if (lockRotationRef.current) return;
      const offset = camera.position.clone().sub(target);
      const next = applyZUpOrbit(
        { x: offset.x, y: offset.y, z: offset.z },
        { x: camera.up.x, y: camera.up.y, z: camera.up.z },
        dx * 0.01,
        dy * 0.01,
      );
      camera.up.set(next.up.x, next.up.y, next.up.z);
      camera.position
        .copy(target)
        .add(new THREE.Vector3(next.offset.x, next.offset.y, next.offset.z));
      camera.lookAt(target);
      if (activeViewRef.current != null) {
        activeViewRef.current = null;
        setActiveView(null);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      syncCamera();
      const target = lookAtRef.current;
      if (camera instanceof THREE.OrthographicCamera) {
        const factor = e.deltaY > 0 ? 1.08 : 1 / 1.08;
        frameRadiusRef.current = Math.max(
          5,
          frameRadiusRef.current * factor,
        );
        const dir = camera.position.clone().sub(target);
        if (dir.lengthSq() < 1e-12) {
          dir.set(DEFAULT_VIEW_DIR.x, DEFAULT_VIEW_DIR.y, DEFAULT_VIEW_DIR.z);
        } else {
          dir.normalize();
        }
        frameCamera(
          camera,
          target,
          frameRadiusRef.current,
          aspectRef.current,
          dir,
          camera.up,
        );
        return;
      }
      const offset = camera.position.clone().sub(target);
      offset.multiplyScalar(e.deltaY > 0 ? 1.08 : 1 / 1.08);
      camera.position.copy(target).add(offset);
      camera.lookAt(target);
    };
    const onContextMenu = (e: Event) => e.preventDefault();
    const onLeave = () => {
      if (!dragging) clearFaceHover();
      if (!hoverFeatureIdRef.current) return;
      hoverFeatureIdRef.current = null;
      paintHoverRef.current = null;
      setHoverFeatureId(null);
      paintSelection(solidMeshesRef.current, wireframeRef.current);
    };
    host.addEventListener("pointerdown", onDown);
    host.addEventListener("pointerup", onUp);
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerleave", onLeave);
    host.addEventListener("wheel", onWheel, { passive: false });
    host.addEventListener("contextmenu", onContextMenu);

    const tick = () => {
      syncCamera();
      gizmos.tick(camera, renderer.domElement);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      rebuildToken += 1;
      if (debounceTimer) clearTimeout(debounceTimer);
      cancelAnimationFrame(raf);
      ro.disconnect();
      host.removeEventListener("pointerdown", onDown);
      host.removeEventListener("pointerup", onUp);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      host.removeEventListener("wheel", onWheel);
      host.removeEventListener("contextmenu", onContextMenu);
      disposeObject3D(faceHoverRef.current, scene);
      faceHoverRef.current = null;
      hoveredFaceKeyRef.current = null;
      scheduleRebuildRef.current = null;
      sketchLinesRef.current = [];
      disposeLineObjects(scene, lineViewLinesRef.current);
      disposeFaceOffsetGhost();
      gizmos.dispose();
      gizmoRuntimeRef.current = null;
      disposeObjectTree(sliceIndicatorRef.current, scene);
      sliceIndicatorRef.current = null;
      disposeMeshes();
      cameraRef.current = null;
      perspCamRef.current = null;
      orthoCamRef.current = null;
      rendererRef.current = null;
      gridHelperRef.current = null;
      axesHelperRef.current = null;
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
  }, [
    docRebuildSig,
    depth,
    mode,
    revolveDeg,
    // selectedIds / activeLayerId intentionally omitted — use refs so picking
    // does not remount WebGL or re-center the camera.
    previewCombine,
    hasSolidFeatures,
    occtBuffers,
    filletPickSourceId,
    filletFeatureId,
    filletEdgeIndices,
    edgePickLabel,
    shellPickSourceId,
    shellFeatureId,
    shellOpenFaceKeys,
  ]);

  // Update sketch selection colors in place (no camera move).
  useEffect(() => {
    for (const line of sketchLinesRef.current) {
      if (!line.userData.isProfile && !line.userData.sketchEntityId) continue;
      const id = line.userData.sketchEntityId as string | undefined;
      if (!id) continue;
      const selected = selectedIds.includes(id);
      const mat = line.material as THREE.LineBasicMaterial;
      mat.color.setHex(selected ? SKETCH_SELECTED : SKETCH_COLOR);
      mat.opacity = selected ? 1 : 0.92;
      line.renderOrder = selected ? 12 : 11;
    }
  }, [selectedIds]);

  // Live extrude/revolve preview when there are no solid features yet.
  useEffect(() => {
    if (hasSolidFeatures || occtBuffers) return;
    scheduleRebuildRef.current?.();
  }, [selectedIds, hasSolidFeatures, occtBuffers]);

  // Layer plane preview follows active layer / plane mode without remounting.
  useEffect(() => {
    if (!hasSolidFeatures && !occtBuffers) return;
    scheduleRebuildRef.current?.();
  }, [activeLayerId, planeMode, hasSolidFeatures, occtBuffers]);

  useEffect(() => {
    scheduleRebuildRef.current?.();
  }, [kernel3dBackend]);

  // Keep body highlight / appearance in sync when selection or colors change.
  const appearanceSig = JSON.stringify({
    a: doc.appearance ?? null,
    m: doc.materials ?? null,
  });
  useEffect(() => {
    paintSelection(solidMeshesRef.current, wireframe);
  }, [sceneSelection, appearanceSig, wireframe]);

  // Non-destructive section plane + exploded offsets (visual only).
  useEffect(() => {
    const meshes = solidMeshesRef.current;
    const scene = sceneRef.current;
    const unique = new Map<string, SectionBox>();
    const boxes: SectionBox[] = [];
    for (const mesh of meshes) {
      const box = geometryBox(mesh);
      if (!box) continue;
      boxes.push(box);
      const id = mesh.userData.featureId as string | undefined;
      if (id && !unique.has(id)) unique.set(id, box);
    }
    const sceneBox = unionBoxes(boxes);
    const explodeOn = explodedView.enabled && explodedView.percent > 0;
    const bodies = [...unique.entries()].map(([id, box]) => ({
      id,
      min: box.min,
      max: box.max,
    }));
    explosionOffsetRef.current = explodeOn
      ? explodedOffsets(bodies, explodedView.percent)
      : {};
    sectionClipPlaneRef.current =
      sectionSlice.enabled && sceneBox
        ? clipPlaneFromBox(
            sceneBox,
            sectionSlice.axis,
            sectionSlice.t,
            sectionSlice.flipped,
          )
        : null;

    applyInspectionToMeshes(meshes);
    if (scene) {
      scene.traverse((obj) => {
        if (obj.userData.skipSectionClip) return;
        if (
          typeof obj.userData.featureId === "string" ||
          obj.userData.isFaceHighlight ||
          obj.userData.isFaceHover ||
          obj.userData.isShellOpenFace ||
          typeof obj.userData.edgeIndex === "number"
        ) {
          applyInspectionToObject(obj);
        }
      });
    }

    disposeObjectTree(sliceIndicatorRef.current, scene);
    sliceIndicatorRef.current = null;
    if (scene && sectionSlice.enabled && sceneBox) {
      const indicator = createSliceIndicator(
        sceneBox,
        sectionSlice.axis,
        sectionSlice.t,
        sectionSlice.flipped,
      );
      scene.add(indicator);
      sliceIndicatorRef.current = indicator;
    }
  }, [sectionSlice, explodedView, bodyBounds, docRebuildSig]);

  // Simulation overlays + markers. Restored when leaving Simulation mode.
  useEffect(() => {
    const meshes = solidMeshesRef.current;
    const scene = sceneRef.current;
    const disposeMarkers = () => {
      const g = simMarkerGroupRef.current;
      if (!g) return;
      scene?.remove(g);
      g.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const m = obj.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else if (m instanceof THREE.Material) m.dispose();
        }
      });
      simMarkerGroupRef.current = null;
    };
    if (!simulation.open) {
      getViewport3dHooks()?.clearOverlays?.(meshes);
      if (lineViewRef.current) {
        swapToLineViewMaterials(meshes);
      } else {
        paintSelection(meshes, wireframeRef.current);
      }
      disposeMarkers();
      return;
    }
    applySimOverlays(meshes, simulation);
    applyInspectionToMeshes(meshes);
    disposeMarkers();
    if (!scene) return;
    const group = new THREE.Group();
    group.userData.simulationMarkers = true;
    const r = Math.max(0.6, frameRadiusRef.current / 80);
    const addDot = (p: { x: number; y: number; z: number }, color: number) => {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(r, 12, 12),
        new THREE.MeshBasicMaterial({ color, depthTest: false }),
      );
      mesh.position.set(p.x, p.y, p.z);
      mesh.renderOrder = 40;
      mesh.raycast = () => {};
      group.add(mesh);
    };
    for (const g of simulation.gates) addDot(g.point, 0x0b5fff);
    if (simulation.result?.fill) {
      for (const p of simulation.result.fill.weldPoints) addDot(p, 0xf0c000);
      for (const p of simulation.result.fill.airTrapPoints) addDot(p, 0xe040a0);
    }
    scene.add(group);
    simMarkerGroupRef.current = group;
    return () => {
      if (!simulation.open) {
        getViewport3dHooks()?.clearOverlays?.(solidMeshesRef.current);
        disposeMarkers();
      }
    };
  }, [
    simulation.open,
    simulation.overlay,
    simulation.bodyId,
    simulation.fillProgress,
    simulation.result,
    simulation.gates,
    simulation.minThicknessMm,
    simulation.maxThicknessMm,
    simulation.femResult,
    simulation.deformScale,
    docRebuildSig,
  ]);

  useEffect(() => {
    applyWireframe(solidMeshesRef.current, wireframe);
  }, [wireframe]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.fog =
      fogEnabled && !lineView
        ? new THREE.Fog(0xd8d6d0, 1200, 5000)
        : null;
  }, [fogEnabled, lineView, docRebuildSig]);

  useEffect(() => {
    const loadEdges = async () => {
      const scene = sceneRef.current;
      if (!scene || !lineViewRef.current) return;
      const token = ++lineViewTokenRef.current;
      disposeLineObjects(scene, lineViewLinesRef.current);
      const shapes: Array<{
        id?: string;
        shape: Parameters<typeof occtEdgePolylines>[0];
      }> = [];
      const seen = new Set<string>();
      for (const mesh of solidMeshesRef.current) {
        const id = mesh.userData.featureId as string | undefined;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const shape = getFeatureShape(id);
        if (shape) shapes.push({ id, shape });
      }
      if (shapes.length === 0) {
        for (const s of getLastOcctSolids()) {
          shapes.push({ id: s.featureId, shape: s.shape });
        }
      }
      for (const item of shapes) {
        const polylines = await occtEdgePolylines(item.shape);
        if (token !== lineViewTokenRef.current || !lineViewRef.current) return;
        if (!polylines) continue;
        for (const e of polylines) {
          const line = makeLineViewEdgeObject(e.points);
          if (item.id) line.userData.featureId = item.id;
          applyInspectionToObject(line);
          scene.add(line);
          lineViewLinesRef.current.push(line);
        }
      }
    };
    const apply = () => {
      const scene = sceneRef.current;
      if (!scene) return;
      const on = lineViewRef.current;
      setObjectsVisible(
        [gridHelperRef.current, axesHelperRef.current, sheetMeshRef.current],
        !on,
      );
      setObjectsVisible(layerPlaneObjsRef.current, !on);
      setObjectsVisible(
        sketchLinesRef.current,
        !on || lineViewSketchRef.current,
      );
      const renderer = rendererRef.current;
      if (on) {
        scene.background = new THREE.Color(0xffffff);
        if (renderer) renderer.toneMapping = THREE.NoToneMapping;
        swapToLineViewMaterials(solidMeshesRef.current);
        applyInspectionToMeshes(solidMeshesRef.current);
        void loadEdges();
      } else {
        if (viewportBgRef.current) scene.background = viewportBgRef.current;
        if (renderer) {
          renderer.toneMapping = THREE.ACESFilmicToneMapping;
          renderer.toneMappingExposure = 1.05;
        }
        restoreLineViewMaterials(solidMeshesRef.current);
        const sim = useCadStore.getState().simulation;
        if (sim.open) {
          applySimOverlays(solidMeshesRef.current, sim);
        } else {
          applyWireframe(solidMeshesRef.current, wireframeRef.current);
        }
        applyInspectionToMeshes(solidMeshesRef.current);
        disposeLineObjects(scene, lineViewLinesRef.current);
      }
    };
    applyLineViewNowRef.current = apply;
    apply();
  }, [lineView, lineViewSketch, docRebuildSig]);

  // NURBS CV net overlay when the active feature is a nurbs surface.
  useEffect(() => {
    const scene = sceneRef.current;
    const prev = cvNetGroupRef.current;
    if (prev) {
      scene?.remove(prev);
      prev.traverse((obj) => {
        if (obj instanceof THREE.Points || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      });
      cvNetGroupRef.current = null;
    }
    if (!scene || !activeFeatureId) return;
    const f = doc.features?.[activeFeatureId];
    if (!f || f.kind !== "surface" || f.mode !== "nurbs" || !f.nurbs) return;
    const poles = f.nurbs.poles;
    const nU = poles.length;
    const nV = poles[0]?.length ?? 0;
    if (nU < 2 || nV < 2) return;
    const positions: number[] = [];
    for (const row of poles) {
      for (const p of row) positions.push(p.x, p.y, p.z);
    }
    const group = new THREE.Group();
    group.name = "nurbs-cv-net";
    const ptsGeo = new THREE.BufferGeometry();
    ptsGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    const pts = new THREE.Points(
      ptsGeo,
      new THREE.PointsMaterial({
        color: 0xe8a838,
        size: 6,
        sizeAttenuation: false,
        depthTest: false,
      }),
    );
    group.add(pts);
    const linePos: number[] = [];
    for (let i = 0; i < nU; i++) {
      for (let j = 0; j < nV - 1; j++) {
        const a = poles[i]![j]!;
        const b = poles[i]![j + 1]!;
        linePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    for (let j = 0; j < nV; j++) {
      for (let i = 0; i < nU - 1; i++) {
        const a = poles[i]![j]!;
        const b = poles[i + 1]![j]!;
        linePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(linePos, 3),
    );
    group.add(
      new THREE.LineSegments(
        lineGeo,
        new THREE.LineBasicMaterial({
          color: 0xc4892a,
          depthTest: false,
        }),
      ),
    );
    scene.add(group);
    cvNetGroupRef.current = group;
  }, [activeFeatureId, doc, docRebuildSig]);

  // Face highlight overlay for every selected face.
  useEffect(() => {
    const scene = sceneRef.current;
    disposeObject3D(faceHoverRef.current, scene);
    faceHoverRef.current = null;
    hoveredFaceKeyRef.current = null;
    disposeObject3D(faceHighlightRef.current, scene);
    faceHighlightRef.current = null;
    if (!scene) return;
    const faces = sceneSelection.filter(
      (item): item is Extract<(typeof sceneSelection)[number], { kind: "face" }> =>
        item.kind === "face",
    );
    if (faces.length === 0) return;
    const group = new THREE.Group();
    group.userData.isFaceHighlight = true;
    for (const face of faces) {
      const source = solidMeshesRef.current.find(
        (m) => m.userData.featureId === face.featureId,
      );
      if (!source) continue;
      const groups = source.userData.faceGroups as Int32Array | undefined;
      const planar =
        faces.length === 1 &&
        !!selectedFaceInfo?.planar &&
        selectedFace?.featureId === face.featureId &&
        selectedFace?.faceKey === face.faceKey;
      const overlay = buildFaceHighlightMesh(
        source,
        groups,
        face.faceKey,
        planar,
      );
      if (!overlay) continue;
      overlay.userData.featureId = face.featureId;
      applyInspectionToObject(overlay);
      group.add(overlay);
    }
    if (group.children.length === 0) return;
    scene.add(group);
    faceHighlightRef.current = group;
  }, [sceneSelection, selectedFace, selectedFaceInfo, docRebuildSig]);

  useEffect(() => {
    const gizmos = gizmoRuntimeRef.current;
    const cam = cameraRef.current;
    const host = hostRef.current;
    if (!gizmos || !cam || !host) return;
    const store = useCadStore.getState();
    gizmos.setBlendKind(blendKind);
    const bodyId =
      store.sceneSelection.find((i) => i.kind === "body")?.featureId ??
      (transformMode !== "off" &&
      store.activeFeatureId &&
      store.doc.features?.[store.activeFeatureId] &&
      isSolidFeature(store.doc.features[store.activeFeatureId]!)
        ? store.activeFeatureId
        : null);
    gizmos.sync(
      {
        transformMode,
        blendKind,
        planarFace:
          transformMode === "off" &&
          selectedFace &&
          selectedFaceInfo?.planar
            ? {
                featureId: selectedFace.featureId,
                faceKey: selectedFace.faceKey,
                normal:
                  selectedFaceInfo.hitNormal ?? selectedFaceInfo.normal,
              }
            : null,
        edges:
          transformMode === "off"
            ? selectedEdges.length > 0
              ? selectedEdges
              : selectedEdge
                ? [selectedEdge]
                : []
            : [],
        bodyFeatureId: bodyId,
      },
      solidMeshesRef.current,
      cam,
      host,
    );
    setGizmoHud(gizmos.hudView());
    const mesh = bodyId
      ? solidMeshesRef.current.find((m) => m.userData.featureId === bodyId)
      : selectedEdges[0]
        ? solidMeshesRef.current.find(
            (m) => m.userData.featureId === selectedEdges[0]!.featureId,
          )
        : null;
    const rust = mesh?.userData.edgePolylines as MeshEdgePolyline[] | undefined;
    if (
      mesh &&
      selectedEdges.length > 0 &&
      (!rust || rust.length === 0)
    ) {
      const shape = getFeatureShape(mesh.userData.featureId as string);
      if (!shape) return;
      let cancelled = false;
      void occtEdgePolylines(shape).then((edges) => {
        if (cancelled || !edges || !gizmoRuntimeRef.current) return;
        gizmos.attachOcctEdges(mesh, edges);
        gizmos.sync(
          {
            transformMode,
            blendKind,
            planarFace:
              transformMode === "off" &&
              selectedFace &&
              selectedFaceInfo?.planar
                ? {
                    featureId: selectedFace.featureId,
                    faceKey: selectedFace.faceKey,
                    normal:
                      selectedFaceInfo.hitNormal ?? selectedFaceInfo.normal,
                  }
                : null,
            edges:
              transformMode === "off"
                ? selectedEdges.length > 0
                  ? selectedEdges
                  : selectedEdge
                    ? [selectedEdge]
                    : []
                : [],
            bodyFeatureId: bodyId,
          },
          solidMeshesRef.current,
          cam,
          host,
        );
      });
      return () => {
        cancelled = true;
      };
    }
  }, [
    sceneSelection,
    selectedFace,
    selectedFaceInfo,
    selectedEdge,
    selectedEdges,
    transformMode,
    blendKind,
    docRebuildSig,
  ]);

  const frameAllSolids = (camera: THREE.Camera): boolean => {
    const solids = solidMeshesRef.current;
    if (solids.length === 0) return false;
    const box = new THREE.Box3();
    for (const m of solids) {
      m.updateWorldMatrix(true, false);
      box.expandByObject(m);
    }
    if (box.isEmpty()) return false;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 20);
    lookAtRef.current.copy(center);
    frameRadiusRef.current = radius;
    framedOnceRef.current = true;
    frameCamera(camera, center, radius, aspectRef.current);
    return true;
  };

  // Focus tool: prefer solid mesh AABB; fall back to drawing bounds.
  useEffect(() => {
    if (viewFocusNonce === 0) return;
    const cam = cameraRef.current;
    if (!cam) return;

    if (frameAllSolids(cam)) {
      setHint("Focused solids");
      return;
    }

    const drawBox = documentDrawingBounds(doc);
    if (!drawBox) return;
    const center = new THREE.Vector3(
      (drawBox.minX + drawBox.maxX) / 2,
      (drawBox.minY + drawBox.maxY) / 2,
      0,
    );
    const radius =
      Math.hypot(drawBox.maxX - drawBox.minX, drawBox.maxY - drawBox.minY) /
        2 || 40;
    lookAtRef.current.copy(center);
    frameRadiusRef.current = radius;
    framedOnceRef.current = true;
    frameCamera(cam, center, radius, aspectRef.current);
    setHint("Focused drawing");
  }, [viewFocusNonce, doc]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        const gizmos = gizmoRuntimeRef.current;
        if (gizmos?.cancel()) {
          e.preventDefault();
          setGizmoHud(gizmos.hudView());
          setHint("Gizmo cancelled");
          return;
        }
        if (useCadStore.getState().transformMode !== "off") {
          e.preventDefault();
          useCadStore.getState().setTransformMode("off");
          setHint("Transform off");
          return;
        }
        invalidateContextMenuSession(ctxMenuSessionRef.current);
        if (regionDragRef.current) {
          e.preventDefault();
          regionDragRef.current.cancelled = true;
          setRegionOverlayRef.current(null);
          setHint("Region select cancelled");
          return;
        }
        if (ctxMenuStateRef.current) {
          e.preventDefault();
          setCtxMenu(null);
          return;
        }
        if (layerCreatePickRef.current === "face") {
          e.preventDefault();
          useCadStore.getState().clearLayerCreatePick();
          setHint("New layer cancelled");
          return;
        }
        if (planePickActiveRef.current) {
          e.preventDefault();
          planePickActiveRef.current = false;
          setPlanePickActive(false);
          setPlanePickPoints([]);
          planePickSessionRef.current = createPlanePickSession();
          useCadStore.getState().clearLayerCreatePick();
          const scene = sceneRef.current;
          for (const o of planePickMarkersRef.current.values()) {
            scene?.remove(o);
            o.geometry.dispose();
            (o.material as THREE.Material).dispose();
          }
          planePickMarkersRef.current.clear();
          setHint("3-point plane cancelled");
          return;
        }
        const st = useCadStore.getState();
        if (
          st.sceneSelection.length > 0 ||
          st.activeFeatureId ||
          st.selectedFace
        ) {
          e.preventDefault();
          st.clearSceneSelection();
          paintSelection(solidMeshesRef.current, wireframeRef.current);
          setHint("Selection cleared");
        }
      } else if (k === "w") {
        e.preventDefault();
        setWireframe((v) => {
          const next = !v;
          setHint(next ? "Wireframe on (W)" : "Wireframe off (W)");
          return next;
        });
      } else if (k === "l") {
        e.preventDefault();
        setLineView((v) => {
          const next = !v;
          setHint(
            next
              ? "Line view shows feature edges; curved-wall silhouettes appear in the SVG export."
              : "Line view off (L)",
          );
          return next;
        });
      } else if (k === "g" || k === "r") {
        const store = useCadStore.getState();
        const hasBody =
          store.sceneSelection.some((i) => i.kind === "body") ||
          (store.activeFeatureId != null &&
            store.doc.features?.[store.activeFeatureId] &&
            isSolidFeature(store.doc.features[store.activeFeatureId]!));
        if (hasBody || store.transformMode !== "off") {
          e.preventDefault();
          const next = k === "g" ? "translate" : "rotate";
          const mode = store.transformMode === next ? "off" : next;
          store.setTransformMode(mode);
          setHint(
            mode === "off"
              ? next === "translate"
                ? "Move off"
                : "Rotate off"
              : next === "translate"
                ? "Move (G) — drag an axis"
                : "Rotate (R) — drag a ring",
          );
          return;
        }
        if (k === "r") {
          e.preventDefault();
          const cam = cameraRef.current;
          if (!cam) return;
          setActiveView(null);
          if (frameAllSolids(cam)) {
            setHint("View reset (R)");
            return;
          }
          frameCamera(
            cam,
            lookAtRef.current,
            frameRadiusRef.current,
            aspectRef.current,
          );
          setHint("View reset (R)");
        }
      } else if (k === "f" || k === "c") {
        const st = useCadStore.getState();
        if (st.selectedEdges.length === 0 && !st.selectedEdge) return;
        e.preventDefault();
        setBlendKind(k === "f" ? "fillet" : "chamfer");
        setHint(k === "f" ? "Fillet (F)" : "Chamfer (C)");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const applyViewPreset = (id: ViewPresetId) => {
    let corner = isoCornerRef.current;
    if (id === "iso" && activeViewRef.current === "iso") {
      corner = nextIsoCorner(corner);
      setIsoCorner(corner);
    }
    setActiveView(id);
    setProjMode("orthographic");
    const d = viewDirection(id, corner);
    const u = viewUp(id);
    const dir = new THREE.Vector3(d.x, d.y, d.z);
    const up = new THREE.Vector3(u.x, u.y, u.z);
    const target = lookAtRef.current;
    const radius = frameRadiusRef.current;
    const aspect = aspectRef.current;
    if (orthoCamRef.current) {
      frameCamera(orthoCamRef.current, target, radius, aspect, dir, up);
    }
    if (perspCamRef.current) {
      frameCamera(perspCamRef.current, target, radius, aspect, dir, up);
    }
    cameraRef.current = orthoCamRef.current ?? cameraRef.current;
    const label = VIEW_PRESET_LABEL[id];
    setHint(id === "iso" ? `${label} (${corner + 1}/4)` : label);
  };

  const resetView = () => {
    const cam = cameraRef.current;
    if (!cam) return;
    setActiveView(null);
    if (frameAllSolids(cam)) {
      setHint("View reset (R)");
      return;
    }
    const drawBox = documentDrawingBounds(doc);
    if (drawBox) {
      const center = new THREE.Vector3(
        (drawBox.minX + drawBox.maxX) / 2,
        (drawBox.minY + drawBox.maxY) / 2,
        0,
      );
      const radius =
        Math.hypot(drawBox.maxX - drawBox.minX, drawBox.maxY - drawBox.minY) /
          2 || 40;
      lookAtRef.current.copy(center);
      frameRadiusRef.current = radius;
      frameCamera(cam, center, radius, aspectRef.current);
      setHint("View reset (R)");
      return;
    }
    frameCamera(
      cam,
      lookAtRef.current,
      frameRadiusRef.current,
      aspectRef.current,
    );
    setHint("View reset (R)");
  };

  const fileStem = `${doc.name.replace(/[^\w.-]+/g, "_") || "model"}`;

  const exportStep = async () => {
    setHint("Exporting STEP…");
    if (hasSolidFeatures && !occtBuffers) {
      await rebuildFeatureSolids(doc);
    }
    let step: string | null = null;
    let via = "OCCT";
    if (shouldRouteToRust3d(kernel3dBackend)) {
      step = await exportLastRustStep();
      if (step) via = "Rust 3D";
    }
    if (!step) step = await exportLastStep();
    if (!step) {
      setHint("No OCCT solid to export (rebuild features or import STEP first)");
      return;
    }
    triggerDownload(
      new Blob([step], { type: "application/step" }),
      `${fileStem}.step`,
    );
    setHint(`STEP exported · ${via}`);
  };

  const exportGlb = async () => {
    setHint("Exporting glTF…");
    if (hasSolidFeatures && !occtBuffers) {
      await rebuildFeatureSolids(doc);
    }
    const glb = await exportLastGlb();
    if (!glb) {
      setHint("No OCCT solid to export as glTF");
      return;
    }
    triggerDownload(
      new Blob([new Uint8Array(glb)], { type: "model/gltf-binary" }),
      `${fileStem}.glb`,
    );
    setHint("glTF exported");
  };

  const exportSvg = async () => {
    setExportingSvg(true);
    setHint("Exporting…");
    try {
      if (hasSolidFeatures && !occtBuffers) {
        await rebuildFeatureSolids(doc);
      }
      const cam = cameraRef.current;
      if (!cam) {
        setHint("No camera");
        return;
      }
      cam.updateMatrixWorld(true);
      const toward = cam.position.clone().sub(lookAtRef.current);
      if (toward.lengthSq() < 1e-12) {
        toward.set(DEFAULT_VIEW_DIR.x, DEFAULT_VIEW_DIR.y, DEFAULT_VIEW_DIR.z);
      } else {
        toward.normalize();
      }
      const right = new THREE.Vector3()
        .setFromMatrixColumn(cam.matrixWorld, 0)
        .normalize();
      const edges = await exportLastHlrPolylines({
        viewTowardViewer: { x: toward.x, y: toward.y, z: toward.z },
        xAxis: { x: right.x, y: right.y, z: right.z },
      });
      if (!edges) {
        setHint("No OCCT solid to export as SVG");
        return;
      }
      const svg = formatLineSvg({
        visible: edges.visible,
        hidden: edges.hidden,
        includeHidden: false,
      });
      triggerDownload(
        new Blob([svg], { type: "image/svg+xml" }),
        `${fileStem}-${viewFileStem(activeViewRef.current)}.svg`,
      );
      setHint(
        "SVG exported (orthographic along the live view; no background)",
      );
    } catch (err) {
      setHint(err instanceof Error ? err.message : "SVG export failed");
    } finally {
      setExportingSvg(false);
    }
  };

  const onStepFile = async (file: File | null) => {
    if (!file) return;
    setOcctBusy(true);
    setHint(`Importing STEP ${file.name}…`);
    try {
      const buf = await file.arrayBuffer();
      let engineTag = "OCCT";
      let result = null as Awaited<ReturnType<typeof importStepToMesh>>;
      if (shouldRouteToRust3d(kernel3dBackend)) {
        const stepText = new TextDecoder().decode(buf);
        const rust = await importStepPreferRust(
          createRebuildKernelCtx("rust-3d"),
          stepText,
        );
        if (rust) {
          engineTag = "Rust 3D";
          if (rust.shape) {
            result = { mesh: rust.mesh, shape: rust.shape };
          } else {
            setLastRustModels([
              {
                featureId: "imported",
                name: file.name,
                model: rust.model,
              },
            ]);
            setLastOcctShape(null);
            setOcctBuffers(rust.mesh);
            setHint(
              `STEP imported · ${engineTag} · ${rust.mesh.indices.length / 3} tris`,
            );
            return;
          }
        }
      }
      if (!result) result = await importStepToMesh(buf);
      if (!result) {
        setHint("STEP import failed");
        return;
      }
      setLastOcctShape(result.shape);
      setOcctBuffers(result.mesh);
      setHint(
        `STEP imported · ${engineTag} · ${result.mesh.indices.length / 3} tris`,
      );
    } catch (err) {
      setHint(
        err instanceof Error ? err.message : "STEP import failed",
      );
    } finally {
      setOcctBusy(false);
    }
  };

  const exportStl = async () => {
    if (occtBuffers) {
      const stl = meshToStl(occtBuffers, "occt");
      triggerDownload(
        new Blob([stl], { type: "model/stl" }),
        `${doc.name.replace(/[^\w.-]+/g, "_") || "model"}-occt.stl`,
      );
      return;
    }
    if (hasSolidFeatures) {
      const { solids, statuses } = await rebuildFeatureSolids(doc);
      const bodies = terminalFeatureSolids(doc, solids, statuses);
      if (bodies.length === 0) return;
      const stl =
        bodies.length === 1
          ? meshToStl(bodies[0]!.mesh, bodies[0]!.label)
          : meshesToStl(
              bodies.map((s) => ({ name: s.label, mesh: s.mesh })),
            );
      triggerDownload(
        new Blob([stl], { type: "model/stl" }),
        `${doc.name.replace(/[^\w.-]+/g, "_") || "model"}.stl`,
      );
      return;
    }
    if (selectedIds.length === 0) return;
    let rings: Vec2[][] | undefined;
    if (previewCombine !== "off") {
      const combined = await combineSelectedProfiles(
        doc,
        selectedIds,
        previewCombine,
      );
      if (!combined) return;
      rings = combined;
    }
    const mesh = buildSolid(doc, {
      mode,
      depthMm: depth,
      revolveDeg,
      selectedIds,
      rings,
    });
    if (!mesh) return;
    const stl = meshToStl(mesh);
    triggerDownload(
      new Blob([stl], { type: "model/stl" }),
      `${doc.name.replace(/[^\w.-]+/g, "_") || "model"}.stl`,
    );
  };

  const createLayerOnFace = async (
    face: FaceRef | null = selectedFace,
    info: {
      planar?: boolean;
      hitNormal?: FrameVec3;
      normal?: FrameVec3;
    } | null = selectedFaceInfo,
  ) => {
    if (!face || !info?.planar) {
      setHint("Select a planar face, then Sketch on face");
      return;
    }
    const rustInfo = await resolvePickedFaceInfo(
      face.featureId,
      face.faceKey,
      face.faceIndex,
    );
    const shape = getFeatureShape(face.featureId);
    const occt =
      rustInfo?.frame && rustInfo.planar
        ? rustInfo
        : shape
          ? await occtFaceInfo(shape, {
              faceKey: face.faceKey,
              faceIndex: face.faceIndex,
            })
          : rustInfo;
    if (!occt?.planar || !occt.frame) {
      setHint(
        shape || rustInfo
          ? "Face is not planar — pick another face"
          : "Rebuild features, then Sketch on face",
      );
      return;
    }
    const uv = shape
      ? await occtFaceUvBounds(shape, {
          faceKey: face.faceKey,
          faceIndex: face.faceIndex,
        })
      : null;
    const origin = uv
      ? uvOriginFromBounds(occt.frame, uv)
      : occt.frame.origin;
    const rustMesh = solidMeshesRef.current.find(
      (m) => m.userData.featureId === face.featureId,
    );
    const rustPick = rustEdgesToPickPolylines(
      rustMesh?.userData.edgePolylines as MeshEdgePolyline[] | undefined,
    );
    const edges =
      rustPick.length > 0
        ? rustPick
        : shape
          ? await occtEdgePolylines(shape)
          : null;
    const uHint = edges
      ? longestStraightEdgeDir(edges, occt.frame.origin, occt.frame.n)
      : null;
    const outward = info.hitNormal ?? info.normal ?? occt.frame.n;
    const built = frameFromFace(occt.frame, outward, origin, uHint ?? undefined);
    if (!built.ok) {
      setHint(built.error);
      return;
    }
    addLayerOnFace(built.frame);
    setViewportMode("2d");
    clearLayerCreatePick();
    dismissCtxMenu();
    setHint("Sketch on face — draw in 2D, then Back to 3D to extrude/cut");
  };
  createLayerOnFaceRef.current = createLayerOnFace;
  const sketchOnSelectedFace = () => createLayerOnFace();

  const startThreePointPick = () => {
    planePickActiveRef.current = true;
    setPlanePickActive(true);
    setPlanePickPoints([]);
    planePickSessionRef.current = createPlanePickSession();
    snapWorldPointsRef.current = null;
    snapCachePromiseRef.current = (async () => {
      const pts: FrameVec3[] = [];
      for (const mesh of solidMeshesRef.current) {
        const verts = mesh.userData.vertices as MeshVertex[] | undefined;
        if (verts) {
          for (const v of verts) {
            pts.push({
              x: v.position[0],
              y: v.position[1],
              z: v.position[2],
            });
          }
        }
        const rustPick = rustEdgesToPickPolylines(
          mesh.userData.edgePolylines as MeshEdgePolyline[] | undefined,
        );
        for (const edge of rustPick) {
          pts.push(...edgeEndpoints(edge.points));
        }
      }
      for (const s of getLastOcctSolids()) {
        const edges = await occtEdgePolylines(s.shape);
        if (!edges) continue;
        for (const edge of edges) {
          pts.push(...edgeEndpoints(edge.points));
        }
      }
      const unique = uniquePoints(pts);
      snapWorldPointsRef.current = unique;
      return unique;
    })();
    for (const o of planePickMarkersRef.current.values()) {
      sceneRef.current?.remove(o);
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    planePickMarkersRef.current.clear();
    setHint("Pick point 1/3 (Esc cancels)");
  };
  startThreePointPickRef.current = startThreePointPick;

  useEffect(() => {
    if (layerCreatePick === "points") {
      startThreePointPickRef.current();
    } else if (layerCreatePick === "face") {
      setHint("Pick a planar face for the new layer (Esc cancels)");
    }
  }, [layerCreatePick]);

  useEffect(() => {
    if (!pendingSketchOnFace) return;
    useCadStore.getState().clearPendingSketchOnFace();
    void createLayerOnFaceRef.current();
  }, [pendingSketchOnFace]);

  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = (e: PointerEvent) => {
      const el = ctxMenuRef.current;
      if (el && el.contains(e.target as Node)) return;
      invalidateContextMenuSession(ctxMenuSessionRef.current);
      setCtxMenu(null);
    };
    const t = window.setTimeout(() => {
      window.addEventListener("pointerdown", onDown);
    }, 0);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [ctxMenu]);

  const sketchMenuCaption = ctxMenu
    ? faceContextMenuSketchCaption(ctxMenu.kind)
    : null;

  const projectWorld = useCallback((p: CalloutWorld) => {
    const cam = cameraRef.current;
    const renderer = rendererRef.current;
    if (!cam || !renderer) return null;
    return projectWorldToViewport(
      cam,
      renderer.domElement.clientWidth,
      renderer.domElement.clientHeight,
      p,
    );
  }, []);

  const featureCalloutItems = useMemo(() => {
    const selectedBodyIds = selectedSolidFeatureIds(sceneSelection);
    let ids = selectedBodyIds;
    if (ids.length === 0 && activeFeatureId) {
      const af = doc.features?.[activeFeatureId];
      if (af && isSolidFeature(af)) ids = [activeFeatureId];
    }
    const boundsOf = (id: string): BodyBounds | null =>
      bodyBounds.find((b) => b.featureId === id) ?? null;
    const selectedFeatures = ids
      .map((id) => doc.features?.[id])
      .filter((f): f is NonNullable<typeof f> => !!f);
    const selectedBounds = ids
      .map(boundsOf)
      .filter((b): b is BodyBounds => !!b);
    const selectedMs = measurementsForBodies(
      selectedFeatures,
      selectedBounds,
      true,
    );
    if (
      selectedFaceInfo?.radiusMm &&
      selectedFace &&
      ids.length === 1
    ) {
      const b = selectedBounds[0];
      const at = b
        ? {
            x: (b.min.x + b.max.x) / 2,
            y: (b.min.y + b.max.y) / 2,
            z: b.max.z,
          }
        : { x: 0, y: 0, z: 0 };
      selectedMs.push({
        id: `${selectedFace.featureId}:faceRadius`,
        featureId: selectedFace.featureId,
        fieldId: "faceRadius",
        kind: "length",
        value: selectedFaceInfo.radiusMm,
        label: "Radius",
        editable: false,
        at,
      } satisfies FeatureMeasurement);
    }
    const hoverId =
      hoverFeatureId && !ids.includes(hoverFeatureId)
        ? hoverFeatureId
        : null;
    const hoverFeature = hoverId ? doc.features?.[hoverId] : undefined;
    const hoverBounds = hoverId ? boundsOf(hoverId) : null;
    const hoverMs =
      hoverFeature || hoverBounds
        ? measurementsForBodies(
            hoverFeature ? [hoverFeature] : [],
            hoverBounds ? [hoverBounds] : [],
            false,
          )
        : [];
    const explodeOffsets =
      explodedView.enabled && explodedView.percent > 0
        ? explodedOffsets(
            bodyBounds.map((b) => ({
              id: b.featureId,
              min: b.min,
              max: b.max,
            })),
            explodedView.percent,
          )
        : {};
    const toItem = (
      m: FeatureMeasurement,
      appearance: "hover" | "selected",
    ): CalloutItem => {
      const off = explodeOffsets[m.featureId];
      return {
        id: m.id,
        text: formatFeatureCalloutText(m.value, m.kind, doc.unit, m.label),
        kind: m.kind,
        value: m.value,
        editable: appearance === "selected" && m.editable,
        appearance,
        screen: { x: 0, y: 0 },
        world: off
          ? { x: m.at.x + off.x, y: m.at.y + off.y, z: m.at.z + off.z }
          : m.at,
      };
    };
    return nudgeCalloutScreens([
      ...hoverMs.map((m) => toItem(m, "hover")),
      ...selectedMs.map((m) => toItem(m, "selected")),
    ]);
  }, [
    sceneSelection,
    activeFeatureId,
    hoverFeatureId,
    doc,
    selectedFace,
    selectedFaceInfo,
    bodyBounds,
    explodedView,
  ]);

  const explodedBodyCount = useMemo(
    () => new Set(bodyBounds.map((b) => b.featureId)).size,
    [bodyBounds],
  );
  const sectionOffsetLabel = useMemo(() => {
    const box = unionBoxes(
      bodyBounds.map((b) => ({ min: b.min, max: b.max })),
    );
    if (!box) return "—";
    return formatLengthMm(
      sectionOffset(box, sectionSlice.axis, sectionSlice.t),
      doc.unit,
    );
  }, [bodyBounds, sectionSlice.axis, sectionSlice.t, doc.unit]);

  return (
    <div className="viewport-3d">
      <div className="viewport-3d-stage">
        <div ref={hostRef} className="viewport-3d-canvas" />
        {regionOverlay && (
          <svg className="viewport-3d-region" aria-hidden>
            {regionOverlay.mode === "rect" && regionOverlay.points[0] && (
              <rect
                x={Math.min(
                  regionOverlay.points[0].x,
                  (regionOverlay.points[1] ?? regionOverlay.points[0]).x,
                )}
                y={Math.min(
                  regionOverlay.points[0].y,
                  (regionOverlay.points[1] ?? regionOverlay.points[0]).y,
                )}
                width={Math.max(
                  1,
                  Math.abs(
                    (regionOverlay.points[1] ?? regionOverlay.points[0]).x -
                      regionOverlay.points[0].x,
                  ),
                )}
                height={Math.max(
                  1,
                  Math.abs(
                    (regionOverlay.points[1] ?? regionOverlay.points[0]).y -
                      regionOverlay.points[0].y,
                  ),
                )}
              />
            )}
            {regionOverlay.mode === "lasso" &&
              regionOverlay.points.length > 1 && (
                <polygon
                  points={regionOverlay.points
                    .map((p) => `${p.x},${p.y}`)
                    .join(" ")}
                />
              )}
          </svg>
        )}
        <NumericHud
          visible={!!gizmoHud?.visible}
          kind={gizmoHud?.kind ?? "distance"}
          text={gizmoHud?.text ?? ""}
          unit={gizmoHud?.unit ?? "mm"}
          screen={gizmoHud?.screen ?? { x: 0, y: 0 }}
          blendMode={gizmoHud?.blendMode}
          onTextChange={(text) => {
            const gizmos = gizmoRuntimeRef.current;
            if (!gizmos) return;
            gizmos.setHudText(text);
            setGizmoHud(gizmos.hudView());
          }}
          onCommit={() => {
            const gizmos = gizmoRuntimeRef.current;
            if (!gizmos) return;
            const commit = gizmos.commitTyped();
            setGizmoHud(gizmos.hudView());
            if (commit) applyGizmoCommit(commit, setHint);
          }}
          onCancel={() => {
            const gizmos = gizmoRuntimeRef.current;
            gizmos?.cancel();
            setGizmoHud(gizmos?.hudView() ?? null);
            setHint("Gizmo cancelled");
          }}
          onBlendChange={(kind) => {
            setBlendKind(kind);
            gizmoRuntimeRef.current?.setBlendKind(kind);
            setHint(kind === "fillet" ? "Fillet (F)" : "Chamfer (C)");
          }}
        />
        <MeasurementCallouts
          items={featureCalloutItems}
          unit={doc.unit}
          projectWorld={projectWorld}
          onCommit={(id, parsed) => {
            const featureId = id.slice(0, id.lastIndexOf(":"));
            const fieldId = id.slice(id.lastIndexOf(":") + 1);
            const f = useCadStore.getState().doc.features?.[featureId];
            if (!f) return false;
            const next = applyFeatureMeasurement(f, fieldId, parsed);
            if (!next) return false;
            patchFeature(next);
            return true;
          }}
        />
      </div>
      {ctxMenu && sketchMenuCaption && (
        <div
          ref={ctxMenuRef}
          className="viewport-3d-context-menu"
          role="menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={sketchMenuCaption.disabled}
            onClick={() => {
              const menu = ctxMenu;
              dismissCtxMenu();
              if (menu.kind !== "planar") return;
              void createLayerOnFace(menu.face, {
                planar: true,
                hitNormal: menu.hitNormal,
                normal: menu.normal,
              });
            }}
          >
            {sketchMenuCaption.label}
            {sketchMenuCaption.hint ? (
              <span className="viewport-3d-context-menu-hint">
                {sketchMenuCaption.hint}
              </span>
            ) : null}
          </button>
          <label className="viewport-3d-context-menu-color" role="menuitem">
            Set face color
            <input
              type="color"
              className="swatch-input"
              value={
                faceColorOf(doc, ctxMenu.face.featureId, ctxMenu.face.faceKey) ??
                bodyColorOf(doc, ctxMenu.face.featureId) ??
                DEFAULT_BODY_COLOR
              }
              onChange={(e) => {
                setFaceColor(
                  ctxMenu.face.featureId,
                  ctxMenu.face.faceKey,
                  e.target.value,
                );
              }}
            />
          </label>
          <label className="viewport-3d-context-menu-color" role="menuitem">
            Set body color
            <input
              type="color"
              className="swatch-input"
              value={
                bodyColorOf(doc, ctxMenu.face.featureId) ?? DEFAULT_BODY_COLOR
              }
              onChange={(e) => {
                setBodyColor(ctxMenu.face.featureId, e.target.value);
              }}
            />
          </label>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              resetAppearanceColor(
                ctxMenu.face.featureId,
                ctxMenu.face.faceKey,
              );
              dismissCtxMenu();
            }}
          >
            Reset color
          </button>
        </div>
      )}
      {chromeHost &&
        createPortal(
          <Viewport3DChrome
            hasSolidFeatures={hasSolidFeatures}
            filletFeatureId={filletFeatureId}
            edgePickLabel={edgePickLabel}
            occtBuffers={occtBuffers}
            mode={mode}
            setMode={setMode}
            previewCombine={previewCombine}
            setPreviewCombine={setPreviewCombine}
            depth={depth}
            setDepth={setDepth}
            revolveDeg={revolveDeg}
            setRevolveDeg={setRevolveDeg}
            wireframe={wireframe}
            setWireframe={setWireframe}
            planeMode={planeMode}
            setPlaneMode={setPlaneMode}
            selectionFilter={selectionFilter}
            setSelectionFilter={setSelectionFilter}
            regionSelectMode={regionSelectMode}
            setRegionSelectMode={setRegionSelectMode}
            writeRegionSelectMode={writeRegionSelectMode}
            selectedFacePlanar={!!selectedFaceInfo?.planar}
            sketchOnSelectedFace={sketchOnSelectedFace}
            planePickActive={planePickActive}
            startThreePointPick={startThreePointPick}
            projMode={projMode}
            setProjMode={setProjMode}
            activeView={activeView}
            applyViewPreset={applyViewPreset}
            lockRotation={lockRotation}
            setLockRotation={setLockRotation}
            writeLockRotation={writeLockRotation}
            fogEnabled={fogEnabled}
            setFogEnabled={setFogEnabled}
            writeFogEnabled={writeFogEnabled}
            lineView={lineView}
            setLineView={setLineView}
            lineViewSketch={lineViewSketch}
            setLineViewSketch={setLineViewSketch}
            resetView={resetView}
            setOcctBuffers={setOcctBuffers}
            clearImportedShape={() => setLastOcctShape(null)}
            stepInputRef={stepInputRef}
            occtBusy={occtBusy}
            onStepFile={onStepFile}
            exportStep={exportStep}
            exportStl={exportStl}
            exportGlb={exportGlb}
            exportSvg={exportSvg}
            exportingSvg={exportingSvg}
            selectedIds={selectedIds}
            hint={hint}
            setHint={setHint}
            sectionSlice={sectionSlice}
            patchSectionSlice={patchSectionSlice}
            resetSectionSlice={resetSectionSlice}
            sectionOffsetLabel={sectionOffsetLabel}
            explodedView={explodedView}
            patchExplodedView={patchExplodedView}
            explodedBodyCount={explodedBodyCount}
            transformMode={transformMode}
            setTransformMode={setTransformMode}
          />,
          chromeHost,
        )}
    </div>
  );
}
