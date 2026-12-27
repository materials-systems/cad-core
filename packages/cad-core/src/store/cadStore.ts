import { create, type StoreApi, type UseBoundStore } from "zustand";
import {
  applyDocumentPruneRefs,
  mergeDocLifecycle,
  mergeStoreSlices,
} from "../core/extensions/registry";
import {
  createAngle,
  createCoincident,
  createDistance,
  createEqual,
  createHorizontal,
  createParallel,
  createTangent,
  createVertical,
  estimateConstraintResidual,
  SOLVER_UPGRADE_RESIDUAL_MM,
  solveConstraints,
} from "../domain/constraints";
import {
  addEntity,
  cloneDocument,
  createDefaultDocument,
  removeEntities,
  updateEntity,
} from "../domain/document";
import {
  assignGroup,
  clearGroup,
  expandSelectionToGroups,
  newGroupId,
} from "../domain/groups";
import { brepCachesEqual } from "../domain/brepCache";
import {
  addFeature,
  clearFeatureSuppression,
  createBooleanFeature,
  createExtrudeFeature,
  createChamferFeature,
  createFilletFeature,
  createDraftFeature,
  createHoleFeature,
  createLoftFeature,
  createMirrorFeature,
  createPatternFeature,
  createPipeFeature,
  createRevolveFeature,
  createEdgeMoveFeature,
  createFaceOffsetFeature,
  createImprintFeature,
  createSurfaceFeature,
  createShellFeature,
  createSketchFeature,
  createSweepFeature,
  createThickenFeature,
  createTransformFeature,
  isSolidFeature,
  listFeatures,
  listTerminalSolidIds,
  moveFeature,
  removeFeature,
  rollbackToFeature,
  updateFeature,
} from "../domain/features";
import { newId } from "../domain/ids";
import { layerFrame, layerIsCustom } from "../domain/layers";
import { frameFromThreePoints, roundFrame } from "../domain/planeFrame";
import { beginSketchFromSelectedFace, createSketchLayerFromFace } from "../domain/sketchOnFace";
import { defaultNurbsNet } from "../domain/nurbsNet";
import { migrateDocument } from "../domain/migrate";
import {
  createParameter,
  recomputeParameterExpressions,
  removeParameter,
  upsertParameter,
} from "../domain/parameters";
import { applyLayerVisibilityCommand } from "../domain/layers";
import { patchSheet, type SheetPatch } from "../domain/sheet";
import {
  restoreSelectionFilterAfterLayerCreatePick,
  selectionFilterForLayerCreatePick,
} from "../domain/newLayerChoice";
import { isRegionSketchEntity } from "../domain/regions";
import {
  entityToProfile,
  flatToProfile,
  profileToFlat,
} from "../domain/profiles";
import {
  DEFAULT_SHEET,
  type BrepCacheEntry,
  type CadConstraint,
  type CadDocument,
  type CadEntity,
  type CadFeature,
  type CadLayer,
  type CadParameter,
  type ExtrudeFeature,
  type SketchArray,
  type LineStyle,
  type PointRef,
  type SnapResult,
  type ToolId,
  type Vec2,
  type Viewport2D,
  type ViewportMode,
} from "../domain/types";
import {
  applySceneAppearance,
  resetAppearanceColor as resetDocAppearanceColor,
  setBodyColor as setDocBodyColor,
  setFaceColor as setDocFaceColor,
} from "../domain/appearance";
import {
  entityAcceptsMaterial,
  setBodyMaterial as setDocBodyMaterial,
  setEntityMaterial as setDocEntityMaterial,
  type CadMaterial,
} from "../domain/materials";
import {
  DEFAULT_CORE_SIMULATION,
  type CoreSimulationState,
} from "./simulationStub";
import { mergeSceneSelection } from "../domain/regionSelect";
import {
  applySceneClick,
  appearanceTargetsFromScene,
  primaryFromSceneSelection,
  retainSceneSelectionForFilter,
  type ScenePick,
  type SceneSelectionItem,
} from "../domain/sceneSelection";
import { loadAutosave, saveAutosave } from "../io/autosave";
import { kernel } from "../kernel/adapter";
import type { BooleanOp } from "../kernel/booleanFallback";
import { workerKernel } from "../kernel/workerClient";
import {
  mirrorEntity,
  rotateEntity,
  translateEntity,
} from "../tools/transformEntities";
import { toolDef, type SubToolId } from "../tools/catalog";
import type { FeatureRebuildStatus } from "../viewports/rebuildFeatures";
import { clearFeatureMeshCache } from "../viewports/rebuildFeatures";
import {
  initKernel3dBackendFromStorage,
  setKernel3dBackendValue,
  type Kernel3dBackendId,
} from "../kernel3d/backend";
import type { PlanSolidOverlay } from "../viewports/meshPlanProjection";
import {
  DEFAULT_SECTION_SLICE,
  type SectionSliceState,
} from "../viewports/sectionSlice";
import {
  DEFAULT_EXPLODED_VIEW,
  type ExplodedViewState,
} from "../viewports/explodedView";
import type { TransformGizmoMode } from "../viewports/gizmos/types";

const MAX_HISTORY = 100;

type HistoryBucket = {
  past: CadDocument[];
  future: CadDocument[];
};

/** Core store shape. Host extra store actions are merged via `storeSlice`. */
export interface CadCoreState {
  doc: CadDocument;
  history: HistoryBucket;
  activeTool: ToolId;
  activeLayerId: string;
  selectedIds: string[];
  viewport: Viewport2D;
  mode: ViewportMode;
  gridSnap: boolean;
  /** Endpoint/midpoint/center/… object snaps (distinct from grid). */
  objectSnap: boolean;
  showGrid: boolean;
  ortho: boolean;
  cursorWorld: Vec2 | null;
  snap: SnapResult | null;
  draft: { kind: ToolId; points: Vec2[]; refs?: PointRef[] } | null;
  activeFeatureId: string | null;
  /**
   * 3D selection filter (L0). Persists across tool changes.
   * `body` = whole solid feature; `face` / `edge` / `sketch` narrow the pick.
   */
  selectionFilter: import("../domain/topology").SelectionFilter;
  /**
   * Transient 3D multi-selection (not saved, not hashed).
   * Shift+click toggles; plain click replaces.
   */
  sceneSelection: SceneSelectionItem[];
  /** Last face picked in 3D (face filter); cleared on body/sketch picks. */
  selectedFace: import("../domain/topology").FaceRef | null;
  /** Last face planarity / frame readout for status. */
  selectedFaceInfo: {
    planar: boolean;
    kind: string;
    normal?: { x: number; y: number; z: number };
    /** Mesh/pick normal at the hit (outward); OCCT `normal` may be reversed. */
    hitNormal?: { x: number; y: number; z: number };
    /** OCCT curvature sample hint (L3 continuity badge). */
    continuityHint?: "G0" | "G1" | "G2" | "planar";
    /** Cylinder/sphere radius when OCCT surfaceData provides it. */
    radiusMm?: number;
    /** Planar face frame (origin + u/v/n) when OCCT resolved it. */
    frame?: import("../domain/planeFrame").PlaneFrame;
  } | null;
  /** Last edge picked in 3D (edge filter / edgeMove tool). */
  selectedEdge: import("../domain/topology").EdgeRef | null;
  /** Multi-edge selection for fillet/chamfer gizmos (Shift+click). */
  selectedEdges: import("../domain/topology").EdgeRef[];
  /**
   * Body/instance transform gizmo: off, translate (G), or rotate (R).
   * Runtime only — not persisted.
   */
  transformMode: TransformGizmoMode;
  /** Last OCCT edge counts by feature id (for fillet UI). */
  edgeCounts: Record<string, number>;
  /** Last feature rebuild statuses (Features panel badges). */
  featureStatuses: Record<string, FeatureRebuildStatus>;
  /** Top-down XY projections of rebuilt solids for the 2D canvas. */
  planSolidOverlays: PlanSolidOverlay[];
  /** Solid meshes for multiview sheet projections (2D). */
  planViewMeshes: Array<{
    featureId: string;
    label: string;
    mesh: import("../viewports/meshFromDocument").MeshBuffers;
  }>;
  paletteOpen: boolean;
  helpOpen: boolean;
  cloudOpen: boolean;
  cloudProjectId: string | null;
  statusMessage: string | null;
  ui: {
    leftRailOpen: boolean;
    inspectorOpen: boolean;
  };
  /** Runtime Simulation workspace (not persisted on CadDocument). */
  simulation: CoreSimulationState;
  activeSubTool: SubToolId | null;
  /** Content for the next Text tool placement (set via tool-request popup). */
  pendingTextContent: string;
  /** Accepted cols×rows for rectangular Array before two-point spacing. */
  pendingArray: { cols: number; rows: number } | null;
  /** Revolve axis (sketch line) picked before angle confirm. */
  pendingRevolveAxis: {
    entityId?: string;
    from: Vec2;
    to: Vec2;
  } | null;
  /** When set, next line click in 2D assigns that line as this revolve feature’s axis. */
  pickingRevolveAxisFeatureId: string | null;
  /** Bumped by Focus tool — 2D/3D views fit all drawing content. */
  viewFocusNonce: number;
  /**
   * Non-destructive 3D section plane (visual clip only).
   * Not persisted on CadDocument; not an undo step.
   */
  sectionSlice: SectionSliceState;
  /**
   * Non-destructive exploded-view offsets (visual only).
   * Not persisted on CadDocument; not an undo step.
   */
  explodedView: ExplodedViewState;

