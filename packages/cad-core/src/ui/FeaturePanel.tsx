import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import {
  defaultNurbsNet,
  resizeNurbsNet,
  setNurbsPole,
} from "../domain/nurbsNet";
import {
  ArrowDownUp,
  Ban,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Layers,
  ListTree,
  PanelLeftClose,
  Plus,
  Puzzle,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  UnfoldVertical,
} from "lucide-react";
import { intentFromNewLayerDialog } from "../domain/newLayerChoice";
import {
  buildLayerActionTree,
  buildLayerActionTreeLatestFirst,
} from "../domain/layerActionTree";
import { LayerTreeRow } from "./LayerPanel";
import { NewLayerPlaneDialog } from "./NewLayerPlaneDialog";
import { Button } from "../components/ui/button";
import {
  Panel,
  PanelBody,
  PanelHeader,
} from "../components/ui/panel";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../components/ui/tooltip";
import {
  featureLabel,
  isSolidFeature,
  listFeatures,
  type FeatureTreeNode,
} from "../domain/features";
import {
  DEFAULT_BODY_COLOR,
  bodyColorOf,
} from "../domain/appearance";
import {
  CIRCULAR_ARRAY_DEFAULT,
  LINEAR_ARRAY_DEFAULT,
  applyExtrudeArrayKind,
} from "../domain/sketchArray";
import { layerIsCustom } from "../domain/layers";
import { listParameters } from "../domain/parameters";
import { axisLabel, resolveRevolveAxis } from "../domain/revolveAxis";
import type {
  CadFeature,
  CadParameter,
  ChamferFeature,
  DraftFeature,
  ExtrudeDirection,
  EdgeMoveFeature,
  ExtrudeFeature,
  SketchArray,
  FaceOffsetFeature,
  FilletFeature,
  HoleFeature,
  ImprintFeature,
  LoftFeature,
  MirrorFeature,
  PatternFeature,
  PipeFeature,
  RevolveFeature,
  ShellDirection,
  ShellFeature,
  SurfaceFeature,
  SweepFeature,
  ThickenFeature,
  TransformFeature,
  ToolId,
} from "../domain/types";
import { useMessages } from "../i18n";
import { useCadStore } from "../store/cadStore";
import { toolDef } from "../tools/catalog";
import type { FeatureRebuildStatus } from "../viewports/rebuildFeatures";
import { useFeaturePanelTabs, type FeaturePanelTab } from "../core";

const FEATURES_COLLAPSED_KEY = "cad.featuresPanelCollapsed";
const LAYER_DETAILS_KEY = "cad.layerDetailsExpanded";

function loadExpandedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(LAYER_DETAILS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.filter((x): x is string => typeof x === "string"));
  } catch {
    return new Set();
  }
}

function saveExpandedIds(ids: Set<string>) {
  try {
    localStorage.setItem(LAYER_DETAILS_KEY, JSON.stringify([...ids]));
  } catch {
    /* ignore */
  }
}

