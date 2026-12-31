/**
 * Public plugin API for `cad-core`.
 *
 * Host apps register extensions (header, routes, toolbar, store slices)
 * then mount `CadRoot` / `mountCadApp`. Engine modules are also available
 * as subpath exports (`./domain/types`, `./store/cadStore`, …).
 */
export {
  applyDocumentNormalizers,
  applyDocumentPruneRefs,
  getCoreConfig,
  getExtensions,
  getViewport3dHooks,
  hasCloudDrawer,
  HeaderSlot,
  LanguageSwitcher,
  ToolDisplaySwitcher,
  mergeDocLifecycle,
  mergeStoreSlices,
  NeutralHeader,
  NeutralLaunch,
  registerExtension,
  resetCoreConfig,
  resetExtensions,
  RightRailSlot,
  RouteGate,
  runEnter3d,
  setCoreConfig,
  ShellEffectsSlot,
  ShellExtrasSlot,
  StatusBarSlot,
  subscribeExtensions,
  ToolbarSlot,
  unregisterExtension,
  useExtensions,
  useFeaturePanelTabs,
  ViewportChromeSlot,
} from "./core";
export type {
  CadExtension,
  CadRoute,
  CoreConfig,
  DocLifecycleHook,
  DocLifecycleKind,
  DocumentNormalizer,
  FeaturePanelTab,
  LocaleCookieDomainFn,
  StoreSliceFactory,
  ToolbarPlacement,
  ToolbarSlotDef,
  Viewport3dHooks,
  Viewport3dOverlayOpts,
} from "./core";

export type { CadCoreState, CadState } from "./store/cadStore";
export { useCadStore } from "./store/cadStore";
export type { CoreSimulationState } from "./store/simulationStub";
export { DEFAULT_CORE_SIMULATION } from "./store/simulationStub";

export { default as CadShell } from "./App";
export { RootRouter, RootRouter as CadRoot } from "./routing";
export { applyStoredTheme, mountCadApp } from "./bootstrap";

export { cn } from "./lib/utils";
export {
  getMessages,
  LOCALES,
  localeEventName,
  localeStorageKey,
  readLocale,
  registerExtraMessages,
  resetExtraMessages,
  useLocale,
  useMessages,
  writeSharedLocale,
  type ExtraMessagesByLocale,
  type ExtraUiMessages,
  type Locale,
} from "./i18n";

export type {
  CadDocument,
  DatumTagEntity,
  DimensionTolerance,
  GdtCharacteristic,
  GdtDatumRef,
  GdtFrameEntity,
  GdtMaterialCondition,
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
export type {
  CadMaterial,
  CadMaterialAssignment,
  CadMaterialCategory,
  CadMaterialSnapshot,
  MaterialLibraryConfig,
} from "./domain/types";
export {
  DEFAULT_CAD_MATERIALS,
  entityAcceptsMaterial,
  estimatedBodyMassKg,
  formatMassKg,
  resolveBodyMaterial,
  resolveEntityMaterial,
  resolveMaterialLibrary,
  setBodyMaterial,
  setEntityMaterial,
} from "./domain/materials";
export { MaterialProvider, useMaterialLibrary } from "./ui/MaterialLibraryContext";
export type { CadShellProps } from "./App";
export { createDefaultDocument } from "./domain/document";
export { migrateDocument } from "./domain/migrate";
export { parseDocumentJson, documentToJson } from "./io/json";
export { documentToDxf, downloadDxf } from "./io/dxf";
export {
  formatDxfSkipReport,
  importDxf,
  type DxfImportResult,
} from "./io/dxfImport";
export {
  formatOpenReport,
  openDocumentText,
  type OpenDocumentResult,
} from "./io/openDocument";
export {
  formatCheckReport,
  runDrawingChecks,
  type CheckFinding,
  type CheckReport,
  type DrawingCheckResult,
} from "./domain/checks";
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
export {
  DEFAULT_KERNEL_3D_BACKEND,
  KERNEL_3D_BACKENDS,
  RUST_3D_API_VERSION,
  type Kernel3dBackendId,
} from "./kernel3d/backend";

export {
  CRASH_DEBOUNCE_MS,
  DEFAULT_FEEDBACK_LABELS,
  FEEDBACK_CATEGORIES,
  FEEDBACK_SCREENSHOT_MAX_WIDTH,
  createFeedback,
  installCrashHandler,
  isFeedbackCategory,
  shapeFeedbackReport,
} from "./feedback";
export type {
  CreateFeedbackOptions,
  FeedbackCategory,
  FeedbackContext,
  FeedbackErrorInfo,
  FeedbackHandle,
  FeedbackLabels,
  FeedbackPrefill,
  FeedbackReport,
  FeedbackViewport,
} from "./feedback";

