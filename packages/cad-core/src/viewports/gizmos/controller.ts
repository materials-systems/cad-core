/**
 * Viewport gizmo runtime: contextual face push/pull, edge fillet/chamfer,
 * and body translate/rotate. Preview is lightweight; commits are features.
 */
import * as THREE from "three";
import { buildFaceOffsetGhostMesh } from "../facePick";
import type { MeshEdgePolyline } from "../meshFromDocument";
import {
  bodyCentroidFromPositions,
  combineEdgeAnchors,
  edgeAnchorFromMeshEdges,
  edgeAnchorFromPolyline,
  faceAnchorFromMesh,
  type EdgeAnchor,
  type FaceAnchor,
} from "./geometry";
import {
  cancelHud,
  commitHud,
  createHudState,
  displayedHudText,
  idleHudState,
  setDraftText,
  updateLiveValue,
  type HudState,
} from "./hudState";
import {
  AXIS_X,
  AXIS_Y,
  AXIS_Z,
  gizmoWorldScale,
  planeDragAlongAxis,
  radiusFromPointToAxis,
  rayAxisClosestT,
  rayPlaneHit,
  signedAngleDegAroundAxis,
  snapAngleDeg,
  snapDistanceMm,
  snapRadiusMm,
  vec,
  vecAdd,
  vecScale,
  type Ray3,
  type Vec3,
} from "./math";
import {
  createBlendPreviewLoop,
  createFaceArrow,
  createRadialHandle,
  createRotateGizmo,
  createTranslateGizmo,
  disposeGroup,
  handleIdOf,
  setHandleHover,
} from "./objects";
import type {
  BlendKind,
  GizmoCommit,
  GizmoHandleId,
  GizmoHudView,
  GizmoKind,
  TransformGizmoMode,
} from "./types";
import { HANDLE_AXIS } from "./types";

export type GizmoSelection = {
  transformMode: TransformGizmoMode;
  blendKind: BlendKind;
  planarFace: {
    featureId: string;
    faceKey: string;
    normal?: Vec3;
  } | null;
  edges: Array<{
    featureId: string;
    edgeKey: string;
    edgeIndex?: number;
  }>;
  bodyFeatureId: string | null;
};

type DragState = {
  kind: GizmoKind;
  handle: GizmoHandleId;
  origin: Vec3;
  axis: Vec3;
  startT: number;
  startAngle: number;
  startRadius: number;
  startHit: Vec3;
  featureId: string;
  faceKey?: string;
  edgeIndices: number[];
  pivot: Vec3;
  shift: boolean;
};

const AXIS_VEC: Record<"x" | "y" | "z", Vec3> = {
  x: AXIS_X,
  y: AXIS_Y,
  z: AXIS_Z,
};

function ndcRay(
  e: PointerEvent,
  camera: THREE.Camera,
  el: HTMLElement,
): { ray: Ray3; ndc: THREE.Vector2 } {
  const rect = el.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
    -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
  );
  const rc = new THREE.Raycaster();
  rc.setFromCamera(ndc, camera);
  const origin = vec(rc.ray.origin.x, rc.ray.origin.y, rc.ray.origin.z);
  const direction = vec(
    rc.ray.direction.x,
    rc.ray.direction.y,
    rc.ray.direction.z,
  );
  return { ray: { origin, direction }, ndc };
}

function cameraForward(camera: THREE.Camera): Vec3 {
  const d = new THREE.Vector3();
  camera.getWorldDirection(d);
  return vec(d.x, d.y, d.z);
}

function lookRotation(fromY: THREE.Vector3, to: THREE.Vector3): THREE.Quaternion {
  const q = new THREE.Quaternion();
  q.setFromUnitVectors(fromY.normalize(), to.clone().normalize());
  return q;
}

