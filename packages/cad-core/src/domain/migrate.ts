import { applyDocumentNormalizers } from "../core/extensions/registry";
import { normalizeDocumentShellFeatures } from "./features";
import {
  normalizeProjectionAngle,
  normalizeSheetSize,
} from "./sheetFormats";
import { normalizeSheetFrameStyle } from "./sheetFrame";
import { normalizeTitleBlock, normalizeTitleBlockStyle } from "./titleBlock";
import type { CadDocument } from "./types";
import { DEFAULT_SHEET } from "./types";

/** Normalize any saved/cloud doc to current shape (v2 fields optional). */
export function migrateDocument(doc: CadDocument): CadDocument {
  const version = doc.version === 2 ? 2 : 1;
  const baseSheet = doc.sheet ?? DEFAULT_SHEET();
  const migrated: CadDocument = {
    ...doc,
    version: version === 1 && hasV2Fields(doc) ? 2 : version,
    layers: (doc.layers ?? []).map((l) => ({
      ...l,
      plane:
        l.plane === "front" ||
        l.plane === "side" ||
        l.plane === "top" ||
        l.plane === "custom"
          ? l.plane
          : "top",
      offsetZMm:
        typeof l.offsetZMm === "number" && Number.isFinite(l.offsetZMm)
          ? l.offsetZMm
          : 0,
    })),
    parameters: doc.parameters ?? [],
    constraints: doc.constraints ?? [],
    features: doc.features ?? {},
    featureOrder: doc.featureOrder ?? [],
    brepCache: doc.brepCache ?? {},
    bom: doc.bom,
    sheet: {
      ...DEFAULT_SHEET(),
      ...baseSheet,
      size: normalizeSheetSize(baseSheet.size),
      orientation: baseSheet.orientation ?? "portrait",
      titleBlock: normalizeTitleBlock(baseSheet.titleBlock),
      titleBlockStyle: normalizeTitleBlockStyle(baseSheet.titleBlockStyle),
      sheetFrame: normalizeSheetFrameStyle(baseSheet.sheetFrame),
      sheetFrameGrid: baseSheet.sheetFrameGrid !== false,
      sheetFrameTrimMarks: baseSheet.sheetFrameTrimMarks === true,
      projection: normalizeProjectionAngle(baseSheet.projection),
    },
    materials: doc.materials,
  };
  return applyDocumentNormalizers(normalizeDocumentShellFeatures(migrated));
}

function hasV2Fields(doc: CadDocument): boolean {
  return (
    (doc.constraints?.length ?? 0) > 0 ||
    (doc.featureOrder?.length ?? 0) > 0 ||
    Object.keys(doc.features ?? {}).length > 0
  );
}
