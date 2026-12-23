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
  MaterialLibraryConfig,
  TitleBlock,
} from "./domain/types";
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
