/**
 * Material assignment for 3D bodies and closed 2D outlines.
 * Appearance-only: hashFeatureSolid must ignore these fields.
 */

import { normalizeCssHex } from "./appearance";
import type {
  CadDocument,
  CadEntity,
  CadMaterial,
  CadMaterialAssignment,
  CadMaterialCategory,
  CadMaterialSnapshot,
  MaterialLibraryConfig,
} from "./types";

export type {
  CadMaterial,
  CadMaterialAssignment,
  CadMaterialCategory,
  CadMaterialSnapshot,
  MaterialLibraryConfig,
};

/** Default PBR when no material is assigned (matches Viewport3D shaded green). */
export const DEFAULT_MATERIAL_PBR = {
  roughness: 0.38,
  metalness: 0.22,
  opacity: 1,
} as const;

export const MATERIAL_CATEGORIES: readonly CadMaterialCategory[] = [
  "metal",
  "wood",
  "polymer",
  "glass",
  "mineral",
  "elastomer",
  "other",
] as const;

/** Built-in generic catalog — no network, no product branding. */
export const DEFAULT_CAD_MATERIALS: readonly CadMaterial[] = [
  {
    id: "aluminum-6061",
    name: "Aluminum 6061",
    category: "metal",
    color: "#c0c5c9",
    roughness: 0.32,
    metalness: 0.9,
    densityKgM3: 2700,
  },
  {
    id: "mild-steel",
    name: "Mild Steel",
    category: "metal",
    color: "#8a8f94",
    roughness: 0.45,
    metalness: 0.85,
    densityKgM3: 7850,
  },
  {
    id: "stainless-steel-304",
    name: "Stainless Steel 304",
    category: "metal",
    color: "#b8bec4",
    roughness: 0.28,
    metalness: 0.92,
    densityKgM3: 8000,
  },
  {
    id: "brass",
    name: "Brass",
    category: "metal",
    color: "#c4a35a",
    roughness: 0.3,
    metalness: 0.9,
    densityKgM3: 8500,
  },
  {
    id: "oak-wood",
    name: "Oak Wood",
    category: "wood",
    color: "#b07a3a",
    roughness: 0.75,
    metalness: 0,
    densityKgM3: 750,
  },
  {
    id: "birch-plywood",
    name: "Birch Plywood",
    category: "wood",
    color: "#d4b483",
    roughness: 0.7,
    metalness: 0,
    densityKgM3: 680,
  },
  {
    id: "abs-plastic",
    name: "ABS Plastic",
    category: "polymer",
    color: "#ececec",
    roughness: 0.5,
    metalness: 0,
    densityKgM3: 1040,
  },
  {
    id: "polycarbonate",
    name: "Polycarbonate",
    category: "polymer",
    color: "#d8e8f0",
    roughness: 0.22,
    metalness: 0,
    opacity: 0.55,
    densityKgM3: 1200,
  },
  {
    id: "clear-glass",
    name: "Clear Glass",
    category: "glass",
    color: "#c8e0ee",
    roughness: 0.05,
    metalness: 0,
    opacity: 0.22,
    densityKgM3: 2500,
  },
  {
    id: "concrete",
    name: "Concrete",
    category: "mineral",
    color: "#9a9a94",
    roughness: 0.9,
    metalness: 0,
    densityKgM3: 2400,
  },
  {
    id: "silicone-rubber",
    name: "Silicone Rubber",
    category: "elastomer",
    color: "#4a4a4a",
    roughness: 0.62,
    metalness: 0,
    densityKgM3: 1130,
  },
];

export function snapshotMaterial(mat: CadMaterial): CadMaterialSnapshot {
  return {
    id: mat.id,
    name: mat.name,
    color: mat.color,
    roughness: mat.roughness,
    metalness: mat.metalness,
    ...(mat.opacity != null ? { opacity: mat.opacity } : {}),
    ...(mat.densityKgM3 != null ? { densityKgM3: mat.densityKgM3 } : {}),
    ...(mat.libraryUrl ? { libraryUrl: mat.libraryUrl } : {}),
  };
}

export function materialFromSnapshot(
  snap: CadMaterialSnapshot,
  category: CadMaterialCategory = "other",
): CadMaterial {
  return {
    id: snap.id,
    name: snap.name,
    category,
    color: snap.color,
    roughness: snap.roughness,
    metalness: snap.metalness,
    opacity: snap.opacity,
    densityKgM3: snap.densityKgM3,
    libraryUrl: snap.libraryUrl,
  };
}

export function isClosedOutlineEntity(e: CadEntity): boolean {
  if (
    e.type === "rect" ||
    e.type === "circle" ||
    e.type === "ellipse" ||
    e.type === "pill"
  ) {
    return true;
  }
  if (e.type === "polyline") return e.closed && e.vertices.length >= 3;
  if (e.type === "spline") return !!e.closed && e.controlPoints.length >= 3;
  return false;
}