function loadFeaturesCollapsed(): boolean {
  try {
    const raw = localStorage.getItem(FEATURES_COLLAPSED_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

type TabIcon = ComponentType<{
  size?: number;
  className?: string;
}>;

const CORE_TABS: { id: "layers" | "parameters" | "actions"; icon: TabIcon }[] =
  [
    { id: "layers", icon: Layers },
    { id: "parameters", icon: SlidersHorizontal },
    { id: "actions", icon: ListTree },
  ];

function extraTabIcon(tab: FeaturePanelTab): TabIcon {
  if (tab.icon) return tab.icon;
  if (tab.id === "bom" || tab.labelKey === "bom") return ClipboardList;
  return Puzzle;
}

/** Host extra tabs may use hooks; never call `render()` from FeaturePanel. */
function ExtraFeatureTabBody({
  render: Render,
}: {
  render: ComponentType;
}) {
  return <Render />;
}

function FeatureTabButton({
  id,
  label,
  icon: Icon,
  selected,
  onSelect,
}: {
  id: string;
  label: string;
  icon: TabIcon;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="tab"
          aria-selected={selected}
          aria-label={label}
          title={label}
          className={selected ? "active" : ""}
          onClick={() => onSelect(id)}
        >
          <span aria-hidden className="inline-flex">
            <Icon size={14} />
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export function FeaturePanel() {
  const extraTabs = useFeaturePanelTabs();
  const [tab, setTab] = useState("layers");
  /** When true, newest features appear at the top of the tree. */
  const [latestFirst, setLatestFirst] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(loadFeaturesCollapsed);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(loadExpandedIds);
  const [planeDialogOpen, setPlaneDialogOpen] = useState(false);
  const msg = useMessages();
  const doc = useCadStore((s) => s.doc);
  const activeLayerId = useCadStore((s) => s.activeLayerId);
  const setActiveLayer = useCadStore((s) => s.setActiveLayer);
  const addLayer = useCadStore((s) => s.addLayer);
  const requestLayerCreatePick = useCadStore((s) => s.requestLayerCreatePick);
  const toggleLeftRail = useCadStore((s) => s.toggleLeftRail);
  const activeFeatureId = useCadStore((s) => s.activeFeatureId);
  const featureStatuses = useCadStore((s) => s.featureStatuses);
  const setActiveFeatureId = useCadStore((s) => s.setActiveFeatureId);
  const addExtrudeFromSelection = useCadStore((s) => s.addExtrudeFromSelection);
  const addFilletOnActive = useCadStore((s) => s.addFilletOnActive);
  const addChamferOnActive = useCadStore((s) => s.addChamferOnActive);
  const addPatternOnActive = useCadStore((s) => s.addPatternOnActive);
  const addLoftFromSketches = useCadStore((s) => s.addLoftFromSketches);
  const addMirrorOnActive = useCadStore((s) => s.addMirrorOnActive);
  const addShellOnActive = useCadStore((s) => s.addShellOnActive);
  const addThickenOnActive = useCadStore((s) => s.addThickenOnActive);
  const addDraftOnActive = useCadStore((s) => s.addDraftOnActive);
  const addHoleOnActive = useCadStore((s) => s.addHoleOnActive);
  const fuseAllBodies = useCadStore((s) => s.fuseAllBodies);
  const massProps = useCadStore((s) => s.massProps);
  const addBooleanOnSolids = useCadStore((s) => s.addBooleanOnSolids);
  const addParameter = useCadStore((s) => s.addParameter);
  const upsertParameter = useCadStore((s) => s.upsertParameter);
  const removeParameter = useCadStore((s) => s.removeParameter);
  const patchFeature = useCadStore((s) => s.patchFeature);
  const deleteFeature = useCadStore((s) => s.deleteFeature);
  const reorderFeature = useCadStore((s) => s.reorderFeature);
  const rollbackToFeatureId = useCadStore((s) => s.rollbackToFeatureId);
  const clearAllFeatureSuppression = useCadStore(
    (s) => s.clearAllFeatureSuppression,
  );
  const selectedIds = useCadStore((s) => s.selectedIds);
  const parameters = listParameters(doc);
  const anySuppressed = featuresHaveSuppression(doc);
  const features = listFeatures(doc);
  const orderIndex = useMemo(() => {
    const m = new Map<string, number>();
    features.forEach((f, i) => m.set(f.id, i));
    return m;
  }, [features]);
  const forest = useMemo(
    () =>
      latestFirst
        ? buildLayerActionTreeLatestFirst(doc)
        : buildLayerActionTree(doc),
    [doc, latestFirst],
  );

  const initializedExpand = useRef(false);
  useEffect(() => {
    if (!initializedExpand.current) {
      initializedExpand.current = true;
      setExpandedIds((prev) => {
        const next = new Set(prev);
        for (const n of forest.layers) next.add(n.layer.id);
        saveExpandedIds(next);
        return next;
      });
      return;
    }
    if (!activeLayerId) return;
    setExpandedIds((prev) => {
      if (prev.has(activeLayerId)) return prev;
      const next = new Set(prev);
      next.add(activeLayerId);
      saveExpandedIds(next);
      return next;
    });
  }, [activeLayerId, forest]);

  const toggleDetails = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveExpandedIds(next);
      return next;
    });
  };
  const solidCount = features.filter(
    (f) => isSolidFeature(f) && !f.suppressed && f.kind !== "boolean",
  ).length;
  const activeIsSolid =
    !!activeFeatureId &&
    !!doc.features?.[activeFeatureId] &&
    isSolidFeature(doc.features[activeFeatureId]!);
  const extraTab = extraTabs.find((t) => t.id === tab);

  return (
    <Panel
      className={
        panelCollapsed
          ? "layer-panel feature-panel layer-action-panel layer-panel--collapsed feature-panel--collapsed min-h-0 border-r-0"
          : "layer-panel feature-panel layer-action-panel min-h-0 flex-1 border-r-0"
      }
    >
      <PanelHeader
        title={
          extraTabs.some((t) => t.id === tab)
            ? (msg.ui[extraTabs.find((t) => t.id === tab)?.labelKey ?? ""] ??
              msg.ui.bom)
            : (msg.ui.layersAndActions ?? msg.ui.features)
        }
        collapsed={panelCollapsed}
        onToggleCollapsed={() => {
          setPanelCollapsed((v) => {
            const next = !v;
            try {
              localStorage.setItem(FEATURES_COLLAPSED_KEY, next ? "1" : "0");
            } catch {
              /* ignore */
            }
            return next;
          });
        }}
        tabs={
          panelCollapsed ? undefined : (
            <div
              className="feature-tab-switch feature-tab-switch--bar feature-tab-switch--icons"
              role="tablist"
              aria-label={[
                msg.ui.layers,
                msg.ui.parameters,
                msg.ui.actions,
                ...extraTabs.map((t) => msg.ui[t.labelKey] ?? t.id),
              ].join(" / ")}
            >
              {CORE_TABS.map((item) => (
                <FeatureTabButton
                  key={item.id}
                  id={item.id}
                  label={msg.ui[item.id]}
                  icon={item.icon}
                  selected={tab === item.id}
                  onSelect={setTab}
                />
              ))}
              {extraTabs.map((t) => (
                <FeatureTabButton
                  key={t.id}
                  id={t.id}
                  label={msg.ui[t.labelKey] ?? t.id}
                  icon={extraTabIcon(t)}
                  selected={tab === t.id}
                  onSelect={setTab}
                />
              ))}
            </div>
          )
        }
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-[var(--muted)]"
              onClick={() => setPlaneDialogOpen(true)}
              title={msg.ui.addLayer}
              aria-label={msg.ui.addLayer}
            >
              <Plus size={14} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-[var(--muted)]"
              onClick={toggleLeftRail}
              title={msg.ui.hideLayers}
              aria-label={msg.ui.hideLayers}
            >
              <PanelLeftClose size={14} />
            </Button>
          </>
        }
      />
      {!panelCollapsed && (extraTab ? (
        <ExtraFeatureTabBody render={extraTab.render} />
      ) : tab === "parameters" ? (
        <PanelBody>
        <div className="feature-params p-2 pt-0">
        <div className="mb-1 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            title="Add named length parameter (mm)"
            onClick={() => addParameter(`p${parameters.length + 1}`, 10)}
          >
            <Plus size={12} /> Param
          </Button>
        </div>
        {parameters.length === 0 ? (
          <p className="muted m-0 text-[11px]">
            Bind extrude depth / layer Z to named values.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {parameters.map((p) => (
              <li key={p.id} className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1">
                  <input
                    className="h-7 min-w-0 flex-1 rounded border border-[var(--line)] bg-[var(--panel)] px-1 text-[11px]"
                    value={p.name}
                    title="Parameter name"
                    onChange={(e) =>
                      upsertParameter({ ...p, name: e.target.value })
                    }
                  />
                  <input
                    type="number"
                    className="h-7 w-[72px] rounded border border-[var(--line)] bg-[var(--panel)] px-1 text-[11px]"
                    step={0.1}
                    value={p.value}
                    disabled={!!p.expression}
                    title={
                      p.expression
                        ? `From expression (= ${p.value})`
                        : "Value (mm)"
                    }
                    onChange={(e) =>
                      upsertParameter({
                        ...p,
                        value: Number(e.target.value) || 0,
                        expression: undefined,
                      })
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title="Remove parameter"
                    onClick={() => removeParameter(p.id)}
                  >
                    <Trash2 size={12} />
                  </Button>
                </div>
                <input
                  className="h-6 w-full rounded border border-[var(--line)] bg-[var(--panel)] px-1 text-[10px] text-[var(--muted)]"
                  value={p.expression ?? ""}
                  placeholder="expr e.g. seatHeight*2"
                  title="Optional expression using other parameter names"
                  onChange={(e) => {
                    const expression = e.target.value.trim() || undefined;
                    upsertParameter({ ...p, expression });
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        {massProps && (
          <p className="muted m-0 mt-1 text-[11px]">
            Mass
            {massProps.bodies && massProps.bodies > 1
              ? ` · ${massProps.bodies} bodies`
              : ""}{" "}
            · ΣV {(massProps.volumeMm3 / 1000).toFixed(2)} cm³ · ΣA{" "}
            {(massProps.areaMm2 / 100).toFixed(2)} cm²
          </p>
        )}
      </div>
      </PanelBody>
      ) : tab === "actions" ? (
      <PanelBody>
      <div className="feature-actions flex flex-wrap gap-1 p-2 pt-0">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={selectedIds.length === 0}
          title="Extrude selection as feature (OCCT when available)"
          onClick={() => addExtrudeFromSelection(20, "none")}
        >
          <Plus size={12} /> Extrude
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={selectedIds.length === 0}
          title="Revolve: pick a sketch line as axis, then enter angle"
          onClick={() => useCadStore.getState().setTool("revolve")}
        >
          <Plus size={12} /> Revolve
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeIsSolid}
          title="Fillet all edges of active solid (OCCT)"
          onClick={() => addFilletOnActive(1)}
        >
          <Plus size={12} /> Fillet
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeIsSolid}
          title="Chamfer all edges of active solid (OCCT)"
          onClick={() => addChamferOnActive(1)}
        >
          <Plus size={12} /> Chamfer
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeIsSolid}
          title="Rectangular pattern of active solid (2×2 @ 50 mm)"
          onClick={() => addPatternOnActive(2, 2, 50, 50)}
        >
          <Plus size={12} /> Pattern
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={selectedIds.length === 0 || !activeIsSolid}
          title="Extrude selection as a cut of the active solid (regions + optional array)"
          onClick={() => {
            if (!activeFeatureId) return;
            addExtrudeFromSelection(20, "none", {
              op: "cut",
              targetFeatureId: activeFeatureId,
            });
          }}
        >
          <Plus size={12} /> Extrude cut
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          title="Loft last two sketch features (or select sketches)"
          onClick={() => {
            const sketches = features.filter((f) => f.kind === "sketch");
            const selectedSketches = sketches
              .filter((f) => selectedIds.includes(f.id))
              .map((f) => f.id);
            const ids =
              selectedSketches.length >= 2
                ? selectedSketches
                : sketches.slice(-2).map((f) => f.id);
            addLoftFromSketches(ids);
          }}
        >
          <Plus size={12} /> Loft
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          title="NURBS CV surface"
          onClick={() => {
            useCadStore.getState().addSurfaceFromSketches("nurbs", []);
          }}
        >
          <Plus size={12} /> NURBS
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          title="N-sided fill from last closed sketch (OCCT fillSurface)"
          onClick={() => {
            const sketches = features.filter((f) => f.kind === "sketch");
            const selectedSketches = sketches
              .filter((f) => selectedIds.includes(f.id))
              .map((f) => f.id);
            const ids =
              selectedSketches.length >= 1
                ? selectedSketches
                : sketches.slice(-1).map((f) => f.id);
            useCadStore.getState().addSurfaceFromSketches("fill", ids);
          }}
        >
          <Plus size={12} /> Fill
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeIsSolid}
          title="Mirror active solid across Front plane"
          onClick={() => addMirrorOnActive("front")}
        >
          <Plus size={12} /> Mirror
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeIsSolid}
          title="Shell active solid (2 mm inward). Click faces in 3D to open."
          onClick={() => addShellOnActive(2)}
        >
          <Plus size={12} /> Shell
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeIsSolid}
          title="Thicken / offset active solid (1 mm)"
          onClick={() => addThickenOnActive(1)}
        >
          <Plus size={12} /> Thicken
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeIsSolid}
          title="Draft active solid (3°)"
          onClick={() => addDraftOnActive(3)}
        >
          <Plus size={12} /> Draft
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeIsSolid}
          title={
            layerIsCustom(doc, activeLayerId)
              ? "Hole Ø8 × 20 mm at origin on the active custom plane"
              : "Hole Ø8 × 20 mm at origin on Top"
          }
          onClick={() => addHoleOnActive(8, 20)}
        >
          <Plus size={12} /> Hole
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          title="Fuse all independent solid bodies"
          onClick={() => fuseAllBodies()}
        >
          <Plus size={12} /> Fuse all
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={solidCount < 2}
          title="Boolean cut last two solids (OCCT)"
          onClick={() => addBooleanOnSolids("cut")}
        >
          <Plus size={12} /> Cut
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={solidCount < 2}
          title="Boolean fuse last two solids (OCCT)"
          onClick={() => addBooleanOnSolids("fuse")}
        >
          <Plus size={12} /> Fuse
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={solidCount < 2}
          title="Boolean common (intersection) last two solids (OCCT)"
          onClick={() => addBooleanOnSolids("common")}
        >
          <Plus size={12} /> Common
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!activeFeatureId}
          title="Rollback: keep through active feature, suppress later ones"
          onClick={() => {
            if (activeFeatureId) rollbackToFeatureId(activeFeatureId);
          }}
        >
          <SkipForward size={12} /> Rollback
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!anySuppressed}
          title="Clear all feature suppress flags"
          onClick={() => clearAllFeatureSuppression()}
        >
          <UnfoldVertical size={12} /> Unsuppress
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          title={
            latestFirst
              ? "Show oldest features first (rebuild order)"
              : "Show latest features on top"
          }
          aria-pressed={latestFirst}
          className={latestFirst ? "is-pressed" : undefined}
          onClick={() => setLatestFirst((v) => !v)}
        >
          <ArrowDownUp size={12} /> {latestFirst ? "Latest↑" : "Oldest↑"}
        </Button>
      </div>
      </PanelBody>
      ) : (
      <PanelBody>
      {features.length === 0 && (
        <p className="px-3 text-sm text-[var(--muted)]">
          Select profiles, then Extrude / Revolve.
        </p>
      )}
      <ul className="layer-action-tree m-0 list-none p-0.5">
        {forest.layers.map((node) => (
          <LayerTreeRow
            key={node.layer.id}
            layer={node.layer}
            active={node.layer.id === activeLayerId}
            detailsOpen={expandedIds.has(node.layer.id)}
            onSelect={() => setActiveLayer(node.layer.id)}
            onToggleDetails={() => toggleDetails(node.layer.id)}
          >
            {node.children.length > 0 ? (
              <ul className="feature-tree m-0 list-none p-0">
                {node.children.map((child) => (
                  <FeatureTreeRows
                    key={child.feature.id}
                    node={child}
                    depth={0}
                    latestFirst={latestFirst}
                    orderIndex={orderIndex}
                    orderLen={features.length}
                    activeFeatureId={activeFeatureId}
                    featureStatuses={featureStatuses}
                    featuresById={doc.features ?? {}}
                    onSelect={setActiveFeatureId}
                    onReorder={reorderFeature}
                    onDelete={deleteFeature}
                    onToggleSuppress={(f) =>
                      patchFeature({ ...f, suppressed: !f.suppressed })
                    }
                    onRollback={rollbackToFeatureId}
                  />
                ))}
              </ul>
            ) : null}
          </LayerTreeRow>
        ))}
        {forest.unassigned.length > 0 && (
          <li className="layer-action-unassigned px-1.5 py-1">
            <span className="text-[10px] uppercase tracking-wide text-[var(--muted)]">
              {msg.ui.otherFeatures ?? "Other features"}
            </span>
            <ul className="feature-tree m-0 list-none p-0">
              {forest.unassigned.map((child) => (
                <FeatureTreeRows
                  key={child.feature.id}
                  node={child}
                  depth={0}
                  latestFirst={latestFirst}
                  orderIndex={orderIndex}
                  orderLen={features.length}
                  activeFeatureId={activeFeatureId}
                  featureStatuses={featureStatuses}
                  featuresById={doc.features ?? {}}
                  onSelect={setActiveFeatureId}
                  onReorder={reorderFeature}
                  onDelete={deleteFeature}
                  onToggleSuppress={(f) =>
                    patchFeature({ ...f, suppressed: !f.suppressed })
                  }
                  onRollback={rollbackToFeatureId}
                />
              ))}
            </ul>
          </li>
        )}
      </ul>
      {activeFeatureId && featureStatuses[activeFeatureId]?.message && (
        <p
          className={
            featureStatuses[activeFeatureId]?.status === "failed"
              ? "feature-status-msg fail"
              : "feature-status-msg"
          }
        >
          {featureStatuses[activeFeatureId]!.message}
        </p>
      )}
      {activeFeatureId && doc.features?.[activeFeatureId] && (
        <FeatureParams
          feature={doc.features[activeFeatureId]!}
          onChange={patchFeature}
        />
      )}
      </PanelBody>
      ))}
      {planeDialogOpen && (
        <NewLayerPlaneDialog
          onClose={(result) => {
            setPlaneDialogOpen(false);
            const intent = intentFromNewLayerDialog(result);
            if (intent.action === "none") return;
            if (intent.action === "createPrincipal") {
              addLayer({
                plane: intent.plane,
                offsetMm: intent.offsetMm,
              });
              return;
            }
            requestLayerCreatePick(
              intent.action === "pickFace" ? "face" : "points",
            );
          }}
        />
      )}
    </Panel>
  );
}

