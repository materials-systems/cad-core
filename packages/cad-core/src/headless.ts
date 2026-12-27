/**
 * Node-safe document APIs (no React editor, no OCCT).
 * Host agent packages should import this subpath.
 */
export { addEntity, createDefaultDocument, removeEntities, updateEntity } from "./domain/document";
export { newId } from "./domain/ids";
export { migrateDocument } from "./domain/migrate";
export { patchSheet } from "./domain/sheet";
export {
  formatCheckReport,
  runDrawingChecks,
  type CheckFinding,
  type CheckReport,
  type DrawingCheckResult,
} from "./domain/checks";
export type {
  CadDocument,
  CadEntity,
  CadMaterial,
  CadMaterialAssignment,
  CadMaterialSnapshot,
  DatumTagEntity,
  DimensionTolerance,
  GdtCharacteristic,
  GdtDatumRef,
  GdtFrameEntity,
  GdtMaterialCondition,
  MaterialLibraryConfig,
  TitleBlock,
} from "./domain/types";
export type {
  ToleranceTableLookup,
  ToleranceTableProvider,
  ToleranceTableResult,
} from "./domain/dimensionTolerance";
export {
  FIT_DESIGNATION_RE,
  formatDimensionDxfText,
  formatTolerancePlain,
  isValidTolerance,
  normalizeDimensionTolerance,
  parseToleranceFromDimensionText,
  toleranceIssues,
} from "./domain/dimensionTolerance";
export {
  DATUM_LETTER_RE,
  GDT_CHARACTERISTICS,
  GDT_FALLBACK_LAYER,
  GDT_HEIGHT_MM,
  formatGdtDxfText,
  gdtFrameIssues,
  isGdtCharacteristic,
  normalizeDatumLetter,
  parseGdtDxfText,
} from "./domain/gdt";
export {
  DEFAULT_CAD_MATERIALS,
  entityAcceptsMaterial,
  estimatedBodyMassKg,
  formatMassKg,
  setBodyMaterial,
  setEntityMaterial,
} from "./domain/materials";
export { documentToDxf } from "./io/dxf";
export {
  formatDxfSkipReport,
  importDxf,
  type DxfImportResult,
  type DxfSkipCount,
} from "./io/dxfImport";
export { documentToJson, parseDocumentJson } from "./io/json";
export {
  formatOpenReport,
  openDocumentText,
  type OpenDocumentResult,
} from "./io/openDocument";
export { documentToSvg } from "./io/svg";
export {
  ANSI_FORMATS,
  ISO_A_FORMATS,
  generateDrawingSheet,
  generateDrawingSheetFromDocument,
  generatorTitleBlockCells,
  titleBlockCellsOverlap,
  type DrawingSheet,
  type GenerateDrawingSheetInput,
  type SheetFormatId,
  type SheetStrokeLayer,
  type SheetTitleMeta,
  type SheetViewInput,
} from "./domain/sheetGenerator";
export {
  ISO_SCALES,
  layoutSheetViews,
  placedViewsInsideArea,
  placedViewsOverlap,
} from "./domain/sheetLayout";
export { drawingSheetToSvg } from "./io/sheetGeneratorSvg";
export { drawingSheetToDxf } from "./io/sheetGeneratorDxf";