/** Closed 2D outlines can take a material; open curves cannot. */
export function entityAcceptsMaterial(e: CadEntity): boolean {
  return isClosedOutlineEntity(e);
}

export function parseMaterialAssignment(
  raw: unknown,
): CadMaterialAssignment | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  return raw as CadMaterialAssignment;
}

export function bodyMaterialAssignmentOf(
  doc: CadDocument,
  featureId: string,
): CadMaterialAssignment | undefined {
  return parseMaterialAssignment(doc.materials?.[featureId]);
}

export function entityMaterialAssignmentOf(
  entity: CadEntity,
): CadMaterialAssignment | undefined {
  if (!entity.materialId && !entity.materialSnapshot) return undefined;
  return {
    materialId: entity.materialId,
    materialSnapshot: entity.materialSnapshot,
  };
}

export function findMaterialById(
  catalog: readonly CadMaterial[],
  id: string | undefined | null,
): CadMaterial | undefined {
  if (!id) return undefined;
  return catalog.find((m) => m.id === id);
}

/**
 * Resolve a stored assignment to a display material.
 * Snapshot wins (portability); catalog fills in when snapshot is missing.
 */
export function resolveAssignedMaterial(
  assignment: CadMaterialAssignment | undefined,
  catalog: readonly CadMaterial[] = DEFAULT_CAD_MATERIALS,
): CadMaterial | null {
  if (!assignment) return null;
  const fromCatalog = findMaterialById(catalog, assignment.materialId);
  if (assignment.materialSnapshot) {
    const snap = assignment.materialSnapshot;
    const hex = normalizeCssHex(snap.color) ?? snap.color;
    return {
      id: snap.id || assignment.materialId || fromCatalog?.id || "",
      name: snap.name || fromCatalog?.name || "Material",
      category: fromCatalog?.category ?? "other",
      color: hex,
      roughness: snap.roughness,
      metalness: snap.metalness,
      opacity: snap.opacity ?? fromCatalog?.opacity,
      densityKgM3: snap.densityKgM3 ?? fromCatalog?.densityKgM3,
      libraryUrl: snap.libraryUrl ?? fromCatalog?.libraryUrl,
      metadata: fromCatalog?.metadata,
    };
  }
  return fromCatalog ?? null;
}

export function resolveBodyMaterial(
  doc: CadDocument,
  featureId: string,
  catalog: readonly CadMaterial[] = DEFAULT_CAD_MATERIALS,
): CadMaterial | null {
  return resolveAssignedMaterial(bodyMaterialAssignmentOf(doc, featureId), catalog);
}

export function resolveEntityMaterial(
  entity: CadEntity,
  catalog: readonly CadMaterial[] = DEFAULT_CAD_MATERIALS,
): CadMaterial | null {
  return resolveAssignedMaterial(entityMaterialAssignmentOf(entity), catalog);
}

function compactMaterials(
  materials: Record<string, CadMaterialAssignment> | undefined,
): Record<string, CadMaterialAssignment> | undefined {
  if (!materials) return undefined;
  const keys = Object.keys(materials);
  if (keys.length === 0) return undefined;
  return materials;
}

function writeAssignment(
  existing: CadMaterialAssignment | undefined,
  material: CadMaterial | null,
): CadMaterialAssignment | undefined {
  const extras: CadMaterialAssignment = { ...(existing ?? {}) };
  delete extras.materialId;
  delete extras.materialSnapshot;
  if (!material) {
    return Object.keys(extras).length > 0 ? extras : undefined;
  }
  return {
    ...extras,
    materialId: material.id,
    materialSnapshot: snapshotMaterial(material),
  };
}

/** Set or clear a body material. Does not touch geometry hashes. */
export function setBodyMaterial(
  doc: CadDocument,
  featureId: string,
  material: CadMaterial | null,
): CadDocument {
  const materials = { ...(doc.materials ?? {}) };
  const next = writeAssignment(materials[featureId], material);
  if (next) materials[featureId] = next;
  else delete materials[featureId];
  return { ...doc, materials: compactMaterials(materials) };
}

export function setEntityMaterial(
  doc: CadDocument,
  entityId: string,
  material: CadMaterial | null,
): CadDocument {
  const entity = doc.entities[entityId];
  if (!entity) return doc;
  if (material && !entityAcceptsMaterial(entity)) return doc;
  if (!material) {
    if (!entity.materialId && !entity.materialSnapshot) return doc;
    const { materialId: _id, materialSnapshot: _snap, ...rest } = entity;
    return {
      ...doc,
      entities: { ...doc.entities, [entityId]: rest as CadEntity },
    };
  }
  return {
    ...doc,
    entities: {
      ...doc.entities,
      [entityId]: {
        ...entity,
        materialId: material.id,
        materialSnapshot: snapshotMaterial(material),
      },
    },
  };
}