  setTool: (tool: ToolId) => void;
  setSubTool: (sub: SubToolId) => void;
  setPendingTextContent: (content: string) => void;
  setPendingArray: (counts: { cols: number; rows: number } | null) => void;
  setPendingRevolveAxis: (
    axis: CadCoreState["pendingRevolveAxis"],
  ) => void;
  setPickingRevolveAxisFeatureId: (id: string | null) => void;
  assignRevolveAxisFromLine: (lineId: string) => boolean;
  /** Fit all drawing elements in the active view(s). */
  focusDrawing: () => void;
  patchSectionSlice: (partial: Partial<SectionSliceState>) => void;
  resetSectionSlice: () => void;
  patchExplodedView: (partial: Partial<ExplodedViewState>) => void;
  setUi: (partial: Partial<CadCoreState["ui"]>) => void;
  toggleLeftRail: () => void;
  toggleInspector: () => void;
  setMode: (mode: ViewportMode) => void;
  /**
   * Enter 2D sketching. If a planar 3D face is selected, auto-create a
   * sketch layer aligned to that face (SolidWorks-style sketch-on-face).
   */
  beginSketch: () => void;
  setCursor: (world: Vec2 | null, snap: SnapResult | null) => void;
  setViewport: (vp: Viewport2D) => void;
  setSelected: (ids: string[]) => void;
  toggleSelected: (id: string, additive: boolean) => void;
  setSelectionFilter: (
    filter: import("../domain/topology").SelectionFilter,
  ) => void;
  pickSceneItem: (pick: ScenePick, additive: boolean) => void;
  /** Union items into the 3D selection (box/lasso). */
  addSceneItems: (items: readonly SceneSelectionItem[]) => void;
  clearSceneSelection: () => void;
  /** Color or reset every selected body/face in one undo step. */
  setSceneAppearance: (color: string | null) => void;
  /** Assign or clear a material on a solid body (one undo step). */
  setBodyMaterial: (featureId: string, material: CadMaterial | null) => void;
  /** Assign or clear a material on a closed 2D outline (one undo step). */
  setEntityMaterial: (entityId: string, material: CadMaterial | null) => void;
  /** Assign the same material to every selected body / closed outline. */
  setSceneMaterial: (material: CadMaterial | null) => void;
  setSelectedFace: (
    face: import("../domain/topology").FaceRef | null,
    info?: CadCoreState["selectedFaceInfo"],
  ) => void;
  setSelectedEdge: (
    edge: import("../domain/topology").EdgeRef | null,
    opts?: { additive?: boolean },
  ) => void;
  setTransformMode: (mode: TransformGizmoMode) => void;
  setDraft: (draft: CadCoreState["draft"]) => void;
  setPaletteOpen: (open: boolean) => void;
  setHelpOpen: (open: boolean) => void;
  setCloudOpen: (open: boolean) => void;
  setCloudProjectId: (id: string | null) => void;
  setStatusMessage: (status: string | null) => void;
  toggleGrid: () => void;
  toggleGridSnap: () => void;
  toggleObjectSnap: () => void;
  toggleOrtho: () => void;

  commit: (next: CadDocument) => void;
  /** Update doc during a drag gesture without pushing history. */
  setDocLive: (next: CadDocument) => void;
  /** Finish a gesture as one undo step from `origin`. */
  commitGesture: (origin: CadDocument, next: CadDocument) => void;
  undo: () => void;
  redo: () => void;
  addCommittedEntity: (entity: CadEntity) => void;
  deleteSelected: () => void;
  transformSelected: (
    mode: "move" | "copy" | "rotate" | "mirror",
    from: Vec2,
    to: Vec2,
  ) => void;
  offsetSelected: (distanceMm: number) => void | Promise<void>;
  booleanSelected: (op: BooleanOp) => Promise<void>;
  applyEntityUpdate: (entity: CadEntity) => void;
  addConstraint: (c: CadConstraint) => void;
  addCoincidentFromRefs: (a: PointRef, b: PointRef) => void;
  addDistanceFromRefs: (a: PointRef, b: PointRef, distanceMm: number) => void;
  addHorizontalOnLine: (entityId: string) => void;
  addVerticalOnLine: (entityId: string) => void;
  addParallelOnLines: (aEntityId: string, bEntityId: string) => void;
  addEqualOnLines: (aEntityId: string, bEntityId: string) => void;
  addAngleOnLines: (
    aEntityId: string,
    bEntityId: string,
    angleDeg: number,
  ) => void;
  addTangentLineCircle: (lineEntityId: string, circleEntityId: string) => void;
  updateConstraint: (c: CadConstraint) => void;
  removeConstraint: (id: string) => void;
  resolveConstraints: () => void;
  setEntityLineStyle: (ids: string[], style: LineStyle) => void;
  setEntityStroke: (
    ids: string[],
    patch: { stroke?: string; strokeWidthMm?: number },
  ) => void;
  setSheet: (patch: SheetPatch) => void;
  addExtrudeFromSelection: (
    depthMm: number,
    combine: ExtrudeFeature["combine"],
    opts?: {
      profileMode?: ExtrudeFeature["profileMode"];
      op?: ExtrudeFeature["op"];
      targetFeatureId?: string;
      array?: SketchArray;
      flip?: boolean;
      throughAll?: boolean;
    },
  ) => void;
  addRevolveFromSelection: (
    angleDeg: number,
    combine?: ExtrudeFeature["combine"],
    axis?: { entityId?: string; from: Vec2; to: Vec2 },
  ) => void;
  addFilletOnActive: (radiusMm: number, edgeIndices?: number[]) => void;
  addChamferOnActive: (distanceMm: number, edgeIndices?: number[]) => void;
  addBlendOnSelectedEdges: (
    kind: "fillet" | "chamfer",
    valueMm: number,
    edgeIndices?: number[],
  ) => void;
  addTransformOnSelected: (opts: {
    translationMm: { x: number; y: number; z: number };
    rotationDeg?: { x: number; y: number; z: number };
    pivotMm?: { x: number; y: number; z: number };
  }) => void;
  addPatternOnActive: (
    countX: number,
    countY: number,
    spacingXMm: number,
    spacingYMm: number,
  ) => void;
  addLoftFromSketches: (sketchIds: string[], ruled?: boolean) => void;
  addSweepFromSelection: (
    profileSketchId: string,
    pathEntityIds: string[],
  ) => void;
  addPipeFromSelection: (pathEntityIds: string[], radiusMm: number) => void;
  addMirrorOnActive: (plane?: import("../domain/types").SketchPlaneId) => void;
  addShellOnActive: (thicknessMm: number) => void;
  addThickenOnActive: (distanceMm: number) => void;
  addDraftOnActive: (
    angleDeg: number,
    direction?: import("../domain/types").SketchPlaneId,
  ) => void;
  addHoleOnActive: (
    diameterMm: number,
    depthMm: number,
    centerU?: number,
    centerV?: number,
  ) => void;
  /** Commit face offset/move on selectedFace (planar or freeform). */
  addFaceOffsetOnSelected: (
    distanceMm: number,
    op?: "offset" | "move",
  ) => void;
  /** Commit edge move on selectedEdge by delta mm. */
  addEdgeMoveOnSelected: (delta: {
    x: number;
    y: number;
    z: number;
  }) => void;
  /** Imprint selectedFace with sketchId, pad/pocket by distanceMm. */
  addImprintOnSelected: (sketchId: string, distanceMm: number) => void;
  addSurfaceFromSketches: (
    mode: "ruled" | "loft" | "extrude" | "nurbs" | "fill",
    sketchIds: string[],
    opts?: {
      depthMm?: number;
      thicknessMm?: number;
      fillDegree?: number;
      fillContinuity?: "G0" | "G1" | "G2";
    },
  ) => void;
  /** Append selectedFace to an active fill feature's supportFaces. */
  addFillSupportFromSelection: (featureId?: string) => void;
  fuseAllBodies: () => void;
  massProps: {
    featureId: string;
    volumeMm3: number;
    areaMm2: number;
    bodies?: number;
  } | null;
  setMassProps: (
    props: {
      featureId: string;
      volumeMm3: number;
      areaMm2: number;
      bodies?: number;
    } | null,
  ) => void;
  /** Per-terminal-body mass from the last rebuild (Inspector). */
  bodyMassById: Record<string, { volumeMm3: number; areaMm2: number }>;
  setBodyMassById: (
    bodyMassById: Record<string, { volumeMm3: number; areaMm2: number }>,
  ) => void;
  /** Viewport3D consumes this to run Sketch on this face from the Inspector. */
  pendingSketchOnFace: boolean;
  requestSketchOnSelectedFace: () => void;
  clearPendingSketchOnFace: () => void;
  /** Toggle one edge index on an active fillet/chamfer (viewport pick / chips). */
  toggleFilletEdge: (
    filletId: string,
    edgeIndex: number,
    edgeCount: number,
  ) => void;
  /** Toggle an open face on an active shell (viewport pick / chips). */
  toggleShellOpenFace: (
    shellId: string,
    faceKey: string,
    faceIndex?: number,
  ) => void;
  addBooleanOnSolids: (op: "fuse" | "cut" | "common") => void;
  upsertParameter: (param: CadParameter) => void;
  addParameter: (name?: string, value?: number) => string;
  removeParameter: (id: string) => void;
  patchFeature: (feature: CadFeature) => void;
  /** Optional shaded body color (`#rrggbb`); null clears. */
  setBodyColor: (featureId: string, color: string | null) => void;
  /** Optional shaded face color; `faceKey` is the OCCT FaceRef hash. */
  setFaceColor: (
    featureId: string,
    faceKey: string,
    color: string | null,
  ) => void;
  /** Reset face color if set, otherwise the body color. */
  resetAppearanceColor: (featureId: string, faceKey?: string) => void;
  /** Rebind faceOffset/imprint/edgeMove refs from the current 3D selection. */
  rebindTopologyFromSelection: (featureId?: string) => void;
  deleteFeature: (id: string) => void;
  reorderFeature: (id: string, delta: -1 | 1) => void;
  /** Suppress all features after id; unsuppress through id. */
  rollbackToFeatureId: (id: string) => void;
  clearAllFeatureSuppression: () => void;
  setActiveFeatureId: (id: string | null) => void;
  /** Soft-update BREP cache (no history entry). */
  setBrepCache: (brepCache: Record<string, BrepCacheEntry>) => void;
  setEdgeCounts: (edgeCounts: Record<string, number>) => void;
  setFeatureStatuses: (
    statuses: CadCoreState["featureStatuses"],
  ) => void;
  setPlanSolidOverlays: (overlays: PlanSolidOverlay[]) => void;
  setPlanViewMeshes: (
    meshes: Array<{
      featureId: string;
      label: string;
      mesh: import("../viewports/meshFromDocument").MeshBuffers;
    }>,
  ) => void;
  markFeaturesPending: () => void;
  /**
   * Opt-in 3D kernel backend. Default `'occt'`. `'rust-3d'` is experimental
   * and falls back to OCCT per feature. Not persisted on the document.
   */
  kernel3dBackend: Kernel3dBackendId;
  setKernel3dBackend: (id: Kernel3dBackendId) => void;
  /**
   * New principal-plane layer (Top by default). Optional plane/offset are
   * for the new-layer dialog; host actions and callers that omit opts stay Top/0.
   */
  addLayer: (opts?: {
    plane?: import("../domain/types").SketchPlaneId;
    offsetMm?: number;
  }) => void;
  /** Enter 3D pick mode after the new-layer dialog (face or 3 points). */
  layerCreatePick: null | "face" | "points";
  /** Filter from before Pick a face, restored by `clearLayerCreatePick`. */
  layerCreatePickPrevFilter: import("../domain/topology").SelectionFilter | null;
  requestLayerCreatePick: (kind: "face" | "points") => void;
  clearLayerCreatePick: () => void;
  /** New custom-plane layer from a planar face frame; switches to 2D. */
  addLayerOnFace: (
    frame: import("../domain/planeFrame").PlaneFrame,
    name?: string,
  ) => boolean;
  /** New custom-plane layer through three world points; switches to 2D. */
  addLayerFromPoints: (
    p1: { x: number; y: number; z: number },
    p2: { x: number; y: number; z: number },
    p3: { x: number; y: number; z: number },
  ) => { ok: true } | { ok: false; error: string };
  setActiveLayer: (id: string) => void;
  updateLayer: (id: string, patch: Partial<CadLayer>) => void;
  applyLayerVisibility: (
    id: string,
    command: import("../domain/layers").LayerVisibilityCommand,
  ) => void;
  renameDoc: (name: string) => void;
  replaceDoc: (doc: CadDocument) => void;
  newDocument: () => void;