function featuresHaveSuppression(
  doc: ReturnType<typeof useCadStore.getState>["doc"],
): boolean {
  return Object.values(doc.features ?? {}).some((f) => f.suppressed);
}

function featureToolId(f: CadFeature): ToolId | null {
  if (f.kind === "mirror") return "featureMirror";
  if (f.kind === "transform") return "move";
  if (f.kind === "boolean") return f.op;
  if (f.kind === "sketch") return null;
  const id = f.kind as ToolId;
  return toolDef(id) ? id : null;
}

function FeatureKindIcon({ feature }: { feature: CadFeature }) {
  const id = featureToolId(feature);
  const def = id ? toolDef(id) : undefined;
  if (!def) return null;
  const Icon = def.icon;
  return (
    <Icon
      size={12}
      className="feat-kind-icon"
      aria-hidden
    />
  );
}

function FeatureStatusBadge({
  status,
}: {
  status: FeatureRebuildStatus | undefined;
}) {
  if (!status) {
    return <span className="feat-badge unknown" title="Not rebuilt yet" />;
  }
  const title =
    status.message ??
    (status.status === "ok"
      ? "OK"
      : status.status === "failed"
        ? "Failed"
        : status.status === "pending"
          ? "Rebuilding"
          : status.status === "suppressed"
            ? "Suppressed"
            : status.status);
  return (
    <span
      className={`feat-badge ${status.status}`}
      title={title}
      aria-label={title}
    />
  );
}

function FeatureTreeRows({
  node,
  depth,
  latestFirst,
  orderIndex,
  orderLen,
  activeFeatureId,
  featureStatuses,
  featuresById,
  onSelect,
  onReorder,
  onDelete,
  onToggleSuppress,
  onRollback,
}: {
  node: FeatureTreeNode;
  depth: number;
  latestFirst: boolean;
  orderIndex: Map<string, number>;
  orderLen: number;
  activeFeatureId: string | null;
  featureStatuses: Record<string, FeatureRebuildStatus>;
  featuresById: Record<string, CadFeature>;
  onSelect: (id: string) => void;
  onReorder: (id: string, delta: -1 | 1) => void;
  onDelete: (id: string) => void;
  onToggleSuppress: (f: CadFeature) => void;
  onRollback: (id: string) => void;
}) {
  const f = node.feature;
  const i = orderIndex.get(f.id) ?? 0;
  const st = featureStatuses[f.id];
  // Chevrons move in rebuild order; when latest-first, "up" means later in order.
  const visualUpDelta: -1 | 1 = latestFirst ? 1 : -1;
  const visualDownDelta: -1 | 1 = latestFirst ? -1 : 1;
  const canMoveEarlier = i > 0;
  const canMoveLater = i < orderLen - 1;
  const canVisualUp = latestFirst ? canMoveLater : canMoveEarlier;
  const canVisualDown = latestFirst ? canMoveEarlier : canMoveLater;

  let depHint: string | null = null;
  if (f.kind === "boolean") {
    const a = featuresById[f.aFeatureId];
    const b = featuresById[f.bFeatureId];
    const al = a ? featureLabel(a) : "?";
    const bl = b ? featureLabel(b) : "?";
    depHint = `${al} × ${bl}`;
  }

  return (
    <>
      <li
        className={f.id === activeFeatureId ? "active" : ""}
        style={{ paddingLeft: 4 + depth * 12 }}
        onClick={() => onSelect(f.id)}
      >
        <span className="name">
          {depth > 0 && <span className="feat-tree-branch" aria-hidden />}
          <FeatureStatusBadge status={st} />
          <FeatureKindIcon feature={f} />
          <span className={f.suppressed ? "feat-suppressed" : undefined}>
            {featureLabel(f)}
            {depHint && <span className="feat-dep-hint"> · {depHint}</span>}
          </span>
        </span>
        <span className="feature-row-actions">
          <button
            type="button"
            className="icon-btn"
            title={latestFirst ? "Move later (toward top)" : "Move up"}
            disabled={!canVisualUp}
            onClick={(e) => {
              e.stopPropagation();
              onReorder(f.id, visualUpDelta);
            }}
          >
            <ChevronUp size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={latestFirst ? "Move earlier (toward bottom)" : "Move down"}
            disabled={!canVisualDown}
            onClick={(e) => {
              e.stopPropagation();
              onReorder(f.id, visualDownDelta);
            }}
          >
            <ChevronDown size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={f.suppressed ? "Unsuppress" : "Suppress"}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSuppress(f);
            }}
          >
            <Ban size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Rollback: keep through this feature, suppress later ones"
            onClick={(e) => {
              e.stopPropagation();
              onRollback(f.id);
            }}
          >
            <SkipForward size={12} />
          </button>
          <button
            type="button"
            className="icon-btn feat-delete"
            title="Delete feature"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(f.id);
            }}
          >
            <Trash2 size={12} />
          </button>
        </span>
      </li>
      {node.children.map((child) => (
        <FeatureTreeRows
          key={child.feature.id}
          node={child}
          depth={depth + 1}
          latestFirst={latestFirst}
          orderIndex={orderIndex}
          orderLen={orderLen}
          activeFeatureId={activeFeatureId}
          featureStatuses={featureStatuses}
          featuresById={featuresById}
          onSelect={onSelect}
          onReorder={onReorder}
          onDelete={onDelete}
          onToggleSuppress={onToggleSuppress}
          onRollback={onRollback}
        />
      ))}
    </>
  );
}