/** Drop material records whose feature no longer exists. */
export function pruneBodyMaterials(doc: CadDocument): CadDocument {
  const materials = doc.materials;
  if (!materials) return doc;
  const features = doc.features ?? {};
  let changed = false;
  const next: Record<string, CadMaterialAssignment> = {};
  for (const [id, rec] of Object.entries(materials)) {
    if (features[id]) next[id] = rec;
    else changed = true;
  }
  if (!changed) return doc;
  return { ...doc, materials: compactMaterials(next) };
}

/** kg = mm³ × 10⁻⁹ × kg/m³ */
export function massKgFromVolumeMm3(
  volumeMm3: number,
  densityKgM3: number,
): number {
  return volumeMm3 * 1e-9 * densityKgM3;
}

export function estimatedBodyMassKg(
  volumeMm3: number | null | undefined,
  material: CadMaterial | null,
): number | null {
  if (volumeMm3 == null || !Number.isFinite(volumeMm3) || volumeMm3 <= 0) {
    return null;
  }
  const density = material?.densityKgM3;
  if (density == null || !Number.isFinite(density) || density <= 0) return null;
  return massKgFromVolumeMm3(volumeMm3, density);
}

/** Format a mass in g when below 1 kg, otherwise kg. */
export function formatMassKg(massKg: number): string {
  if (!Number.isFinite(massKg)) return "—";
  const abs = Math.abs(massKg);
  if (abs < 1) {
    const grams = massKg * 1000;
    const digits = Math.abs(grams) < 10 ? 2 : 1;
    return `${grams.toFixed(digits)} g`;
  }
  const digits = abs < 100 ? 2 : 1;
  return `${massKg.toFixed(digits)} kg`;
}

export function formatDensityKgM3(densityKgM3: number): string {
  if (!Number.isFinite(densityKgM3)) return "—";
  return `${Math.round(densityKgM3)} kg/m³`;
}

export function filterMaterials(
  catalog: readonly CadMaterial[],
  query: string,
): CadMaterial[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...catalog];
  return catalog.filter((m) => {
    const hay = `${m.id} ${m.name} ${m.category}`.toLowerCase();
    return hay.includes(q);
  });
}

export function groupMaterialsByCategory(
  catalog: readonly CadMaterial[],
): Array<{ category: CadMaterialCategory; items: CadMaterial[] }> {
  const buckets = new Map<CadMaterialCategory, CadMaterial[]>();
  for (const cat of MATERIAL_CATEGORIES) buckets.set(cat, []);
  for (const m of catalog) {
    const list = buckets.get(m.category) ?? buckets.get("other")!;
    list.push(m);
  }
  return MATERIAL_CATEGORIES.filter((c) => (buckets.get(c)?.length ?? 0) > 0).map(
    (category) => ({ category, items: buckets.get(category)! }),
  );
}

export type ResolvedMaterialLibrary = {
  catalog: CadMaterial[];
  searchMaterials?: (query: string) => Promise<CadMaterial[]>;
  libraryUrl?: string;
  libraryLabel?: string;
};

export function resolveMaterialLibrary(
  config?: MaterialLibraryConfig | null,
): ResolvedMaterialLibrary {
  const catalog =
    config?.materials && config.materials.length > 0
      ? config.materials
      : [...DEFAULT_CAD_MATERIALS];
  return {
    catalog,
    searchMaterials: config?.searchMaterials,
    libraryUrl: config?.libraryUrl,
    libraryLabel: config?.libraryLabel,
  };
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export type MaterialPbr = {
  color: string;
  roughness: number;
  metalness: number;
  opacity: number;
};

export function materialPbr(mat: CadMaterial | null): MaterialPbr {
  if (!mat) {
    return {
      color: "#6bcf8e",
      roughness: DEFAULT_MATERIAL_PBR.roughness,
      metalness: DEFAULT_MATERIAL_PBR.metalness,
      opacity: DEFAULT_MATERIAL_PBR.opacity,
    };
  }
  return {
    color: normalizeCssHex(mat.color) ?? mat.color,
    roughness: clamp01(mat.roughness),
    metalness: clamp01(mat.metalness),
    opacity: clamp01(mat.opacity ?? 1),
  };
}

export function cssHexToRgba(hex: string, alpha: number): string {
  const n = normalizeCssHex(hex);
  const a = clamp01(alpha);
  if (!n) return `rgba(107, 207, 142, ${a})`;
  const r = parseInt(n.slice(1, 3), 16);
  const g = parseInt(n.slice(3, 5), 16);
  const b = parseInt(n.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** Subtle 2D fill alpha so the outline stays the primary stroke. */
export const MATERIAL_FILL_ALPHA = 0.18;
