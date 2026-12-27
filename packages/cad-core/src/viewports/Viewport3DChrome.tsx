import type { RefObject } from "react";
import {
  Aperture,
  Box,
  Camera,
  CloudFog,
  Cuboid,
  Download,
  Expand,
  Eye,
  EyeOff,
  FileInput,
  FileOutput,
  FlipHorizontal2,
  FolderOpen,
  Grid3x3,
  Layers,
  Lasso,
  Lock,
  MousePointer2,
  Move,
  Pencil,
  RotateCcw,
  RotateCw,
  Slice,
  Spline,
  Square,
  Triangle,
  Unlock,
  Upload,
} from "lucide-react";
import { ViewportChromeSlot } from "../core";
import type { SelectionFilter } from "../domain/topology";
import { useMessages } from "../i18n";
import {
  ChromeMenu,
  ChromeMenuField,
  ChromeMenuItem,
  ChromeMenuLabel,
  ChromeMenuSep,
} from "../ui/ChromeMenu";
import {
  VIEW_PRESET_IDS,
  VIEW_PRESET_LABEL,
  type ViewPresetId,
} from "./viewPresets";
import type { SectionAxis, SectionSliceState } from "./sectionSlice";
import type { ExplodedViewState } from "./explodedView";
import type { TransformGizmoMode } from "./gizmos/types";

type SolidMode = "extrude" | "revolve";
type PreviewCombine = "off" | "union" | "difference" | "intersect" | "xor";
type PlaneMode = "off" | "active" | "all";
type RegionSelectMode = "rect" | "lasso";

const FILTERS: ReadonlyArray<readonly [SelectionFilter, string]> = [
  ["body", "Body"],
  ["face", "Face"],
  ["edge", "Edge"],
  ["sketch", "Sketch"],
];

const BOOLEAN_OPS: ReadonlyArray<readonly [PreviewCombine, string]> = [
  ["off", "Off"],
  ["union", "Union"],
  ["difference", "Difference"],
  ["intersect", "Intersect"],
  ["xor", "XOR"],
];

export type Viewport3DChromeProps = {
  hasSolidFeatures: boolean;
  filletFeatureId: string | null;
  edgePickLabel: string;
  occtBuffers: unknown;
  mode: SolidMode;
  setMode: (mode: SolidMode) => void;
  previewCombine: PreviewCombine;
  setPreviewCombine: (v: PreviewCombine) => void;
  depth: number;
  setDepth: (n: number) => void;
  revolveDeg: number;
  setRevolveDeg: (n: number) => void;
  wireframe: boolean;
  setWireframe: (updater: (v: boolean) => boolean) => void;
  planeMode: PlaneMode;
  setPlaneMode: (mode: PlaneMode) => void;
  selectionFilter: SelectionFilter;
  setSelectionFilter: (id: SelectionFilter) => void;
  regionSelectMode: RegionSelectMode;
  setRegionSelectMode: (mode: RegionSelectMode) => void;
  writeRegionSelectMode: (mode: RegionSelectMode) => void;
  selectedFacePlanar: boolean;
  sketchOnSelectedFace: () => void;
  planePickActive: boolean;
  startThreePointPick: () => void;
  projMode: "perspective" | "orthographic";
  setProjMode: (
    updater: (
      m: "perspective" | "orthographic",
    ) => "perspective" | "orthographic",
  ) => void;
  activeView: ViewPresetId | null;
  applyViewPreset: (id: ViewPresetId) => void;
  lockRotation: boolean;
  setLockRotation: (updater: (v: boolean) => boolean) => void;
  writeLockRotation: (v: boolean) => void;
  fogEnabled: boolean;
  setFogEnabled: (updater: (v: boolean) => boolean) => void;
  writeFogEnabled: (v: boolean) => void;
  lineView: boolean;
  setLineView: (updater: (v: boolean) => boolean) => void;
  lineViewSketch: boolean;
  setLineViewSketch: (updater: (v: boolean) => boolean) => void;
  resetView: () => void;
  setOcctBuffers: (v: null) => void;
  clearImportedShape: () => void;
  stepInputRef: RefObject<HTMLInputElement | null>;
  occtBusy: boolean;
  onStepFile: (file: File | null) => void;
  exportStep: () => void;
  exportStl: () => void;
  exportGlb: () => void;
  exportSvg: () => void;
  exportingSvg: boolean;
  selectedIds: string[];
  hint: string;
  setHint: (hint: string) => void;
  sectionSlice: SectionSliceState;
  patchSectionSlice: (partial: Partial<SectionSliceState>) => void;
  resetSectionSlice: () => void;
  sectionOffsetLabel: string;
  explodedView: ExplodedViewState;
  patchExplodedView: (partial: Partial<ExplodedViewState>) => void;
  explodedBodyCount: number;
  transformMode: TransformGizmoMode;
  setTransformMode: (mode: TransformGizmoMode) => void;
};

