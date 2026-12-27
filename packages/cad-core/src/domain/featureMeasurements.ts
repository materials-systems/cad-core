/**
 * Instant3D-style measurement callouts for solid features and body bounds.
 * Pure data — the store still commits through patchFeature.
 */

import type { EntityFieldKind } from "./entityEdit";
import { formatFieldValue } from "./entityEdit";
import type { CadFeature, Unit } from "./types";

export type Vec3 = { x: number; y: number; z: number };

export type BodyBounds = {
  featureId: string;
  min: Vec3;
  max: Vec3;
};

export type FeatureMeasurement = {
  id: string;
  /** Feature id, or `__bbox__` for a multi-body envelope. */
  featureId: string;
  fieldId: string;
  kind: EntityFieldKind;
  value: number;
  label: string;
  editable: boolean;
  at: Vec3;
};

const MIN = 1e-4;

function centerOf(b: BodyBounds): Vec3 {
  return {
    x: (b.min.x + b.max.x) / 2,
    y: (b.min.y + b.max.y) / 2,
    z: (b.min.z + b.max.z) / 2,
  };
}

function unionBounds(boxes: readonly BodyBounds[]): BodyBounds | null {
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
  return {
    featureId: boxes.length === 1 ? boxes[0]!.featureId : "__bbox__",
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
  };
}

function param(
  featureId: string,
  fieldId: string,
  label: string,
  value: number,
  kind: EntityFieldKind,
  at: Vec3,
  editable: boolean,
): FeatureMeasurement {
  return {
    id: `${featureId}:${fieldId}`,
    featureId,
    fieldId,
    kind,
    value,
    label,
    editable,
    at,
  };
}

function isBound(
  feature: CadFeature,
  fieldId: string,
): boolean {
  const rec = feature as unknown as Record<string, unknown>;
  if (fieldId === "depthMm") return typeof rec.depthParamId === "string";
  if (fieldId === "depth2Mm") return typeof rec.depth2ParamId === "string";
  if (fieldId === "radiusMm") return typeof rec.radiusParamId === "string";
  if (fieldId === "distanceMm") return typeof rec.distanceParamId === "string";
  if (fieldId === "diameterMm") return typeof rec.diameterParamId === "string";
  if (fieldId === "thicknessMm") return typeof rec.thicknessParamId === "string";
  if (fieldId === "spacingXMm") return typeof rec.spacingXParamId === "string";
  if (fieldId === "spacingYMm") return typeof rec.spacingYParamId === "string";
  if (fieldId === "offsetMm") return typeof rec.offsetParamId === "string";
  return false;
}

export function bboxMeasurements(
  bounds: BodyBounds,
  featureId = bounds.featureId,
): FeatureMeasurement[] {
  const dx = bounds.max.x - bounds.min.x;
  const dy = bounds.max.y - bounds.min.y;
  const dz = bounds.max.z - bounds.min.z;
  const out: FeatureMeasurement[] = [];
  if (dx > MIN) {
    out.push(
      param(
        featureId,
        "bboxX",
        "Length",
        dx,
        "length",
        {
          x: (bounds.min.x + bounds.max.x) / 2,
          y: bounds.min.y,
          z: bounds.min.z,
        },
        false,
      ),
    );
  }
  if (dy > MIN) {
    out.push(
      param(
        featureId,
        "bboxY",
        "Width",
        dy,
        "length",
        {
          x: bounds.min.x,
          y: (bounds.min.y + bounds.max.y) / 2,
          z: bounds.min.z,
        },
        false,
      ),
    );
  }
  if (dz > MIN) {
    out.push(
      param(
        featureId,
        "bboxZ",
        "Height",
        dz,
        "length",
        {
          x: bounds.max.x,
          y: bounds.max.y,
          z: (bounds.min.z + bounds.max.z) / 2,
        },
        false,
      ),
    );
  }
  return out;
}

/**
 * Editable feature parameters plus optional body bounding-box L×W×H.
 * Bound parameters (depthParamId, …) are shown read-only.
 */