export class ViewportGizmos {
  readonly group = new THREE.Group();
  private faceArrow = createFaceArrow();
  private radial = createRadialHandle();
  private translate = createTranslateGizmo();
  private rotate = createRotateGizmo();
  private blendLoop = createBlendPreviewLoop();
  private ghost: THREE.Mesh | null = null;
  private hover: THREE.Object3D | null = null;
  private drag: DragState | null = null;
  private hud: HudState = idleHudState();
  private selection: GizmoSelection = {
    transformMode: "off",
    blendKind: "fillet",
    planarFace: null,
    edges: [],
    bodyFeatureId: null,
  };
  private visibleKind: GizmoKind | null = null;
  private faceAnchor: FaceAnchor | null = null;
  private edgeAnchor: EdgeAnchor | null = null;
  private bodyOrigin: Vec3 | null = null;
  private hudScreen = { x: 0, y: 0 };
  private previewMesh: THREE.Object3D | null = null;
  private previewBase: {
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
  } | null = null;
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.name = "viewport-gizmos";
    this.group.renderOrder = 80;
    this.faceArrow.visible = false;
    this.radial.visible = false;
    this.translate.visible = false;
    this.rotate.visible = false;
    this.group.add(
      this.faceArrow,
      this.radial,
      this.translate,
      this.rotate,
      this.blendLoop,
    );
    scene.add(this.group);
  }

  get dragging(): boolean {
    return this.drag != null;
  }

  dispose(): void {
    this.clearGhost();
    this.restorePreviewMesh();
    disposeGroup(this.group, this.scene);
  }

  hudView(): GizmoHudView {
    const kind = this.hud.kind;
    return {
      visible: this.drag != null || this.hud.status === "typing",
      kind,
      value: this.hud.liveValue,
      unit: this.hud.unit,
      text: displayedHudText(this.hud),
      screen: this.hudScreen,
      blendMode:
        this.visibleKind === "edge-blend" || this.drag?.kind === "edge-blend"
          ? this.selection.blendKind
          : undefined,
      hud: this.hud,
    };
  }

  setBlendKind(kind: BlendKind): void {
    this.selection = { ...this.selection, blendKind: kind };
  }

  setHudText(text: string): void {
    if (!this.drag && this.hud.status === "idle") return;
    this.hud = setDraftText(this.hud.status === "idle" ? createHudState(this.hud.kind, 0) : this.hud, text);
  }

  sync(
    selection: GizmoSelection,
    meshes: THREE.Mesh[],
    camera: THREE.Camera,
    canvas: HTMLElement,
  ): void {
    if (this.drag) return;
    this.selection = selection;
    this.restorePreviewMesh();
    this.clearGhost();
    this.faceAnchor = null;
    this.edgeAnchor = null;
    this.bodyOrigin = null;
    this.visibleKind = this.chooseKind(selection);
    this.faceArrow.visible = this.visibleKind === "face-push";
    this.radial.visible = this.visibleKind === "edge-blend";
    this.translate.visible = this.visibleKind === "translate";
    this.rotate.visible = this.visibleKind === "rotate";
    this.blendLoop.visible = false;

    if (this.visibleKind === "face-push" && selection.planarFace) {
      const mesh = meshes.find(
        (m) => m.userData.featureId === selection.planarFace!.featureId,
      );
      if (mesh) {
        const idx = mesh.geometry.getIndex();
        const pos = mesh.geometry.getAttribute("position");
        this.faceAnchor = faceAnchorFromMesh(
          {
            positions: pos.array as ArrayLike<number>,
            indices: idx?.array as ArrayLike<number> | undefined,
            faceGroups: mesh.userData.faceGroups as Int32Array | undefined,
            faceKeys: mesh.userData.faceKeys as string[] | undefined,
          },
          selection.planarFace.faceKey,
        );
        if (this.faceAnchor && selection.planarFace.normal) {
          this.faceAnchor = {
            ...this.faceAnchor,
            normal: selection.planarFace.normal,
          };
        }
      }
    } else if (this.visibleKind === "edge-blend" && selection.edges.length > 0) {
      const fid = selection.edges[0]!.featureId;
      const mesh = meshes.find((m) => m.userData.featureId === fid);
      const rust = mesh?.userData.edgePolylines as MeshEdgePolyline[] | undefined;
      const anchors: EdgeAnchor[] = [];
      for (const e of selection.edges) {
        const a = edgeAnchorFromMeshEdges(rust, e.edgeIndex, e.edgeKey);
        if (a) anchors.push(a);
      }
      this.edgeAnchor = combineEdgeAnchors(anchors);
    } else if (
      (this.visibleKind === "translate" || this.visibleKind === "rotate") &&
      selection.bodyFeatureId
    ) {
      const mesh = meshes.find(
        (m) => m.userData.featureId === selection.bodyFeatureId,
      );
      const pos = mesh?.geometry.getAttribute("position");
      this.bodyOrigin = pos
        ? bodyCentroidFromPositions(pos.array as ArrayLike<number>)
        : null;
    }
    this.layout(camera, canvas);
  }

  /** Cache OCCT edge polylines onto the source mesh for the radial handle. */
  attachOcctEdges(
    mesh: THREE.Mesh,
    polylines: Array<{ index: number; points: Float32Array; edgeKey?: string }>,
  ): void {
    const existing = mesh.userData.edgePolylines as MeshEdgePolyline[] | undefined;
    if (existing && existing.length > 0) return;
    mesh.userData.edgePolylines = polylines.map((p) => ({
      edgeIndex: p.index,
      positions: p.points,
      edgeKey: p.edgeKey ?? String(p.index),
    }));
  }

  tick(camera: THREE.Camera, canvas: HTMLElement): void {
    this.layout(camera, canvas);
  }

  pointerMoveHover(
    e: PointerEvent,
    camera: THREE.Camera,
    canvas: HTMLElement,
  ): GizmoHandleId | null {
    if (this.drag) return this.drag.handle;
    const hit = this.pickHandle(e, camera, canvas);
    if (this.hover !== (hit?.object ?? null)) {
      if (this.hover) setHandleHover(this.hover, false);
      this.hover = hit?.object ?? null;
      if (this.hover) setHandleHover(this.hover, true);
    }
    canvas.style.cursor = hit ? "grab" : "";
    return hit ? handleIdOf(hit.object) : null;
  }

  pointerDown(
    e: PointerEvent,
    camera: THREE.Camera,
    canvas: HTMLElement,
    meshes: THREE.Mesh[],
  ): boolean {
    if (e.button !== 0) return false;
    const hit = this.pickHandle(e, camera, canvas);
    if (!hit) return false;
    const handle = handleIdOf(hit.object);
    if (!handle || !this.visibleKind) return false;
    const { ray } = ndcRay(e, camera, canvas);
    const fwd = cameraForward(camera);
    let origin = vec(0, 0, 0);
    let axis = AXIS_Z;
    let kind = this.visibleKind;
    let featureId = "";
    let faceKey: string | undefined;
    let edgeIndices: number[] = [];
    let pivot = vec(0, 0, 0);

    if (kind === "face-push" && this.faceAnchor && this.selection.planarFace) {
      origin = this.faceAnchor.centroid;
      axis = this.faceAnchor.normal;
      featureId = this.selection.planarFace.featureId;
      faceKey = this.selection.planarFace.faceKey;
      const source = meshes.find((m) => m.userData.featureId === featureId);
      if (source) {
        this.clearGhost();
        this.ghost = buildFaceOffsetGhostMesh(
          source,
          source.userData.faceGroups as Int32Array | undefined,
          faceKey,
        );
        if (this.ghost) {
          this.ghost.userData.featureId = featureId;
          this.scene.add(this.ghost);
        }
      }
    } else if (kind === "edge-blend" && this.edgeAnchor && this.selection.edges[0]) {
      origin = this.edgeAnchor.midpoint;
      axis = this.edgeAnchor.tangent;
      featureId = this.selection.edges[0].featureId;
      edgeIndices = this.selection.edges
        .map((ed) => ed.edgeIndex)
        .filter((n): n is number => n != null && n >= 0);
      this.blendLoop.visible = true;
    } else if (
      (kind === "translate" || kind === "rotate") &&
      this.bodyOrigin &&
      this.selection.bodyFeatureId
    ) {
      origin = this.bodyOrigin;
      pivot = this.bodyOrigin;
      featureId = this.selection.bodyFeatureId;
      const ax = HANDLE_AXIS[handle as keyof typeof HANDLE_AXIS];
      axis = ax ? AXIS_VEC[ax] : AXIS_X;
      const mesh = meshes.find((m) => m.userData.featureId === featureId);
      if (mesh) {
        this.previewMesh = mesh;
        this.previewBase = {
          position: mesh.position.clone(),
          quaternion: mesh.quaternion.clone(),
        };
      }
    } else {
      return false;
    }

    const startT =
      kind === "face-push" || kind === "translate"
        ? (planeDragAlongAxis(ray, origin, axis, fwd) ??
          rayAxisClosestT(ray, origin, axis) ??
          0)
        : 0;
    const planeHit =
      rayPlaneHit(ray, origin, axis) ??
      vecAdd(origin, vecScale(axis, 0));
    const startRadius =
      radiusFromPointToAxis(planeHit, origin, axis) ?? 0;
    const startAngle = 0;

    this.drag = {
      kind,
      handle,
      origin,
      axis,
      startT,
      startAngle,
      startRadius,
      startHit: planeHit,
      featureId,
      faceKey,
      edgeIndices,
      pivot,
      shift: e.shiftKey,
    };
    const hudKind =
      kind === "edge-blend"
        ? "radius"
        : kind === "rotate"
          ? "angle"
          : "distance";
    this.hud = createHudState(hudKind, 0);
    this.updateHudScreen(camera, canvas, origin);
    canvas.style.cursor = "grabbing";
    return true;
  }

  pointerMove(
    e: PointerEvent,
    camera: THREE.Camera,
    canvas: HTMLElement,
  ): boolean {
    if (!this.drag) return false;
    this.drag.shift = e.shiftKey;
    const { ray } = ndcRay(e, camera, canvas);
    const fwd = cameraForward(camera);
    const d = this.drag;
    let live = 0;
    if (d.kind === "face-push" || d.kind === "translate") {
      const t =
        planeDragAlongAxis(ray, d.origin, d.axis, fwd) ??
        rayAxisClosestT(ray, d.origin, d.axis);
      if (t != null) {
        live = snapDistanceMm(t - d.startT, d.shift);
      }
      if (d.kind === "face-push" && this.ghost) {
        this.ghost.position.set(
          d.axis.x * live,
          d.axis.y * live,
          d.axis.z * live,
        );
      }
      if (d.kind === "translate" && this.previewMesh) {
        const base = this.previewBase?.position ?? new THREE.Vector3();
        this.previewMesh.position.set(
          base.x + d.axis.x * live,
          base.y + d.axis.y * live,
          base.z + d.axis.z * live,
        );
      }
    } else if (d.kind === "edge-blend") {
      const hit = rayPlaneHit(ray, d.origin, d.axis);
      if (hit) {
        const r = radiusFromPointToAxis(hit, d.origin, d.axis) ?? 0;
        live = snapRadiusMm(r, d.shift);
      }
      this.blendLoop.visible = live > 0;
      this.blendLoop.position.set(d.origin.x, d.origin.y, d.origin.z);
      this.blendLoop.scale.setScalar(Math.max(live, 0.01));
    } else if (d.kind === "rotate") {
      const hit = rayPlaneHit(ray, d.origin, d.axis);
      if (hit) {
        const ang =
          signedAngleDegAroundAxis(d.startHit, hit, d.origin, d.axis) ?? 0;
        live = snapAngleDeg(ang, d.shift);
      }
      if (this.previewMesh) {
        const q = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(d.axis.x, d.axis.y, d.axis.z),
          (live * Math.PI) / 180,
        );
        const base = this.previewBase?.quaternion ?? new THREE.Quaternion();
        this.previewMesh.quaternion.copy(q.multiply(base));
      }
    }
    this.hud = updateLiveValue(this.hud, live);
    this.updateHudScreen(camera, canvas, d.origin);
    return true;
  }

  pointerUp(): GizmoCommit | null {
    if (!this.drag) return null;
    const result = commitHud(this.hud);
    const drag = this.drag;
    this.finishDrag();
    if (!result.ok) return null;
    return this.commitFrom(drag, result.value);
  }

  commitTyped(): GizmoCommit | null {
    if (!this.drag && this.hud.status !== "typing") return null;
    const result = commitHud(this.hud);
    const drag = this.drag;
    this.finishDrag();
    if (!result.ok || !drag) return null;
    return this.commitFrom(drag, result.value);
  }

  cancel(): boolean {
    if (!this.drag && this.hud.status === "idle") return false;
    this.hud = cancelHud(this.hud);
    this.finishDrag();
    return true;
  }

  private commitFrom(drag: DragState, value: number): GizmoCommit | null {
    if (drag.kind === "face-push" && drag.faceKey) {
      if (Math.abs(value) < 1e-9) return null;
      return {
        kind: "face-push",
        featureId: drag.featureId,
        faceKey: drag.faceKey,
        distanceMm: value,
      };
    }
    if (drag.kind === "edge-blend") {
      if (value <= 0) return null;
      return {
        kind: "edge-blend",
        blend: this.selection.blendKind,
        featureId: drag.featureId,
        edgeIndices: drag.edgeIndices,
        valueMm: value,
      };
    }
    if (drag.kind === "translate") {
      if (Math.abs(value) < 1e-9) return null;
      return {
        kind: "translate",
        featureId: drag.featureId,
        translationMm: vecScale(drag.axis, value),
      };
    }
    if (drag.kind === "rotate") {
      if (Math.abs(value) < 1e-9) return null;
      const ax = HANDLE_AXIS[drag.handle as keyof typeof HANDLE_AXIS] ?? "z";
      return {
        kind: "rotate",
        featureId: drag.featureId,
        axis: ax,
        angleDeg: value,
        pivotMm: drag.pivot,
      };
    }
    return null;
  }

  private finishDrag(): void {
    this.drag = null;
    this.restorePreviewMesh();
    this.clearGhost();
    this.blendLoop.visible = false;
    this.hud = idleHudState(this.hud.kind);
  }

  private chooseKind(sel: GizmoSelection): GizmoKind | null {
    if (sel.transformMode === "translate" && sel.bodyFeatureId) {
      return "translate";
    }
    if (sel.transformMode === "rotate" && sel.bodyFeatureId) {
      return "rotate";
    }
    if (sel.planarFace) return "face-push";
    if (sel.edges.length > 0) return "edge-blend";
    return null;
  }

  private layout(camera: THREE.Camera, canvas: HTMLElement): void {
    const origin =
      this.drag?.origin ??
      this.faceAnchor?.centroid ??
      this.edgeAnchor?.midpoint ??
      this.bodyOrigin;
    if (!origin) return;
    const dist = camera.position.distanceTo(
      new THREE.Vector3(origin.x, origin.y, origin.z),
    );
    const ortho =
      camera instanceof THREE.OrthographicCamera
        ? Math.abs(camera.top - camera.bottom)
        : undefined;
    const s = gizmoWorldScale(dist, ortho);
    const place = (obj: THREE.Object3D, pos: Vec3, dir?: Vec3) => {
      obj.position.set(pos.x, pos.y, pos.z);
      obj.scale.setScalar(s);
      if (dir) {
        obj.quaternion.copy(
          lookRotation(
            new THREE.Vector3(0, 1, 0),
            new THREE.Vector3(dir.x, dir.y, dir.z),
          ),
        );
      }
    };
    if (this.faceArrow.visible && this.faceAnchor) {
      place(this.faceArrow, this.faceAnchor.centroid, this.faceAnchor.normal);
    }
    if (this.radial.visible && this.edgeAnchor) {
      place(this.radial, this.edgeAnchor.midpoint, this.edgeAnchor.tangent);
    }
    if (this.translate.visible && this.bodyOrigin) {
      this.translate.position.set(
        this.bodyOrigin.x,
        this.bodyOrigin.y,
        this.bodyOrigin.z,
      );
      this.translate.scale.setScalar(s);
    }
    if (this.rotate.visible && this.bodyOrigin) {
      this.rotate.position.set(
        this.bodyOrigin.x,
        this.bodyOrigin.y,
        this.bodyOrigin.z,
      );
      this.rotate.scale.setScalar(s);
    }
    if (this.blendLoop.visible && this.edgeAnchor) {
      this.blendLoop.position.set(
        this.edgeAnchor.midpoint.x,
        this.edgeAnchor.midpoint.y,
        this.edgeAnchor.midpoint.z,
      );
      this.blendLoop.quaternion.copy(
        lookRotation(
          new THREE.Vector3(0, 0, 1),
          new THREE.Vector3(
            this.edgeAnchor.tangent.x,
            this.edgeAnchor.tangent.y,
            this.edgeAnchor.tangent.z,
          ),
        ),
      );
    }
    this.updateHudScreen(camera, canvas, origin);
  }

  private updateHudScreen(
    camera: THREE.Camera,
    canvas: HTMLElement,
    origin: Vec3,
  ): void {
    const p = new THREE.Vector3(origin.x, origin.y, origin.z).project(camera);
    this.hudScreen = {
      x: (p.x * 0.5 + 0.5) * canvas.clientWidth,
      y: (-p.y * 0.5 + 0.5) * canvas.clientHeight,
    };
  }

  private pickHandle(
    e: PointerEvent,
    camera: THREE.Camera,
    canvas: HTMLElement,
  ): THREE.Intersection | undefined {
    const { ndc } = ndcRay(e, camera, canvas);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, camera);
    rc.params.Line = { threshold: 0.15 };
    const hits = rc.intersectObject(this.group, true);
    return hits.find((h) => handleIdOf(h.object) != null);
  }

  private clearGhost(): void {
    if (!this.ghost) return;
    this.scene.remove(this.ghost);
    this.ghost.geometry.dispose();
    (this.ghost.material as THREE.Material).dispose();
    this.ghost = null;
  }

  private restorePreviewMesh(): void {
    if (this.previewMesh && this.previewBase) {
      this.previewMesh.position.copy(this.previewBase.position);
      this.previewMesh.quaternion.copy(this.previewBase.quaternion);
    }
    this.previewMesh = null;
    this.previewBase = null;
  }
}

/** Resolve an edge midpoint from a raw polyline (OCCT or rust). */
export function edgeAnchorFromPoints(points: Float32Array): EdgeAnchor | null {
  return edgeAnchorFromPolyline(points);
}