function ParamBindSelect({
  label,
  paramId,
  onChange,
}: {
  label: string;
  paramId?: string;
  onChange: (paramId: string | undefined) => void;
}) {
  const parameters = listParameters(useCadStore((s) => s.doc));
  return (
    <label className="field">
      <span>{label}</span>
      <select
        value={paramId ?? ""}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">— fixed value —</option>
        {parameters.map((p: CadParameter) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.value})
          </option>
        ))}
      </select>
    </label>
  );
}

function linearArrayOf(
  feature: ExtrudeFeature,
): Extract<SketchArray, { kind: "linear" }> {
  return feature.array?.kind === "linear"
    ? feature.array
    : { ...LINEAR_ARRAY_DEFAULT };
}

function circularArrayOf(
  feature: ExtrudeFeature,
): Extract<SketchArray, { kind: "circular" }> {
  return feature.array?.kind === "circular"
    ? feature.array
    : { ...CIRCULAR_ARRAY_DEFAULT };
}

function ExtrudeParams({
  feature,
  onChange,
}: {
  feature: ExtrudeFeature;
  onChange: (f: CadFeature) => void;
}) {
  const direction: ExtrudeDirection = feature.direction ?? "positive";
  const op = feature.op ?? "new";
  const arrayKind = feature.array?.kind ?? "off";
  const isRegions = feature.profileMode === "regions";
  const doc = useCadStore((s) => s.doc);
  const earlierSolids = listFeatures(doc).filter((f) => {
    if (f.id === feature.id || !isSolidFeature(f) || f.suppressed) return false;
    const order = doc.featureOrder ?? [];
    const ti = order.indexOf(f.id);
    const fi = order.indexOf(feature.id);
    return ti >= 0 && (fi < 0 || ti < fi);
  });
  return (
    <>
      {isRegions && (
      <label className="field">
        <span>Operation</span>
        <select
          value={op}
          onChange={(e) => {
            const next = e.target.value as NonNullable<ExtrudeFeature["op"]>;
            onChange({
              ...feature,
              op: next === "new" ? undefined : next,
              targetFeatureId:
                next === "new" ? undefined : feature.targetFeatureId,
              throughAll: next === "cut" ? feature.throughAll : undefined,
            });
          }}
        >
          <option value="new">New</option>
          <option value="join">Join</option>
          <option value="cut">Cut</option>
        </select>
      </label>
      )}
      {isRegions && (op === "join" || op === "cut") && (
        <label className="field">
          <span>Target body</span>
          <select
            value={feature.targetFeatureId ?? ""}
            onChange={(e) =>
              onChange({
                ...feature,
                targetFeatureId: e.target.value || undefined,
              })
            }
          >
            <option value="">— select —</option>
            {earlierSolids.map((s) => (
              <option key={s.id} value={s.id}>
                {featureLabel(s)}
              </option>
            ))}
          </select>
        </label>
      )}
      {isRegions && (
      <label className="field">
        <span>Flip</span>
        <input
          type="checkbox"
          checked={!!feature.flip}
          onChange={(e) =>
            onChange({
              ...feature,
              flip: e.target.checked ? true : undefined,
            })
          }
        />
      </label>
      )}
      {isRegions && op === "cut" && (
        <label className="field">
          <span>Through all</span>
          <input
            type="checkbox"
            checked={!!feature.throughAll}
            onChange={(e) =>
              onChange({
                ...feature,
                throughAll: e.target.checked ? true : undefined,
              })
            }
          />
        </label>
      )}
      <label className="field">
        <span>Array</span>
        <select
          value={arrayKind}
          onChange={(e) => {
            const v = e.target.value as "off" | "linear" | "circular";
            onChange(applyExtrudeArrayKind(feature, v));
          }}
        >
          <option value="off">Off</option>
          <option value="linear">Linear X × Y</option>
          <option value="circular">Circular</option>
        </select>
      </label>
      {feature.array?.kind === "linear" && (
        <>
          <p className="muted">
            X and Y follow the sketch plane (Y = V axis).
          </p>
          <div className="param-pair">
            <label className="field">
              <span>X count</span>
              <input
                type="number"
                min={1}
                step={1}
                value={feature.array.countU}
                title="X count (plane U)"
                onChange={(e) =>
                  onChange({
                    ...feature,
                    array: {
                      ...linearArrayOf(feature),
                      countU: Math.max(1, Math.round(Number(e.target.value) || 1)),
                    },
                  })
                }
              />
            </label>
            <label className="field">
              <span>Y count</span>
              <input
                type="number"
                min={1}
                step={1}
                value={feature.array.countV ?? 1}
                title="Y count (plane V)"
                onChange={(e) =>
                  onChange({
                    ...feature,
                    array: {
                      ...linearArrayOf(feature),
                      countV: Math.max(1, Math.round(Number(e.target.value) || 1)),
                    },
                  })
                }
              />
            </label>
          </div>
          <div className="param-pair">
            <label className="field">
              <span>X space</span>
              <input
                type="number"
                step={1}
                value={feature.array.spacingU}
                disabled={!!feature.array.spacingUParamId}
                title="X spacing (mm, plane U)"
                onChange={(e) =>
                  onChange({
                    ...feature,
                    array: {
                      ...linearArrayOf(feature),
                      spacingU: Number(e.target.value) || 0,
                    },
                  })
                }
              />
            </label>
            <label className="field">
              <span>Y space</span>
              <input
                type="number"
                step={1}
                value={feature.array.spacingV ?? 0}
                disabled={!!feature.array.spacingVParamId}
                title="Y spacing (mm, plane V)"
                onChange={(e) =>
                  onChange({
                    ...feature,
                    array: {
                      ...linearArrayOf(feature),
                      spacingV: Number(e.target.value) || 0,
                    },
                  })
                }
              />
            </label>
          </div>
          <div className="param-pair">
            <ParamBindSelect
              label="X param"
              paramId={feature.array.spacingUParamId}
              onChange={(spacingUParamId) =>
                onChange({
                  ...feature,
                  array: { ...linearArrayOf(feature), spacingUParamId },
                })
              }
            />
            <ParamBindSelect
              label="Y param"
              paramId={feature.array.spacingVParamId}
              onChange={(spacingVParamId) =>
                onChange({
                  ...feature,
                  array: { ...linearArrayOf(feature), spacingVParamId },
                })
              }
            />
          </div>
        </>
      )}
      {feature.array?.kind === "circular" && (
        <>
          <div className="param-pair">
            <label className="field">
              <span>Count</span>
              <input
                type="number"
                min={1}
                step={1}
                value={feature.array.count}
                onChange={(e) =>
                  onChange({
                    ...feature,
                    array: {
                      ...circularArrayOf(feature),
                      count: Math.max(1, Math.round(Number(e.target.value) || 1)),
                    },
                  })
                }
              />
            </label>
            <label className="field">
              <span>Angle (°)</span>
              <input
                type="number"
                step={1}
                value={feature.array.angleDeg}
                onChange={(e) =>
                  onChange({
                    ...feature,
                    array: {
                      ...circularArrayOf(feature),
                      angleDeg: Number(e.target.value) || 360,
                    },
                  })
                }
              />
            </label>
          </div>
          <div className="param-pair">
            <label className="field">
              <span>Center X</span>
              <input
                type="number"
                step={1}
                value={feature.array.centerU}
                title="Center X (mm)"
                onChange={(e) =>
                  onChange({
                    ...feature,
                    array: {
                      ...circularArrayOf(feature),
                      centerU: Number(e.target.value) || 0,
                    },
                  })
                }
              />
            </label>
            <label className="field">
              <span>Center Y</span>
              <input
                type="number"
                step={1}
                value={feature.array.centerV}
                title="Center Y (mm)"
                onChange={(e) =>
                  onChange({
                    ...feature,
                    array: {
                      ...circularArrayOf(feature),
                      centerV: Number(e.target.value) || 0,
                    },
                  })
                }
              />
            </label>
          </div>
        </>
      )}
      <label className="field">
        <span>Direction</span>
        <select
          value={direction}
          onChange={(e) =>
            onChange({
              ...feature,
              direction: e.target.value as ExtrudeDirection,
            })
          }
        >
          <option value="positive">Positive (+Z)</option>
          <option value="midplane">Midplane (±depth/2)</option>
          <option value="twoDir">Two direction</option>
        </select>
      </label>
      <label className="field">
        <span>Depth (mm)</span>
        <input
          type="number"
          min={0.1}
          step={1}
          value={feature.depthMm}
          disabled={!!feature.depthParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              depthMm: Number(e.target.value) || 1,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Depth param"
        paramId={feature.depthParamId}
        onChange={(depthParamId) => onChange({ ...feature, depthParamId })}
      />
      {direction === "twoDir" && (
        <>
          <label className="field">
            <span>Depth −Z (mm)</span>
            <input
              type="number"
              min={0.1}
              step={1}
              value={feature.depth2Mm ?? feature.depthMm}
              disabled={!!feature.depth2ParamId}
              onChange={(e) =>
                onChange({
                  ...feature,
                  depth2Mm: Number(e.target.value) || 1,
                })
              }
            />
          </label>
          <ParamBindSelect
            label="Depth −Z param"
            paramId={feature.depth2ParamId}
            onChange={(depth2ParamId) =>
              onChange({ ...feature, depth2ParamId })
            }
          />
        </>
      )}
      <label className="field">
        <span>Offset (mm)</span>
        <input
          type="number"
          step={1}
          value={feature.offsetMm ?? 0}
          disabled={!!feature.offsetParamId}
          title="Start distance from the sketch plane along +Z"
          onChange={(e) => {
            const n = Number(e.target.value);
            onChange({
              ...feature,
              offsetMm: Number.isFinite(n) && n !== 0 ? n : undefined,
            });
          }}
        />
      </label>
      <ParamBindSelect
        label="Offset param"
        paramId={feature.offsetParamId}
        onChange={(offsetParamId) => onChange({ ...feature, offsetParamId })}
      />
      <div className="param-pair">
        <label className="field">
          <span>Combine</span>
          <select
            value={feature.combine}
            onChange={(e) =>
              onChange({
                ...feature,
                combine: e.target.value as ExtrudeFeature["combine"],
              })
            }
          >
            <option value="none">None</option>
            <option value="union">Union</option>
            <option value="difference">Difference</option>
            <option value="intersect">Intersect</option>
            <option value="xor">XOR</option>
          </select>
        </label>
        <label className="field">
          <span>Suppress</span>
          <input
            type="checkbox"
            checked={!!feature.suppressed}
            onChange={(e) =>
              onChange({ ...feature, suppressed: e.target.checked })
            }
          />
        </label>
      </div>
    </>
  );
}

function FilletParams({
  feature,
  onChange,
}: {
  feature: FilletFeature;
  onChange: (f: CadFeature) => void;
}) {
  const edgeCounts = useCadStore((s) => s.edgeCounts);
  const edgeCount =
    edgeCounts[feature.id] ?? edgeCounts[feature.sourceFeatureId] ?? 0;
  const edgesText =
    feature.edgeIndices && feature.edgeIndices.length > 0
      ? feature.edgeIndices.join(",")
      : "all";

  return (
    <>
      <label className="field">
        <span>Radius (mm)</span>
        <input
          type="number"
          min={0.01}
          step={0.1}
          value={feature.radiusMm}
          disabled={!!feature.radiusParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              radiusMm: Number(e.target.value) || 0.1,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Radius param"
        paramId={feature.radiusParamId}
        onChange={(radiusParamId) => onChange({ ...feature, radiusParamId })}
      />
      <label className="field">
        <span>
          Edges {edgeCount > 0 ? `(0–${edgeCount - 1})` : "(all or 0,1,2…)"}
        </span>
        <input
          value={edgesText}
          placeholder="all"
          title="Comma-separated edge indices, or 'all'"
          onChange={(e) => {
            const raw = e.target.value.trim().toLowerCase();
            if (!raw || raw === "all" || raw === "*") {
              onChange({ ...feature, edgeIndices: undefined });
              return;
            }
            const indices = raw
              .split(/[\s,;]+/)
              .map((x) => Number(x))
              .filter((n) => Number.isFinite(n) && n >= 0)
              .map((n) => Math.floor(n));
            onChange({
              ...feature,
              edgeIndices: indices.length > 0 ? indices : undefined,
            });
          }}
        />
      </label>
      {edgeCount > 0 && (
        <div className="edge-chips">
          {Array.from({ length: edgeCount }, (_, i) => {
            const selected =
              !feature.edgeIndices ||
              feature.edgeIndices.length === 0 ||
              feature.edgeIndices.includes(i);
            return (
              <button
                key={i}
                type="button"
                className={selected ? "edge-chip on" : "edge-chip"}
                title={`Toggle edge ${i} (or click in 3D)`}
                onClick={() => {
                  useCadStore
                    .getState()
                    .toggleFilletEdge(feature.id, i, edgeCount);
                }}
              >
                {i}
              </button>
            );
          })}
        </div>
      )}
      <p className="muted edge-pick-hint">
        Tip: in 3D, click an edge to toggle fillet selection.
      </p>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function ChamferParams({
  feature,
  onChange,
}: {
  feature: ChamferFeature;
  onChange: (f: CadFeature) => void;
}) {
  const edgeCounts = useCadStore((s) => s.edgeCounts);
  const edgeCount =
    edgeCounts[feature.id] ?? edgeCounts[feature.sourceFeatureId] ?? 0;
  const edgesText =
    feature.edgeIndices && feature.edgeIndices.length > 0
      ? feature.edgeIndices.join(",")
      : "all";

  return (
    <>
      <label className="field">
        <span>Distance (mm)</span>
        <input
          type="number"
          min={0.01}
          step={0.1}
          value={feature.distanceMm}
          disabled={!!feature.distanceParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              distanceMm: Number(e.target.value) || 0.1,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Distance param"
        paramId={feature.distanceParamId}
        onChange={(distanceParamId) =>
          onChange({ ...feature, distanceParamId })
        }
      />
      <label className="field">
        <span>
          Edges {edgeCount > 0 ? `(0–${edgeCount - 1})` : "(all or 0,1,2…)"}
        </span>
        <input
          value={edgesText}
          placeholder="all"
          title="Comma-separated edge indices, or 'all'"
          onChange={(e) => {
            const raw = e.target.value.trim().toLowerCase();
            if (!raw || raw === "all" || raw === "*") {
              onChange({ ...feature, edgeIndices: undefined });
              return;
            }
            const indices = raw
              .split(/[\s,;]+/)
              .map((x) => Number(x))
              .filter((n) => Number.isFinite(n) && n >= 0)
              .map((n) => Math.floor(n));
            onChange({
              ...feature,
              edgeIndices: indices.length > 0 ? indices : undefined,
            });
          }}
        />
      </label>
      {edgeCount > 0 && (
        <div className="edge-chips">
          {Array.from({ length: edgeCount }, (_, i) => {
            const selected =
              !feature.edgeIndices ||
              feature.edgeIndices.length === 0 ||
              feature.edgeIndices.includes(i);
            return (
              <button
                key={i}
                type="button"
                className={selected ? "edge-chip on" : "edge-chip"}
                title={`Toggle edge ${i} (or click in 3D)`}
                onClick={() => {
                  useCadStore
                    .getState()
                    .toggleFilletEdge(feature.id, i, edgeCount);
                }}
              >
                {i}
              </button>
            );
          })}
        </div>
      )}
      <p className="muted edge-pick-hint">
        Tip: in 3D, click an edge to toggle chamfer selection.
      </p>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function LoftParams({
  feature,
  onChange,
}: {
  feature: LoftFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <p className="muted m-0 text-[11px]">
        Profiles: {feature.sketchIds.join(", ") || "—"}
      </p>
      <label className="field">
        <span>Ruled</span>
        <input
          type="checkbox"
          checked={!!feature.ruled}
          onChange={(e) =>
            onChange({ ...feature, ruled: e.target.checked || undefined })
          }
        />
      </label>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function SweepParams({
  feature,
  onChange,
}: {
  feature: SweepFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <p className="muted m-0 text-[11px]">
        Profile: {feature.profileSketchId}
        <br />
        Path: {feature.pathEntityIds.join(", ") || "—"}
      </p>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function PipeParams({
  feature,
  onChange,
}: {
  feature: PipeFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Radius (mm)</span>
        <input
          type="number"
          min={0.01}
          step={0.1}
          value={feature.radiusMm}
          disabled={!!feature.radiusParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              radiusMm: Number(e.target.value) || 0.1,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Radius param"
        paramId={feature.radiusParamId}
        onChange={(radiusParamId) => onChange({ ...feature, radiusParamId })}
      />
      <p className="muted m-0 text-[11px]">
        Path: {feature.pathEntityIds.join(", ") || "—"}
      </p>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function MirrorParams({
  feature,
  onChange,
}: {
  feature: MirrorFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Plane</span>
        <select
          value={feature.plane}
          onChange={(e) =>
            onChange({
              ...feature,
              plane: e.target.value as MirrorFeature["plane"],
            })
          }
        >
          <option value="top">Top (XY)</option>
          <option value="front">Front (XZ)</option>
          <option value="side">Side (YZ)</option>
        </select>
      </label>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function ShellParams({
  feature,
  onChange,
}: {
  feature: ShellFeature;
  onChange: (f: CadFeature) => void;
}) {
  const selectedFace = useCadStore((s) => s.selectedFace);
  const openKeys = feature.openFaceKeys ?? [];
  const openIndices = feature.faceIndices ?? [];

  return (
    <>
      <label className="field">
        <span>Thickness (mm)</span>
        <input
          type="number"
          min={0.01}
          step={0.1}
          value={feature.thicknessMm}
          disabled={!!feature.thicknessParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              thicknessMm: Math.abs(Number(e.target.value) || 0.1),
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Thickness param"
        paramId={feature.thicknessParamId}
        onChange={(thicknessParamId) =>
          onChange({ ...feature, thicknessParamId })
        }
      />
      <label className="field">
        <span>Direction</span>
        <select
          value={feature.direction === "outward" ? "outward" : "inward"}
          onChange={(e) =>
            onChange({
              ...feature,
              direction: e.target.value as ShellDirection,
            })
          }
        >
          <option value="inward">Inward</option>
          <option value="outward">Outward</option>
        </select>
      </label>
      <div className="field">
        <span>Open faces</span>
        <div className="edge-chips">
          {openKeys.length === 0 && openIndices.length === 0 && (
            <span className="muted">None (closed cavity)</span>
          )}
          {openKeys.map((key) => (
            <button
              key={key}
              type="button"
              className="edge-chip on"
              title={`Remove opening ${key}`}
              onClick={() =>
                useCadStore.getState().toggleShellOpenFace(feature.id, key)
              }
            >
              {key}
            </button>
          ))}
          {openKeys.length === 0 &&
            openIndices.map((i) => (
              <span key={i} className="edge-chip on" title={`Face index ${i}`}>
                #{i}
              </span>
            ))}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!selectedFace}
            title="Add the currently picked 3D face as an opening"
            onClick={() => {
              const face = useCadStore.getState().selectedFace;
              if (!face) return;
              useCadStore
                .getState()
                .toggleShellOpenFace(feature.id, face.faceKey, face.faceIndex);
            }}
          >
            Add picked face
          </Button>
          {(openKeys.length > 0 || openIndices.length > 0) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                onChange({
                  ...feature,
                  openFaceKeys: undefined,
                  faceIndices: undefined,
                })
              }
            >
              Clear openings
            </Button>
          )}
        </div>
      </div>
      <p className="muted edge-pick-hint">
        Tip: in 3D, click a face on the source solid to open or close it.
      </p>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
      <div className="flex flex-wrap gap-1">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          title="Finish editing this shell"
          onClick={() => {
            const store = useCadStore.getState();
            store.setTool("select");
            store.setSelectionFilter("body");
          }}
        >
          Apply
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          title="Undo the last change and exit"
          onClick={() => {
            const store = useCadStore.getState();
            store.undo();
            store.setTool("select");
            store.setSelectionFilter("body");
          }}
        >
          Cancel
        </Button>
      </div>
    </>
  );
}

function FaceOffsetParams({
  feature,
  onChange,
}: {
  feature: FaceOffsetFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Op</span>
        <select
          value={feature.op}
          onChange={(e) =>
            onChange({
              ...feature,
              op: e.target.value as FaceOffsetFeature["op"],
            })
          }
        >
          <option value="offset">Offset</option>
          <option value="move">Move</option>
        </select>
      </label>
      <label className="field">
        <span>Distance (mm)</span>
        <input
          type="number"
          step={0.1}
          value={feature.distanceMm}
          disabled={!!feature.distanceParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              distanceMm: Number(e.target.value) || 0,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Distance param"
        paramId={feature.distanceParamId}
        onChange={(distanceParamId) =>
          onChange({ ...feature, distanceParamId })
        }
      />
      <label className="field">
        <span>Face key</span>
        <input value={feature.faceKey} readOnly title="Stable face hash" />
      </label>
      <TopologyRebindButton featureId={feature.id} kind="face" />
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function ImprintParams({
  feature,
  onChange,
}: {
  feature: ImprintFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Distance (mm)</span>
        <input
          type="number"
          step={0.1}
          value={feature.distanceMm}
          disabled={!!feature.distanceParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              distanceMm: Number(e.target.value) || 0,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Distance param"
        paramId={feature.distanceParamId}
        onChange={(distanceParamId) =>
          onChange({ ...feature, distanceParamId })
        }
      />
      <label className="field">
        <span>Sketch</span>
        <input value={feature.sketchId} readOnly />
      </label>
      <label className="field">
        <span>Face key</span>
        <input value={feature.faceKey} readOnly />
      </label>
      <TopologyRebindButton featureId={feature.id} kind="face" />
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function SurfaceParams({
  feature,
  onChange,
}: {
  feature: SurfaceFeature;
  onChange: (f: CadFeature) => void;
}) {
  const profiles =
    feature.mode === "extrude"
      ? feature.sketchId ?? ""
      : feature.mode === "nurbs"
        ? `${feature.nurbs?.poles.length ?? 0}×${feature.nurbs?.poles[0]?.length ?? 0} CVs (U×V)`
        : (feature.sketchIds ?? []).join(", ") || feature.sketchId || "";
  const net = feature.nurbs;
  return (
    <>
      <label className="field">
        <span>Mode</span>
        <select
          value={feature.mode}
          onChange={(e) => {
            const mode = e.target.value as SurfaceFeature["mode"];
            if (mode === "nurbs" && !feature.nurbs) {
              onChange({
                ...feature,
                mode,
                name: "NURBS surface",
                nurbs: defaultNurbsNet(),
                sketchIds: undefined,
                sketchId: undefined,
              });
              return;
            }
            onChange({
              ...feature,
              mode,
              name:
                mode === "fill"
                  ? "Fill surface"
                  : mode === "nurbs"
                    ? "NURBS surface"
                    : feature.name,
              ruled:
                mode === "ruled" ? true : mode === "loft" ? false : feature.ruled,
            });
          }}
        >
          <option value="ruled">Ruled</option>
          <option value="loft">Loft</option>
          <option value="extrude">Extrude</option>
          <option value="fill">Fill (N-sided)</option>
          <option value="nurbs">NURBS CV</option>
        </select>
      </label>
      <label className="field">
        <span>{feature.mode === "nurbs" ? "Net" : "Profiles"}</span>
        <input
          value={profiles}
          readOnly
          title={
            feature.mode === "nurbs"
              ? "Control vertices"
              : "Edit source sketches for loft/ruled"
          }
        />
      </label>
      {feature.mode === "extrude" && (
        <>
          <label className="field">
            <span>Depth (mm)</span>
            <input
              type="number"
              step={0.1}
              value={feature.depthMm ?? 0}
              disabled={!!feature.depthParamId}
              onChange={(e) =>
                onChange({
                  ...feature,
                  depthMm: Number(e.target.value) || 0,
                })
              }
            />
          </label>
          <ParamBindSelect
            label="Depth param"
            paramId={feature.depthParamId}
            onChange={(depthParamId) => onChange({ ...feature, depthParamId })}
          />
        </>
      )}
      {feature.mode === "nurbs" && net && (
        <NurbsNetParams
          feature={feature}
          net={net}
          onChange={onChange}
        />
      )}
      {feature.mode === "fill" && (
        <>
          <label className="field">
            <span>Fill degree</span>
            <input
              type="number"
              min={2}
              max={8}
              step={1}
              value={feature.fillDegree ?? 3}
              onChange={(e) =>
                onChange({
                  ...feature,
                  fillDegree: Math.max(
                    2,
                    Math.min(8, Number(e.target.value) || 3),
                  ),
                })
              }
            />
          </label>
          <label className="field">
            <span>Continuity</span>
            <select
              value={feature.fillContinuity ?? "G0"}
              onChange={(e) =>
                onChange({
                  ...feature,
                  fillContinuity: e.target.value as "G0" | "G1" | "G2",
                })
              }
            >
              <option value="G0">G0 (sketch boundary)</option>
              <option value="G1">G1 (support faces)</option>
              <option value="G2">G2 (support faces, fallback G1)</option>
            </select>
          </label>
          <label className="field">
            <span>Supports</span>
            <span style={{ fontSize: 12, opacity: 0.8 }}>
              {(feature.supportFaces ?? []).length
                ? `${feature.supportFaces!.length} face(s)`
                : "none"}
            </span>
          </label>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                useCadStore.getState().addFillSupportFromSelection(feature.id)
              }
            >
              Add support from selection
            </Button>
            {(feature.supportFaces?.length ?? 0) > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onChange({ ...feature, supportFaces: [] })}
              >
                Clear supports
              </Button>
            )}
          </div>
          {(feature.supportFaces ?? []).length > 0 && (
            <ul className="field-hint" style={{ margin: 0, paddingLeft: 16 }}>
              {feature.supportFaces!.map((s) => (
                <li key={`${s.featureId}:${s.faceKey}`} style={{ fontSize: 11 }}>
                  {s.featureId.slice(0, 8)}… face {s.faceKey}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    style={{ marginLeft: 6, fontSize: 11 }}
                    onClick={() =>
                      onChange({
                        ...feature,
                        supportFaces: (feature.supportFaces ?? []).filter(
                          (x) =>
                            !(
                              x.featureId === s.featureId &&
                              x.faceKey === s.faceKey
                            ),
                        ),
                      })
                    }
                  >
                    ×
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <label className="field">
        <span>Thickness (mm)</span>
        <input
          type="number"
          step={0.1}
          value={feature.thicknessMm ?? 0}
          disabled={!!feature.thicknessParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              thicknessMm: Number(e.target.value) || 0,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Thickness param"
        paramId={feature.thicknessParamId}
        onChange={(thicknessParamId) =>
          onChange({ ...feature, thicknessParamId })
        }
      />
      <p className="field-hint" style={{ opacity: 0.75, fontSize: 12 }}>
        {feature.mode === "nurbs"
          ? "Edit CVs in the panel or drag orange points in 3D. Continuity shows after rebuild."
          : feature.mode === "fill"
            ? (feature.fillContinuity ?? "G0") === "G0"
              ? "G0: closed sketch boundary. For tangent lids set G1 and add support faces (opening walls)."
              : "G1/G2: pick opening-wall faces (Face filter) → Add support. Free rim is filled. Not Class-A."
            : "CV / degree for loft: edit source sketch splines. Continuity shows after rebuild."}
      </p>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function NurbsNetParams({
  feature,
  net,
  onChange,
}: {
  feature: SurfaceFeature;
  net: NonNullable<SurfaceFeature["nurbs"]>;
  onChange: (f: CadFeature) => void;
}) {
  const nU = net.poles.length;
  const nV = net.poles[0]?.length ?? 0;
  const [selI, setSelI] = useState(0);
  const [selJ, setSelJ] = useState(0);
  const pole = net.poles[selI]?.[selJ] ?? { x: 0, y: 0, z: 0 };

  const patchNet = (next: typeof net) =>
    onChange({ ...feature, nurbs: next });

  return (
    <>
      <label className="field">
        <span>Degree U</span>
        <input
          type="number"
          min={1}
          max={Math.max(1, nU - 1)}
          value={net.degreeU}
          onChange={(e) => {
            patchNet(
              resizeNurbsNet(net, nU, nV, Number(e.target.value) || 1, net.degreeV),
            );
          }}
        />
      </label>
      <label className="field">
        <span>Degree V</span>
        <input
          type="number"
          min={1}
          max={Math.max(1, nV - 1)}
          value={net.degreeV}
          onChange={(e) => {
            patchNet(
              resizeNurbsNet(net, nU, nV, net.degreeU, Number(e.target.value) || 1),
            );
          }}
        />
      </label>
      <label className="field">
        <span>Poles U×V</span>
        <span className="flex gap-1">
          <input
            type="number"
            min={2}
            max={12}
            className="w-14"
            value={nU}
            title="Poles along U"
            onChange={(e) => {
              patchNet(
                resizeNurbsNet(
                  net,
                  Number(e.target.value) || 2,
                  nV,
                  net.degreeU,
                  net.degreeV,
                ),
              );
            }}
          />
          <input
            type="number"
            min={2}
            max={12}
            className="w-14"
            value={nV}
            title="Poles along V"
            onChange={(e) => {
              patchNet(
                resizeNurbsNet(
                  net,
                  nU,
                  Number(e.target.value) || 2,
                  net.degreeU,
                  net.degreeV,
                ),
              );
            }}
          />
        </span>
      </label>
      <label className="field">
        <span>CV i,j</span>
        <span className="flex gap-1">
          <input
            type="number"
            min={0}
            max={Math.max(0, nU - 1)}
            className="w-14"
            value={selI}
            onChange={(e) => setSelI(Number(e.target.value) || 0)}
          />
          <input
            type="number"
            min={0}
            max={Math.max(0, nV - 1)}
            className="w-14"
            value={selJ}
            onChange={(e) => setSelJ(Number(e.target.value) || 0)}
          />
        </span>
      </label>
      <label className="field">
        <span>CV xyz</span>
        <span className="flex gap-1">
          {(["x", "y", "z"] as const).map((axis) => (
            <input
              key={axis}
              type="number"
              step={0.1}
              className="w-16"
              value={pole[axis]}
              onChange={(e) => {
                const next = setNurbsPole(net, selI, selJ, {
                  ...pole,
                  [axis]: Number(e.target.value) || 0,
                });
                patchNet(next);
              }}
            />
          ))}
        </span>
      </label>
    </>
  );
}

function TransformParams({
  feature,
  onChange,
}: {
  feature: TransformFeature;
  onChange: (f: CadFeature) => void;
}) {
  const t = feature.translationMm;
  const r = feature.rotationDeg ?? { x: 0, y: 0, z: 0 };
  const p = feature.pivotMm ?? { x: 0, y: 0, z: 0 };
  return (
    <>
      <div className="param-triple">
        <label className="field">
          <span>ΔX</span>
          <input
            type="number"
            step={0.1}
            value={t.x}
            onChange={(e) =>
              onChange({
                ...feature,
                translationMm: { ...t, x: Number(e.target.value) || 0 },
              })
            }
          />
        </label>
        <label className="field">
          <span>ΔY</span>
          <input
            type="number"
            step={0.1}
            value={t.y}
            onChange={(e) =>
              onChange({
                ...feature,
                translationMm: { ...t, y: Number(e.target.value) || 0 },
              })
            }
          />
        </label>
        <label className="field">
          <span>ΔZ</span>
          <input
            type="number"
            step={0.1}
            value={t.z}
            onChange={(e) =>
              onChange({
                ...feature,
                translationMm: { ...t, z: Number(e.target.value) || 0 },
              })
            }
          />
        </label>
      </div>
      <div className="param-triple">
        <label className="field">
          <span>Rx°</span>
          <input
            type="number"
            step={1}
            value={r.x}
            onChange={(e) =>
              onChange({
                ...feature,
                rotationDeg: { ...r, x: Number(e.target.value) || 0 },
              })
            }
          />
        </label>
        <label className="field">
          <span>Ry°</span>
          <input
            type="number"
            step={1}
            value={r.y}
            onChange={(e) =>
              onChange({
                ...feature,
                rotationDeg: { ...r, y: Number(e.target.value) || 0 },
              })
            }
          />
        </label>
        <label className="field">
          <span>Rz°</span>
          <input
            type="number"
            step={1}
            value={r.z}
            onChange={(e) =>
              onChange({
                ...feature,
                rotationDeg: { ...r, z: Number(e.target.value) || 0 },
              })
            }
          />
        </label>
      </div>
      <label className="field">
        <span>Pivot (mm)</span>
        <input
          value={`${p.x}, ${p.y}, ${p.z}`}
          readOnly
          title="Rotation pivot in world millimetres"
        />
      </label>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function EdgeMoveParams({
  feature,
  onChange,
}: {
  feature: EdgeMoveFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <div className="param-triple">
        <label className="field">
          <span>ΔX</span>
          <input
            type="number"
            step={0.1}
            value={feature.deltaXMm}
            title="ΔX (mm)"
            onChange={(e) =>
              onChange({
                ...feature,
                deltaXMm: Number(e.target.value) || 0,
              })
            }
          />
        </label>
        <label className="field">
          <span>ΔY</span>
          <input
            type="number"
            step={0.1}
            value={feature.deltaYMm}
            title="ΔY (mm)"
            onChange={(e) =>
              onChange({
                ...feature,
                deltaYMm: Number(e.target.value) || 0,
              })
            }
          />
        </label>
        <label className="field">
          <span>ΔZ</span>
          <input
            type="number"
            step={0.1}
            value={feature.deltaZMm}
            title="ΔZ (mm)"
            onChange={(e) =>
              onChange({
                ...feature,
                deltaZMm: Number(e.target.value) || 0,
              })
            }
          />
        </label>
      </div>
      <label className="field">
        <span>Edge key</span>
        <input value={feature.edgeKey} readOnly title="Stable edge hash" />
      </label>
      <TopologyRebindButton featureId={feature.id} kind="edge" />
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function TopologyRebindButton({
  featureId,
  kind,
}: {
  featureId: string;
  kind: "face" | "edge";
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      className="mt-1"
      title={
        kind === "face"
          ? "Pick a face in 3D, then rebind this feature to it"
          : "Pick an edge in 3D, then rebind this feature to it"
      }
      onClick={() =>
        useCadStore.getState().rebindTopologyFromSelection(featureId)
      }
    >
      Rebind from selection
    </Button>
  );
}

function ThickenParams({
  feature,
  onChange,
}: {
  feature: ThickenFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Distance (mm)</span>
        <input
          type="number"
          step={0.1}
          value={feature.distanceMm}
          disabled={!!feature.distanceParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              distanceMm: Number(e.target.value) || 0.1,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Distance param"
        paramId={feature.distanceParamId}
        onChange={(distanceParamId) =>
          onChange({ ...feature, distanceParamId })
        }
      />
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function DraftParams({
  feature,
  onChange,
}: {
  feature: DraftFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Angle (°)</span>
        <input
          type="number"
          step={0.1}
          value={feature.angleDeg}
          onChange={(e) =>
            onChange({
              ...feature,
              angleDeg: Number(e.target.value) || 0,
            })
          }
        />
      </label>
      <label className="field">
        <span>Direction</span>
        <select
          value={feature.direction}
          onChange={(e) =>
            onChange({
              ...feature,
              direction: e.target.value as DraftFeature["direction"],
            })
          }
        >
          <option value="top">Top (+Z)</option>
          <option value="front">Front (+Y)</option>
          <option value="side">Side (+X)</option>
        </select>
      </label>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function HoleParams({
  feature,
  onChange,
}: {
  feature: HoleFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Diameter (mm)</span>
        <input
          type="number"
          min={0.01}
          step={0.1}
          value={feature.diameterMm}
          disabled={!!feature.diameterParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              diameterMm: Number(e.target.value) || 0.1,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Diameter param"
        paramId={feature.diameterParamId}
        onChange={(diameterParamId) =>
          onChange({ ...feature, diameterParamId })
        }
      />
      <label className="field">
        <span>Depth (mm)</span>
        <input
          type="number"
          min={0.01}
          step={0.1}
          value={feature.depthMm}
          disabled={!!feature.depthParamId}
          onChange={(e) =>
            onChange({
              ...feature,
              depthMm: Number(e.target.value) || 0.1,
            })
          }
        />
      </label>
      <ParamBindSelect
        label="Depth param"
        paramId={feature.depthParamId}
        onChange={(depthParamId) => onChange({ ...feature, depthParamId })}
      />
      <div className="param-pair">
        <label className="field">
          <span>Center U</span>
          <input
            type="number"
            step={1}
            value={feature.centerU}
            onChange={(e) =>
              onChange({
                ...feature,
                centerU: Number(e.target.value) || 0,
              })
            }
          />
        </label>
        <label className="field">
          <span>Center V</span>
          <input
            type="number"
            step={1}
            value={feature.centerV}
            onChange={(e) =>
              onChange({
                ...feature,
                centerV: Number(e.target.value) || 0,
              })
            }
          />
        </label>
      </div>
      {feature.frame ? (
        <p className="muted m-0 text-[11px]">Custom plane</p>
      ) : (
        <label className="field">
          <span>Plane</span>
          <select
            value={feature.plane ?? "top"}
            onChange={(e) =>
              onChange({
                ...feature,
                plane: e.target.value as HoleFeature["plane"],
              })
            }
          >
            <option value="top">Top</option>
            <option value="front">Front</option>
            <option value="side">Side</option>
          </select>
        </label>
      )}
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function PatternParams({
  feature,
  onChange,
}: {
  feature: PatternFeature;
  onChange: (f: CadFeature) => void;
}) {
  if (feature.mode === "circular") {
    return (
      <>
        <label className="field">
          <span>Count</span>
          <input
            type="number"
            min={2}
            step={1}
            value={feature.count ?? feature.countX}
            onChange={(e) => {
              const count = Math.max(2, Math.round(Number(e.target.value) || 2));
              onChange({ ...feature, count, countX: count });
            }}
          />
        </label>
        <label className="field">
          <span>Angle (°)</span>
          <input
            type="number"
            step={1}
            value={feature.angleDeg ?? 360}
            onChange={(e) =>
              onChange({
                ...feature,
                angleDeg: Number(e.target.value) || 360,
              })
            }
          />
        </label>
        <label className="field">
          <span>Axis</span>
          <select
            value={feature.axis ?? "z"}
            onChange={(e) => {
              const axis = e.target.value;
              if (axis !== "x" && axis !== "y" && axis !== "z") return;
              onChange({ ...feature, axis });
            }}
          >
            <option value="x">X</option>
            <option value="y">Y</option>
            <option value="z">Z</option>
          </select>
        </label>
        <label className="field">
          <span>Suppress</span>
          <input
            type="checkbox"
            checked={!!feature.suppressed}
            onChange={(e) =>
              onChange({ ...feature, suppressed: e.target.checked })
            }
          />
        </label>
      </>
    );
  }
  return (
    <>
      <div className="param-pair">
        <label className="field">
          <span>Count X</span>
          <input
            type="number"
            min={1}
            step={1}
            value={feature.countX}
            onChange={(e) =>
              onChange({
                ...feature,
                countX: Math.max(1, Math.round(Number(e.target.value) || 1)),
              })
            }
          />
        </label>
        <label className="field">
          <span>Count Y</span>
          <input
            type="number"
            min={1}
            step={1}
            value={feature.countY}
            onChange={(e) =>
              onChange({
                ...feature,
                countY: Math.max(1, Math.round(Number(e.target.value) || 1)),
              })
            }
          />
        </label>
      </div>
      <div className="param-pair">
        <label className="field">
          <span>Space X</span>
          <input
            type="number"
            step={1}
            value={feature.spacingXMm}
            disabled={!!feature.spacingXParamId}
            title="Spacing X (mm)"
            onChange={(e) =>
              onChange({
                ...feature,
                spacingXMm: Number(e.target.value) || 0,
              })
            }
          />
        </label>
        <label className="field">
          <span>Space Y</span>
          <input
            type="number"
            step={1}
            value={feature.spacingYMm}
            disabled={!!feature.spacingYParamId}
            title="Spacing Y (mm)"
            onChange={(e) =>
              onChange({
                ...feature,
                spacingYMm: Number(e.target.value) || 0,
              })
            }
          />
        </label>
      </div>
      <div className="param-pair">
        <ParamBindSelect
          label="X param"
          paramId={feature.spacingXParamId}
          onChange={(spacingXParamId) =>
            onChange({ ...feature, spacingXParamId })
          }
        />
        <ParamBindSelect
          label="Y param"
          paramId={feature.spacingYParamId}
          onChange={(spacingYParamId) =>
            onChange({ ...feature, spacingYParamId })
          }
        />
      </div>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function RevolveParams({
  feature,
  onChange,
}: {
  feature: RevolveFeature;
  onChange: (f: CadFeature) => void;
}) {
  const doc = useCadStore((s) => s.doc);
  const pickingId = useCadStore((s) => s.pickingRevolveAxisFeatureId);
  const setPicking = useCadStore((s) => s.setPickingRevolveAxisFeatureId);
  const setMode = useCadStore((s) => s.setMode);
  const axis = resolveRevolveAxis(doc, feature);
  const picking = pickingId === feature.id;

  return (
    <>
      <label className="field">
        <span>Angle (°)</span>
        <input
          type="number"
          min={1}
          max={360}
          step={1}
          value={feature.angleDeg}
          onChange={(e) =>
            onChange({
              ...feature,
              angleDeg: Number(e.target.value) || 360,
            })
          }
        />
      </label>
      <div className="field">
        <span>Axis (center edge)</span>
        <p className="muted" style={{ margin: "4px 0 6px", fontSize: 11 }}>
          {axisLabel(axis)}
        </p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className={picking ? "active" : undefined}
          title="Click a sketch line in 2D to set the rotation axis"
          onClick={() => {
            setMode("2d");
            setPicking(picking ? null : feature.id);
          }}
        >
          {picking ? "Click a sketch line…" : "Pick axis line"}
        </Button>
      </div>
      <label className="field">
        <span>Combine</span>
        <select
          value={feature.combine ?? "none"}
          onChange={(e) =>
            onChange({
              ...feature,
              combine: e.target.value as ExtrudeFeature["combine"],
            })
          }
        >
          <option value="none">None</option>
          <option value="union">Union</option>
          <option value="difference">Difference</option>
          <option value="intersect">Intersect</option>
          <option value="xor">XOR</option>
        </select>
      </label>
      <label className="field">
        <span>Suppress</span>
        <input
          type="checkbox"
          checked={!!feature.suppressed}
          onChange={(e) =>
            onChange({ ...feature, suppressed: e.target.checked })
          }
        />
      </label>
    </>
  );
}

function BodyColorField({ featureId }: { featureId: string }) {
  const color =
    useCadStore((s) => bodyColorOf(s.doc, featureId)) ?? DEFAULT_BODY_COLOR;
  const custom = useCadStore((s) => !!bodyColorOf(s.doc, featureId));
  const setBodyColor = useCadStore((s) => s.setBodyColor);
  return (
    <label className="field">
      <span>Body color</span>
      <div className="body-color-row">
        <input
          type="color"
          className="swatch-input"
          value={color}
          title="Body color"
          onChange={(e) => setBodyColor(featureId, e.target.value)}
        />
        <button
          type="button"
          className="body-color-reset"
          disabled={!custom}
          onClick={() => setBodyColor(featureId, null)}
        >
          Reset color
        </button>
      </div>
    </label>
  );
}

function FeatureParams({
  feature,
  onChange,
}: {
  feature: CadFeature;
  onChange: (f: CadFeature) => void;
}) {
  return (
    <div className="feature-params">
      <label className="field">
        <span>Name</span>
        <input
          value={feature.name ?? ""}
          placeholder={feature.kind}
          onChange={(e) => onChange({ ...feature, name: e.target.value })}
        />
      </label>
      {isSolidFeature(feature) && <BodyColorField featureId={feature.id} />}
      {feature.kind === "sketch" && (
        <label className="field">
          <span>Suppress sketch</span>
          <input
            type="checkbox"
            checked={!!feature.suppressed}
            onChange={(e) =>
              onChange({ ...feature, suppressed: e.target.checked })
            }
          />
        </label>
      )}
      {feature.kind === "extrude" && (
        <ExtrudeParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "revolve" && (
        <RevolveParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "fillet" && (
        <FilletParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "chamfer" && (
        <ChamferParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "pattern" && (
        <PatternParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "loft" && (
        <LoftParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "sweep" && (
        <SweepParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "pipe" && (
        <PipeParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "mirror" && (
        <MirrorParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "shell" && (
        <ShellParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "thicken" && (
        <ThickenParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "draft" && (
        <DraftParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "hole" && (
        <HoleParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "faceOffset" && (
        <FaceOffsetParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "edgeMove" && (
        <EdgeMoveParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "imprint" && (
        <ImprintParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "transform" && (
        <TransformParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "surface" && (
        <SurfaceParams feature={feature} onChange={onChange} />
      )}
      {feature.kind === "boolean" && (
        <>
          <label className="field">
            <span>Op</span>
            <select
              value={feature.op}
              onChange={(e) =>
                onChange({
                  ...feature,
                  op: e.target.value as "fuse" | "cut" | "common",
                })
              }
            >
              <option value="fuse">Fuse</option>
              <option value="cut">Cut</option>
              <option value="common">Common</option>
            </select>
          </label>
          <label className="field">
            <span>Suppress</span>
            <input
              type="checkbox"
              checked={!!feature.suppressed}
              onChange={(e) =>
                onChange({ ...feature, suppressed: e.target.checked })
              }
            />
          </label>
        </>
      )}
    </div>
  );
}
