import type { ComponentType, ReactNode } from "react";
import type { Mesh } from "three";
import type { CadDocument } from "../../domain/types";

export type ToolbarPlacement = "afterTools" | "actions" | "modeSwitch";

export type ToolbarSlotDef = {
  id: string;
  placement: ToolbarPlacement;
  render: () => ReactNode;
};

export type FeaturePanelTab = {
  id: string;
  /** Looks up `msg.ui[labelKey]` so tab labels stay translated. */
  labelKey: string;
  /**
   * Mounted as a React component (`<render />`), never invoked as a
   * function. Host tabs may use hooks; calling `render()` from the
   * Features panel would mix those hooks into the parent and throw
   * React error #310 when switching tabs.
   */
  render: ComponentType;
  /** Optional tab icon; BOM (`id` / `labelKey` `"bom"`) has a default. */
  icon?: ComponentType<{ size?: number; className?: string }>;
};

export type DocumentNormalizer = (doc: CadDocument) => CadDocument;

export type DocLifecycleKind = "mutate" | "replace" | "new";

/**
 * Extra zustand fields merged into set() when the document changes.
 * Host slices use this to clear simulation runtime without the core
 * store importing those types.
 */
export type DocLifecycleHook = (
  kind: DocLifecycleKind,
  get: () => unknown,
) => Record<string, unknown> | void;

export type CadRoute = {
  match: (path: string) => boolean;
  render: ComponentType;
};

export type CadExtension = {
  id: string;
  Header?: ComponentType;
  /** Rendered inside App; may use hooks (auth probes, etc.). */
  ShellEffects?: ComponentType;
  /** Floating/overlay panels such as the cloud project drawer. */
  ShellExtras?: ComponentType;
  /**
   * Right-rail override. Receives the Inspector as children and may
   * replace it (simulation workspace) or pass it through.
   */
  RightRail?: ComponentType<{ children: ReactNode }>;
  routes?: CadRoute[];
  Landing?: ComponentType<{ onEnterApp: () => void }>;
  toolbar?: ToolbarSlotDef[];
  featurePanelTabs?: FeaturePanelTab[];
  StatusBarExtra?: ComponentType;
  ViewportChrome?: ComponentType;
  persist?: {
    normalize?: DocumentNormalizer;
    /** Drop stale extension-data refs after entity/feature deletes. */
    pruneRefs?: DocumentNormalizer;
  };
  onDocumentMutate?: DocLifecycleHook;
  /** Called when the user switches to the 3D viewport button. */
  onEnter3d?: () => void;
  /**
   * Zustand fields merged into `cadStore` at create() time.
   * Hosts register extra store slices here so the
   * core store module does not import host store modules.
   */
  storeSlice?: StoreSliceFactory;
  /**
   * Optional 3D overlay + picking hosted by a plug-in
   * (simulation heatmaps). Core-only leaves this unset.
   */
  viewport3d?: Viewport3dHooks;
};

export type Viewport3dOverlayOpts = {
  minThicknessMm: number;
  maxThicknessMm: number;
  fillProgress: number;
  fem?: unknown;
  deformScale?: number;
};

export type Viewport3dHooks = {
  applyOverlays?: (
    meshes: Mesh[],
    overlay: string,
    analysis: unknown,
    bodyId: string | null,
    opts: Viewport3dOverlayOpts,
  ) => void;
  clearOverlays?: (meshes: Mesh[]) => void;
  overlayOpts?: (simulation: unknown) => Viewport3dOverlayOpts;
};

/**
 * Compatible with zustand `set` / `get` inside `create()`.
 * `set` takes `never` so the store can pass its typed setter without `as never`;
 * host slices narrow set/get to their host types at the registration site.
 */
export type StoreSliceFactory = (
  set: (partial: never) => void,
  get: () => unknown,
) => Record<string, unknown>;
