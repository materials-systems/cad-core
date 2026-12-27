import * as THREE from "three";
import {
  forEachFaceGroup,
  type FaceRef,
} from "../domain/topology";
import { faceRefFromMeshHit, trianglesForFaceKey } from "../kernel3d/pick";

const FACE_HIGHLIGHT = 0x3b82f6;
const FACE_PLANAR = 0x22c55e;
const FACE_HOVER = 0x38bdf8;

export type FaceHighlightKind = "selected" | "hover";

/** Resolve a raycast triangle hit to a FaceRef when the mesh carries faceGroups. */
export function faceRefFromHit(
  featureId: string,
  faceGroups: Int32Array | undefined,
  triangleIndex: number | undefined,
  faceKeys?: string[],
): FaceRef | null {
  return faceRefFromMeshHit(featureId, faceGroups, triangleIndex, faceKeys);
}

/** Triangle indices belonging to one face hash. */
export function trianglesForFaceHash(
  faceGroups: Int32Array | undefined,
  faceHash: number,
  triangleCount?: number,
  faceKeys?: string[],
): number[] {
  if (!faceGroups) return [];
  if (faceKeys && faceKeys.length > 0) {
    return trianglesForFaceKey(
      { faceGroups, faceKeys },
      String(faceHash >>> 0),
      triangleCount,
    );
  }
  const want = faceHash >>> 0;
  const out: number[] = [];
  forEachFaceGroup(
    faceGroups,
    (triStart, triCount, hash) => {
      if ((hash >>> 0) !== want) return;
      for (let t = 0; t < triCount; t++) out.push(triStart + t);
    },
    triangleCount,
  );
  return out;
}

/** Overlay mesh for the selected or hovered face (same positions, subset of triangles). */
export function buildFaceHighlightMesh(
  source: THREE.Mesh,
  faceGroups: Int32Array | undefined,
  faceKey: string,
  planar: boolean,
  kind: FaceHighlightKind = "selected",
): THREE.Mesh | null {
  const faceKeys = source.userData.faceKeys as string[] | undefined;
  const idxAttr = source.geometry.getIndex();
  const nTri = idxAttr ? Math.floor(idxAttr.count / 3) : undefined;
  const tris =
    faceKeys && faceKeys.length > 0
      ? trianglesForFaceKey({ faceGroups, faceKeys }, faceKey, nTri)
      : Number.isFinite(Number(faceKey))
        ? trianglesForFaceHash(faceGroups, Number(faceKey) >>> 0, nTri)
        : [];
  if (tris.length === 0) return null;
  const pos = source.geometry.getAttribute("position");
  const idx = source.geometry.getIndex();
  if (!pos || !idx) return null;

  const positions = new Float32Array(tris.length * 9);
  let w = 0;
  for (const t of tris) {
    const base = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx.getX(base + k);
      positions[w++] = pos.getX(vi);
      positions[w++] = pos.getY(vi);
      positions[w++] = pos.getZ(vi);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  const hover = kind === "hover";
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      color: hover ? FACE_HOVER : planar ? FACE_PLANAR : FACE_HIGHLIGHT,
      transparent: true,
      opacity: hover ? 0.28 : 0.45,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
    }),
  );
  mesh.renderOrder = hover ? 19 : 20;
  mesh.userData.isFaceHighlight = !hover;
  mesh.userData.isFaceHover = hover;
  return mesh;
}

/** Amber translucent clone of a face for offset drag preview (mesh-space ghost). */
export function buildFaceOffsetGhostMesh(
  source: THREE.Mesh,
  faceGroups: Int32Array | undefined,
  faceKey: string,
): THREE.Mesh | null {
  const mesh = buildFaceHighlightMesh(source, faceGroups, faceKey, false);
  if (!mesh) return null;
  const mat = mesh.material as THREE.MeshBasicMaterial;
  mat.color.setHex(0xf59e0b);
  mat.opacity = 0.38;
  mesh.renderOrder = 25;
  mesh.userData.isFaceOffsetGhost = true;
  return mesh;
}
