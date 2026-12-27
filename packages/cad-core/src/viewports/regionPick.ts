/**
 * GPU pick-buffer for Shift+drag rectangle / lasso.
 * Front-most fragment wins, so occluded faces are not selected.
 */

import * as THREE from "three";
import { sketchOwningEntity } from "../domain/inspectorSelection";
import {
  collectIdsInsideShape,
  packPickId,
  pointInRegion,
  regionBounds,
  type RegionShape,
} from "../domain/regionSelect";
import type { SceneSelectionItem } from "../domain/sceneSelection";
import { faceKeyFromHash } from "../domain/topology";
import type { SelectionFilter } from "../domain/topology";
import type { CadDocument } from "../domain/types";

type SavedMesh = {
  mesh: THREE.Mesh;
  material: THREE.Material | THREE.Material[];
  groups: Array<{ start: number; count: number; materialIndex: number }>;
};

function scaleShape(shape: RegionShape, sx: number, sy: number): RegionShape {
  if (shape.kind === "rect") {
    return {
      kind: "rect",
      x0: shape.x0 * sx,
      y0: shape.y0 * sy,
      x1: shape.x1 * sx,
      y1: shape.y1 * sy,
    };
  }
  return {
    kind: "lasso",
    points: shape.points.map((p) => ({ x: p.x * sx, y: p.y * sy })),
  };
}

function flipRows(src: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * 4;
  const dst = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    dst.set(
      src.subarray((height - 1 - y) * stride, (height - y) * stride),
      y * stride,
    );
  }
  return dst;
}

function pickMaterial(id: number): THREE.MeshBasicMaterial {
  const [r, g, b] = packPickId(id);
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(r / 255, g / 255, b / 255),
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
    wireframe: false,
  });
}

/**
 * Render an ID buffer of visible solids and return scene items whose
 * front-most fragment lies inside `shape` (CSS pixels, canvas-relative).
 */