  groupSelected: () => void;
  ungroupSelected: () => void;
  /** Rectangular array: column = to−from; row = rowTo−from or 90° CCW. */
  arraySelected: (
    cols: number,
    rows: number,
    from: Vec2,
    to: Vec2,
    rowTo?: Vec2,
  ) => void;
}

/**
 * Public store type. Hosts may declaration-merge extra store
 * actions onto this interface when they register a `storeSlice`.
 */
export interface CadState extends CadCoreState {}

function persist(doc: CadDocument) {
  saveAutosave(doc);
}

function nextNamedIndex(layers: CadLayer[], prefix: string): number {
  const re = new RegExp(`^${prefix} (\\d+)$`);
  let max = 0;
  for (const l of layers) {
    const m = re.exec(l.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

export const useCadStore = create<CadCoreState>((set, get) => {
  const saved = loadAutosave();
  const doc = migrateDocument(saved ?? createDefaultDocument());
  const activeLayerId = doc.layers[0]?.id ?? "";

  const state: CadCoreState = {
    doc,
    history: { past: [], future: [] },
    activeTool: "select",
    activeLayerId,
    selectedIds: [],
    selectionFilter: "body",
    sceneSelection: [],
    selectedFace: null,
    selectedFaceInfo: null,
    selectedEdge: null,
    selectedEdges: [],
    transformMode: "off",
    // Overwritten by CadCanvas fitSheetInViewport when sheet.mode === "document".
    viewport: { center: { x: 105, y: 148.5 }, scale: 2.5 },
    mode: "2d",
    gridSnap: true,
    objectSnap: true,
    showGrid: true,
    ortho: false,
    cursorWorld: null,
    snap: null,
    draft: null,
    activeFeatureId: null,
    layerCreatePick: null,
    layerCreatePickPrevFilter: null,
    edgeCounts: {},
    featureStatuses: {},
    kernel3dBackend: initKernel3dBackendFromStorage(),
    planSolidOverlays: [],
    planViewMeshes: [],
    massProps: null,
    bodyMassById: {},
    pendingSketchOnFace: false,
    paletteOpen: false,
    helpOpen: false,
    cloudOpen: false,
    cloudProjectId: null,
    statusMessage: null,
    ui: {
      leftRailOpen: true,
      inspectorOpen: true,
    },
    /** Overwritten by a host `storeSlice` when slices register first. */
    simulation: { ...DEFAULT_CORE_SIMULATION },
    activeSubTool: toolDef("select")?.defaultSubtool ?? null,
    pendingTextContent: "",
    pendingArray: null,
    pendingRevolveAxis: null,
    pickingRevolveAxisFeatureId: null,
    viewFocusNonce: 0,
    sectionSlice: { ...DEFAULT_SECTION_SLICE },
    explodedView: { ...DEFAULT_EXPLODED_VIEW },

    setTool: (tool) => {
      if (get().mode === "3d" && (tool === "move" || tool === "rotate")) {
        set({
          transformMode: tool === "move" ? "translate" : "rotate",
          activeTool: "select",
          draft: null,
          statusMessage:
            tool === "move"
              ? "Move: drag an axis (G). Shift = fine snap. Esc cancels."
              : "Rotate: drag a ring (R). Shift = fine snap. Esc cancels.",
        });
        return;
      }
      if (tool !== "move" && tool !== "rotate" && get().transformMode !== "off") {
        set({ transformMode: "off" });
      }
      if (
        tool === "union" ||
        tool === "difference" ||
        tool === "intersect" ||
        tool === "xor"
      ) {
        void get().booleanSelected(tool);
        return;
      }
      if (tool === "group") {
        get().groupSelected();
        return;
      }
      if (tool === "ungroup") {
        get().ungroupSelected();
        return;
      }
      if (tool === "focus") {
        get().focusDrawing();
        return;
      }
      if (tool === "sectionSlice") {
        const enabled = !get().sectionSlice.enabled;
        get().patchSectionSlice({ enabled });
        set({
          mode: "3d",
          statusMessage: enabled
            ? "Section slice on — clip plane is visual only"
            : "Section slice off",
        });
        return;
      }
      if (tool === "explodedView") {
        const cur = get().explodedView;
        const enabled = !cur.enabled;
        get().patchExplodedView({
          enabled,
          percent: enabled && cur.percent === 0 ? 50 : cur.percent,
        });
        set({
          mode: "3d",
          statusMessage: enabled
            ? "Exploded view on — visual offset only"
            : "Exploded view off",
        });
        return;
      }
      if (tool === "measure") {
        set({
          activeTool: "measure",
          draft: null,
          mode: "3d",
          statusMessage: "Measure: click point A, then point B in 3D",
        });
        return;
      }
      if (tool === "fuseAll") {
        get().fuseAllBodies();
        return;
      }
      if (tool === "cut" || tool === "fuse" || tool === "common") {
        get().addBooleanOnSolids(tool);
        return;
      }
      const solidTool =
        tool === "extrude" ||
        tool === "revolve" ||
        tool === "fillet" ||
        tool === "chamfer" ||
        tool === "pattern" ||
        tool === "loft" ||
        tool === "sweep" ||
        tool === "pipe" ||
        tool === "featureMirror" ||
        tool === "shell" ||
        tool === "thicken" ||
        tool === "draft" ||
        tool === "hole" ||
        tool === "faceOffset" ||
        tool === "edgeMove" ||
        tool === "imprint" ||
        tool === "surface";
      set({
        activeTool: tool,
        draft: null,
        activeSubTool: toolDef(tool)?.defaultSubtool ?? null,
        pendingArray: tool === "array" ? get().pendingArray : null,
        pendingRevolveAxis:
          tool === "revolve" ? get().pendingRevolveAxis : null,
        pickingRevolveAxisFeatureId: null,
        ...(solidTool && tool !== "revolve" ? { mode: "3d" as const } : {}),
        // Revolve stays in 2D until axis + angle are set, then switches to 3D.
        ...(tool === "revolve" ? { mode: "2d" as const } : {}),
        ...(tool === "faceOffset"
          ? {
              selectionFilter: "face" as const,
              statusMessage:
                "Face offset: pick a face, then drag or type distance (mm)",
            }
          : {}),
        ...(tool === "shell"
          ? {
              selectionFilter: "face" as const,
              statusMessage:
                "Shell: enter wall thickness (mm). Then click faces to open.",
            }
          : {}),
        ...(tool === "edgeMove"
          ? {
              selectionFilter: "edge" as const,
              statusMessage: "Edge move: pick an edge, then enter dx dy dz (mm)",
            }
          : {}),
        ...(tool === "imprint"
          ? {
              selectionFilter: "face" as const,
              statusMessage:
                "Imprint: pick planar face, select sketch, enter distance (mm)",
            }
          : {}),
        ...(tool === "surface"
          ? {
              statusMessage:
                "Surface: ruled/loft/extrude/fill from sketches, or nurbs for CV net",
            }
          : {}),
      });
    },
    setSubTool: (activeSubTool) => set({ activeSubTool }),
    setPendingTextContent: (pendingTextContent) => set({ pendingTextContent }),
    setPendingArray: (pendingArray) => set({ pendingArray }),
    setPendingRevolveAxis: (pendingRevolveAxis) => set({ pendingRevolveAxis }),
    setPickingRevolveAxisFeatureId: (pickingRevolveAxisFeatureId) =>
      set({ pickingRevolveAxisFeatureId }),
    assignRevolveAxisFromLine: (lineId) => {
      const { doc, pickingRevolveAxisFeatureId, activeTool, commit } = get();
      const line = doc.entities[lineId];
      if (!line || line.type !== "line") return false;
      const axis = {
        entityId: line.id,
        from: { ...line.start },
        to: { ...line.end },
      };
      if (pickingRevolveAxisFeatureId) {
        const feature = doc.features?.[pickingRevolveAxisFeatureId];
        if (!feature || feature.kind !== "revolve") return false;
        commit(
          updateFeature(doc, {
            ...feature,
            axisEntityId: axis.entityId,
            axisFrom: axis.from,
            axisTo: axis.to,
            axis: undefined,
          }),
        );
        set({
          pickingRevolveAxisFeatureId: null,
          statusMessage: "Revolve axis set from sketch line",
        });
        return true;
      }
      if (activeTool === "revolve") {
        set({
          pendingRevolveAxis: axis,
          statusMessage: "Revolve axis set — enter angle",
        });
        return true;
      }
      return false;
    },
    focusDrawing: () =>
      set((s) => ({ viewFocusNonce: s.viewFocusNonce + 1 })),
    patchSectionSlice: (partial) =>
      set((s) => ({ sectionSlice: { ...s.sectionSlice, ...partial } })),
    resetSectionSlice: () => set({ sectionSlice: { ...DEFAULT_SECTION_SLICE } }),
    patchExplodedView: (partial) =>
      set((s) => ({ explodedView: { ...s.explodedView, ...partial } })),
    setUi: (partial) => set((s) => ({ ui: { ...s.ui, ...partial } })),
    toggleLeftRail: () =>
      set((s) => ({ ui: { ...s.ui, leftRailOpen: !s.ui.leftRailOpen } })),
    toggleInspector: () =>
      set((s) => ({ ui: { ...s.ui, inspectorOpen: !s.ui.inspectorOpen } })),
    setMode: (mode) => set({ mode }),
    beginSketch: () => {
      const { doc, selectedFace, selectedFaceInfo, commit, mode } = get();
      if (mode === "2d") {
        set({ mode: "2d" });
        return;
      }
      const result = beginSketchFromSelectedFace(
        doc,
        selectedFace,
        selectedFaceInfo,
      );
      if (result.action === "createLayer") {
        commit(result.doc);
        set({
          activeLayerId: result.layer.id,
          mode: "2d",
          pendingSketchOnFace: false,
          statusMessage: "Sketch on face",
        });
        return;
      }
      if (result.action === "pendingOcct") {
        set({ pendingSketchOnFace: true });
        return;
      }
      set({ mode: "2d" });
    },
    setCursor: (cursorWorld, snap) => set({ cursorWorld, snap }),
    setViewport: (viewport) => set({ viewport }),
    setSelectionFilter: (selectionFilter) => {
      const items = retainSceneSelectionForFilter(
        get().sceneSelection,
        selectionFilter,
      );
      const primary = primaryFromSceneSelection(items);
      set({
        selectionFilter,
        sceneSelection: items,
        activeFeatureId: primary.activeFeatureId,
        selectedFace: primary.selectedFace,
        selectedFaceInfo: primary.selectedFace ? get().selectedFaceInfo : null,
        selectedEdge: null,
        selectedEdges: [],
      });
    },
    pickSceneItem: (pick, additive) => {
      const { sceneSelection, selectionFilter, doc, selectedIds, selectedFace } =
        get();
      const next = applySceneClick(sceneSelection, pick, {
        additive,
        filter: selectionFilter,
      });
      const primary = primaryFromSceneSelection(next);
      const sketchIds = next
        .filter((i) => i.kind === "sketch")
        .flatMap((i) => {
          const f = doc.features?.[i.featureId];
          return f?.kind === "sketch" ? f.profileEntityIds : [];
        });
      const nextIds =
        sketchIds.length > 0
          ? [...new Set(sketchIds)]
          : !additive && pick.kind !== "empty"
            ? []
            : selectedIds;
      const sameFace =
        primary.selectedFace &&
        selectedFace &&
        primary.selectedFace.featureId === selectedFace.featureId &&
        primary.selectedFace.faceKey === selectedFace.faceKey;
      set({
        sceneSelection: next,
        activeFeatureId: primary.activeFeatureId,
        selectedFace: primary.selectedFace,
        selectedFaceInfo: sameFace ? get().selectedFaceInfo : null,
        selectedEdge: null,
        selectedEdges: [],
        selectedIds: nextIds,
      });
    },
    addSceneItems: (items) => {
      const { sceneSelection, selectionFilter, doc, selectedIds, selectedFace } =
        get();
      const next = mergeSceneSelection(sceneSelection, items, selectionFilter);
      const primary = primaryFromSceneSelection(next);
      const sketchIds = next
        .filter((i) => i.kind === "sketch")
        .flatMap((i) => {
          const f = doc.features?.[i.featureId];
          return f?.kind === "sketch" ? f.profileEntityIds : [];
        });
      const sameFace =
        primary.selectedFace &&
        selectedFace &&
        primary.selectedFace.featureId === selectedFace.featureId &&
        primary.selectedFace.faceKey === selectedFace.faceKey;
      set({
        sceneSelection: next,
        activeFeatureId: primary.activeFeatureId,
        selectedFace: primary.selectedFace,
        selectedFaceInfo: sameFace ? get().selectedFaceInfo : null,
        selectedEdge: null,
        selectedEdges: [],
        selectedIds: sketchIds.length > 0 ? [...new Set(sketchIds)] : selectedIds,
      });
    },
    clearSceneSelection: () => {
      get().pickSceneItem({ kind: "empty" }, false);
    },
    setSceneAppearance: (color) => {
      const { doc, commit, sceneSelection } = get();
      const targets = appearanceTargetsFromScene(sceneSelection);
      if (targets.length === 0) return;
      commit(applySceneAppearance(doc, targets, color));
    },
    setSelectedFace: (selectedFace, selectedFaceInfo = null) =>
      set({
        selectedFace,
        selectedFaceInfo: selectedFace ? selectedFaceInfo : null,
        selectedEdge: selectedFace ? null : get().selectedEdge,
        selectedEdges: selectedFace ? [] : get().selectedEdges,
      }),
    setSelectedEdge: (selectedEdge, opts) => {
      if (!selectedEdge) {
        set({ selectedEdge: null, selectedEdges: [] });
        return;
      }
      const current = get().selectedEdges;
      const key = `${selectedEdge.featureId}:${selectedEdge.edgeKey}`;
      let selectedEdges: typeof current;
      if (opts?.additive) {
        if (current.some((e) => `${e.featureId}:${e.edgeKey}` === key)) {
          selectedEdges = current.filter(
            (e) => `${e.featureId}:${e.edgeKey}` !== key,
          );
        } else {
          selectedEdges = [...current, selectedEdge];
        }
      } else {
        selectedEdges = [selectedEdge];
      }
      set({
        selectedEdge: selectedEdges[selectedEdges.length - 1] ?? null,
        selectedEdges,
        selectedFace: null,
        selectedFaceInfo: null,
      });
    },
    setTransformMode: (transformMode) => {
      set({
        transformMode,
        statusMessage:
          transformMode === "translate"
            ? "Move: drag an axis (Shift = fine snap). Esc cancels."
            : transformMode === "rotate"
              ? "Rotate: drag a ring (Shift = fine snap). Esc cancels."
              : get().statusMessage,
      });
    },
    setSelected: (selectedIds) => {
      const doc = get().doc;
      set({ selectedIds: expandSelectionToGroups(doc, selectedIds) });
    },
    toggleSelected: (id, additive) => {
      const doc = get().doc;
      const expanded = expandSelectionToGroups(doc, [id]);
      const cur = get().selectedIds;
      if (!additive) {
        set({ selectedIds: expanded });
        return;
      }
      const allIn = expanded.every((x) => cur.includes(x));
      if (allIn) {
        const drop = new Set(expanded);
        set({ selectedIds: cur.filter((x) => !drop.has(x)) });
      } else {
        set({ selectedIds: [...new Set([...cur, ...expanded])] });
      }
    },
    setDraft: (draft) => set({ draft }),
    setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
    setHelpOpen: (helpOpen) => set({ helpOpen }),
    setCloudOpen: (cloudOpen) => set({ cloudOpen }),
    setCloudProjectId: (cloudProjectId) => set({ cloudProjectId }),
    setStatusMessage: (statusMessage) => set({ statusMessage }),
    toggleGrid: () => set((s) => ({ showGrid: !s.showGrid })),
    toggleGridSnap: () => set((s) => ({ gridSnap: !s.gridSnap })),
    toggleOrtho: () => set((s) => ({ ortho: !s.ortho })),
    toggleObjectSnap: () => set((s) => ({ objectSnap: !s.objectSnap })),

    commit: (next) => {
      const { doc, history } = get();
      const past = [...history.past, cloneDocument(doc)].slice(-MAX_HISTORY);
      persist(next);
      set({
        doc: next,
        history: { past, future: [] },
        draft: null,
        ...(mergeDocLifecycle("mutate", get) as Partial<CadCoreState>),
      });
    },

    setDocLive: (next) => {
      persist(next);
      set({
        doc: next,
        ...(mergeDocLifecycle("mutate", get) as Partial<CadCoreState>),
      });
    },

    commitGesture: (origin, next) => {
      const { history } = get();
      const past = [...history.past, cloneDocument(origin)].slice(-MAX_HISTORY);
      persist(next);
      set({
        doc: next,
        history: { past, future: [] },
        draft: null,
        ...(mergeDocLifecycle("mutate", get) as Partial<CadCoreState>),
      });
    },

    undo: () => {
      const { doc, history } = get();
      if (history.past.length === 0) return;
      const prev = history.past[history.past.length - 1]!;
      const past = history.past.slice(0, -1);
      const future = [cloneDocument(doc), ...history.future].slice(
        0,
        MAX_HISTORY,
      );
      persist(prev);
      set({
        doc: prev,
        history: { past, future },
        selectedIds: [],
        ...(mergeDocLifecycle("mutate", get) as Partial<CadCoreState>),
      });
    },

    redo: () => {
      const { doc, history } = get();
      if (history.future.length === 0) return;
      const next = history.future[0]!;
      const future = history.future.slice(1);
      const past = [...history.past, cloneDocument(doc)].slice(-MAX_HISTORY);
      persist(next);
      set({
        doc: next,
        history: { past, future },
        selectedIds: [],
        ...(mergeDocLifecycle("mutate", get) as Partial<CadCoreState>),
      });
    },

    addCommittedEntity: (entity) => {
      const { doc, commit } = get();
      const layer = doc.layers.find((l) => l.id === entity.layerId);
      const stamped =
        entity.strokeWidthMm == null && layer
          ? { ...entity, strokeWidthMm: layer.strokeWidthMm }
          : entity;
      commit(addEntity(doc, stamped));
    },

    deleteSelected: () => {
      const { doc, selectedIds, commit } = get();
      if (selectedIds.length === 0) return;
      const expanded = expandSelectionToGroups(doc, selectedIds);
      commit(applyDocumentPruneRefs(removeEntities(doc, expanded)));
      set({ selectedIds: [] });
    },

    groupSelected: () => {
      const { doc, selectedIds, commit } = get();
      const ids = expandSelectionToGroups(doc, selectedIds);
      if (ids.length < 2) return;
      const gid = newGroupId();
      commit(assignGroup(doc, ids, gid));
      set({ selectedIds: ids });
    },

    ungroupSelected: () => {
      const { doc, selectedIds, commit } = get();
      const ids = expandSelectionToGroups(doc, selectedIds);
      if (ids.length === 0) return;
      if (!ids.some((id) => doc.entities[id]?.groupId)) return;
      commit(clearGroup(doc, ids));
    },

    arraySelected: (cols, rows, from, to, rowTo) => {
      const { doc, selectedIds, commit } = get();
      const ids = expandSelectionToGroups(doc, selectedIds);
      if (ids.length === 0) return;
      if (cols < 1 || rows < 1 || cols * rows < 2) return;
      const colDx = to.x - from.x;
      const colDy = to.y - from.y;
      const rowDx = rowTo ? rowTo.x - from.x : -colDy;
      const rowDy = rowTo ? rowTo.y - from.y : colDx;
      if (colDx === 0 && colDy === 0 && rowDx === 0 && rowDy === 0) return;
      let next = doc;
      const created: string[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (r === 0 && c === 0) continue;
          const dx = c * colDx + r * rowDx;
          const dy = c * colDy + r * rowDy;
          const instanceGroup = newGroupId();
          for (const id of ids) {
            const e = next.entities[id];
            if (!e) continue;
            const copy = translateEntity(
              {
                ...e,
                id: newId("ent"),
                groupId: e.groupId ? instanceGroup : undefined,
              },
              dx,
              dy,
            );
            next = addEntity(next, copy);
            created.push(copy.id);
          }
        }
      }
      commit(solveConstraints(next));
      set({
        selectedIds: [...ids, ...created],
        draft: null,
        pendingArray: null,
      });
    },

    transformSelected: (mode, from, to) => {
      const { doc, selectedIds, commit } = get();
      if (selectedIds.length === 0) return;
      const ids = expandSelectionToGroups(doc, selectedIds);
      let next = doc;
      if (mode === "move" || mode === "copy") {
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        if (mode === "move") {
          for (const id of ids) {
            const e = next.entities[id];
            if (!e) continue;
            next = updateEntity(next, translateEntity(e, dx, dy));
          }
        } else {
          const copyGroup = newGroupId();
          let anyGrouped = false;
          for (const id of ids) {
            const e = next.entities[id];
            if (!e) continue;
            if (e.groupId) anyGrouped = true;
            const copy = translateEntity(
              {
                ...e,
                id: newId("ent"),
                groupId: e.groupId ? copyGroup : undefined,
              },
              dx,
              dy,
            );
            next = addEntity(next, copy);
          }
          if (!anyGrouped) {
            /* copies stay ungrouped */
          }
        }
      } else if (mode === "mirror") {
        for (const id of ids) {
          const e = next.entities[id];
          if (!e) continue;
          next = updateEntity(next, mirrorEntity(e, from, to));
        }
      } else {
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        for (const id of ids) {
          const e = next.entities[id];
          if (!e) continue;
          next = updateEntity(next, rotateEntity(e, from, angle));
        }
      }
      commit(solveConstraints(next));
    },

    offsetSelected: async (distanceMm) => {
      const { doc, selectedIds, activeLayerId, commit } = get();
      if (selectedIds.length === 0 || !Number.isFinite(distanceMm)) return;
      let next = doc;
      const newIds: string[] = [];
      for (const id of selectedIds) {
        const e = next.entities[id];
        if (!e) continue;
        const profile = entityToProfile(e);
        if (profile) {
          const result = await workerKernel.offsetRing(
            profileToFlat(profile),
            distanceMm,
          );
          for (const flat of result.rings) {
            const vertices = flatToProfile(flat);
            if (vertices.length < 3) continue;
            const nid = newId("ent");
            newIds.push(nid);
            next = addEntity(next, {
              id: nid,
              type: "polyline",
              layerId: activeLayerId || e.layerId,
              vertices,
              closed: true,
            });
          }
          continue;
        }
        const offset = kernel.offsetEntity(e, distanceMm);
        if (!offset) continue;
        const nid = newId("ent");
        newIds.push(nid);
        next = addEntity(next, { ...offset, id: nid });
      }
      if (newIds.length === 0) return;
      commit(next);
      set({ selectedIds: newIds });
    },

    booleanSelected: async (op) => {
      const { doc, selectedIds, activeLayerId, commit } = get();
      const profiles: { id: string; ring: { x: number; y: number }[] }[] = [];
      for (const id of selectedIds) {
        const e = doc.entities[id];
        if (!e) continue;
        const ring = entityToProfile(e);
        if (ring) profiles.push({ id, ring });
      }
      if (profiles.length < 2) {
        set({
          statusMessage:
            "Select 2+ closed profiles (rect / circle / closed polyline)",
        });
        return;
      }

      let rings: number[][] = [profileToFlat(profiles[0]!.ring)];
      for (let i = 1; i < profiles.length; i++) {
        const clip = profileToFlat(profiles[i]!.ring);
        const nextRings: number[][] = [];
        for (const subject of rings) {
          const result = await workerKernel.booleanPolygons(op, subject, clip);
          nextRings.push(...result.rings);
        }
        rings = nextRings;
        if (rings.length === 0) {
          set({ statusMessage: `${op} produced empty result` });
          return;
        }
      }

      let next = removeEntities(
        doc,
        profiles.map((p) => p.id),
      );
      const newIds: string[] = [];
      for (const flat of rings) {
        const vertices = flatToProfile(flat);
        if (vertices.length < 3) continue;
        const id = newId("ent");
        newIds.push(id);
        next = addEntity(next, {
          id,
          type: "polyline",
          layerId: activeLayerId || doc.layers[0]?.id || "",
          vertices,
          closed: true,
        });
      }
      commit(next);
      set({
        selectedIds: newIds,
        activeTool: "select",
        statusMessage: `${op}: ${newIds.length} region(s)`,
      });
    },

    applyEntityUpdate: (entity) => {
      const { doc, commit } = get();
      if (!doc.entities[entity.id]) return;
      commit(solveConstraints(updateEntity(doc, entity)));
    },

    addConstraint: (c) => {
      const { doc, commit } = get();
      const constraints = [...(doc.constraints ?? []), c];
      commit(solveConstraints({ ...doc, version: 2, constraints }));
    },

    addCoincidentFromRefs: (a, b) => {
      get().addConstraint(createCoincident(a, b));
      set({ activeTool: "select", draft: null });
    },

    addDistanceFromRefs: (a, b, distanceMm) => {
      get().addConstraint(createDistance(a, b, distanceMm));
      set({ activeTool: "select", draft: null });
    },

    addHorizontalOnLine: (entityId) => {
      get().addConstraint(createHorizontal(entityId));
      set({ activeTool: "select", draft: null });
    },

    addVerticalOnLine: (entityId) => {
      get().addConstraint(createVertical(entityId));
      set({ activeTool: "select", draft: null });
    },

    addParallelOnLines: (aEntityId, bEntityId) => {
      get().addConstraint(createParallel(aEntityId, bEntityId));
      set({ activeTool: "select", draft: null });
    },

    addEqualOnLines: (aEntityId, bEntityId) => {
      get().addConstraint(createEqual(aEntityId, bEntityId));
      set({ activeTool: "select", draft: null });
    },

    addAngleOnLines: (aEntityId, bEntityId, angleDeg) => {
      get().addConstraint(createAngle(aEntityId, bEntityId, angleDeg));
      set({ activeTool: "select", draft: null });
    },

    addTangentLineCircle: (lineEntityId, circleEntityId) => {
      get().addConstraint(createTangent(lineEntityId, circleEntityId));
      set({ activeTool: "select", draft: null });
    },

    updateConstraint: (c) => {
      const { doc, commit } = get();
      const constraints = (doc.constraints ?? []).map((x) =>
        x.id === c.id ? c : x,
      );
      commit(solveConstraints({ ...doc, constraints }));
    },

    removeConstraint: (id) => {
      const { doc, commit } = get();
      commit({
        ...doc,
        constraints: (doc.constraints ?? []).filter((c) => c.id !== id),
      });
    },

    resolveConstraints: () => {
      const { doc, commit } = get();
      const solved = solveConstraints(doc);
      commit(solved);
      const residual = estimateConstraintResidual(solved);
      const n = solved.constraints?.length ?? 0;
      set({
        statusMessage:
          n === 0
            ? "No constraints"
            : residual > SOLVER_UPGRADE_RESIDUAL_MM
              ? `Constraints residual ${residual.toFixed(3)} (high — conflict?)`
              : `Constraints OK · residual ${residual.toFixed(3)}`,
      });
    },

    setEntityLineStyle: (ids, style) => {
      const { doc, commit } = get();
      if (ids.length === 0) return;
      let next = doc;
      for (const id of ids) {
        const e = next.entities[id];
        if (!e) continue;
        next = updateEntity(next, { ...e, lineStyle: style });
      }
      commit(next);
    },

    setEntityStroke: (ids, patch) => {
      const { doc, commit } = get();
      if (ids.length === 0) return;
      let next = doc;
      for (const id of ids) {
        const e = next.entities[id];
        if (!e) continue;
        next = updateEntity(next, { ...e, ...patch });
      }
      commit(next);
    },

    setSheet: (patch) => {
      const { doc, commit } = get();
      commit({
        ...doc,
        sheet: patchSheet(doc.sheet ?? DEFAULT_SHEET(), patch),
      });
    },

    addExtrudeFromSelection: (depthMm, combine, opts) => {
      const { doc, selectedIds, commit } = get();
      const ids = expandSelectionToGroups(doc, selectedIds);
      const profiles = ids.filter((id) => {
        const e = doc.entities[id];
        return e && isRegionSketchEntity(e);
      });
      if (profiles.length === 0) {
        set({ statusMessage: "Select closed profile(s) for Extrude feature" });
        return;
      }
      const sketch = createSketchFeature(profiles);
      let next = addFeature(doc, sketch);
      const extrude = createExtrudeFeature(sketch.id, depthMm, combine, 0, {
        profileMode: opts?.profileMode ?? "regions",
        op: opts?.op,
        targetFeatureId: opts?.targetFeatureId,
        array: opts?.array,
        flip: opts?.flip,
        throughAll: opts?.throughAll,
      });
      next = addFeature(next, extrude);
      commit(next);
      const opTag =
        extrude.op === "cut" ? " cut" : extrude.op === "join" ? " join" : "";
      set({
        activeFeatureId: extrude.id,
        mode: "3d",
        statusMessage: `Feature: Extrude${opTag} ${depthMm} mm`,
      });
    },

    addRevolveFromSelection: (angleDeg, combine = "none", axisArg) => {
      const { doc, selectedIds, pendingRevolveAxis, commit } = get();
      const profiles = selectedIds.filter((id) => {
        const e = doc.entities[id];
        return e && entityToProfile(e);
      });
      if (profiles.length === 0) {
        set({ statusMessage: "Select closed profile(s) for Revolve feature" });
        return;
      }
      const axis = axisArg ?? pendingRevolveAxis;
      if (!axis) {
        set({
          statusMessage: "Pick a sketch line as the revolve axis first",
        });
        return;
      }
      const sketch = createSketchFeature(profiles);
      let next = addFeature(doc, sketch);
      const revolve = createRevolveFeature(sketch.id, angleDeg, combine, {
        entityId: axis.entityId,
        from: axis.from,
        to: axis.to,
      });
      next = addFeature(next, revolve);
      commit(next);
      set({
        activeFeatureId: revolve.id,
        mode: "3d",
        pendingRevolveAxis: null,
        statusMessage: `Feature: Revolve ${angleDeg}°`,
      });
    },

    toggleFilletEdge: (filletId, edgeIndex, edgeCount) => {
      const { doc, commit } = get();
      const feature = doc.features?.[filletId];
      if (
        !feature ||
        (feature.kind !== "fillet" && feature.kind !== "chamfer") ||
        edgeCount <= 0
      ) {
        return;
      }
      if (edgeIndex < 0 || edgeIndex >= edgeCount) return;
      const current =
        feature.edgeIndices && feature.edgeIndices.length > 0
          ? [...feature.edgeIndices]
          : Array.from({ length: edgeCount }, (_, i) => i);
      const next = current.includes(edgeIndex)
        ? current.filter((x) => x !== edgeIndex)
        : [...current, edgeIndex].sort((a, b) => a - b);
      commit(
        updateFeature(doc, {
          ...feature,
          edgeIndices:
            next.length === 0 || next.length === edgeCount ? undefined : next,
        }),
      );
    },

    toggleShellOpenFace: (shellId, faceKey, faceIndex) => {
      const { doc, commit } = get();
      const feature = doc.features?.[shellId];
      if (!feature || feature.kind !== "shell" || !faceKey) return;
      const current = feature.openFaceKeys ? [...feature.openFaceKeys] : [];
      const has = current.includes(faceKey);
      const openFaceKeys = has
        ? current.filter((k) => k !== faceKey)
        : [...current, faceKey];
      let faceIndices = feature.faceIndices ? [...feature.faceIndices] : [];
      if (faceIndex != null && Number.isFinite(faceIndex) && faceIndex >= 0) {
        const i = Math.floor(faceIndex);
        if (has) faceIndices = faceIndices.filter((x) => x !== i);
        else if (!faceIndices.includes(i)) faceIndices = [...faceIndices, i];
      }
      commit(
        updateFeature(doc, {
          ...feature,
          openFaceKeys: openFaceKeys.length > 0 ? openFaceKeys : undefined,
          faceIndices: faceIndices.length > 0 ? faceIndices : undefined,
        }),
      );
    },

    addFilletOnActive: (radiusMm, edgeIndices) => {
      const { doc, activeFeatureId, selectedEdge, selectedEdges, commit } =
        get();
      const srcId =
        selectedEdge?.featureId ??
        (activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null);
      if (!srcId) {
        set({ statusMessage: "Select a solid feature, then Fillet" });
        return;
      }
      const fromSel = selectedEdges
        .filter((e) => e.featureId === srcId && e.edgeIndex != null)
        .map((e) => e.edgeIndex!);
      const fillet = createFilletFeature(
        srcId,
        radiusMm,
        edgeIndices ?? (fromSel.length > 0 ? fromSel : undefined),
      );
      commit(addFeature(doc, fillet));
      set({
        activeFeatureId: fillet.id,
        mode: "3d",
        statusMessage: `Feature: Fillet R${radiusMm}`,
      });
    },

    addChamferOnActive: (distanceMm, edgeIndices) => {
      const { doc, activeFeatureId, selectedEdge, selectedEdges, commit } =
        get();
      const srcId =
        selectedEdge?.featureId ??
        (activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null);
      if (!srcId) {
        set({ statusMessage: "Select a solid feature, then Chamfer" });
        return;
      }
      const fromSel = selectedEdges
        .filter((e) => e.featureId === srcId && e.edgeIndex != null)
        .map((e) => e.edgeIndex!);
      const chamfer = createChamferFeature(
        srcId,
        distanceMm,
        edgeIndices ?? (fromSel.length > 0 ? fromSel : undefined),
      );
      commit(addFeature(doc, chamfer));
      set({
        activeFeatureId: chamfer.id,
        mode: "3d",
        statusMessage: `Feature: Chamfer ${distanceMm} mm`,
      });
    },

    addBlendOnSelectedEdges: (kind, valueMm, edgeIndices) => {
      if (kind === "fillet") get().addFilletOnActive(valueMm, edgeIndices);
      else get().addChamferOnActive(valueMm, edgeIndices);
    },

    addTransformOnSelected: (opts) => {
      const { doc, sceneSelection, activeFeatureId, commit } = get();
      const body = sceneSelection.find((i) => i.kind === "body");
      const srcId =
        body?.featureId ??
        (activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null);
      if (!srcId) {
        set({ statusMessage: "Select a body, then Move / Rotate" });
        return;
      }
      const src = doc.features?.[srcId];
      if (!src || !isSolidFeature(src)) {
        set({ statusMessage: "Transform source solid missing" });
        return;
      }
      const feat = createTransformFeature(srcId, opts.translationMm, {
        rotationDeg: opts.rotationDeg,
        pivotMm: opts.pivotMm,
      });
      commit(addFeature(doc, feat));
      set({
        activeFeatureId: feat.id,
        mode: "3d",
        transformMode: "off",
        statusMessage: `Feature: ${feat.name}`,
      });
    },

    addPatternOnActive: (countX, countY, spacingXMm, spacingYMm) => {
      const { doc, activeFeatureId, commit } = get();
      const srcId =
        activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null;
      if (!srcId) {
        set({ statusMessage: "Select a solid feature, then Pattern" });
        return;
      }
      const pattern = createPatternFeature(
        srcId,
        countX,
        countY,
        spacingXMm,
        spacingYMm,
      );
      commit(addFeature(doc, pattern));
      set({
        activeFeatureId: pattern.id,
        mode: "3d",
        statusMessage: `Feature: Pattern ${pattern.countX}×${pattern.countY}`,
      });
    },

    addLoftFromSketches: (sketchIds, ruled = false) => {
      const { doc, commit } = get();
      const ids = sketchIds.filter(
        (id) => doc.features?.[id]?.kind === "sketch",
      );
      if (ids.length < 2) {
        set({ statusMessage: "Loft needs ≥2 sketch features" });
        return;
      }
      const loft = createLoftFeature(ids, ruled);
      commit(addFeature(doc, loft));
      set({
        activeFeatureId: loft.id,
        mode: "3d",
        statusMessage: `Feature: Loft ${ids.length} profiles`,
      });
    },

    addSweepFromSelection: (profileSketchId, pathEntityIds) => {
      const { doc, commit } = get();
      if (doc.features?.[profileSketchId]?.kind !== "sketch") {
        set({ statusMessage: "Sweep needs a profile sketch" });
        return;
      }
      if (pathEntityIds.length === 0) {
        set({ statusMessage: "Sweep needs a path selection" });
        return;
      }
      const sweep = createSweepFeature(profileSketchId, pathEntityIds);
      commit(addFeature(doc, sweep));
      set({
        activeFeatureId: sweep.id,
        mode: "3d",
        statusMessage: "Feature: Sweep",
      });
    },

    addPipeFromSelection: (pathEntityIds, radiusMm) => {
      const { doc, commit } = get();
      if (pathEntityIds.length === 0) {
        set({ statusMessage: "Pipe needs a path selection" });
        return;
      }
      const pipe = createPipeFeature(pathEntityIds, radiusMm);
      commit(addFeature(doc, pipe));
      set({
        activeFeatureId: pipe.id,
        mode: "3d",
        statusMessage: `Feature: Pipe R${radiusMm}`,
      });
    },

    addMirrorOnActive: (plane = "front") => {
      const { doc, activeFeatureId, commit } = get();
      const srcId =
        activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null;
      if (!srcId) {
        set({ statusMessage: "Select a solid feature, then Mirror" });
        return;
      }
      const mirror = createMirrorFeature(srcId, plane);
      commit(addFeature(doc, mirror));
      set({
        activeFeatureId: mirror.id,
        mode: "3d",
        statusMessage: `Feature: Mirror ${plane}`,
      });
    },

    addShellOnActive: (thicknessMm) => {
      const { doc, activeFeatureId, commit } = get();
      const srcId =
        activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null;
      if (!srcId) {
        set({ statusMessage: "Select a solid feature, then Shell" });
        return;
      }
      const shell = createShellFeature(srcId, thicknessMm);
      commit(addFeature(doc, shell));
      set({
        activeFeatureId: shell.id,
        mode: "3d",
        selectionFilter: "face",
        statusMessage: `Feature: Shell ${thicknessMm} mm — click faces to open`,
      });
    },

    addThickenOnActive: (distanceMm) => {
      const { doc, activeFeatureId, commit } = get();
      const srcId =
        activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null;
      if (!srcId) {
        set({ statusMessage: "Select a solid feature, then Thicken" });
        return;
      }
      const th = createThickenFeature(srcId, distanceMm);
      commit(addFeature(doc, th));
      set({
        activeFeatureId: th.id,
        mode: "3d",
        statusMessage: `Feature: Thicken ${distanceMm} mm`,
      });
    },

    addDraftOnActive: (angleDeg, direction = "top") => {
      const { doc, activeFeatureId, commit } = get();
      const srcId =
        activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null;
      if (!srcId) {
        set({ statusMessage: "Select a solid feature, then Draft" });
        return;
      }
      const draft = createDraftFeature(srcId, angleDeg, direction);
      commit(addFeature(doc, draft));
      set({
        activeFeatureId: draft.id,
        mode: "3d",
        statusMessage: `Feature: Draft ${angleDeg}°`,
      });
    },

    addHoleOnActive: (diameterMm, depthMm, centerU = 0, centerV = 0) => {
      const { doc, activeFeatureId, activeLayerId, commit } = get();
      const srcId =
        activeFeatureId &&
        doc.features?.[activeFeatureId] &&
        isSolidFeature(doc.features[activeFeatureId]!)
          ? activeFeatureId
          : null;
      if (!srcId) {
        set({ statusMessage: "Select a solid feature, then Hole" });
        return;
      }
      const customFrame = layerIsCustom(doc, activeLayerId)
        ? layerFrame(doc, activeLayerId)
        : undefined;
      const hole = createHoleFeature(
        srcId,
        diameterMm,
        depthMm,
        centerU,
        centerV,
        "top",
        0,
        customFrame,
      );
      commit(addFeature(doc, hole));
      set({
        activeFeatureId: hole.id,
        mode: "3d",
        statusMessage: `Feature: Hole Ø${diameterMm}`,
      });
    },

    addFaceOffsetOnSelected: (distanceMm, op = "offset") => {
      const { doc, selectedFace, selectedFaceInfo, commit } = get();
      if (!selectedFace) {
        set({
          statusMessage: "Pick a face (Face filter), then enter distance",
        });
        return;
      }
      if (!Number.isFinite(distanceMm) || Math.abs(distanceMm) < 1e-9) {
        set({ statusMessage: "Distance must be non-zero" });
        return;
      }
      const src = doc.features?.[selectedFace.featureId];
      if (!src || !isSolidFeature(src)) {
        set({ statusMessage: "Face source solid missing" });
        return;
      }
      const kindHint = selectedFaceInfo?.kind
        ? ` (${selectedFaceInfo.kind})`
        : "";
      const feat = createFaceOffsetFeature(
        selectedFace.featureId,
        selectedFace.faceKey,
        distanceMm,
        { op, faceIndex: selectedFace.faceIndex },
      );
      commit(addFeature(doc, feat));
      set({
        activeFeatureId: feat.id,
        mode: "3d",
        activeTool: "select",
        statusMessage: `Feature: ${feat.name} ${distanceMm} mm${kindHint}`,
      });
    },

    addEdgeMoveOnSelected: (delta) => {
      const { doc, selectedEdge, commit } = get();
      if (!selectedEdge) {
        set({
          statusMessage: "Pick an edge (Edge filter), then enter dx dy dz",
        });
        return;
      }
      const len = Math.hypot(delta.x, delta.y, delta.z);
      if (!Number.isFinite(len) || len < 1e-9) {
        set({ statusMessage: "Delta must be non-zero" });
        return;
      }
      const src = doc.features?.[selectedEdge.featureId];
      if (!src || !isSolidFeature(src)) {
        set({ statusMessage: "Edge source solid missing" });
        return;
      }
      const feat = createEdgeMoveFeature(
        selectedEdge.featureId,
        selectedEdge.edgeKey,
        delta,
        selectedEdge.edgeIndex,
      );
      commit(addFeature(doc, feat));
      set({
        activeFeatureId: feat.id,
        mode: "3d",
        activeTool: "select",
        statusMessage: `Feature: Edge move (${delta.x},${delta.y},${delta.z})`,
      });
    },

    addImprintOnSelected: (sketchId, distanceMm) => {
      const { doc, selectedFace, commit } = get();
      if (!selectedFace) {
        set({ statusMessage: "Pick a planar face, then imprint" });
        return;
      }
      if (doc.features?.[sketchId]?.kind !== "sketch") {
        set({ statusMessage: "Imprint needs a sketch feature id" });
        return;
      }
      if (!Number.isFinite(distanceMm) || Math.abs(distanceMm) < 1e-9) {
        set({ statusMessage: "Distance must be non-zero" });
        return;
      }
      const src = doc.features?.[selectedFace.featureId];
      if (!src || !isSolidFeature(src)) {
        set({ statusMessage: "Face source solid missing" });
        return;
      }
      const feat = createImprintFeature(
        selectedFace.featureId,
        selectedFace.faceKey,
        sketchId,
        distanceMm,
        selectedFace.faceIndex,
      );
      commit(addFeature(doc, feat));
      set({
        activeFeatureId: feat.id,
        mode: "3d",
        activeTool: "select",
        statusMessage: `Feature: Imprint ${distanceMm} mm`,
      });
    },

    addSurfaceFromSketches: (mode, sketchIds, opts = {}) => {
      const { doc, commit } = get();
      if (mode === "nurbs") {
        const feat = createSurfaceFeature("nurbs", {
          nurbs: defaultNurbsNet(),
          thicknessMm: opts.thicknessMm,
        });
        commit(addFeature(doc, feat));
        set({
          activeFeatureId: feat.id,
          mode: "3d",
          activeTool: "select",
          statusMessage: "Feature: NURBS surface — edit CVs in Features panel",
        });
        return;
      }
      const ids = sketchIds.filter(
        (id) => doc.features?.[id]?.kind === "sketch",
      );
      if (mode === "fill") {
        const continuity = opts.fillContinuity ?? "G0";
        if (ids.length < 1 && continuity === "G0") {
          set({ statusMessage: "Fill surface needs a closed boundary sketch" });
          return;
        }
        const feat = createSurfaceFeature("fill", {
          sketchIds: ids.length ? ids : undefined,
          sketchId: ids[0],
          thicknessMm: opts.thicknessMm,
          fillDegree: opts.fillDegree ?? 3,
          fillContinuity: continuity,
        });
        commit(addFeature(doc, feat));
        set({
          activeFeatureId: feat.id,
          mode: "3d",
          activeTool: "select",
          selectionFilter: continuity === "G0" ? get().selectionFilter : "face",
          statusMessage:
            continuity === "G0"
              ? `Feature: Fill surface (${ids.length} sketch(es))`
              : "Feature: Fill G1/G2 — pick wall faces, Add support in Features",
        });
        return;
      }
      if (mode === "extrude") {
        if (ids.length < 1) {
          set({ statusMessage: "Extrude surface needs a sketch" });
          return;
        }
        const feat = createSurfaceFeature("extrude", {
          sketchId: ids[0],
          depthMm: opts.depthMm ?? 20,
          thicknessMm: opts.thicknessMm,
        });
        commit(addFeature(doc, feat));
        set({
          activeFeatureId: feat.id,
          mode: "3d",
          activeTool: "select",
          statusMessage: `Feature: Extrude surface ${feat.depthMm} mm`,
        });
        return;
      }
      if (ids.length < 2) {
        set({ statusMessage: "Ruled/loft surface needs ≥2 sketches" });
        return;
      }
      const feat = createSurfaceFeature(mode, {
        sketchIds: ids,
        thicknessMm: opts.thicknessMm,
        ruled: mode === "ruled",
      });
      commit(addFeature(doc, feat));
      set({
        activeFeatureId: feat.id,
        mode: "3d",
        activeTool: "select",
        statusMessage: `Feature: ${feat.name} (${ids.length} profiles)`,
      });
    },

    fuseAllBodies: () => {
      const { doc, commit, featureStatuses } = get();
      const skipIds = Object.entries(featureStatuses)
        .filter(([, s]) => s.status === "failed")
        .map(([id]) => id);
      const terminals = listTerminalSolidIds(doc, { skipIds });
      if (terminals.length < 2) {
        set({
          statusMessage: `Need ≥2 independent bodies to fuse (have ${terminals.length})`,
        });
        return;
      }
      // Chain pairwise fuse features: (((a,b),c),…)
      let acc = terminals[0]!;
      let nextDoc = doc;
      for (let i = 1; i < terminals.length; i++) {
        const bool = createBooleanFeature("fuse", acc, terminals[i]!);
        nextDoc = addFeature(nextDoc, bool);
        acc = bool.id;
      }
      commit(nextDoc);
      set({
        activeFeatureId: acc,
        mode: "3d",
        statusMessage: `Fused ${terminals.length} bodies`,
      });
    },

    setMassProps: (massProps) => set({ massProps }),
    setBodyMassById: (bodyMassById) => set({ bodyMassById }),
    requestSketchOnSelectedFace: () => set({ pendingSketchOnFace: true }),
    clearPendingSketchOnFace: () => set({ pendingSketchOnFace: false }),

    upsertParameter: (param) => {
      const { doc, commit } = get();
      commit(recomputeParameterExpressions(upsertParameter(doc, param)));
    },

    addParameter: (name = "param", value = 10) => {
      const { doc, commit } = get();
      const param = createParameter(name, value);
      commit(recomputeParameterExpressions(upsertParameter(doc, param)));
      return param.id;
    },

    removeParameter: (id) => {
      const { doc, commit } = get();
      commit(recomputeParameterExpressions(removeParameter(doc, id)));
    },

    addBooleanOnSolids: (op) => {
      const { doc, commit } = get();
      const candidates = listFeatures(doc).filter(
        (f) =>
          !f.suppressed &&
          (f.kind === "extrude" ||
            f.kind === "revolve" ||
            f.kind === "fillet" ||
            f.kind === "chamfer" ||
            f.kind === "pattern" ||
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
            f.kind === "transform"),
      );
      if (candidates.length < 2) {
        set({ statusMessage: "Need 2 solid features for boolean" });
        return;
      }
      const a = candidates[candidates.length - 2]!;
      const b = candidates[candidates.length - 1]!;
      const bool = createBooleanFeature(op, a.id, b.id);
      commit(addFeature(doc, bool));
      set({
        activeFeatureId: bool.id,
        mode: "3d",
        statusMessage: `Feature: ${bool.name}`,
      });
    },

    patchFeature: (feature) => {
      const { doc, commit } = get();
      commit(updateFeature(doc, feature));
    },

    setBodyColor: (featureId, color) => {
      const { doc, commit } = get();
      commit(setDocBodyColor(doc, featureId, color));
    },

    setBodyMaterial: (featureId, material) => {
      const { doc, commit } = get();
      commit(setDocBodyMaterial(doc, featureId, material));
    },

    setEntityMaterial: (entityId, material) => {
      const { doc, commit } = get();
      commit(setDocEntityMaterial(doc, entityId, material));
    },

    setSceneMaterial: (material) => {
      const { doc, commit, sceneSelection, selectedIds } = get();
      let next = doc;
      const bodyIds = new Set(
        sceneSelection
          .filter((i) => i.kind === "body")
          .map((i) => i.featureId),
      );
      for (const id of bodyIds) {
        next = setDocBodyMaterial(next, id, material);
      }
      for (const id of selectedIds) {
        const e = next.entities[id];
        if (e && entityAcceptsMaterial(e)) {
          next = setDocEntityMaterial(next, id, material);
        }
      }
      if (next !== doc) commit(next);
    },

    setFaceColor: (featureId, faceKey, color) => {
      const { doc, commit } = get();
      commit(setDocFaceColor(doc, featureId, faceKey, color));
    },

    resetAppearanceColor: (featureId, faceKey) => {
      const { doc, commit } = get();
      commit(resetDocAppearanceColor(doc, featureId, faceKey));
    },

    addFillSupportFromSelection: (featureId) => {
      const { doc, commit, selectedFace, activeFeatureId } = get();
      const id = featureId ?? activeFeatureId;
      if (!id) {
        set({ statusMessage: "Select a fill feature first" });
        return;
      }
      const f = doc.features?.[id];
      if (!f || f.kind !== "surface" || f.mode !== "fill") {
        set({ statusMessage: "Active feature is not a fill surface" });
        return;
      }
      if (!selectedFace) {
        set({
          statusMessage: "Pick a face (Face filter), then Add support",
          selectionFilter: "face",
        });
        return;
      }
      const existing = f.supportFaces ?? [];
      if (
        existing.some(
          (s) =>
            s.featureId === selectedFace.featureId &&
            s.faceKey === selectedFace.faceKey,
        )
      ) {
        set({ statusMessage: "Face already in support list" });
        return;
      }
      if (
        existing.length > 0 &&
        existing[0]!.featureId !== selectedFace.featureId
      ) {
        set({
          statusMessage:
            "All support faces must be on the same solid for G1/G2 fill",
        });
        return;
      }
      const supportFaces = [
        ...existing,
        {
          featureId: selectedFace.featureId,
          faceKey: selectedFace.faceKey,
          faceIndex: selectedFace.faceIndex,
        },
      ];
      const fillContinuity =
        f.fillContinuity === "G0" || !f.fillContinuity
          ? "G1"
          : f.fillContinuity;
      commit(
        updateFeature(doc, {
          ...f,
          supportFaces,
          fillContinuity,
        }),
      );
      set({
        statusMessage: `Fill support +1 (${supportFaces.length}) · ${fillContinuity}`,
      });
    },

    rebindTopologyFromSelection: (featureId) => {
      const {
        doc,
        commit,
        selectedFace,
        selectedEdge,
        activeFeatureId,
      } = get();
      const id = featureId ?? activeFeatureId;
      if (!id) {
        set({ statusMessage: "Select a face/edge feature to rebind" });
        return;
      }
      const f = doc.features?.[id];
      if (!f) {
        set({ statusMessage: "Feature missing" });
        return;
      }
      if (f.kind === "faceOffset" || f.kind === "imprint") {
        if (!selectedFace) {
          set({
            statusMessage: "Pick a face (Face filter), then Rebind",
            selectionFilter: "face",
          });
          return;
        }
        commit(
          updateFeature(doc, {
            ...f,
            sourceFeatureId: selectedFace.featureId,
            faceKey: selectedFace.faceKey,
            faceIndex: selectedFace.faceIndex,
          }),
        );
        set({
          statusMessage: `Rebound ${f.kind} → face ${selectedFace.faceKey}`,
        });
        return;
      }
      if (f.kind === "edgeMove") {
        if (!selectedEdge) {
          set({
            statusMessage: "Pick an edge (Edge filter), then Rebind",
            selectionFilter: "edge",
          });
          return;
        }
        commit(
          updateFeature(doc, {
            ...f,
            sourceFeatureId: selectedEdge.featureId,
            edgeKey: selectedEdge.edgeKey,
            edgeIndex: selectedEdge.edgeIndex,
          }),
        );
        set({
          statusMessage: `Rebound edge move → edge ${selectedEdge.edgeKey}`,
        });
        return;
      }
      set({ statusMessage: "Rebind only applies to face offset / edge move / imprint" });
    },

    deleteFeature: (id) => {
      const { doc, commit, activeFeatureId, sceneSelection } = get();
      commit(removeFeature(doc, id));
      const nextScene = sceneSelection.filter((i) => i.featureId !== id);
      const primary = primaryFromSceneSelection(nextScene);
      set({
        activeFeatureId:
          activeFeatureId === id ? primary.activeFeatureId : activeFeatureId,
        sceneSelection: nextScene,
        selectedFace: primary.selectedFace,
        selectedFaceInfo: primary.selectedFace ? get().selectedFaceInfo : null,
      });
    },

    reorderFeature: (id, delta) => {
      const { doc, commit } = get();
      commit(moveFeature(doc, id, delta));
    },

    rollbackToFeatureId: (id) => {
      const { doc, commit } = get();
      commit(rollbackToFeature(doc, id));
      set({
        activeFeatureId: id,
        statusMessage: "Rolled back: suppressed features after this one",
      });
    },

    clearAllFeatureSuppression: () => {
      const { doc, commit } = get();
      commit(clearFeatureSuppression(doc));
      set({ statusMessage: "All features unsuppressed" });
    },

    setActiveFeatureId: (activeFeatureId) => {
      const f = activeFeatureId
        ? get().doc.features?.[activeFeatureId]
        : null;
      const sceneSelection: SceneSelectionItem[] = !f
        ? []
        : isSolidFeature(f)
          ? [{ kind: "body", featureId: f.id }]
          : f.kind === "sketch"
            ? [{ kind: "sketch", featureId: f.id }]
            : [];
      const primary = primaryFromSceneSelection(sceneSelection);
      set({
        activeFeatureId,
        sceneSelection,
        selectedFace: primary.selectedFace,
        selectedFaceInfo: null,
        selectedEdge: null,
        selectedEdges: [],
      });
    },

    setBrepCache: (brepCache) => {
      const { doc } = get();
      // Avoid doc identity churn — Viewport3D rebuilds when `doc` changes, so
      // writing an unchanged cache would loop "Rebuilding features…".
      if (brepCachesEqual(doc.brepCache, brepCache)) return;
      const next = { ...doc, version: 2 as const, brepCache };
      persist(next);
      set({ doc: next });
    },

    setEdgeCounts: (edgeCounts) => set({ edgeCounts }),

    setFeatureStatuses: (featureStatuses) => set({ featureStatuses }),

    setKernel3dBackend: (kernel3dBackend) => {
      setKernel3dBackendValue(kernel3dBackend);
      clearFeatureMeshCache();
      set({ kernel3dBackend });
    },

    setPlanSolidOverlays: (planSolidOverlays) => set({ planSolidOverlays }),
    setPlanViewMeshes: (planViewMeshes) => set({ planViewMeshes }),

    markFeaturesPending: () => {
      const { doc, featureStatuses } = get();
      const next = { ...featureStatuses };
      for (const id of doc.featureOrder ?? []) {
        const f = doc.features?.[id];
        if (!f || f.suppressed) continue;
        next[id] = {
          status: "pending",
          message: "Rebuilding…",
          hash: featureStatuses[id]?.hash,
        };
      }
      set({ featureStatuses: next });
    },

    addLayer: (opts) => {
      const { doc, commit } = get();
      const layer: CadLayer = {
        id: newId("layer"),
        name: `Layer ${doc.layers.length + 1}`,
        color: "#1a1a1a",
        visible: true,
        locked: false,
        strokeWidthMm: 0.25,
        plane: opts?.plane ?? "top",
        offsetZMm: opts?.offsetMm ?? 0,
      };
      commit({ ...doc, layers: [...doc.layers, layer] });
      set({ activeLayerId: layer.id });
    },

    requestLayerCreatePick: (kind) => {
      const current = get().selectionFilter;
      const alreadyPickingFace = get().layerCreatePick === "face";
      set({
        layerCreatePick: kind,
        layerCreatePickPrevFilter:
          kind === "face"
            ? alreadyPickingFace
              ? get().layerCreatePickPrevFilter
              : current
            : get().layerCreatePickPrevFilter,
        mode: "3d",
        selectionFilter: selectionFilterForLayerCreatePick(kind, current),
        selectedFace: kind === "face" ? null : get().selectedFace,
        selectedFaceInfo: kind === "face" ? null : get().selectedFaceInfo,
        statusMessage:
          kind === "face"
            ? "Pick a planar face for the new layer (Esc cancels)"
            : "Pick 3 points for the new layer (Esc cancels)",
      });
    },

    clearLayerCreatePick: () => {
      const {
        layerCreatePick,
        layerCreatePickPrevFilter,
        selectionFilter,
      } = get();
      set({
        layerCreatePick: null,
        layerCreatePickPrevFilter: null,
        selectionFilter: restoreSelectionFilterAfterLayerCreatePick(
          layerCreatePick,
          layerCreatePickPrevFilter ?? "body",
          selectionFilter,
        ),
      });
    },

    addLayerOnFace: (frame, name) => {
      const { doc, commit } = get();
      const { doc: next, layer } = createSketchLayerFromFace(doc, frame, name);
      commit(next);
      set({ activeLayerId: layer.id, mode: "2d" });
      return true;
    },

    addLayerFromPoints: (p1, p2, p3) => {
      const built = frameFromThreePoints(p1, p2, p3);
      if (!built.ok) return built;
      const { doc, commit } = get();
      const n = nextNamedIndex(doc.layers, "Plane");
      const layer: CadLayer = {
        id: newId("layer"),
        name: `Plane ${n}`,
        color: "#1a1a1a",
        visible: true,
        locked: false,
        strokeWidthMm: 0.25,
        plane: "custom",
        offsetZMm: 0,
        frame: roundFrame(built.frame),
      };
      commit({ ...doc, layers: [...doc.layers, layer] });
      set({ activeLayerId: layer.id, mode: "2d" });
      return { ok: true };
    },

    setActiveLayer: (activeLayerId) => set({ activeLayerId }),

    updateLayer: (id, patch) => {
      const { doc, commit } = get();
      commit({
        ...doc,
        layers: doc.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
      });
    },

    applyLayerVisibility: (id, command) => {
      const { doc, commit } = get();
      commit({
        ...doc,
        layers: applyLayerVisibilityCommand(doc.layers, id, command),
      });
    },

    renameDoc: (name) => {
      const { doc, commit } = get();
      commit({ ...doc, name });
    },

    replaceDoc: (raw) => {
      const next = migrateDocument(raw);
      persist(next);
      set({
        doc: next,
        history: { past: [], future: [] },
        activeLayerId: next.layers[0]?.id ?? "",
        selectedIds: [],
        draft: null,
        activeFeatureId: null,
        sceneSelection: [],
        selectedFace: null,
        selectedFaceInfo: null,
        selectedEdge: null,
        selectedEdges: [],
        transformMode: "off",
        ...(mergeDocLifecycle("replace", get) as Partial<CadCoreState>),
      });
    },

    newDocument: () => {
      const next = createDefaultDocument();
      persist(next);
      set({
        doc: next,
        history: { past: [], future: [] },
        activeLayerId: next.layers[0]?.id ?? "",
        selectedIds: [],
        draft: null,
        cloudProjectId: null,
        layerCreatePick: null,
        layerCreatePickPrevFilter: null,
        activeFeatureId: null,
        sceneSelection: [],
        selectedFace: null,
        selectedFaceInfo: null,
        selectedEdge: null,
        selectedEdges: [],
        transformMode: "off",
        ...(mergeDocLifecycle("new", get) as Partial<CadCoreState>),
      });
    },
  };
  Object.assign(state, mergeStoreSlices(set, get));
  return state;
}) as UseBoundStore<StoreApi<CadState>>;
