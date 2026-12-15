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

export type { CadDocument } from "./domain/types";
export { createDefaultDocument } from "./domain/document";
export { migrateDocument } from "./domain/migrate";
export { parseDocumentJson, documentToJson } from "./io/json";