export function pickItemsInRegion(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  meshes: THREE.Mesh[],
  sketchLines: THREE.Line[],
  shape: RegionShape,
  filter: SelectionFilter,
  doc: CadDocument,
): SceneSelectionItem[] {
  if (filter === "edge") return [];
  const bounds = regionBounds(shape);
  if (!bounds) return [];
  if (bounds.maxX - bounds.minX < 1 && bounds.maxY - bounds.minY < 1) {
    return [];
  }
  if (filter === "sketch") {
    return pickSketchesInRegion(camera, renderer, meshes, sketchLines, shape, doc);
  }

  const canvas = renderer.domElement;
  const cssW = Math.max(1, canvas.clientWidth);
  const cssH = Math.max(1, canvas.clientHeight);
  const bufSize = new THREE.Vector2();
  renderer.getDrawingBufferSize(bufSize);
  const sx = bufSize.x / cssW;
  const sy = bufSize.y / cssH;
  const scaled = scaleShape(shape, sx, sy);
  const sb = regionBounds(scaled);
  if (!sb) return [];
  const x0 = Math.max(0, Math.floor(sb.minX));
  const y0 = Math.max(0, Math.floor(sb.minY));
  const x1 = Math.min(bufSize.x, Math.ceil(sb.maxX) + 1);
  const y1 = Math.min(bufSize.y, Math.ceil(sb.maxY) + 1);
  const rw = x1 - x0;
  const rh = y1 - y0;
  if (rw < 1 || rh < 1) return [];

  const idOf = new Map<number, SceneSelectionItem>();
  const saved: SavedMesh[] = [];
  const created: THREE.Material[] = [];
  const pickSet = new Set<THREE.Mesh>();
  let nextId = 1;

  for (const mesh of meshes) {
    const featureId = mesh.userData.featureId as string | undefined;
    if (!featureId) continue;
    if (filter === "face") {
      const groups = mesh.userData.faceGroups as Int32Array | undefined;
      if (!groups || groups.length < 3) continue;
      saved.push({
        mesh,
        material: mesh.material,
        groups: mesh.geometry.groups.map((g) => ({
          start: g.start,
          count: g.count,
          materialIndex: g.materialIndex ?? 0,
        })),
      });
      mesh.geometry.clearGroups();
      const mats: THREE.MeshBasicMaterial[] = [];
      for (let i = 0; i + 2 < groups.length; i += 3) {
        const id = nextId++;
        const mat = pickMaterial(id);
        created.push(mat);
        mats.push(mat);
        mesh.geometry.addGroup(
          groups[i]! * 3,
          groups[i + 1]! * 3,
          mats.length - 1,
        );
        const faceKeys = mesh.userData.faceKeys as string[] | undefined;
        const groupIndex = i / 3;
        idOf.set(id, {
          kind: "face",
          featureId,
          faceKey:
            faceKeys?.[groupIndex] ?? faceKeyFromHash(groups[i + 2]!),
        });
      }
      if (mats.length === 0) continue;
      mesh.material = mats.length === 1 ? mats[0]! : mats;
      pickSet.add(mesh);
      continue;
    }
    saved.push({
      mesh,
      material: mesh.material,
      groups: mesh.geometry.groups.map((g) => ({
        start: g.start,
        count: g.count,
        materialIndex: g.materialIndex ?? 0,
      })),
    });
    mesh.geometry.clearGroups();
    const id = nextId++;
    const mat = pickMaterial(id);
    created.push(mat);
    mesh.material = mat;
    idOf.set(id, { kind: "body", featureId });
    pickSet.add(mesh);
  }

  if (idOf.size === 0) {
    for (const s of saved) {
      s.mesh.geometry.clearGroups();
      for (const g of s.groups) {
        s.mesh.geometry.addGroup(g.start, g.count, g.materialIndex);
      }
      s.mesh.material = s.material;
    }
    for (const m of created) m.dispose();
    return [];
  }

  const hidden: THREE.Object3D[] = [];
  scene.traverse((obj) => {
    if (obj === scene) return;
    if (obj instanceof THREE.Light) return;
    if (obj instanceof THREE.Mesh && pickSet.has(obj)) return;
    if (obj.visible) {
      obj.visible = false;
      hidden.push(obj);
    }
  });

  const prevBg = scene.background;
  const prevFog = scene.fog;
  const prevOutput = renderer.outputColorSpace;
  const prevTone = renderer.toneMapping;
  scene.background = new THREE.Color(0x000000);
  scene.fog = null;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const rt = new THREE.WebGLRenderTarget(bufSize.x, bufSize.y, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    type: THREE.UnsignedByteType,
  });

  try {
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    const glY = bufSize.y - y0 - rh;
    const raw = new Uint8Array(rw * rh * 4);
    renderer.readRenderTargetPixels(rt, x0, glY, rw, rh, raw);
    const ids = collectIdsInsideShape(
      flipRows(raw, rw, rh),
      rw,
      rh,
      x0,
      y0,
      scaled,
    );
    const out: SceneSelectionItem[] = [];
    for (const id of ids) {
      const item = idOf.get(id);
      if (item) out.push(item);
    }
    return out;
  } finally {
    renderer.setRenderTarget(null);
    renderer.outputColorSpace = prevOutput;
    renderer.toneMapping = prevTone;
    scene.background = prevBg;
    scene.fog = prevFog;
    for (const obj of hidden) obj.visible = true;
    for (const s of saved) {
      s.mesh.geometry.clearGroups();
      for (const g of s.groups) {
        s.mesh.geometry.addGroup(g.start, g.count, g.materialIndex);
      }
      s.mesh.material = s.material;
    }
    for (const m of created) m.dispose();
    rt.dispose();
  }
}

function pickSketchesInRegion(
  camera: THREE.Camera,
  renderer: THREE.WebGLRenderer,
  meshes: THREE.Mesh[],
  sketchLines: THREE.Line[],
  shape: RegionShape,
  doc: CadDocument,
): SceneSelectionItem[] {
  const canvas = renderer.domElement;
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  const ndc = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const seen = new Set<string>();
  const out: SceneSelectionItem[] = [];
  for (const line of sketchLines) {
    if (!line.userData.isProfile) continue;
    const entId = line.userData.sketchEntityId as string | undefined;
    if (!entId) continue;
    const sk = sketchOwningEntity(doc, entId);
    if (!sk || seen.has(sk.id)) continue;
    const pos = line.geometry.getAttribute("position");
    if (!pos) continue;
    let visibleInside = false;
    for (let i = 0; i < pos.count; i++) {
      ndc.set(pos.getX(i), pos.getY(i), pos.getZ(i)).project(camera);
      if (ndc.z < -1 || ndc.z > 1) continue;
      const sx = (ndc.x * 0.5 + 0.5) * w;
      const sy = (-ndc.y * 0.5 + 0.5) * h;
      if (!pointInRegion({ x: sx, y: sy }, shape)) continue;
      raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
      const hits = raycaster.intersectObjects(meshes, false);
      const vert = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
      const vertDist = vert.distanceTo(camera.position);
      const blocker = hits[0];
      if (blocker && blocker.distance + 0.05 < vertDist) continue;
      visibleInside = true;
      break;
    }
    if (!visibleInside) continue;
    seen.add(sk.id);
    out.push({ kind: "sketch", featureId: sk.id });
  }
  return out;
}