function FilterIcon({ id }: { id: SelectionFilter }) {
  const size = 14;
  if (id === "body") return <Box size={size} />;
  if (id === "face") return <Square size={size} />;
  if (id === "edge") return <Spline size={size} />;
  return <Pencil size={size} />;
}

export function Viewport3DChrome(props: Viewport3DChromeProps) {
  const msg = useMessages();
  const {
    hasSolidFeatures,
    filletFeatureId,
    edgePickLabel,
    occtBuffers,
    mode,
    setMode,
    previewCombine,
    setPreviewCombine,
    depth,
    setDepth,
    revolveDeg,
    setRevolveDeg,
    wireframe,
    setWireframe,
    planeMode,
    setPlaneMode,
    selectionFilter,
    setSelectionFilter,
    regionSelectMode,
    setRegionSelectMode,
    writeRegionSelectMode,
    selectedFacePlanar,
    sketchOnSelectedFace,
    planePickActive,
    startThreePointPick,
    projMode,
    setProjMode,
    activeView,
    applyViewPreset,
    lockRotation,
    setLockRotation,
    writeLockRotation,
    fogEnabled,
    setFogEnabled,
    writeFogEnabled,
    lineView,
    setLineView,
    lineViewSketch,
    setLineViewSketch,
    resetView,
    setOcctBuffers,
    clearImportedShape,
    stepInputRef,
    occtBusy,
    onStepFile,
    exportStep,
    exportStl,
    exportGlb,
    exportSvg,
    exportingSvg,
    selectedIds,
    hint,
    setHint,
    sectionSlice,
    patchSectionSlice,
    resetSectionSlice,
    sectionOffsetLabel,
    explodedView,
    patchExplodedView,
    explodedBodyCount,
    transformMode,
    setTransformMode,
  } = props;

  const persistPlaneMode = (next: PlaneMode) => {
    try {
      localStorage.setItem("cad:3d-planes", next);
    } catch {
      /* private mode */
    }
    setPlaneMode(next);
    setHint(
      next === "off"
        ? "Sketch planes off"
        : next === "active"
          ? "Sketch plane: active layer"
          : "Sketch planes: all layers",
    );
  };

  return (
    <div className="viewport-3d-chrome">
      <ChromeMenu
        id="model"
        label={msg.ui.chromeModel}
        icon={<Box size={14} />}
        active={!hasSolidFeatures && (mode === "revolve" || previewCombine !== "off")}
      >
        {!hasSolidFeatures ? (
          <>
            <ChromeMenuItem
              icon={<Cuboid size={14} />}
              label="Extrude"
              active={mode === "extrude"}
              keepOpen
              onSelect={() => setMode("extrude")}
            />
            <ChromeMenuItem
              icon={<RotateCcw size={14} />}
              label="Revolve"
              active={mode === "revolve"}
              keepOpen
              onSelect={() => setMode("revolve")}
            />
            <ChromeMenuSep />
            <ChromeMenuLabel>Boolean</ChromeMenuLabel>
            {BOOLEAN_OPS.map(([id, label]) => (
              <ChromeMenuItem
                key={id}
                label={label}
                active={previewCombine === id}
                keepOpen
                onSelect={() => setPreviewCombine(id)}
              />
            ))}
            <ChromeMenuSep />
            {mode === "extrude" ? (
              <ChromeMenuField label="Depth (mm)">
                <input
                  type="number"
                  min={0.1}
                  step={1}
                  value={depth}
                  onChange={(e) => setDepth(Number(e.target.value) || 1)}
                />
              </ChromeMenuField>
            ) : (
              <ChromeMenuField label="Angle (°)">
                <input
                  type="number"
                  min={1}
                  max={360}
                  step={1}
                  value={revolveDeg}
                  onChange={(e) => setRevolveDeg(Number(e.target.value) || 360)}
                />
              </ChromeMenuField>
            )}
          </>
        ) : (
          <ChromeMenuLabel>
            {filletFeatureId
              ? `${edgePickLabel === "chamfer" ? "Chamfer" : "Fillet"}: click edges in viewport`
              : occtBuffers
                ? "Imported solid"
                : "Driven by Features panel"}
          </ChromeMenuLabel>
        )}
      </ChromeMenu>

      <ChromeMenu
        id="select"
        label={msg.ui.chromeSelect}
        icon={<MousePointer2 size={14} />}
        active
      >
        {FILTERS.map(([id, label]) => (
          <ChromeMenuItem
            key={id}
            icon={<FilterIcon id={id} />}
            label={label}
            active={selectionFilter === id}
            title={`Selection filter: ${label}`}
            keepOpen
            onSelect={() => {
              setSelectionFilter(id);
              setHint(
                id === "body"
                  ? "Select: body"
                  : id === "face"
                    ? "Select: face"
                    : id === "edge"
                      ? "Select: edge"
                      : "Select: sketch",
              );
            }}
          />
        ))}
        <ChromeMenuSep />
        <ChromeMenuItem
          icon={<Move size={14} />}
          label="Move"
          active={transformMode === "translate"}
          title="Move body (G) — RGB axis arrows"
          keepOpen
          onSelect={() => {
            const next = transformMode === "translate" ? "off" : "translate";
            setTransformMode(next);
            setHint(
              next === "off"
                ? "Move off"
                : "Move (G) — drag an axis, Shift = fine snap",
            );
          }}
        />
        <ChromeMenuItem
          icon={<RotateCw size={14} />}
          label="Rotate"
          active={transformMode === "rotate"}
          title="Rotate body (R) — RGB rings"
          keepOpen
          onSelect={() => {
            const next = transformMode === "rotate" ? "off" : "rotate";
            setTransformMode(next);
            setHint(
              next === "off"
                ? "Rotate off"
                : "Rotate (R) — drag a ring, Shift = fine snap",
            );
          }}
        />
        <ChromeMenuSep />
        <ChromeMenuItem
          icon={<Square size={14} />}
          label="Rect"
          active={regionSelectMode === "rect"}
          title="Shift+drag rectangle select (default)"
          keepOpen
          onSelect={() => {
            setRegionSelectMode("rect");
            writeRegionSelectMode("rect");
            setHint("Shift-drag: rectangle select");
          }}
        />
        <ChromeMenuItem
          icon={<Lasso size={14} />}
          label="Lasso"
          active={regionSelectMode === "lasso"}
          title="Shift+drag lasso select (Shift+Alt+drag also lassos)"
          keepOpen
          onSelect={() => {
            setRegionSelectMode("lasso");
            writeRegionSelectMode("lasso");
            setHint("Shift-drag: lasso select (or Shift+Alt+drag)");
          }}
        />
      </ChromeMenu>

      <ChromeMenu
        id="sketch"
        label={msg.ui.chromeSketch}
        icon={<Pencil size={14} />}
        active={planePickActive || planeMode !== "off"}
      >
        <ChromeMenuItem
          icon={<Pencil size={14} />}
          label="Sketch on face"
          disabled={!selectedFacePlanar}
          title={
            selectedFacePlanar
              ? "Sketch on the selected planar face"
              : "Select a planar face first"
          }
          onSelect={() => {
            void sketchOnSelectedFace();
          }}
        />
        <ChromeMenuItem
          icon={<Triangle size={14} />}
          label="Plane from 3 points"
          active={planePickActive}
          title="Define a sketch plane through three points"
          onSelect={startThreePointPick}
        />
        <ChromeMenuSep />
        <ChromeMenuLabel>Sketch planes</ChromeMenuLabel>
        <ChromeMenuItem
          icon={<EyeOff size={14} />}
          label={msg.ui.planesOff}
          active={planeMode === "off"}
          keepOpen
          onSelect={() => persistPlaneMode("off")}
        />
        <ChromeMenuItem
          icon={<Eye size={14} />}
          label={msg.ui.planesActive}
          active={planeMode === "active"}
          keepOpen
          onSelect={() => persistPlaneMode("active")}
        />
        <ChromeMenuItem
          icon={<Layers size={14} />}
          label={msg.ui.planesAll}
          active={planeMode === "all"}
          keepOpen
          onSelect={() => persistPlaneMode("all")}
        />
      </ChromeMenu>

      <ChromeMenu
        id="view"
        label={msg.ui.view}
        icon={<Camera size={14} />}
        active={
          lockRotation ||
          projMode === "orthographic" ||
          sectionSlice.enabled ||
          explodedView.enabled
        }
      >
        {VIEW_PRESET_IDS.map((id) => (
          <ChromeMenuItem
            key={id}
            label={VIEW_PRESET_LABEL[id]}
            active={activeView === id}
            title={
              id === "iso"
                ? "True isometric (press again to cycle corners)"
                : `${VIEW_PRESET_LABEL[id]} orthographic`
            }
            keepOpen
            onSelect={() => applyViewPreset(id)}
          />
        ))}
        <ChromeMenuSep />
        <ChromeMenuItem
          label={projMode === "orthographic" ? "Ortho" : "Persp"}
          active={projMode === "orthographic"}
          title="Toggle orthographic / perspective"
          keepOpen
          onSelect={() =>
            setProjMode((m) => {
              const next =
                m === "orthographic" ? "perspective" : "orthographic";
              setHint(
                next === "orthographic"
                  ? "Orthographic camera"
                  : "Perspective camera",
              );
              return next;
            })
          }
        />
        <ChromeMenuItem
          icon={lockRotation ? <Lock size={14} /> : <Unlock size={14} />}
          label="Lock rotation"
          active={lockRotation}
          title="Lock orbit; pan and zoom still work"
          keepOpen
          onSelect={() =>
            setLockRotation((v) => {
              const next = !v;
              writeLockRotation(next);
              setHint(next ? "Lock rotation on" : "Lock rotation off");
              return next;
            })
          }
        />
        <ChromeMenuItem
          icon={<RotateCcw size={14} />}
          label="Reset"
          title="Reset camera (R)"
          onSelect={resetView}
        />
        <ChromeMenuSep />
        <ChromeMenuItem
          icon={<Slice size={14} />}
          label={msg.tools.sectionSlice?.label ?? "Section slice"}
          active={sectionSlice.enabled}
          title={msg.tools.sectionSlice?.tooltip}
          keepOpen
          onSelect={() => {
            const next = !sectionSlice.enabled;
            patchSectionSlice({ enabled: next });
            setHint(
              next
                ? "Section slice on (visual clip only)"
                : "Section slice off",
            );
          }}
        />
        {sectionSlice.enabled && (
          <>
            <ChromeMenuLabel>{msg.ui.sectionSliceAxis}</ChromeMenuLabel>
            {(["x", "y", "z"] as const).map((axis: SectionAxis) => (
              <ChromeMenuItem
                key={axis}
                label={axis.toUpperCase()}
                active={sectionSlice.axis === axis}
                keepOpen
                onSelect={() => patchSectionSlice({ axis })}
              />
            ))}
            <ChromeMenuField label={`${msg.ui.sectionSliceOffset} ${sectionOffsetLabel}`}>
              <input
                type="range"
                min={0}
                max={1000}
                step={1}
                value={Math.round(sectionSlice.t * 1000)}
                onChange={(e) =>
                  patchSectionSlice({ t: Number(e.target.value) / 1000 })
                }
              />
            </ChromeMenuField>
            <ChromeMenuItem
              icon={<FlipHorizontal2 size={14} />}
              label={msg.ui.sectionSliceFlip}
              active={sectionSlice.flipped}
              keepOpen
              onSelect={() =>
                patchSectionSlice({ flipped: !sectionSlice.flipped })
              }
            />
            <ChromeMenuItem
              label={msg.ui.sectionSliceReset}
              title="Turn the section plane off and reset axis/offset"
              onSelect={() => {
                resetSectionSlice();
                setHint("Section slice off");
              }}
            />
          </>
        )}
        <ChromeMenuSep />
        <ChromeMenuItem
          icon={<Expand size={14} />}
          label={msg.tools.explodedView?.label ?? "Exploded view"}
          active={explodedView.enabled}
          disabled={explodedBodyCount < 2}
          title={
            explodedBodyCount < 2
              ? msg.ui.explodedViewNeedBodies
              : msg.tools.explodedView?.tooltip
          }
          keepOpen
          onSelect={() => {
            const next = !explodedView.enabled;
            patchExplodedView({
              enabled: next,
              percent:
                next && explodedView.percent === 0 ? 50 : explodedView.percent,
            });
            setHint(
              next
                ? "Exploded view on (visual offset only)"
                : "Exploded view off",
            );
          }}
        />
        {explodedBodyCount < 2 ? (
          <ChromeMenuLabel>{msg.ui.explodedViewNeedBodies}</ChromeMenuLabel>
        ) : explodedView.enabled ? (
          <ChromeMenuField
            label={`${msg.ui.explodedViewAmount} ${Math.round(explodedView.percent)}%`}
          >
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={explodedView.percent}
              onChange={(e) =>
                patchExplodedView({ percent: Number(e.target.value) })
              }
            />
          </ChromeMenuField>
        ) : null}
      </ChromeMenu>

      <ChromeMenu
        id="display"
        label={msg.ui.chromeDisplay}
        icon={<Aperture size={14} />}
        active={wireframe || lineView || fogEnabled}
      >
        <ChromeMenuItem
          icon={<Grid3x3 size={14} />}
          label="Wireframe"
          active={wireframe}
          title="Toggle wireframe (W)"
          keepOpen
          onSelect={() =>
            setWireframe((v) => {
              const next = !v;
              setHint(next ? "Wireframe on (W)" : "Wireframe off (W)");
              return next;
            })
          }
        />
        <ChromeMenuItem
          icon={<CloudFog size={14} />}
          label="Fog"
          active={fogEnabled && !lineView}
          title="Toggle distance fog"
          keepOpen
          onSelect={() =>
            setFogEnabled((v) => {
              const next = !v;
              writeFogEnabled(next);
              setHint(
                lineView
                  ? next
                    ? "Fog on (off while line view is on)"
                    : "Fog off"
                  : next
                    ? "Fog on"
                    : "Fog off",
              );
              return next;
            })
          }
        />
        <ChromeMenuItem
          icon={<Spline size={14} />}
          label="Lines"
          active={lineView}
          title="Line view: visible edges black, bodies white (L)"
          keepOpen
          onSelect={() =>
            setLineView((v) => {
              const next = !v;
              setHint(
                next
                  ? "Line view shows feature edges; curved-wall silhouettes appear in the SVG export."
                  : "Line view off (L)",
              );
              return next;
            })
          }
        />
        {lineView && (
          <ChromeMenuItem
            icon={<Pencil size={14} />}
            label="Sketch"
            active={lineViewSketch}
            title="Show sketch overlay in line view"
            keepOpen
            onSelect={() =>
              setLineViewSketch((v) => {
                const next = !v;
                setHint(
                  next
                    ? "Sketch overlay on in line view"
                    : "Sketch overlay hidden in line view",
                );
                return next;
              })
            }
          />
        )}
      </ChromeMenu>

      <ChromeMenu
        id="file"
        label={msg.ui.file}
        icon={<FolderOpen size={14} />}
      >
        <ChromeMenuItem
          icon={<Upload size={14} />}
          label="Import STEP"
          disabled={occtBusy}
          title="Import STEP via OCCT"
          onSelect={() => stepInputRef.current?.click()}
        />
        <ChromeMenuItem
          icon={<FileOutput size={14} />}
          label="Export STEP"
          disabled={occtBusy}
          title="Export all OCCT bodies as named STEP solids"
          onSelect={() => void exportStep()}
        />
        <ChromeMenuItem
          icon={<Download size={14} />}
          label="Export STL"
          disabled={!occtBuffers && !hasSolidFeatures && selectedIds.length === 0}
          title="Export all bodies as STL"
          onSelect={() => void exportStl()}
        />
        <ChromeMenuItem
          icon={<FileOutput size={14} />}
          label="Export glTF"
          disabled={occtBusy}
          title="Export all OCCT bodies as glTF (.glb)"
          onSelect={() => void exportGlb()}
        />
        <ChromeMenuItem
          icon={<FileInput size={14} />}
          label="Export SVG"
          disabled={occtBusy || exportingSvg}
          title="Export hidden-line SVG of bodies, no background (orthographic along the live view)"
          onSelect={() => void exportSvg()}
        />
        {!!occtBuffers && (
          <>
            <ChromeMenuSep />
            <ChromeMenuItem
              label="Clear import"
              onSelect={() => {
                setOcctBuffers(null);
                clearImportedShape();
              }}
            />
          </>
        )}
      </ChromeMenu>

      <input
        ref={stepInputRef}
        type="file"
        accept=".step,.stp,application/step"
        hidden
        onChange={(e) => {
          void onStepFile(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
      <span className="viewport-3d-hint" title={hint}>
        {hint}
      </span>
      <ViewportChromeSlot />
    </div>
  );
}