export function measurementsForFeature(
  feature: CadFeature,
  bounds?: BodyBounds | null,
  editable = true,
): FeatureMeasurement[] {
  const at = bounds
    ? { ...centerOf(bounds), z: bounds.max.z }
    : { x: 0, y: 0, z: 0 };
  const can = (fieldId: string) => editable && !isBound(feature, fieldId);
  const out: FeatureMeasurement[] = [];

  switch (feature.kind) {
    case "extrude":
      out.push(
        param(
          feature.id,
          "depthMm",
          "Depth",
          feature.depthMm,
          "length",
          at,
          can("depthMm") && !feature.throughAll,
        ),
      );
      if (feature.direction === "twoDir") {
        out.push(
          param(
            feature.id,
            "depth2Mm",
            "Depth −Z",
            feature.depth2Mm ?? feature.depthMm,
            "length",
            { x: at.x, y: at.y, z: bounds ? bounds.min.z : at.z },
            can("depth2Mm"),
          ),
        );
      }
      break;
    case "revolve":
      out.push(
        param(
          feature.id,
          "angleDeg",
          "Angle",
          feature.angleDeg,
          "angle",
          at,
          can("angleDeg"),
        ),
      );
      break;
    case "fillet":
      out.push(
        param(
          feature.id,
          "radiusMm",
          "Radius",
          feature.radiusMm,
          "length",
          at,
          can("radiusMm"),
        ),
      );
      break;
    case "chamfer":
      out.push(
        param(
          feature.id,
          "distanceMm",
          "Distance",
          feature.distanceMm,
          "length",
          at,
          can("distanceMm"),
        ),
      );
      break;
    case "hole":
      out.push(
        param(
          feature.id,
          "diameterMm",
          "Diameter",
          feature.diameterMm,
          "length",
          at,
          can("diameterMm"),
        ),
        param(
          feature.id,
          "depthMm",
          "Depth",
          feature.depthMm,
          "length",
          {
            x: at.x,
            y: at.y,
            z: bounds ? (bounds.min.z + bounds.max.z) / 2 : at.z,
          },
          can("depthMm"),
        ),
      );
      break;
    case "pipe":
      out.push(
        param(
          feature.id,
          "radiusMm",
          "Radius",
          feature.radiusMm,
          "length",
          at,
          can("radiusMm"),
        ),
      );
      break;
    case "pattern":
      if (feature.mode === "circular") {
        out.push(
          param(
            feature.id,
            "angleDeg",
            "Angle",
            feature.angleDeg ?? 360,
            "angle",
            at,
            can("angleDeg"),
          ),
        );
      } else {
        out.push(
          param(
            feature.id,
            "spacingXMm",
            "Spacing X",
            feature.spacingXMm,
            "length",
            { x: at.x, y: at.y, z: at.z },
            can("spacingXMm"),
          ),
          param(
            feature.id,
            "spacingYMm",
            "Spacing Y",
            feature.spacingYMm,
            "length",
            { x: at.x, y: at.y + 8, z: at.z },
            can("spacingYMm"),
          ),
        );
      }
      break;
    case "shell":
      out.push(
        param(
          feature.id,
          "thicknessMm",
          "Thickness",
          feature.thicknessMm,
          "length",
          at,
          can("thicknessMm"),
        ),
      );
      break;
    case "thicken":
    case "faceOffset":
    case "imprint":
      out.push(
        param(
          feature.id,
          "distanceMm",
          "Distance",
          feature.distanceMm,
          "length",
          at,
          can("distanceMm"),
        ),
      );
      break;
    case "draft":
      out.push(
        param(
          feature.id,
          "angleDeg",
          "Angle",
          feature.angleDeg,
          "angle",
          at,
          can("angleDeg"),
        ),
      );
      break;
    case "transform": {
      const t = feature.translationMm;
      const mag = Math.hypot(t.x, t.y, t.z);
      if (mag > MIN) {
        out.push(
          param(
            feature.id,
            "translationMm",
            "Move",
            mag,
            "length",
            at,
            false,
          ),
        );
      }
      const r = feature.rotationDeg;
      if (r) {
        const ang = Math.max(Math.abs(r.x), Math.abs(r.y), Math.abs(r.z));
        if (ang > MIN) {
          out.push(
            param(
              feature.id,
              "rotationDeg",
              "Angle",
              ang,
              "angle",
              at,
              false,
            ),
          );
        }
      }
      break;
    }
    case "surface":
      if (feature.depthMm != null && feature.depthMm > 0) {
        out.push(
          param(
            feature.id,
            "depthMm",
            "Depth",
            feature.depthMm,
            "length",
            at,
            can("depthMm"),
          ),
        );
      }
      if (feature.thicknessMm != null && Math.abs(feature.thicknessMm) > MIN) {
        out.push(
          param(
            feature.id,
            "thicknessMm",
            "Thickness",
            feature.thicknessMm,
            "length",
            { x: at.x, y: at.y, z: at.z + 8 },
            can("thicknessMm"),
          ),
        );
      }
      break;
    default:
      break;
  }

  if (bounds) out.push(...bboxMeasurements(bounds, feature.id));
  return out;
}

