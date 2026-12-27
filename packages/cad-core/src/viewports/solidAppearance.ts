/**
 * Apply document appearance onto tessellated solid meshes (shaded view).
 * Line view parks the original material and is left alone here.
 */

import * as THREE from "three";
import {
  bodyColorOf,
  cssHexToNumber,
  DEFAULT_BODY_COLOR,
  faceColorOf,
  knownFaceKeysFromGroups,
} from "../domain/appearance";
import {
  materialPbr,
  resolveBodyMaterial,
  type MaterialPbr,
} from "../domain/materials";
import { faceKeyFromHash, forEachFaceGroup } from "../domain/topology";
import type { CadDocument } from "../domain/types";
import { retargetParkedOriginal } from "./parkedMaterials";

export const SOLID_COLOR = 0x6bcf8e;
export const SOLID_SELECTED = 0x4a9eff;

function makePhysical(
  hex: number,
  selected: boolean,
  pbr?: MaterialPbr,
): THREE.MeshPhysicalMaterial {
  const opacity = pbr?.opacity ?? 1;
  const metalness = pbr?.metalness ?? 0.22;
  const roughness = pbr?.roughness ?? 0.38;
  const glassLike = metalness < 0.05 && opacity < 0.85;
  return new THREE.MeshPhysicalMaterial({
    color: hex,
    metalness,
    roughness,
    clearcoat: metalness > 0.4 ? 0.35 : 0,
    clearcoatRoughness: 0.4,
    side: THREE.DoubleSide,
    wireframe: false,
    emissive: selected ? 0x0a2860 : 0x000000,
    emissiveIntensity: selected ? 0.35 : 0,
    transparent: opacity < 0.999,
    opacity,
    transmission: glassLike ? Math.max(0, 1 - opacity) : 0,
    thickness: glassLike ? 1.2 : 0,
  });
}

function bodyPbr(doc: CadDocument, featureId: string): MaterialPbr | undefined {
  const mat = resolveBodyMaterial(doc, featureId);
  return mat ? materialPbr(mat) : undefined;
}

function bodyDisplayHex(doc: CadDocument, featureId: string): string {
  const custom = bodyColorOf(doc, featureId);
  if (custom) return custom;
  const pbr = bodyPbr(doc, featureId);
  if (pbr) return pbr.color;
  return DEFAULT_BODY_COLOR;
}

function faceDisplayHex(
  doc: CadDocument,
  featureId: string,
  faceKey: string,
  known: Set<string>,
): string {
  const stored = faceColorOf(doc, featureId, faceKey);
  if (stored && known.has(faceKey)) return stored;
  return bodyDisplayHex(doc, featureId);
}

function disposeMaterials(
  mat: THREE.Material | THREE.Material[] | undefined,
  keep: THREE.Material | THREE.Material[] | undefined,
): void {
  if (!mat) return;
  const keepSet = new Set(
    keep ? (Array.isArray(keep) ? keep : [keep]) : [],
  );
  const list = Array.isArray(mat) ? mat : [mat];
  for (const m of list) {
    if (!keepSet.has(m)) m.dispose();
  }
}

function assignMaterials(
  mesh: THREE.Mesh,
  next: THREE.Material | THREE.Material[],
): void {
  if (retargetParkedOriginal(mesh, next)) return;
  const prev = mesh.material;
  mesh.material = next;
  disposeMaterials(prev, next);
}

function applyGroups(
  geo: THREE.BufferGeometry,
  faceGroups: Int32Array,
  colorOf: (faceKey: string) => string,
  pbr?: MaterialPbr,
  faceKeys?: string[],
): THREE.MeshPhysicalMaterial[] {
  geo.clearGroups();
  const index = new Map<string, number>();
  const materials: THREE.MeshPhysicalMaterial[] = [];
  const matFor = (hex: string) => {
    let i = index.get(hex);
    if (i == null) {
      i = materials.length;
      index.set(hex, i);
      materials.push(makePhysical(cssHexToNumber(hex), false, pbr));
    }
    return i;
  };
  const nTri = geo.index ? Math.floor(geo.index.count / 3) : 0;
  forEachFaceGroup(
    faceGroups,
    (triStart, triCount, hash, groupIndex) => {
      const faceKey =
        (faceKeys && faceKeys[groupIndex]) || faceKeyFromHash(hash);
      geo.addGroup(triStart * 3, triCount * 3, matFor(colorOf(faceKey)));
    },
    nTri,
  );
  return materials;
}

