/**
 * Three.js handle meshes for contextual gizmos. Depth-test off so handles
 * stay visible on the selected geometry (Plasticity-style overlay).
 */
import * as THREE from "three";
import type { GizmoHandleId } from "./types";

export const COLOR_X = 0xef4444;
export const COLOR_Y = 0x22c55e;
export const COLOR_Z = 0x3b82f6;
export const COLOR_FACE = 0xf8fafc;
export const COLOR_FACE_SHAFT = 0x38bdf8;
export const COLOR_EDGE = 0xf59e0b;
export const COLOR_HOVER = 0xffffff;

const HANDLE = "gizmoHandle";

function overlayMat(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

function mark(
  obj: THREE.Object3D,
  handle: GizmoHandleId,
  color: number,
): void {
  obj.userData[HANDLE] = handle;
  obj.userData.gizmoColor = color;
  obj.renderOrder = 80;
  obj.traverse((child) => {
    child.userData[HANDLE] = handle;
    child.userData.gizmoColor = color;
    child.renderOrder = 80;
  });
}

export function handleIdOf(obj: THREE.Object3D): GizmoHandleId | null {
  const id = obj.userData[HANDLE];
  return typeof id === "string" ? (id as GizmoHandleId) : null;
}

export function setHandleHover(obj: THREE.Object3D, hover: boolean): void {
  obj.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const mat = child.material;
    if (Array.isArray(mat) || !(mat instanceof THREE.MeshBasicMaterial)) return;
    const base = (child.userData.gizmoColor as number | undefined) ?? COLOR_FACE;
    mat.color.setHex(hover ? COLOR_HOVER : base);
  });
}

export function createFaceArrow(): THREE.Group {
  const g = new THREE.Group();
  g.name = "gizmo-face-arrow";
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.06, 0.72, 12),
    overlayMat(COLOR_FACE_SHAFT),
  );
  shaft.position.y = 0.36;
  const head = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.32, 16),
    overlayMat(COLOR_FACE),
  );
  head.position.y = 0.88;
  g.add(shaft, head);
  g.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
  );
  mark(g, "face-arrow", COLOR_FACE);
  return g;
}

export function createRadialHandle(): THREE.Group {
  const g = new THREE.Group();
  g.name = "gizmo-edge-radial";
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.55, 0.055, 10, 48),
    overlayMat(COLOR_EDGE, 0.95),
  );
  const knob = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 16, 12),
    overlayMat(COLOR_EDGE),
  );
  knob.position.set(0.55, 0, 0);
  g.add(ring, knob);
  mark(g, "edge-radial", COLOR_EDGE);
  return g;
}

function axisArrow(handle: GizmoHandleId, color: number): THREE.Group {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 0.7, 10),
    overlayMat(color),
  );
  shaft.position.y = 0.35;
  const head = new THREE.Mesh(
    new THREE.ConeGeometry(0.13, 0.28, 14),
    overlayMat(color),
  );
  head.position.y = 0.84;
  g.add(shaft, head);
  mark(g, handle, color);
  return g;
}

export function createTranslateGizmo(): THREE.Group {
  const root = new THREE.Group();
  root.name = "gizmo-translate";
  const x = axisArrow("tx", COLOR_X);
  x.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(1, 0, 0),
  );
  const y = axisArrow("ty", COLOR_Y);
  const z = axisArrow("tz", COLOR_Z);
  z.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
  );
  root.add(x, y, z);
  return root;
}

function axisRing(handle: GizmoHandleId, color: number): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.85, 0.04, 8, 64),
    overlayMat(color, 0.92),
  );
  mark(ring, handle, color);
  return ring;
}

export function createRotateGizmo(): THREE.Group {
  const root = new THREE.Group();
  root.name = "gizmo-rotate";
  const rx = axisRing("rx", COLOR_X);
  rx.rotation.y = Math.PI / 2;
  const ry = axisRing("ry", COLOR_Y);
  ry.rotation.x = Math.PI / 2;
  const rz = axisRing("rz", COLOR_Z);
  root.add(rx, ry, rz);
  return root;
}

export function createFaceGhostMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

export function createBlendPreviewLoop(color = COLOR_EDGE): THREE.Line {
  const pts: THREE.Vector3[] = [];
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const line = new THREE.Line(
    geo,
    new THREE.LineBasicMaterial({
      color,
      depthTest: false,
      toneMapped: false,
    }),
  );
  line.renderOrder = 81;
  line.visible = false;
  return line;
}

export function disposeGroup(group: THREE.Object3D, scene: THREE.Scene | null): void {
  scene?.remove(group);
  group.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
      child.geometry.dispose();
      const mat = child.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else (mat as THREE.Material).dispose();
    }
  });
}
