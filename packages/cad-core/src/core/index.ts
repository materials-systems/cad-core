export {
  getCoreConfig,
  resetCoreConfig,
  setCoreConfig,
  type CoreConfig,
  type LocaleCookieDomainFn,
} from "./config";
export {
  applyDocumentNormalizers,
  applyDocumentPruneRefs,
  getExtensions,
  hasCloudDrawer,
  mergeDocLifecycle,
  mergeStoreSlices,
  registerExtension,
  resetExtensions,
  runEnter3d,
  getViewport3dHooks,
  unregisterExtension,
  subscribeExtensions,
} from "./extensions/registry";
export type {
  CadExtension,
  CadRoute,
  DocLifecycleHook,
  DocLifecycleKind,
  DocumentNormalizer,
  FeaturePanelTab,
  StoreSliceFactory,
  ToolbarPlacement,
  ToolbarSlotDef,
  Viewport3dHooks,
  Viewport3dOverlayOpts,
} from "./extensions/types";
export type { MaterialLibraryConfig } from "../domain/types";
export { HeaderSlot } from "./slots/HeaderSlot";
export { LanguageSwitcher } from "./slots/LanguageSwitcher";
export { ToolDisplaySwitcher } from "./slots/ToolDisplaySwitcher";
export { NeutralHeader } from "./slots/NeutralHeader";
export { NeutralLaunch } from "./slots/NeutralLaunch";
export { RouteGate } from "./slots/RouteGate";
export {
  RightRailSlot,
  ShellEffectsSlot,
  ShellExtrasSlot,
  StatusBarSlot,
  ViewportChromeSlot,
} from "./slots/ShellSlots";
export { ToolbarSlot } from "./slots/ToolbarSlots";
export { useFeaturePanelTabs } from "./slots/FeaturePanelTabs";
export { useExtensions } from "./slots/useExtensions";