/** Paint one solid mesh from document appearance (or selection highlight). */
export function paintSolidMesh(
  mesh: THREE.Mesh,
  doc: CadDocument,
  selected: boolean,
): void {
  if (mesh.userData.simulationOverlay) return; // heatmap owns the display material
  const featureId = mesh.userData.featureId as string | undefined;
  if (!featureId) return;
  const pbr = bodyPbr(doc, featureId);
  const body = bodyDisplayHex(doc, featureId);
  mesh.userData.baseColor = cssHexToNumber(body);
  if (selected) {
    const geo = mesh.geometry;
    geo.clearGroups();
    assignMaterials(mesh, makePhysical(SOLID_SELECTED, true, pbr));
    return;
  }
  const groups = mesh.userData.faceGroups as Int32Array | undefined;
  const faceKeys = mesh.userData.faceKeys as string[] | undefined;
  const known =
    faceKeys && faceKeys.length > 0
      ? new Set(faceKeys)
      : knownFaceKeysFromGroups(groups);
  if (!groups || groups.length < 3) {
    mesh.geometry.clearGroups();
    assignMaterials(mesh, makePhysical(cssHexToNumber(body), false, pbr));
    return;
  }
  let anyFaceOverride = false;
  for (const key of known) {
    if (faceDisplayHex(doc, featureId, key, known) !== body) {
      anyFaceOverride = true;
      break;
    }
  }
  if (!anyFaceOverride) {
    mesh.geometry.clearGroups();
    assignMaterials(mesh, makePhysical(cssHexToNumber(body), false, pbr));
    return;
  }
  const materials = applyGroups(
    mesh.geometry,
    groups,
    (faceKey) => faceDisplayHex(doc, featureId, faceKey, known),
    pbr,
    faceKeys,
  );
  assignMaterials(
    mesh,
    materials.length === 1 ? materials[0]! : materials,
  );
}

export function paintSolidMeshes(
  meshes: THREE.Mesh[],
  doc: CadDocument,
  selectedFeatureIds: ReadonlySet<string> | string | null,
): void {
  const ids =
    selectedFeatureIds instanceof Set
      ? selectedFeatureIds
      : selectedFeatureIds
        ? new Set([selectedFeatureIds])
        : new Set<string>();
  for (const mesh of meshes) {
    const id = mesh.userData.featureId as string | undefined;
    paintSolidMesh(mesh, doc, !!id && ids.has(id));
  }
}

/**
 * Subtle Instant3D hover glow. Skips meshes already painted as selected.
 */
export function applySolidHover(
  meshes: THREE.Mesh[],
  hoverFeatureId: string | null,
  selectedFeatureIds: ReadonlySet<string>,
): void {
  for (const mesh of meshes) {
    const id = mesh.userData.featureId as string | undefined;
    if (!id || selectedFeatureIds.has(id)) continue;
    const hovered = hoverFeatureId === id;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!(m instanceof THREE.MeshPhysicalMaterial)) continue;
      m.emissive.setHex(hovered ? 0x0a2860 : 0x000000);
      m.emissiveIntensity = hovered ? 0.18 : 0;
    }
  }
}

export function applyWireframe(meshes: THREE.Mesh[], on: boolean) {
  for (const mesh of meshes) {
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m instanceof THREE.MeshPhysicalMaterial) m.wireframe = on;
      }
    } else if (mat instanceof THREE.MeshPhysicalMaterial) {
      mat.wireframe = on;
    }
  }
}