/**
 * One selected/hovered body: feature params + bbox.
 * Several bodies: combined bounding box only.
 */
export function measurementsForBodies(
  features: CadFeature[],
  bounds: BodyBounds[],
  editable = true,
): FeatureMeasurement[] {
  if (features.length === 0 && bounds.length === 0) return [];
  if (features.length <= 1 && bounds.length <= 1) {
    const f = features[0];
    const b = bounds[0] ?? null;
    if (f) return measurementsForFeature(f, b, editable);
    if (b) return bboxMeasurements(b);
    return [];
  }
  const union = unionBounds(bounds);
  return union ? bboxMeasurements(union) : [];
}

export function formatFeatureCalloutText(
  value: number,
  kind: EntityFieldKind,
  unit: Unit,
  label?: string,
): string {
  if (kind === "angle") return `${formatFieldValue(value, kind, unit)}°`;
  const n = formatFieldValue(value, kind, unit);
  const body = `${n} ${unit}`;
  if (label === "Diameter") return `Ø ${body}`;
  if (label === "Radius") return `R ${body}`;
  return body;
}

function positiveLength(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function validAngle(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= 360;
}

/**
 * Patch one feature parameter. Returns null when the value is invalid
 * (caller must leave the feature unchanged).
 */
export function applyFeatureMeasurement(
  feature: CadFeature,
  fieldId: string,
  value: number,
): CadFeature | null {
  if (!Number.isFinite(value)) return null;
  if (fieldId.startsWith("bbox")) return null;
  if (isBound(feature, fieldId)) return null;

  switch (feature.kind) {
    case "extrude": {
      if (fieldId === "depthMm") {
        if (!positiveLength(value) || feature.throughAll) return null;
        return { ...feature, depthMm: value };
      }
      if (fieldId === "depth2Mm") {
        if (!positiveLength(value)) return null;
        return { ...feature, depth2Mm: value };
      }
      return null;
    }
    case "revolve":
      if (fieldId !== "angleDeg" || !validAngle(value)) return null;
      return { ...feature, angleDeg: value };
    case "fillet":
    case "pipe":
      if (fieldId !== "radiusMm" || !positiveLength(value)) return null;
      return { ...feature, radiusMm: value };
    case "chamfer":
    case "thicken":
    case "faceOffset":
    case "imprint":
      if (fieldId !== "distanceMm" || !positiveLength(value)) return null;
      return { ...feature, distanceMm: value };
    case "hole": {
      if (fieldId === "diameterMm") {
        if (!positiveLength(value)) return null;
        return { ...feature, diameterMm: value };
      }
      if (fieldId === "depthMm") {
        if (!positiveLength(value)) return null;
        return { ...feature, depthMm: value };
      }
      return null;
    }
    case "pattern": {
      if (fieldId === "spacingXMm") {
        if (!positiveLength(value)) return null;
        return { ...feature, spacingXMm: value };
      }
      if (fieldId === "spacingYMm") {
        if (!positiveLength(value)) return null;
        return { ...feature, spacingYMm: value };
      }
      if (fieldId === "angleDeg") {
        if (!validAngle(value)) return null;
        return { ...feature, angleDeg: value };
      }
      return null;
    }
    case "shell":
      if (fieldId !== "thicknessMm" || !positiveLength(value)) return null;
      return { ...feature, thicknessMm: value };
    case "draft":
      if (fieldId !== "angleDeg" || !Number.isFinite(value) || value === 0) {
        return null;
      }
      return { ...feature, angleDeg: value };
    case "surface": {
      if (fieldId === "depthMm") {
        if (!positiveLength(value)) return null;
        return { ...feature, depthMm: value };
      }
      if (fieldId === "thicknessMm") {
        if (!positiveLength(value)) return null;
        return { ...feature, thicknessMm: value };
      }
      return null;
    }
    default:
      return null;
  }
}
