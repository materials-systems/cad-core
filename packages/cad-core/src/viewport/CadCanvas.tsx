import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { arcAnglesThrough, circleFrom3Points } from "../domain/arcs";
import { samplePolylineVertices } from "../domain/bulge";
import { aabbFromPoints, aabbIntersects, entityBounds } from "../domain/bounds";
import { solveConstraints } from "../domain/constraints";
import {
  cloneDocument,
  updateEntity,
  visibleEntities,
} from "../domain/document";
import {
  applyHandleDrag,
  entityCentroid,
  entityGeomEqual,
  handleLiveLabel,
  handleOrthoFrom,
  handlesForEntity,
  hitHandle,
  type EditHandle,
} from "../domain/entityEdit";
import {
  applyInlineMeasurement,
  formatCalloutText,
  measurementsForEntity,
  measurementsForSelection,
  type InlineMeasurement,
} from "../domain/inlineMeasurements";
import {
  MeasurementCallouts,
  nudgeCalloutScreens,
  type CalloutItem,
} from "../ui/MeasurementCallouts";
import { isSolidFeature, listFeatures } from "../domain/features";
import { layerPlaneRect, layerShowsSketchPlaneRect } from "../domain/layers";
import { GEN_TITLE_H_MM } from "../domain/sheetGenerator";
import {
  layoutSheetViews,
  mapViewPoint,
  type LayoutViewInput,
} from "../domain/sheetLayout";
import { normalizeSheetSize } from "../domain/sheetFormats";
import {
  mapPlanOverlay,
  meshIsometricProjection,
  meshPlanProjection,
  meshXyPlanProjection,
  planProjectionBounds,
} from "../viewports/meshPlanProjection";
import { rebuildFeatureSolids } from "../viewports/rebuildFeatures";
import {
  arrowHead,
  DIM_CANVAS_FONT_FAMILY,
  DIM_CANVAS_FONT_PX,
  DIM_OFFSET_MM,
  dimensionLabelAngle,
  dimensionLabelForEntity,
  dimensionLayout,
} from "../domain/dimensionDraw";
import {
  DIM_TOLERANCE_TEXT_SCALE,
  type DimLabelPieces,
} from "../domain/dimensionTolerance";
import { gdtLayout, type GdtLayout } from "../domain/gdt";
import { constraintAnchor } from "../domain/constraints";
import { drawSheetFrame } from "./sheetFrameDraw";
import { drawTitleBlock } from "./titleBlockDraw";
import { sampleEllipse, samplePill } from "../domain/ellipsePill";
import { sampleCatmullRom } from "../domain/spline";
import {
  cssHexToRgba,
  isClosedOutlineEntity,
  MATERIAL_FILL_ALPHA,
  resolveEntityMaterial,
} from "../domain/materials";
import { getPoint, nearestPointRef } from "../domain/points";
import { newId } from "../domain/ids";
import { sheetExtentMm } from "../domain/sheet";
import type {
  CadDocument,
  CadEntity,
  DistanceConstraint,
  LineStyle,
  SheetSettings,
  SnapGuide,
  SnapKind,
  Vec2,
} from "../domain/types";
import { DEFAULT_SHEET } from "../domain/types";
import { kernel } from "../kernel/adapter";
import { useCadStore } from "../store/cadStore";
import { entityFromTwoPoints } from "../tools/commitDraft";
import {
  ellipseFromCorners,
  entityHitsEllipse,
  entityHitsLasso,
  objectSelectIds,
} from "../tools/selectHit";
import { toolAwaitsSelection } from "../tools/toolRequest";
import {
  curvesFromDoc,
  extendLineEnd,
  extendPreviewPoint,
  powerTrimAt,
  powerTrimStrokeSegment,
} from "../tools/trimExtend";
import { GRID_SIZE_MM, snapKindLabel, snapPoint } from "./snap";
import {
  fitDrawingInViewport,
  fitSheetInViewport,
  screenToWorld,
  worldToScreen,
  zoomAt,
} from "./transform";

/** Keep label parallel to the dim line and upright on screen (Y-down). */
function screenDimLabelAngle(sa: Vec2, sb: Vec2): number {
  return dimensionLabelAngle(sb.x - sa.x, sb.y - sa.y);
}

const DIM_FONT = `${DIM_CANVAS_FONT_PX}px ${DIM_CANVAS_FONT_FAMILY}`;
const DIM_TOL_FONT = `${Math.round(DIM_CANVAS_FONT_PX * DIM_TOLERANCE_TEXT_SCALE)}px ${DIM_CANVAS_FONT_FAMILY}`;

/** ISO 129-1: nominal on the main baseline; stacked figures at 0.7 × height. */
function paintDimensionLabel(
  ctx: CanvasRenderingContext2D,
  pieces: DimLabelPieces,
): void {
  ctx.font = DIM_FONT;
  if (!pieces.stack) {
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(pieces.line, 0, -3);
    return;
  }
  const tolPx = Math.round(DIM_CANVAS_FONT_PX * DIM_TOLERANCE_TEXT_SCALE);
  const { prefix, upper, lower, suffix } = pieces.stack;
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  const prefixW = prefix ? ctx.measureText(prefix).width : 0;
  ctx.font = DIM_TOL_FONT;
  const stackW = Math.max(
    ctx.measureText(upper).width,
    ctx.measureText(lower).width,
  );
  ctx.font = DIM_FONT;
  const suffixW = suffix ? ctx.measureText(suffix).width : 0;
  const gap = 2;
  const total =
    prefixW + gap + stackW + (suffix.length > 0 ? gap + suffixW : 0);
  let x = -total / 2;
  const baseY = -3;
  if (prefix) ctx.fillText(prefix, x, baseY);
  x += prefixW + gap;
  ctx.font = DIM_TOL_FONT;
  ctx.fillText(upper, x, baseY - tolPx * 0.15);
  ctx.fillText(lower, x, baseY + tolPx * 0.85);
  if (suffix) {
    x += stackW + gap;
    ctx.font = DIM_FONT;
    ctx.fillText(suffix, x, baseY);
  }
}

type SelectGesture =
  | { kind: "rect"; start: Vec2; additive: boolean }
  | { kind: "lasso"; points: Vec2[]; additive: boolean }
  | { kind: "ellipse"; start: Vec2; additive: boolean };

type TrimStroke = {
  points: Vec2[];
  consumed: Set<string>;
  origin: CadDocument;
};

type ExtendDrag = {
  id: string;
  which: "start" | "end";
  other: Vec2;
  tip: Vec2;
  preview: Vec2;
  moved: boolean;
};

type HandleDrag = {
  origin: CadDocument;
  originEntity: CadEntity;
  handle: EditHandle;
  grab: Vec2;
  last: CadEntity;
  moved: boolean;
};

export function CadCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const panning = useRef<{ sx: number; sy: number; cx: number; cy: number } | null>(
    null,
  );
  const selectGesture = useRef<SelectGesture | null>(null);
  const trimStroke = useRef<TrimStroke | null>(null);
  const extendDrag = useRef<ExtendDrag | null>(null);
  const handleDrag = useRef<HandleDrag | null>(null);
  const distanceDrag = useRef<{
    id: string;
    a: Vec2;
  } | null>(null);
  const [gestureEnd, setGestureEnd] = useState<Vec2 | null>(null);
  const [trimPath, setTrimPath] = useState<Vec2[] | null>(null);
  const [extendPreview, setExtendPreview] = useState<{
    a: Vec2;
    b: Vec2;
  } | null>(null);
  const [overlayEdit, setOverlayEdit] = useState<{
    id: string;
    kind: "distance" | "angle";
    screen: Vec2;
    value: string;
  } | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  const doc = useCadStore((s) => s.doc);
  const viewport = useCadStore((s) => s.viewport);
  const showGrid = useCadStore((s) => s.showGrid);
  const gridSnap = useCadStore((s) => s.gridSnap);
  const ortho = useCadStore((s) => s.ortho);
  const objectSnap = useCadStore((s) => s.objectSnap);
  const activeTool = useCadStore((s) => s.activeTool);
  const selectedIds = useCadStore((s) => s.selectedIds);
  const draft = useCadStore((s) => s.draft);
  const snap = useCadStore((s) => s.snap);
  const activeLayerId = useCadStore((s) => s.activeLayerId);
  const activeSubTool = useCadStore((s) => s.activeSubTool);
  const setViewport = useCadStore((s) => s.setViewport);
  const viewFocusNonce = useCadStore((s) => s.viewFocusNonce);
  const planSolidOverlays = useCadStore((s) => s.planSolidOverlays);
  const planViewMeshes = useCadStore((s) => s.planViewMeshes);
  const activeFeatureId = useCadStore((s) => s.activeFeatureId);
  const applyEntityUpdate = useCadStore((s) => s.applyEntityUpdate);
  const lockedLayerIds = useMemo(
    () => new Set(doc.layers.filter((l) => l.locked).map((l) => l.id)),
    [doc.layers],
  );
  const selectedEntities = useMemo(
    () =>
      selectedIds
        .map((id) => doc.entities[id])
        .filter((e): e is CadEntity => !!e),
    [doc.entities, selectedIds],
  );
  const selectedMeasurements = useMemo(() => {
    const editable =
      selectedEntities.length === 1 &&
      !lockedLayerIds.has(selectedEntities[0]!.layerId);
    return measurementsForSelection(selectedEntities, { editable });
  }, [selectedEntities, lockedLayerIds]);
  const hoverEntity =
    hoverId && !selectedIds.includes(hoverId)
      ? doc.entities[hoverId]
      : undefined;
  const hoverMeasurements = useMemo(
    () => (hoverEntity ? measurementsForEntity(hoverEntity, false) : []),
    [hoverEntity],
  );

  const kernel3dBackend = useCadStore((s) => s.kernel3dBackend);
  const featureRebuildSig = useMemo(
    () =>
      JSON.stringify({
        entityOrder: doc.entityOrder,
        entities: doc.entities,
        features: doc.features,
        featureOrder: doc.featureOrder,
        kernel3dBackend,
      }),
    [doc, kernel3dBackend],
  );
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const calloutItems = useMemo(() => {
    const { w, h } = canvasSize;
    if (w < 1 || h < 1) return [];
    const toItem = (
      m: InlineMeasurement,
      appearance: "hover" | "selected",
    ): CalloutItem => {
      const at = worldToScreen(m.at, viewport, w, h);
      const origin =
        m.from && m.to
          ? worldToScreen(
              { x: (m.from.x + m.to.x) / 2, y: (m.from.y + m.to.y) / 2 },
              viewport,
              w,
              h,
            )
          : at;
      const dx = at.x - origin.x;
      const dy = at.y - origin.y;
      const len = Math.hypot(dx, dy);
      const extra = 28;
      const screen =
        len > 0.5
          ? { x: at.x + (dx / len) * extra, y: at.y + (dy / len) * extra }
          : { x: at.x, y: at.y - extra };
      return {
        id: m.id,
        text: formatCalloutText(m.value, m.kind, doc.unit, m.label),
        kind: m.kind,
        value: m.value,
        editable: appearance === "selected" && m.editable,
        appearance,
        screen,
      };
    };
    return nudgeCalloutScreens([
      ...hoverMeasurements.map((m) => toItem(m, "hover")),
      ...selectedMeasurements.map((m) => toItem(m, "selected")),
    ]);
  }, [
    canvasSize,
    viewport,
    doc.unit,
    hoverMeasurements,
    selectedMeasurements,
  ]);
  const fittedSheetSig = useRef<string>("");
  const zoomGesture = useRef<{ start: Vec2; shift: boolean } | null>(null);
  /** Deferred close when clicking near first vertex (cancelled by double-click). */
  const polylineCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const clearPolylineCloseTimer = () => {
    if (polylineCloseTimer.current) {
      clearTimeout(polylineCloseTimer.current);
      polylineCloseTimer.current = null;
    }
  };

  const commitOpenPolyline = (points: Vec2[], layerId: string) => {
    clearPolylineCloseTimer();
    let pts = points.map((p) => ({ ...p }));
    if (pts.length >= 3) {
      const a = pts[pts.length - 1]!;
      const b = pts[pts.length - 2]!;
      const tol = 2 / useCadStore.getState().viewport.scale;
      if (Math.hypot(a.x - b.x, a.y - b.y) <= tol) {
        pts = pts.slice(0, -1);
      }
    }
    if (pts.length < 2) return;
    useCadStore.getState().addCommittedEntity({
      id: newId("ent"),
      type: "polyline",
      layerId,
      vertices: pts,
      closed: false,
    });
    useCadStore.getState().setDraft(null);
  };

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = "#e3e5e2";
    ctx.fillRect(0, 0, w, h);

    const sheet = doc.sheet ?? DEFAULT_SHEET();
    if (sheet.mode === "document") {
      drawDocumentSheet(ctx, sheet, viewport, w, h);
    }

    if (showGrid) drawGrid(ctx, viewport, w, h);

    // Active layer sketch-plane square (SolidWorks-style footprint).
    {
      const layer = doc.layers.find((l) => l.id === activeLayerId);
      if (layerShowsSketchPlaneRect(layer)) {
        const { cx, cy, half } = layerPlaneRect(doc);
        const corners = [
          { x: cx - half, y: cy - half },
          { x: cx + half, y: cy - half },
          { x: cx + half, y: cy + half },
          { x: cx - half, y: cy + half },
        ].map((p) => worldToScreen(p, viewport, w, h));
        ctx.beginPath();
        ctx.moveTo(corners[0]!.x, corners[0]!.y);
        for (let i = 1; i < corners.length; i++) {
          ctx.lineTo(corners[i]!.x, corners[i]!.y);
        }
        ctx.closePath();
        ctx.fillStyle = "rgba(11, 95, 255, 0.06)";
        ctx.fill();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = "rgba(11, 95, 255, 0.55)";
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Multiview sheet: Front / Top / Side / isometric with auto ISO scale.
    const sheetNow = doc.sheet ?? DEFAULT_SHEET();
    if (
      sheetNow.mode === "document" &&
      sheetNow.multiview &&
      planViewMeshes.length > 0
    ) {
      const unionB = (
        plane: "front" | "top" | "side" | "iso",
      ): LayoutViewInput | null => {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const s of planViewMeshes) {
          const proj =
            plane === "iso"
              ? meshIsometricProjection(s.mesh)
              : meshPlanProjection(
                  s.mesh,
                  plane === "side" ? "side" : plane,
                );
          const b = planProjectionBounds(proj);
          if (!b) continue;
          minX = Math.min(minX, b.minU);
          minY = Math.min(minY, b.minV);
          maxX = Math.max(maxX, b.maxU);
          maxY = Math.max(maxY, b.maxV);
        }
        if (!Number.isFinite(minX)) return null;
        const kind =
          plane === "side" ? "right" : plane === "iso" ? "isometric" : plane;
        return { kind, bounds: { minX, minY, maxX, maxY } };
      };
      const views = [
        unionB("front"),
        unionB("top"),
        unionB("side"),
        unionB("iso"),
      ].filter((v): v is LayoutViewInput => v != null);
      const laid = layoutSheetViews({
        format: normalizeSheetSize(sheetNow.size),
        orientation: sheetNow.orientation ?? "portrait",
        projection: sheetNow.projection === "first" ? "first" : "third",
        views,
        scale: "auto",
        titleBlockHeightMm: GEN_TITLE_H_MM,
      });
      const labelOf = (kind: string) =>
        kind === "front"
          ? "Front"
          : kind === "top"
            ? "Top"
            : kind === "right"
              ? "Right"
              : kind === "left"
                ? "Left"
                : "Iso";
      for (const view of laid.views) {
        const box = view.occupiedRect;
        const tl = worldToScreen(
          { x: box.x, y: box.y + box.h },
          viewport,
          w,
          h,
        );
        const br = worldToScreen(
          { x: box.x + box.w, y: box.y },
          viewport,
          w,
          h,
        );
        ctx.strokeStyle = "rgba(80,80,80,0.45)";
        ctx.lineWidth = 1;
        ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
        const labelPt = worldToScreen(
          { x: box.x, y: box.y + box.h + 4 },
          viewport,
          w,
          h,
        );
        ctx.fillStyle = "rgba(40,40,40,0.75)";
        ctx.font = "11px system-ui, sans-serif";
        ctx.fillText(labelOf(view.kind), labelPt.x, labelPt.y);

        const map = (u: number, v: number) => mapViewPoint(view, u, v);
        for (const s of planViewMeshes) {
          const proj =
            view.kind === "isometric"
              ? meshIsometricProjection(s.mesh)
              : meshPlanProjection(
                  s.mesh,
                  view.kind === "front"
                    ? "front"
                    : view.kind === "top"
                      ? "top"
                      : "side",
                );
          const placed = mapPlanOverlay(proj, map);
          drawPlanSolidOverlay(
            ctx,
            {
              featureId: s.featureId,
              label: s.label,
              edges: placed.edges,
              fillTris: placed.fillTris,
            },
            viewport,
            w,
            h,
            s.featureId === activeFeatureId,
          );
        }
      }
    } else {
      // 3D solids as orthographic XY projections (under sketch geometry).
      for (const overlay of planSolidOverlays) {
        const active = overlay.featureId === activeFeatureId;
        drawPlanSolidOverlay(ctx, overlay, viewport, w, h, active);
      }
    }

    const layerColor = (layerId: string) =>
      doc.layers.find((l) => l.id === layerId)?.color ?? "#1a1a1a";

    for (const e of visibleEntities(doc)) {
      const selected = selectedIds.includes(e.id);
      const highlighted = hoverId === e.id && !selected;
      strokeEntity(
        ctx,
        e,
        viewport,
        w,
        h,
        e.stroke ?? layerColor(e.layerId),
        selected,
        highlighted,
      );
    }

    for (const m of hoverMeasurements) {
      drawMeasurementWitness(ctx, m, viewport, w, h, false);
    }
    for (const m of selectedMeasurements) {
      drawMeasurementWitness(ctx, m, viewport, w, h, true);
    }

    // Constraint glyphs + numeric handles
    for (const c of doc.constraints ?? []) {
      const mid = constraintAnchor(doc, c);
      if (!mid) continue;
      const s = worldToScreen(mid, viewport, w, h);
      ctx.fillStyle = "#c45c26";
      ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      const glyph =
        c.type === "coincident"
          ? "≡"
          : c.type === "distance"
            ? `⟷${c.distanceMm.toFixed(1)}`
            : c.type === "horizontal"
              ? "H"
              : c.type === "vertical"
                ? "V"
                : c.type === "parallel"
                  ? "∥"
                  : c.type === "equal"
                    ? "="
                    : c.type === "angle"
                      ? `∠${c.angleDeg.toFixed(0)}°`
                      : "⊙";
      if (!(overlayEdit && overlayEdit.id === c.id)) {
        ctx.fillText(glyph, s.x + 6, s.y - 4);
      }
      if (c.type === "distance" || c.type === "angle") {
        ctx.strokeStyle = "#c45c26";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (activeTool === "select" && selectedIds.length > 0) {
      const locked = new Set(
        doc.layers.filter((l) => l.locked).map((l) => l.id),
      );
      for (const id of selectedIds) {
        const ent = doc.entities[id];
        if (!ent || locked.has(ent.layerId)) continue;
        for (const handle of handlesForEntity(ent)) {
          drawEditHandle(ctx, handle, viewport, w, h);
        }
      }
      const drag = handleDrag.current;
      if (drag) {
        const liveAt =
          handlesForEntity(drag.last).find((x) => x.id === drag.handle.id)?.at ??
          entityCentroid(drag.last);
        const at = worldToScreen(liveAt, viewport, w, h);
        ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillStyle = "#0b5fff";
        const liveLabel = handleLiveLabel(drag.last, drag.handle, doc.unit);
        const labelW = ctx.measureText(liveLabel).width;
        const labelX = at.x + 10 + labelW > w - 8 ? at.x - 12 - labelW : at.x + 10;
        ctx.fillText(liveLabel, labelX, at.y - 10);
      }
    }

    if (draft && draft.points.length > 0) {
      const cursor = useCadStore.getState().cursorWorld;
      const pts = cursor ? [...draft.points, cursor] : draft.points;
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = "#0b5fff";
      ctx.lineWidth = 1.5;
      if (draft.kind === "line" && pts.length >= 2) {
        line(ctx, pts[0]!, pts[1]!, viewport, w, h);
      } else if (draft.kind === "rect" && pts.length >= 2) {
        const a = pts[0]!;
        const b = pts[1]!;
        rectPath(ctx, a, b.x - a.x, b.y - a.y, viewport, w, h);
      } else if (draft.kind === "circle" && pts.length >= 2) {
        const c = pts[0]!;
        const b = pts[1]!;
        const sub = activeSubTool ?? "circle-center";
        if (sub === "circle-ellipse") {
          const ring = sampleEllipse(
            c,
            Math.abs(b.x - c.x),
            Math.abs(b.y - c.y),
            48,
          );
          strokePolylineScreen(ctx, [...ring, ring[0]!], viewport, w, h);
        } else if (sub === "circle-pill") {
          const ring = samplePill(
            { x: Math.min(c.x, b.x), y: Math.min(c.y, b.y) },
            Math.abs(b.x - c.x),
            Math.abs(b.y - c.y),
            16,
          );
          strokePolylineScreen(ctx, [...ring, ring[0]!], viewport, w, h);
        } else {
          const r = Math.hypot(b.x - c.x, b.y - c.y);
          circlePath(ctx, c, r, viewport, w, h);
        }
      } else if (draft.kind === "dimension" && pts.length >= 2) {
        const layout = dimensionLayout(pts[0]!, pts[1]!, DIM_OFFSET_MM);
        line(ctx, layout.extA0, layout.extA1, viewport, w, h);
        line(ctx, layout.extB0, layout.extB1, viewport, w, h);
        line(ctx, layout.dimA, layout.dimB, viewport, w, h);
        fillArrow(ctx, layout.dimA, -layout.ux, -layout.uy, viewport, w, h);
        fillArrow(ctx, layout.dimB, layout.ux, layout.uy, viewport, w, h);
        const mid = worldToScreen(layout.mid, viewport, w, h);
        const sa = worldToScreen(layout.dimA, viewport, w, h);
        const sb = worldToScreen(layout.dimB, viewport, w, h);
        ctx.save();
        ctx.setLineDash([]);
        ctx.translate(mid.x, mid.y);
        ctx.rotate(screenDimLabelAngle(sa, sb));
        ctx.fillStyle = "#0b5fff";
        paintDimensionLabel(ctx, {
          line: layout.label,
        });
        ctx.restore();
      } else if (
        (draft.kind === "move" ||
          draft.kind === "copy" ||
          draft.kind === "rotate" ||
          draft.kind === "mirror" ||
          draft.kind === "array") &&
        pts.length >= 2
      ) {
        line(ctx, pts[0]!, pts[1]!, viewport, w, h);
      } else if (draft.kind === "spline" && pts.length >= 2) {
        const samples = sampleCatmullRom(pts, 16, false);
        strokePolylineScreen(ctx, samples, viewport, w, h);
        ctx.setLineDash([]);
        for (const pt of draft.points) {
          const s = worldToScreen(pt, viewport, w, h);
          ctx.beginPath();
          ctx.arc(s.x, s.y, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = "#0b5fff";
          ctx.fill();
        }
        if (cursor && draft.points.length >= 1) {
          const a = draft.points[draft.points.length - 1]!;
          const len = Math.hypot(cursor.x - a.x, cursor.y - a.y);
          const mid = worldToScreen(
            { x: (a.x + cursor.x) / 2, y: (a.y + cursor.y) / 2 },
            viewport,
            w,
            h,
          );
          ctx.fillStyle = "#0b5fff";
          ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillText(`${len.toFixed(2)} mm`, mid.x + 6, mid.y - 6);
        }
      } else if (draft.kind === "polyline" && pts.length >= 2) {
        const first = worldToScreen(pts[0]!, viewport, w, h);
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < pts.length; i++) {
          const p = worldToScreen(pts[i]!, viewport, w, h);
          ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
        // Vertex markers
        ctx.setLineDash([]);
        for (const pt of draft.points) {
          const s = worldToScreen(pt, viewport, w, h);
          ctx.beginPath();
          ctx.arc(s.x, s.y, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = "#0b5fff";
          ctx.fill();
        }
        // Live segment length
        if (cursor && draft.points.length >= 1) {
          const a = draft.points[draft.points.length - 1]!;
          const len = Math.hypot(cursor.x - a.x, cursor.y - a.y);
          const mid = worldToScreen(
            { x: (a.x + cursor.x) / 2, y: (a.y + cursor.y) / 2 },
            viewport,
            w,
            h,
          );
          ctx.fillStyle = "#0b5fff";
          ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillText(`${len.toFixed(2)} mm`, mid.x + 6, mid.y - 6);
        }
        if (cursor && draft.points.length >= 2) {
          const closeTol = 8 / viewport.scale;
          const nearClose =
            Math.hypot(
              cursor.x - draft.points[0]!.x,
              cursor.y - draft.points[0]!.y,
            ) <= closeTol;
          ctx.strokeStyle = nearClose ? "#2f9e44" : "#0b5fff";
          ctx.lineWidth = nearClose ? 2.5 : 1.5;
          ctx.beginPath();
          ctx.arc(first.x, first.y, nearClose ? 9 : 7, 0, Math.PI * 2);
          ctx.stroke();
          if (nearClose) {
            ctx.fillStyle = "#2f9e44";
            ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
            ctx.fillText("Close", first.x + 12, first.y - 8);
          }
        }
      } else if (draft.kind === "text" && pts.length >= 1) {
        const p = worldToScreen(pts[0]!, viewport, w, h);
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(p.x - 10, p.y);
        ctx.lineTo(p.x + 10, p.y);
        ctx.moveTo(p.x, p.y - 10);
        ctx.lineTo(p.x, p.y + 10);
        ctx.stroke();
      } else if (draft.kind === "arc" && pts.length >= 1) {
        // Point markers
        ctx.setLineDash([]);
        for (const pt of draft.points) {
          const s = worldToScreen(pt, viewport, w, h);
          ctx.beginPath();
          ctx.arc(s.x, s.y, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = "#0b5fff";
          ctx.fill();
        }
        if (pts.length === 2) {
          // Chord + dashed radius hint from midpoint of chord
          ctx.setLineDash([6, 4]);
          line(ctx, pts[0]!, pts[1]!, viewport, w, h);
          const chord = Math.hypot(
            pts[1]!.x - pts[0]!.x,
            pts[1]!.y - pts[0]!.y,
          );
          const mid = worldToScreen(
            {
              x: (pts[0]!.x + pts[1]!.x) / 2,
              y: (pts[0]!.y + pts[1]!.y) / 2,
            },
            viewport,
            w,
            h,
          );
          ctx.fillStyle = "#0b5fff";
          ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillText(`chord ${chord.toFixed(2)} mm`, mid.x + 6, mid.y - 6);
        } else if (pts.length >= 3) {
          const circ = circleFrom3Points(pts[0]!, pts[1]!, pts[2]!);
          if (circ) {
            const { startAngle, endAngle, ccw } = arcAnglesThrough(
              circ.center,
              pts[0]!,
              pts[2]!,
              pts[1]!,
            );
            ctx.setLineDash([6, 4]);
            arcPath(
              ctx,
              circ.center,
              circ.radius,
              startAngle,
              endAngle,
              ccw,
              viewport,
              w,
              h,
            );
            // Center cross + radius / included angle readout
            const c = worldToScreen(circ.center, viewport, w, h);
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(c.x - 5, c.y);
            ctx.lineTo(c.x + 5, c.y);
            ctx.moveTo(c.x, c.y - 5);
            ctx.lineTo(c.x, c.y + 5);
            ctx.stroke();
            let sweep = endAngle - startAngle;
            if (ccw && sweep < 0) sweep += Math.PI * 2;
            if (!ccw && sweep > 0) sweep -= Math.PI * 2;
            const deg = (Math.abs(sweep) * 180) / Math.PI;
            ctx.fillStyle = "#0b5fff";
            ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
            ctx.fillText(
              `R ${circ.radius.toFixed(2)} · ${deg.toFixed(1)}°`,
              c.x + 8,
              c.y - 8,
            );
          }
        }
      }
      ctx.restore();
    }

    if (trimPath && trimPath.length >= 1) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "#c62828";
      ctx.lineWidth = 1.5;
      const first = worldToScreen(trimPath[0]!, viewport, w, h);
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < trimPath.length; i++) {
        const p = worldToScreen(trimPath[i]!, viewport, w, h);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (extendPreview) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = "#0b5fff";
      ctx.lineWidth = 1.5;
      line(ctx, extendPreview.a, extendPreview.b, viewport, w, h);
      const tip = worldToScreen(extendPreview.b, viewport, w, h);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#0b5fff";
      ctx.fill();
      ctx.restore();
    }

    if (selectGesture.current && gestureEnd) {
      ctx.fillStyle = "rgba(11, 95, 255, 0.12)";
      ctx.strokeStyle = "#0b5fff";
      ctx.lineWidth = 1;
      const g = selectGesture.current;
      if (g.kind === "rect" || g.kind === "ellipse") {
        const a = worldToScreen(g.start, viewport, w, h);
        const b = worldToScreen(gestureEnd, viewport, w, h);
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        const rw = Math.abs(b.x - a.x);
        const rh = Math.abs(b.y - a.y);
        if (g.kind === "rect") {
          ctx.fillRect(x, y, rw, rh);
          ctx.strokeRect(x, y, rw, rh);
        } else {
          ctx.beginPath();
          ctx.ellipse(
            x + rw / 2,
            y + rh / 2,
            rw / 2,
            rh / 2,
            0,
            0,
            Math.PI * 2,
          );
          ctx.fill();
          ctx.stroke();
        }
      } else if (g.kind === "lasso" && g.points.length >= 1) {
        const pts = [...g.points, gestureEnd];
        const first = worldToScreen(pts[0]!, viewport, w, h);
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < pts.length; i++) {
          const p = worldToScreen(pts[i]!, viewport, w, h);
          ctx.lineTo(p.x, p.y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    if (zoomGesture.current && gestureEnd) {
      const a = worldToScreen(zoomGesture.current.start, viewport, w, h);
      const b = worldToScreen(gestureEnd, viewport, w, h);
      ctx.fillStyle = "rgba(11, 95, 255, 0.08)";
      ctx.strokeStyle = "#0b5fff";
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.fillRect(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.abs(b.x - a.x),
        Math.abs(b.y - a.y),
      );
      ctx.strokeRect(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.abs(b.x - a.x),
        Math.abs(b.y - a.y),
      );
      ctx.setLineDash([]);
    }

    if (snap) {
      const s = worldToScreen(snap.point, viewport, w, h);
      if (snap.guides && snap.guides.length > 0) {
        drawSnapGuides(ctx, snap.guides, viewport, w, h);
      }
      drawSnapGlyph(ctx, s, snap.kind);
      if (snap.kind !== "grid") {
        ctx.save();
        ctx.fillStyle = "#c45c26";
        ctx.font = "9px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textBaseline = "bottom";
        ctx.fillText(snapKindLabel(snap.kind), s.x + 8, s.y - 7);
        ctx.restore();
      }
    }
  }, [
    doc,
    viewport,
    showGrid,
    selectedIds,
    hoverId,
    hoverMeasurements,
    selectedMeasurements,
    activeTool,
    draft,
    snap,
    gestureEnd,
    overlayEdit,
    trimPath,
    extendPreview,
    activeSubTool,
    planSolidOverlays,
    planViewMeshes,
    activeFeatureId,
    activeLayerId,
  ]);

  // Rebuild solids while in 2D so Extrude/Revolve show as plan projections.
  useEffect(() => {
    let cancelled = false;
    const hasSolids = listFeatures(doc).some(
      (f) => isSolidFeature(f) && !f.suppressed,
    );
    if (!hasSolids) {
      useCadStore.getState().setPlanSolidOverlays([]);
      useCadStore.getState().setPlanViewMeshes([]);
      useCadStore.getState().setBodyMassById({});
      return;
    }
    const run = async () => {
      useCadStore.getState().markFeaturesPending();
      const { solids, brepCache, edgeCounts, statuses, massProps, bodyMassById } =
        await rebuildFeatureSolids(doc);
      if (cancelled) return;
      useCadStore.getState().setBrepCache(brepCache);
      useCadStore.getState().setEdgeCounts(edgeCounts);
      useCadStore.getState().setFeatureStatuses(statuses);
      useCadStore.getState().setMassProps(massProps);
      useCadStore.getState().setBodyMassById(bodyMassById);
      useCadStore.getState().setPlanViewMeshes(
        solids.map((s) => ({
          featureId: s.featureId,
          label: s.label,
          mesh: s.mesh,
        })),
      );
      useCadStore.getState().setPlanSolidOverlays(
        solids.map((s) => {
          const proj = meshXyPlanProjection(s.mesh);
          return {
            featureId: s.featureId,
            label: s.label,
            edges: proj.edges,
            fillTris: proj.fillTris,
          };
        }),
      );
    };
    void run();
    return () => {
      cancelled = true;
    };
    // featureRebuildSig captures geometry/features; doc itself churns with brepCache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [featureRebuildSig]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const resize = () => {
      const rect = parent.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { w: rect.width, h: rect.height };
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      setCanvasSize((prev) =>
        Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5
          ? prev
          : { w: rect.width, h: rect.height },
      );
      draw();
    };

    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    resize();
    return () => ro.disconnect();
  }, [draw]);

  // Default framing: sheet in document mode, or all drawing elements when present.
  useEffect(() => {
    const sheet = doc.sheet ?? DEFAULT_SHEET();
    const { w, h } = canvasSize;
    if (w < 8 || h < 8) return;
    const sig = `${sheet.mode}:${sheet.size}:${sheet.orientation ?? "portrait"}:${doc.entityOrder.length}`;
    if (fittedSheetSig.current === sig) return;
    fittedSheetSig.current = sig;
    if (doc.entityOrder.length > 0) {
      setViewport(fitDrawingInViewport(doc, w, h));
      return;
    }
    if (sheet.mode === "document") {
      setViewport(fitSheetInViewport(sheet, w, h));
    }
  }, [
    canvasSize,
    doc,
    doc.sheet?.mode,
    doc.sheet?.size,
    doc.sheet?.orientation,
    doc.entityOrder.length,
    setViewport,
  ]);

  // Focus tool / Focus button: fit all drawing elements.
  // Only react to the nonce — canvasSize/doc in the deps re-ran this after
  // setViewport, which retriggered ResizeObserver and blew the update depth.
  useEffect(() => {
    if (viewFocusNonce === 0) return;
    const { w, h } = sizeRef.current;
    if (w < 8 || h < 8) return;
    setViewport(fitDrawingInViewport(useCadStore.getState().doc, w, h));
  }, [viewFocusNonce, setViewport]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
      const state = useCadStore.getState();
      if (e.key === "Escape") {
        if (handleDrag.current) {
          e.preventDefault();
          state.setDocLive(handleDrag.current.origin);
          handleDrag.current = null;
          state.setStatusMessage(null);
          return;
        }
        if (trimStroke.current) {
          e.preventDefault();
          state.setDocLive(trimStroke.current.origin);
          trimStroke.current = null;
          setTrimPath(null);
          return;
        }
        if (extendDrag.current) {
          e.preventDefault();
          extendDrag.current = null;
          setExtendPreview(null);
          return;
        }
        if (state.draft) {
          e.preventDefault();
          state.setDraft(null);
          return;
        }
      }
      if (e.key !== "Enter") return;
      const d = state.draft;
      if (!d || d.points.length < 2) return;
      if (d.kind !== "polyline" && d.kind !== "spline") return;
      e.preventDefault();
      const layer = state.doc.layers.find((l) => l.id === state.activeLayerId);
      if (!layer || layer.locked) return;
      if (d.kind === "polyline") {
        commitOpenPolyline(d.points, state.activeLayerId);
        return;
      } else {
        state.addCommittedEntity({
          id: newId("ent"),
          type: "spline",
          layerId: state.activeLayerId,
          controlPoints: d.points.map((p) => ({ ...p })),
          closed: false,
        });
      }
      state.setDraft(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearPolylineCloseTimer();
    };
  }, [activeLayerId]);

  const resolveWorld = (clientX: number, clientY: number): Vec2 => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const screen = { x: clientX - rect.left, y: clientY - rect.top };
    const { w, h } = sizeRef.current;
    const raw = screenToWorld(screen, viewport, w, h);
    const state = useCadStore.getState();
    const from = state.draft?.points[0];
    return snapPoint(raw, state.doc, state.viewport.scale, {
      grid: state.gridSnap,
      objectSnap: state.objectSnap,
      ortho: state.ortho,
      from,
    }).point;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const hoverBusy =
      !!panning.current ||
      !!handleDrag.current ||
      !!selectGesture.current ||
      !!trimStroke.current ||
      !!extendDrag.current ||
      !!distanceDrag.current ||
      !!zoomGesture.current ||
      !!draft;
    if (hoverBusy && hoverId) setHoverId(null);

    if (panning.current) {
      const dx = e.clientX - panning.current.sx;
      const dy = e.clientY - panning.current.sy;
      const scale = useCadStore.getState().viewport.scale;
      useCadStore.getState().setViewport({
        scale,
        center: {
          x: panning.current.cx - dx / scale,
          y: panning.current.cy + dy / scale,
        },
      });
      return;
    }

    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const { w, h } = sizeRef.current;
    const raw = screenToWorld(screen, useCadStore.getState().viewport, w, h);

    if (zoomGesture.current) {
      setGestureEnd(raw);
      return;
    }

    if (distanceDrag.current) {
      const state = useCadStore.getState();
      const c = state.doc.constraints?.find(
        (x) => x.id === distanceDrag.current!.id,
      ) as DistanceConstraint | undefined;
      if (c && c.type === "distance") {
        const dist = Math.hypot(
          raw.x - distanceDrag.current.a.x,
          raw.y - distanceDrag.current.a.y,
        );
        state.updateConstraint({
          ...c,
          distanceMm: Math.max(0.01, dist),
        });
      }
      return;
    }

    if (selectGesture.current) {
      const g = selectGesture.current;
      if (g.kind === "lasso") {
        const last = g.points[g.points.length - 1];
        const minStep = 2 / useCadStore.getState().viewport.scale;
        if (
          !last ||
          Math.hypot(raw.x - last.x, raw.y - last.y) >= minStep
        ) {
          g.points.push(raw);
        }
      }
      setGestureEnd(raw);
      return;
    }

    if (trimStroke.current) {
      const stroke = trimStroke.current;
      const last = stroke.points[stroke.points.length - 1];
      const scale = useCadStore.getState().viewport.scale;
      const minStep = 1.5 / scale;
      if (
        last &&
        Math.hypot(raw.x - last.x, raw.y - last.y) >= minStep
      ) {
        const tol = 8 / scale;
        const state = useCadStore.getState();
        const next = powerTrimStrokeSegment(
          state.doc,
          last,
          raw,
          tol,
          stroke.consumed,
        );
        if (next !== state.doc) state.setDocLive(next);
        stroke.points.push(raw);
        setTrimPath([...stroke.points]);
      }
      useCadStore.getState().setCursor(raw, null);
      return;
    }

    if (handleDrag.current) {
      const drag = handleDrag.current;
      const state = useCadStore.getState();
      const orthoFrom =
        handleOrthoFrom(drag.originEntity, drag.handle) ??
        (drag.handle.kind === "body" ? drag.grab : undefined);
      const snapped = snapPoint(raw, state.doc, state.viewport.scale, {
        grid: gridSnap,
        objectSnap,
        ortho: ortho || e.shiftKey,
        from: orthoFrom,
        ignoreIds: [drag.handle.entityId],
      });
      const next = applyHandleDrag(
        drag.originEntity,
        drag.handle,
        snapped.point,
        drag.grab,
      );
      if (next) {
        drag.last = next;
        drag.moved = true;
        state.setDocLive(updateEntity(drag.origin, next));
        state.setStatusMessage(
          handleLiveLabel(next, drag.handle, state.doc.unit),
        );
      }
      state.setCursor(snapped.point, snapped);
      return;
    }

    if (extendDrag.current) {
      const drag = extendDrag.current;
      const state = useCadStore.getState();
      const line = state.doc.entities[drag.id];
      if (!line || line.type !== "line") {
        extendDrag.current = null;
        setExtendPreview(null);
        return;
      }
      drag.moved = true;
      const free = extendPreviewPoint(drag.other, drag.tip, raw);
      const cutters = curvesFromDoc(state.doc, drag.id);
      const snapped = extendLineEnd(line, drag.which, cutters, raw);
      const preview = snapped
        ? drag.which === "start"
          ? snapped.start
          : snapped.end
        : free;
      // Prefer boundary if within snap distance of free tip
      const useBoundary =
        snapped &&
        Math.hypot(preview.x - free.x, preview.y - free.y) <
          12 / state.viewport.scale;
      const tip = useBoundary ? preview : free;
      drag.preview = tip;
      setExtendPreview({ a: drag.other, b: tip });
      state.setCursor(tip, null);
      return;
    }

    const state = useCadStore.getState();
    const snapped = snapPoint(raw, state.doc, state.viewport.scale, {
      grid: gridSnap,
      objectSnap,
      ortho: ortho || e.shiftKey,
      from: state.draft?.points[0],
    });
    state.setCursor(snapped.point, snapped);

    const canvasEl = canvasRef.current;
    if (canvasEl) {
      let cursor = "crosshair";
      if (activeTool === "select" && state.selectedIds.length > 0) {
        const tol = 8 / state.viewport.scale;
        const locked = new Set(
          state.doc.layers.filter((l) => l.locked).map((l) => l.id),
        );
        const handles: EditHandle[] = [];
        for (const id of state.selectedIds) {
          const ent = state.doc.entities[id];
          if (!ent || locked.has(ent.layerId)) continue;
          handles.push(...handlesForEntity(ent));
        }
        const hit = hitHandle(handles, raw, tol);
        if (hit) cursor = hit.cursor;
      }
      canvasEl.style.cursor = cursor;
    }

    if (!hoverBusy) {
      const hoverTol = 8 / state.viewport.scale;
      let nextHover: string | null = null;
      for (const ent of [...visibleEntities(state.doc)].reverse()) {
        if (kernel.hitTest(raw, ent, hoverTol)) {
          nextHover = ent.id;
          break;
        }
      }
      if (nextHover !== hoverId) setHoverId(nextHover);
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1 || activeTool === "pan" || e.button === 2) {
      const vp = useCadStore.getState().viewport;
      panning.current = {
        sx: e.clientX,
        sy: e.clientY,
        cx: vp.center.x,
        cy: vp.center.y,
      };
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;

    const world = resolveWorld(e.clientX, e.clientY);
    const state = useCadStore.getState();

    if (activeTool === "zoom") {
      zoomGesture.current = { start: world, shift: e.shiftKey };
      setGestureEnd(world);
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    // Revolve axis: click a sketch line as the center edge / rotation axis.
    const needsRevolveAxis =
      !!state.pickingRevolveAxisFeatureId ||
      (activeTool === "revolve" &&
        state.selectedIds.length > 0 &&
        !state.pendingRevolveAxis);
    if (needsRevolveAxis) {
      const tol = 8 / state.viewport.scale;
      let hitLine: string | null = null;
      for (const ent of [...visibleEntities(state.doc)].reverse()) {
        if (ent.type !== "line") continue;
        if (kernel.hitTest(world, ent, tol)) {
          hitLine = ent.id;
          break;
        }
      }
      if (hitLine) {
        state.assignRevolveAxisFromLine(hitLine);
        return;
      }
      // Fall through to normal select when picking profiles for revolve
      // and no line was hit (unless explicitly picking axis for a feature).
      if (state.pickingRevolveAxisFeatureId) {
        state.setStatusMessage("Click a sketch line for the revolve axis");
        return;
      }
    }

    // Select-first tools (move/copy/rotate/mirror/offset) keep their tool
    // active but behave as Select until there is a selection.
    const selectPassthrough =
      activeTool === "select" ||
      (toolAwaitsSelection(activeTool) && state.selectedIds.length === 0);

    if (selectPassthrough) {
      const handleTol = 8 / state.viewport.scale;

      if (activeTool === "select" && state.selectedIds.length > 0) {
        const locked = new Set(
          state.doc.layers.filter((l) => l.locked).map((l) => l.id),
        );
        const geomHandles: EditHandle[] = [];
        for (const id of state.selectedIds) {
          const ent = state.doc.entities[id];
          if (!ent || locked.has(ent.layerId)) continue;
          geomHandles.push(...handlesForEntity(ent));
        }
        const geomHit = hitHandle(geomHandles, world, handleTol);
        if (geomHit) {
          const ent = state.doc.entities[geomHit.entityId];
          if (ent) {
            const snapped = snapPoint(world, state.doc, state.viewport.scale, {
              grid: gridSnap,
              objectSnap,
              ortho: ortho || e.shiftKey,
              from: handleOrthoFrom(ent, geomHit),
              ignoreIds: [ent.id],
            });
            handleDrag.current = {
              origin: cloneDocument(state.doc),
              originEntity: structuredClone(ent),
              handle: geomHit,
              grab: snapped.point,
              last: ent,
              moved: false,
            };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            return;
          }
        }
      }

      for (const c of state.doc.constraints ?? []) {
        if (c.type !== "distance") continue;
        const mid = constraintAnchor(state.doc, c);
        const a = getPoint(state.doc, c.a);
        if (!mid || !a) continue;
        if (Math.hypot(world.x - mid.x, world.y - mid.y) <= handleTol) {
          if (e.detail >= 2) {
            const screen = worldToScreen(
              mid,
              state.viewport,
              sizeRef.current.w,
              sizeRef.current.h,
            );
            setOverlayEdit({
              id: c.id,
              kind: "distance",
              screen,
              value: String(c.distanceMm),
            });
            return;
          }
          distanceDrag.current = { id: c.id, a };
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          return;
        }
      }
      for (const c of state.doc.constraints ?? []) {
        if (c.type !== "angle") continue;
        const mid = constraintAnchor(state.doc, c);
        if (!mid) continue;
        if (Math.hypot(world.x - mid.x, world.y - mid.y) <= handleTol) {
          if (e.detail >= 2) {
            const screen = worldToScreen(
              mid,
              state.viewport,
              sizeRef.current.w,
              sizeRef.current.h,
            );
            setOverlayEdit({
              id: c.id,
              kind: "angle",
              screen,
              value: String(c.angleDeg),
            });
          }
          return;
        }
      }
      const tol = 6 / state.viewport.scale;
      let hit: string | null = null;
      for (const ent of [...visibleEntities(state.doc)].reverse()) {
        if (kernel.hitTest(world, ent, tol)) {
          hit = ent.id;
          break;
        }
      }
      const additive = e.shiftKey || e.metaKey;
      const sub = activeSubTool ?? "select-pointer";

      if (hit) {
        const already =
          activeTool === "select" &&
          !additive &&
          state.selectedIds.includes(hit);
        if (already) {
          const ent = state.doc.entities[hit];
          const layer = state.doc.layers.find((l) => l.id === ent?.layerId);
          if (ent && !layer?.locked) {
            const body: EditHandle = {
              id: `${ent.id}:body`,
              entityId: ent.id,
              kind: "body",
              role: "body",
              at: entityCentroid(ent),
              cursor: "move",
            };
            const snapped = snapPoint(world, state.doc, state.viewport.scale, {
              grid: gridSnap,
              objectSnap,
              ortho: ortho || e.shiftKey,
              ignoreIds: [ent.id],
            });
            handleDrag.current = {
              origin: cloneDocument(state.doc),
              originEntity: structuredClone(ent),
              handle: body,
              grab: snapped.point,
              last: ent,
              moved: false,
            };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            return;
          }
        }
        if (sub === "select-object") {
          const ids = objectSelectIds(hit, state.doc.entities);
          if (additive) {
            const set = new Set([...state.selectedIds, ...ids]);
            state.setSelected([...set]);
          } else {
            state.setSelected(ids);
          }
        } else {
          state.toggleSelected(hit, additive);
        }
        return;
      }

      // Empty click: start region gesture by subtool
      if (sub === "select-lasso") {
        selectGesture.current = {
          kind: "lasso",
          points: [world],
          additive,
        };
      } else if (sub === "select-ellipse") {
        selectGesture.current = {
          kind: "ellipse",
          start: world,
          additive,
        };
      } else {
        // pointer + object both use rect marquee when dragging empty space
        selectGesture.current = {
          kind: "rect",
          start: world,
          additive,
        };
      }
      setGestureEnd(world);
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    if (activeTool === "text") {
      const layer = state.doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.locked) return;
      const content = state.pendingTextContent.trim();
      if (!content) return;
      const entity = entityFromTwoPoints(
        "text",
        world,
        world,
        activeLayerId,
        [],
        { textContent: content },
      );
      if (entity) state.addCommittedEntity(entity);
      state.setDraft(null);
      return;
    }

    if (activeTool === "gdtFrame" || activeTool === "datumTag") {
      const layer = state.doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.locked) return;
      const entity = entityFromTwoPoints(
        activeTool,
        world,
        world,
        activeLayerId,
        [],
        activeTool === "datumTag"
          ? { textContent: state.pendingTextContent.trim() || "A" }
          : undefined,
      );
      if (entity) state.addCommittedEntity(entity);
      state.setDraft(null);
      return;
    }

    if (
      activeTool === "line" &&
      activeSubTool === "line-center-point"
    ) {
      const layer = state.doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.locked) return;
      const current = state.draft;
      if (!current || current.kind !== "line") {
        state.setDraft({ kind: "line", points: [world] });
        return;
      }
      if (current.points.length === 1) {
        const center = current.points[0]!;
        const end = world;
        state.addCommittedEntity({
          id: newId("ent"),
          type: "line",
          layerId: activeLayerId,
          start: {
            x: center.x - (end.x - center.x),
            y: center.y - (end.y - center.y),
          },
          end,
        });
        state.setDraft(null);
      }
      return;
    }

    if (activeTool === "circle") {
      const layer = state.doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.locked) return;
      const current = state.draft;
      if (!current || current.kind !== "circle") {
        state.setDraft({ kind: "circle", points: [world] });
        return;
      }
      if (current.points.length === 1) {
        const a = current.points[0]!;
        const sub = activeSubTool ?? "circle-center";
        if (sub === "circle-ellipse") {
          state.addCommittedEntity({
            id: newId("ent"),
            type: "ellipse",
            layerId: activeLayerId,
            center: a,
            radiusX: Math.abs(world.x - a.x),
            radiusY: Math.abs(world.y - a.y),
          });
        } else if (sub === "circle-pill") {
          state.addCommittedEntity({
            id: newId("ent"),
            type: "pill",
            layerId: activeLayerId,
            origin: {
              x: Math.min(a.x, world.x),
              y: Math.min(a.y, world.y),
            },
            width: Math.abs(world.x - a.x),
            height: Math.abs(world.y - a.y),
          });
        } else {
          const entity = entityFromTwoPoints(
            "circle",
            a,
            world,
            activeLayerId,
          );
          if (entity) state.addCommittedEntity(entity);
        }
        state.setDraft(null);
      }
      return;
    }

    if (
      (activeTool === "line" &&
        activeSubTool !== "line-polygon" &&
        activeSubTool !== "line-center-point") ||
      activeTool === "rect" ||
      activeTool === "dimension"
    ) {
      const current = state.draft;
      if (!current || current.kind !== activeTool) {
        state.setDraft({ kind: activeTool, points: [world] });
        return;
      }
      if (current.points.length === 1) {
        const layer = state.doc.layers.find((l) => l.id === activeLayerId);
        if (!layer || layer.locked) return;
        const entity = entityFromTwoPoints(
          activeTool,
          current.points[0]!,
          world,
          activeLayerId,
          Object.values(state.doc.entities),
        );
        if (entity) state.addCommittedEntity(entity);
        state.setDraft(null);
      }
      return;
    }

    if (activeTool === "arc") {
      const layer = state.doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.locked) return;
      const current = state.draft;
      if (!current || current.kind !== "arc") {
        state.setDraft({ kind: "arc", points: [world] });
        return;
      }
      if (current.points.length === 1) {
        state.setDraft({ kind: "arc", points: [current.points[0]!, world] });
        return;
      }
      if (current.points.length === 2) {
        const a = current.points[0]!;
        const b = current.points[1]!;
        const mid = world;
        const circ = circleFrom3Points(a, b, mid);
        if (!circ) return;
        const { startAngle, endAngle, ccw } = arcAnglesThrough(
          circ.center,
          a,
          mid,
          b,
        );
        state.addCommittedEntity({
          id: newId("ent"),
          type: "arc",
          layerId: activeLayerId,
          center: circ.center,
          radius: circ.radius,
          startAngle,
          endAngle,
          ccw,
        });
        state.setDraft(null);
      }
      return;
    }

    const polylineLike =
      activeTool === "polyline" ||
      (activeTool === "line" && activeSubTool === "line-polygon");

    if (polylineLike) {
      const layer = state.doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.locked) return;
      const current = state.draft;

      // Double-click finishes an open polyline (does not close the loop).
      if (
        e.detail >= 2 &&
        current &&
        current.kind === "polyline" &&
        current.points.length >= 2
      ) {
        commitOpenPolyline(current.points, activeLayerId);
        return;
      }

      if (!current || current.kind !== "polyline") {
        clearPolylineCloseTimer();
        state.setDraft({ kind: "polyline", points: [world] });
        return;
      }
      // Click near first vertex (≥3 verts): defer close so double-click can
      // finish open instead of closing the loop.
      if (current.points.length >= 3) {
        const first = current.points[0]!;
        const closeTol = 8 / state.viewport.scale;
        if (Math.hypot(world.x - first.x, world.y - first.y) <= closeTol) {
          clearPolylineCloseTimer();
          const verts = current.points.map((p) => ({ ...p }));
          polylineCloseTimer.current = setTimeout(() => {
            polylineCloseTimer.current = null;
            const s = useCadStore.getState();
            const d = s.draft;
            if (!d || d.kind !== "polyline" || d.points.length < 3) return;
            s.addCommittedEntity({
              id: newId("ent"),
              type: "polyline",
              layerId: activeLayerId,
              vertices: verts,
              closed: true,
            });
            s.setDraft(null);
          }, 280);
          return;
        }
      }
      clearPolylineCloseTimer();
      state.setDraft({
        kind: "polyline",
        points: [...current.points, world],
      });
      return;
    }

    if (activeTool === "spline") {
      const layer = state.doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.locked) return;
      const current = state.draft;
      const sub = activeSubTool ?? "spline-fit";
      if (!current || current.kind !== "spline") {
        state.setDraft({ kind: "spline", points: [world] });
        return;
      }
      const nextPts = [...current.points, world];
      if (sub === "spline-3pt" && nextPts.length >= 3) {
        state.addCommittedEntity({
          id: newId("ent"),
          type: "spline",
          layerId: activeLayerId,
          controlPoints: nextPts.slice(0, 3).map((p) => ({ ...p })),
          closed: false,
        });
        state.setDraft(null);
        return;
      }
      state.setDraft({
        kind: "spline",
        points: nextPts,
      });
      return;
    }

    if (
      activeTool === "move" ||
      activeTool === "copy" ||
      activeTool === "rotate" ||
      activeTool === "mirror"
    ) {
      if (state.selectedIds.length === 0) return;
      const current = state.draft;
      if (!current || current.kind !== activeTool) {
        state.setDraft({ kind: activeTool, points: [world] });
        return;
      }
      if (current.points.length === 1) {
        state.transformSelected(activeTool, current.points[0]!, world);
        state.setDraft(null);
      }
      return;
    }

    if (activeTool === "array") {
      if (state.selectedIds.length === 0) return;
      const counts = state.pendingArray;
      if (!counts) return;
      const current = state.draft;
      if (!current || current.kind !== "array") {
        state.setDraft({ kind: "array", points: [world] });
        return;
      }
      if (current.points.length === 1) {
        state.arraySelected(
          counts.cols,
          counts.rows,
          current.points[0]!,
          world,
        );
      }
      return;
    }

    if (activeTool === "offset") {
      if (state.selectedIds.length === 0) return;
      const first = state.doc.entities[state.selectedIds[0]!];
      if (!first) return;
      const d = kernel.distancePointToEntity(world, first);
      let signed = d;
      if (first.type === "line") {
        const ax = first.end.x - first.start.x;
        const ay = first.end.y - first.start.y;
        const cross =
          ax * (world.y - first.start.y) - ay * (world.x - first.start.x);
        signed = cross >= 0 ? d : -d;
      } else if (first.type === "circle") {
        const outward = Math.hypot(
          world.x - first.center.x,
          world.y - first.center.y,
        );
        signed = outward >= first.radius ? d : -d;
      }
      state.offsetSelected(signed);
      return;
    }

    if (activeTool === "trim") {
      const tol = 8 / state.viewport.scale;
      const origin = cloneDocument(state.doc);
      const consumed = new Set<string>();
      const first = powerTrimAt(state.doc, world, tol, consumed);
      if (first.consumedId) consumed.add(first.consumedId);
      if (first.doc !== state.doc) state.setDocLive(first.doc);
      trimStroke.current = {
        points: [world],
        consumed,
        origin,
      };
      setTrimPath([world]);
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    if (activeTool === "extend") {
      const tol = 10 / state.viewport.scale;
      let bestLine: (CadEntity & { type: "line" }) | null = null;
      let bestD = tol;
      for (const ent of visibleEntities(state.doc)) {
        if (ent.type !== "line") continue;
        const d = kernel.distancePointToEntity(world, ent);
        if (d < bestD) {
          bestD = d;
          bestLine = ent;
        }
      }
      if (!bestLine) return;
      const which =
        Math.hypot(world.x - bestLine.start.x, world.y - bestLine.start.y) <=
        Math.hypot(world.x - bestLine.end.x, world.y - bestLine.end.y)
          ? "start"
          : "end";
      const tip = which === "start" ? bestLine.start : bestLine.end;
      const other = which === "start" ? bestLine.end : bestLine.start;
      extendDrag.current = {
        id: bestLine.id,
        which,
        other,
        tip,
        preview: tip,
        moved: false,
      };
      setExtendPreview({ a: other, b: tip });
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    if (activeTool === "coincident" || activeTool === "distance") {
      const tol = 10 / state.viewport.scale;
      let picked = null as ReturnType<typeof nearestPointRef>;
      for (const ent of [...visibleEntities(state.doc)].reverse()) {
        const near = nearestPointRef(ent, world);
        if (near && near.dist <= tol) {
          picked = near;
          break;
        }
      }
      if (!picked) return;
      const current = state.draft;
      if (
        !current ||
        current.kind !== activeTool ||
        !current.refs ||
        current.refs.length === 0
      ) {
        state.setDraft({
          kind: activeTool,
          points: [picked.point],
          refs: [picked.ref],
        });
        return;
      }
      const a = current.refs[0]!;
      const b = picked.ref;
      if (activeTool === "coincident") {
        state.addCoincidentFromRefs(a, b);
        return;
      }
      const pa = getPoint(state.doc, a);
      const pb = picked.point;
      const dist =
        pa != null
          ? Math.hypot(pb.x - pa.x, pb.y - pa.y)
          : Math.hypot(pb.x - current.points[0]!.x, pb.y - current.points[0]!.y);
      state.addDistanceFromRefs(a, b, dist || 1);
      return;
    }

    if (
      activeTool === "horizontal" ||
      activeTool === "vertical"
    ) {
      const tol = 8 / state.viewport.scale;
      let bestId: string | null = null;
      let best = tol;
      for (const ent of visibleEntities(state.doc)) {
        if (ent.type !== "line") continue;
        const d = kernel.distancePointToEntity(world, ent);
        if (d < best) {
          best = d;
          bestId = ent.id;
        }
      }
      if (!bestId) return;
      if (activeTool === "horizontal") state.addHorizontalOnLine(bestId);
      else state.addVerticalOnLine(bestId);
      return;
    }

    if (
      activeTool === "parallel" ||
      activeTool === "equal" ||
      activeTool === "angle"
    ) {
      const tol = 8 / state.viewport.scale;
      let bestId: string | null = null;
      let best = tol;
      for (const ent of visibleEntities(state.doc)) {
        if (ent.type !== "line") continue;
        const d = kernel.distancePointToEntity(world, ent);
        if (d < best) {
          best = d;
          bestId = ent.id;
        }
      }
      if (!bestId) return;
      const current = state.draft;
      if (
        !current ||
        current.kind !== activeTool ||
        current.points.length === 0
      ) {
        state.setSelected([bestId]);
        state.setDraft({ kind: activeTool, points: [world] });
        return;
      }
      const firstId = state.selectedIds[0];
      if (!firstId || firstId === bestId) {
        state.setSelected([bestId]);
        state.setDraft({ kind: activeTool, points: [world] });
        return;
      }
      if (activeTool === "parallel") state.addParallelOnLines(firstId, bestId);
      else if (activeTool === "equal") state.addEqualOnLines(firstId, bestId);
      else {
        const a = state.doc.entities[firstId];
        const b = state.doc.entities[bestId];
        let deg = 90;
        if (a?.type === "line" && b?.type === "line") {
          const aAng = Math.atan2(a.end.y - a.start.y, a.end.x - a.start.x);
          const bAng = Math.atan2(b.end.y - b.start.y, b.end.x - b.start.x);
          let d = Math.abs(bAng - aAng);
          while (d > Math.PI) d -= Math.PI * 2;
          deg = (Math.abs(d) * 180) / Math.PI;
          if (deg > 90) deg = 180 - deg;
        }
        state.addAngleOnLines(firstId, bestId, Math.round(deg * 10) / 10);
      }
      return;
    }

    if (activeTool === "tangent") {
      const tol = 8 / state.viewport.scale;
      let bestLine: string | null = null;
      let bestCircle: string | null = null;
      let bestLd = tol;
      let bestCd = tol;
      for (const ent of visibleEntities(state.doc)) {
        const d = kernel.distancePointToEntity(world, ent);
        if (ent.type === "line" && d < bestLd) {
          bestLd = d;
          bestLine = ent.id;
        }
        if (ent.type === "circle" && d < bestCd) {
          bestCd = d;
          bestCircle = ent.id;
        }
      }
      const current = state.draft;
      if (
        !current ||
        current.kind !== "tangent" ||
        current.points.length === 0
      ) {
        if (bestLine) {
          state.setSelected([bestLine]);
          state.setDraft({ kind: "tangent", points: [world] });
        } else if (bestCircle) {
          state.setSelected([bestCircle]);
          state.setDraft({ kind: "tangent", points: [world] });
        }
        return;
      }
      const firstId = state.selectedIds[0];
      if (!firstId) return;
      const first = state.doc.entities[firstId];
      if (first?.type === "line" && bestCircle) {
        state.addTangentLineCircle(firstId, bestCircle);
      } else if (first?.type === "circle" && bestLine) {
        state.addTangentLineCircle(bestLine, firstId);
      } else if (bestLine) {
        state.setSelected([bestLine]);
        state.setDraft({ kind: "tangent", points: [world] });
      } else if (bestCircle) {
        state.setSelected([bestCircle]);
        state.setDraft({ kind: "tangent", points: [world] });
      }
    }
  };

  const commitOverlayEdit = () => {
    if (!overlayEdit) return;
    const n = Number(overlayEdit.value);
    if (!Number.isFinite(n)) {
      setOverlayEdit(null);
      return;
    }
    const state = useCadStore.getState();
    const c = state.doc.constraints?.find((x) => x.id === overlayEdit.id);
    if (!c) {
      setOverlayEdit(null);
      return;
    }
    if (overlayEdit.kind === "distance" && c.type === "distance") {
      state.updateConstraint({ ...c, distanceMm: Math.max(0.01, n) });
    } else if (overlayEdit.kind === "angle" && c.type === "angle") {
      state.updateConstraint({ ...c, angleDeg: Math.max(0, Math.min(180, n)) });
    }
    setOverlayEdit(null);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (handleDrag.current) {
      const drag = handleDrag.current;
      handleDrag.current = null;
      const state = useCadStore.getState();
      state.setStatusMessage(null);
      if (drag.moved && !entityGeomEqual(drag.originEntity, drag.last)) {
        const next = solveConstraints(updateEntity(drag.origin, drag.last));
        state.commitGesture(drag.origin, next);
      } else {
        state.setDocLive(drag.origin);
      }
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* */
      }
    }

    if (distanceDrag.current) {
      distanceDrag.current = null;
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* */
      }
    }

    if (trimStroke.current) {
      const stroke = trimStroke.current;
      const state = useCadStore.getState();
      state.commitGesture(stroke.origin, state.doc);
      trimStroke.current = null;
      setTrimPath(null);
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* */
      }
    }

    if (extendDrag.current) {
      const drag = extendDrag.current;
      const state = useCadStore.getState();
      const line = state.doc.entities[drag.id];
      if (line && line.type === "line") {
        const cutters = curvesFromDoc(state.doc, drag.id);
        let next = null as ReturnType<typeof extendLineEnd>;
        if (!drag.moved) {
          // Click without drag → extend to nearest boundary
          next = extendLineEnd(line, drag.which, cutters);
        } else {
          const boundary = extendLineEnd(line, drag.which, cutters, drag.preview);
          if (
            boundary &&
            Math.hypot(
              (drag.which === "start" ? boundary.start : boundary.end).x -
                drag.preview.x,
              (drag.which === "start" ? boundary.start : boundary.end).y -
                drag.preview.y,
            ) <
              12 / state.viewport.scale
          ) {
            next = boundary;
          } else {
            next =
              drag.which === "start"
                ? { ...line, start: drag.preview }
                : { ...line, end: drag.preview };
          }
        }
        if (next) state.applyEntityUpdate(next);
      }
      extendDrag.current = null;
      setExtendPreview(null);
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* */
      }
    }

    if (panning.current) {
      panning.current = null;
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* already released */
      }
    }

    if (zoomGesture.current) {
      const z = zoomGesture.current;
      zoomGesture.current = null;
      const end = gestureEnd ?? z.start;
      const state = useCadStore.getState();
      const { w, h } = sizeRef.current;
      const spanPx =
        Math.hypot(end.x - z.start.x, end.y - z.start.y) * state.viewport.scale;
      if (spanPx >= 8) {
        const box = aabbFromPoints(z.start, end);
        const availW = Math.max(1, w - 48);
        const availH = Math.max(1, h - 48);
        const bw = Math.max(1e-6, box.maxX - box.minX);
        const bh = Math.max(1e-6, box.maxY - box.minY);
        const scale = Math.min(availW / bw, availH / bh);
        state.setViewport({
          center: {
            x: (box.minX + box.maxX) / 2,
            y: (box.minY + box.maxY) / 2,
          },
          scale: Math.min(200, Math.max(0.05, scale)),
        });
      } else {
        const canvas = canvasRef.current!;
        const rect = canvas.getBoundingClientRect();
        const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const factor = z.shift ? 1 / 1.35 : 1.35;
        state.setViewport(zoomAt(state.viewport, screen, factor, w, h));
      }
      setGestureEnd(null);
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* already released */
      }
    }

    if (selectGesture.current && gestureEnd) {
      const g = selectGesture.current;
      const state = useCadStore.getState();
      let hits: string[] = [];

      if (g.kind === "rect") {
        const box = aabbFromPoints(g.start, gestureEnd);
        const span = Math.hypot(
          gestureEnd.x - g.start.x,
          gestureEnd.y - g.start.y,
        );
        if (span * state.viewport.scale < 4) {
          if (!g.additive) state.setSelected([]);
        } else {
          hits = visibleEntities(state.doc)
            .filter((ent) => aabbIntersects(box, entityBounds(ent)))
            .map((ent) => ent.id);
        }
      } else if (g.kind === "ellipse") {
        const { center, rx, ry } = ellipseFromCorners(g.start, gestureEnd);
        const span = Math.hypot(rx * 2, ry * 2);
        if (span * state.viewport.scale < 4) {
          if (!g.additive) state.setSelected([]);
        } else {
          hits = visibleEntities(state.doc)
            .filter((ent) => entityHitsEllipse(ent, center, rx, ry))
            .map((ent) => ent.id);
        }
      } else if (g.kind === "lasso") {
        const poly = [...g.points, gestureEnd];
        if (poly.length < 3) {
          if (!g.additive) state.setSelected([]);
        } else {
          hits = visibleEntities(state.doc)
            .filter((ent) => entityHitsLasso(ent, poly))
            .map((ent) => ent.id);
        }
      }

      if (hits.length > 0) {
        if (g.additive) {
          const set = new Set([...state.selectedIds, ...hits]);
          state.setSelected([...set]);
        } else {
          state.setSelected(hits);
        }
      }

      selectGesture.current = null;
      setGestureEnd(null);
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* already released */
      }
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const { w, h } = sizeRef.current;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const next = zoomAt(
      useCadStore.getState().viewport,
      screen,
      factor,
      w,
      h,
    );
    useCadStore.getState().setViewport(next);
  };

  return (
    <div className="cad-canvas-wrap">
      <canvas
        ref={canvasRef}
        className="cad-canvas"
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          useCadStore.getState().setCursor(null, null);
          setHoverId(null);
        }}
        onWheel={onWheel}
        onContextMenu={(e) => e.preventDefault()}
      />
      {overlayEdit && (
        <input
          className="constraint-overlay-input"
          style={{
            left: overlayEdit.screen.x + 8,
            top: overlayEdit.screen.y - 14,
          }}
          autoFocus
          value={overlayEdit.value}
          onChange={(e) =>
            setOverlayEdit({ ...overlayEdit, value: e.target.value })
          }
          onBlur={commitOverlayEdit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitOverlayEdit();
            if (e.key === "Escape") setOverlayEdit(null);
          }}
        />
      )}
      <MeasurementCallouts
        items={calloutItems}
        unit={doc.unit}
        onCommit={(id, parsed) => {
          const m = selectedMeasurements.find((x) => x.id === id);
          if (!m) return false;
          const ent = useCadStore.getState().doc.entities[m.sourceId];
          if (!ent) return false;
          const next = applyInlineMeasurement(ent, m.fieldId, parsed);
          if (!next) return false;
          applyEntityUpdate(next);
          return true;
        }}
      />
    </div>
  );
}

function drawPlanSolidOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: {
    featureId: string;
    label: string;
    edges: Array<{ a: { x: number; y: number }; b: { x: number; y: number } }>;
    fillTris: Float32Array;
  },
  viewport: import("../domain/types").Viewport2D,
  w: number,
  h: number,
  active: boolean,
) {
  const fill = overlay.fillTris;
  const triN = (fill.length / 6) | 0;
  if (triN > 0) {
    ctx.beginPath();
    // Cap fill work for dense OCCT meshes
    const limit = Math.min(triN, 12000);
    for (let t = 0; t < limit; t++) {
      const o = t * 6;
      const a = worldToScreen({ x: fill[o]!, y: fill[o + 1]! }, viewport, w, h);
      const b = worldToScreen(
        { x: fill[o + 2]!, y: fill[o + 3]! },
        viewport,
        w,
        h,
      );
      const c = worldToScreen(
        { x: fill[o + 4]!, y: fill[o + 5]! },
        viewport,
        w,
        h,
      );
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.closePath();
    }
    ctx.fillStyle = active
      ? "rgba(11, 95, 255, 0.16)"
      : "rgba(55, 140, 90, 0.14)";
    ctx.fill();
  }

  if (overlay.edges.length === 0) return;
  ctx.beginPath();
  for (const e of overlay.edges) {
    const a = worldToScreen(e.a, viewport, w, h);
    const b = worldToScreen(e.b, viewport, w, h);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.strokeStyle = active ? "#0b5fff" : "rgba(40, 100, 70, 0.85)";
  ctx.lineWidth = active ? 1.75 : 1.25;
  ctx.setLineDash([]);
  ctx.stroke();
}

function drawDocumentSheet(
  ctx: CanvasRenderingContext2D,
  sheet: SheetSettings,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
) {
  const { width, height } = sheetExtentMm(
    sheet.size,
    sheet.orientation ?? "portrait",
  );
  const p0 = worldToScreen({ x: 0, y: 0 }, vp, w, h);
  const p1 = worldToScreen({ x: width, y: height }, vp, w, h);
  const rx = p0.x;
  const ry = p1.y;
  const rw = p1.x - p0.x;
  const rh = p0.y - p1.y;

  ctx.fillStyle = "rgba(0,0,0,0.07)";
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.rect(rx, ry, rw, rh);
  ctx.fill("evenodd");

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.16)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(rx, ry, rw, rh);
  ctx.restore();

  ctx.strokeStyle = "rgba(0,0,0,0.22)";
  ctx.lineWidth = 1;
  ctx.strokeRect(rx, ry, rw, rh);

  drawSheetFrame(ctx, sheet, worldToScreen, vp, w, h);

  if (!sheet.showTitleBlock) return;
  drawTitleBlock(ctx, sheet, worldToScreen, vp, w, h);
}

function fillArrow(
  ctx: CanvasRenderingContext2D,
  tip: Vec2,
  dirX: number,
  dirY: number,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
) {
  const [a, b, c] = arrowHead(tip, dirX, dirY);
  const sa = worldToScreen(a, vp, w, h);
  const sb = worldToScreen(b, vp, w, h);
  const sc = worldToScreen(c, vp, w, h);
  ctx.beginPath();
  ctx.moveTo(sa.x, sa.y);
  ctx.lineTo(sb.x, sb.y);
  ctx.lineTo(sc.x, sc.y);
  ctx.closePath();
  ctx.fill();
}

function strokePolylineScreen(
  ctx: CanvasRenderingContext2D,
  samples: Vec2[],
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
) {
  if (samples.length < 2) return;
  const first = worldToScreen(samples[0]!, vp, w, h);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < samples.length; i++) {
    const p = worldToScreen(samples[i]!, vp, w, h);
    ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
) {
  const step = GRID_SIZE_MM;
  const majorEvery = 5;
  const topLeft = screenToWorld({ x: 0, y: 0 }, vp, w, h);
  const bottomRight = screenToWorld({ x: w, y: h }, vp, w, h);
  const x0 = Math.floor(topLeft.x / step) * step;
  const x1 = Math.ceil(bottomRight.x / step) * step;
  const y0 = Math.floor(bottomRight.y / step) * step;
  const y1 = Math.ceil(topLeft.y / step) * step;

  for (let x = x0; x <= x1; x += step) {
    const s = worldToScreen({ x, y: 0 }, vp, w, h);
    const major = Math.round(x / step) % majorEvery === 0;
    ctx.strokeStyle = major ? "rgba(0,0,0,0.12)" : "rgba(0,0,0,0.05)";
    ctx.beginPath();
    ctx.moveTo(s.x, 0);
    ctx.lineTo(s.x, h);
    ctx.stroke();
  }
  for (let y = y0; y <= y1; y += step) {
    const s = worldToScreen({ x: 0, y }, vp, w, h);
    const major = Math.round(y / step) % majorEvery === 0;
    ctx.strokeStyle = major ? "rgba(0,0,0,0.12)" : "rgba(0,0,0,0.05)";
    ctx.beginPath();
    ctx.moveTo(0, s.y);
    ctx.lineTo(w, s.y);
    ctx.stroke();
  }

  const origin = worldToScreen({ x: 0, y: 0 }, vp, w, h);
  ctx.strokeStyle = "rgba(180,40,40,0.35)";
  ctx.beginPath();
  ctx.moveTo(0, origin.y);
  ctx.lineTo(w, origin.y);
  ctx.moveTo(origin.x, 0);
  ctx.lineTo(origin.x, h);
  ctx.stroke();
}

function strokeEntity(
  ctx: CanvasRenderingContext2D,
  e: CadEntity,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
  color: string,
  selected: boolean,
  highlighted = false,
) {
  ctx.strokeStyle = selected
    ? "#0b5fff"
    : highlighted
      ? "rgba(11, 95, 255, 0.72)"
      : color;
  ctx.lineWidth = selected
    ? 2
    : highlighted
      ? 1.6
      : Math.max(1, (e.strokeWidthMm ?? 0.25) * vp.scale);
  const assigned = isClosedOutlineEntity(e) ? resolveEntityMaterial(e) : null;
  ctx.fillStyle =
    selected || highlighted
      ? "#0b5fff"
      : assigned
        ? cssHexToRgba(assigned.color, MATERIAL_FILL_ALPHA)
        : color;
  applyLineStyle(ctx, e.lineStyle ?? "solid", vp.scale);
  const fillClosed = !!assigned && !selected && !highlighted;

  if (e.type === "line") {
    line(ctx, e.start, e.end, vp, w, h);
  } else if (e.type === "rect") {
    rectPath(ctx, e.origin, e.width, e.height, vp, w, h, fillClosed);
  } else if (e.type === "circle") {
    circlePath(ctx, e.center, e.radius, vp, w, h, fillClosed);
  } else if (e.type === "ellipse") {
    const ring = sampleEllipse(e.center, e.radiusX, e.radiusY, 64);
    if (ring.length >= 2) {
      const first = worldToScreen(ring[0]!, vp, w, h);
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < ring.length; i++) {
        const p = worldToScreen(ring[i]!, vp, w, h);
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      if (fillClosed) ctx.fill();
      ctx.stroke();
    }
  } else if (e.type === "pill") {
    const ring = samplePill(e.origin, e.width, e.height, 20);
    if (ring.length >= 2) {
      const first = worldToScreen(ring[0]!, vp, w, h);
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < ring.length; i++) {
        const p = worldToScreen(ring[i]!, vp, w, h);
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      if (fillClosed) ctx.fill();
      ctx.stroke();
    }
  } else if (e.type === "dimension") {
    const layout = dimensionLayout(e.from, e.to, e.offset, e.shownText);
    line(ctx, layout.extA0, layout.extA1, vp, w, h);
    line(ctx, layout.extB0, layout.extB1, vp, w, h);
    line(ctx, layout.dimA, layout.dimB, vp, w, h);
    // Tips on extension lines; point outward from inside the span.
    fillArrow(ctx, layout.dimA, -layout.ux, -layout.uy, vp, w, h);
    fillArrow(ctx, layout.dimB, layout.ux, layout.uy, vp, w, h);
    const mid = worldToScreen(layout.mid, vp, w, h);
    const sa = worldToScreen(layout.dimA, vp, w, h);
    const sb = worldToScreen(layout.dimB, vp, w, h);
    ctx.save();
    ctx.translate(mid.x, mid.y);
    ctx.rotate(screenDimLabelAngle(sa, sb));
    paintDimensionLabel(ctx, dimensionLabelForEntity(e));
    ctx.restore();
  } else if (e.type === "polyline") {
    if (e.vertices.length >= 2) {
      // Scale-adaptive bulge sampling for fidelity when zoomed in
      const segs = Math.max(24, Math.min(96, Math.round(18 * vp.scale)));
      const samples = samplePolylineVertices(e.vertices, e.closed, segs);
      if (samples.length >= 2) {
        const first = worldToScreen(samples[0]!, vp, w, h);
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < samples.length; i++) {
          const p = worldToScreen(samples[i]!, vp, w, h);
          ctx.lineTo(p.x, p.y);
        }
        if (e.closed) ctx.closePath();
        if (fillClosed && e.closed) ctx.fill();
        ctx.stroke();
      }
      // Vertex ticks when selected
      if (selected) {
        ctx.setLineDash([]);
        for (const v of e.vertices) {
          const s = worldToScreen(v, vp, w, h);
          ctx.beginPath();
          ctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  } else if (e.type === "arc") {
    arcPath(ctx, e.center, e.radius, e.startAngle, e.endAngle, e.ccw, vp, w, h);
    if (selected) {
      const s0 = {
        x: e.center.x + Math.cos(e.startAngle) * e.radius,
        y: e.center.y + Math.sin(e.startAngle) * e.radius,
      };
      const s1 = {
        x: e.center.x + Math.cos(e.endAngle) * e.radius,
        y: e.center.y + Math.sin(e.endAngle) * e.radius,
      };
      for (const p of [e.center, s0, s1]) {
        const s = worldToScreen(p, vp, w, h);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (e.type === "text") {
    const s = worldToScreen(e.origin, vp, w, h);
    const rot = e.rotationDeg ?? 0;
    const sizePx = Math.max(8, e.heightMm * vp.scale);
    ctx.font = `${sizePx}px ui-sans-serif, system-ui, sans-serif`;
    ctx.save();
    ctx.translate(s.x, s.y);
    if (rot !== 0) ctx.rotate((-rot * Math.PI) / 180);
    ctx.fillText(e.content, 0, 0);
    ctx.restore();
  } else if (e.type === "gdtFrame" || e.type === "datumTag") {
    strokeGdtLayout(ctx, gdtLayout(e), vp, w, h, ctx.strokeStyle as string);
  } else if (e.type === "spline") {
    if (e.controlPoints.length >= 2) {
      const samples = sampleCatmullRom(e.controlPoints, 16, !!e.closed);
      if (fillClosed && e.closed && samples.length >= 3) {
        const first = worldToScreen(samples[0]!, vp, w, h);
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < samples.length; i++) {
          const p = worldToScreen(samples[i]!, vp, w, h);
          ctx.lineTo(p.x, p.y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        strokePolylineScreen(ctx, samples, vp, w, h);
      }
    }
  } else {
    const _exhaustive: never = e;
    void _exhaustive;
  }
  ctx.setLineDash([]);
}

function strokeGdtLayout(
  ctx: CanvasRenderingContext2D,
  layout: GdtLayout,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
  color: string,
) {
  ctx.setLineDash([]);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineJoin = "miter";
  ctx.lineCap = "square";
  for (const s of layout.segs) {
    line(ctx, s.a, s.b, vp, w, h);
  }
  for (const poly of layout.polys) {
    if (poly.points.length < 2) continue;
    const first = worldToScreen(poly.points[0]!, vp, w, h);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < poly.points.length; i++) {
      const p = worldToScreen(poly.points[i]!, vp, w, h);
      ctx.lineTo(p.x, p.y);
    }
    if (poly.closed) ctx.closePath();
    if (poly.filled) ctx.fill();
    else ctx.stroke();
  }
  for (const sym of layout.symbols) {
    if (sym.cmds.length === 0) continue;
    ctx.beginPath();
    for (const cmd of sym.cmds) {
      if (cmd.t === "Z") {
        ctx.closePath();
        continue;
      }
      const p = worldToScreen({ x: cmd.x, y: cmd.y }, vp, w, h);
      if (cmd.t === "M") ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const g of layout.glyphs) {
    const s = worldToScreen(g.at, vp, w, h);
    const sizePx = Math.max(7, g.height * vp.scale);
    ctx.font = `${sizePx}px ui-sans-serif, system-ui, sans-serif`;
    ctx.save();
    ctx.translate(s.x, s.y);
    if (g.rotationDeg) ctx.rotate((-g.rotationDeg * Math.PI) / 180);
    ctx.fillText(g.text, 0, 0);
    ctx.restore();
  }
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function applyLineStyle(
  ctx: CanvasRenderingContext2D,
  style: LineStyle,
  scale: number,
) {
  if (style === "dashed") {
    ctx.setLineDash([6 * Math.max(1, scale * 0.15), 4 * Math.max(1, scale * 0.15)]);
  } else if (style === "center") {
    ctx.setLineDash([
      10 * Math.max(1, scale * 0.15),
      3 * Math.max(1, scale * 0.15),
      2 * Math.max(1, scale * 0.15),
      3 * Math.max(1, scale * 0.15),
    ]);
  } else {
    ctx.setLineDash([]);
  }
}

function line(
  ctx: CanvasRenderingContext2D,
  a: Vec2,
  b: Vec2,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
) {
  const sa = worldToScreen(a, vp, w, h);
  const sb = worldToScreen(b, vp, w, h);
  ctx.beginPath();
  ctx.moveTo(sa.x, sa.y);
  ctx.lineTo(sb.x, sb.y);
  ctx.stroke();
}

function rectPath(
  ctx: CanvasRenderingContext2D,
  origin: Vec2,
  width: number,
  height: number,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
  fill = false,
) {
  const p0 = worldToScreen(origin, vp, w, h);
  const p1 = worldToScreen(
    { x: origin.x + width, y: origin.y + height },
    vp,
    w,
    h,
  );
  const x = p0.x;
  const y = p1.y;
  const rw = p1.x - p0.x;
  const rh = p0.y - p1.y;
  ctx.beginPath();
  ctx.rect(x, y, rw, rh);
  if (fill) ctx.fill();
  ctx.stroke();
}

function circlePath(
  ctx: CanvasRenderingContext2D,
  center: Vec2,
  radius: number,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
  fill = false,
) {
  const c = worldToScreen(center, vp, w, h);
  ctx.beginPath();
  ctx.arc(c.x, c.y, radius * vp.scale, 0, Math.PI * 2);
  if (fill) ctx.fill();
  ctx.stroke();
}

/**
 * Native canvas arc. World Y-up → screen Y-down flips angles and CCW sense.
 */
function arcPath(
  ctx: CanvasRenderingContext2D,
  center: Vec2,
  radius: number,
  startAngle: number,
  endAngle: number,
  ccw: boolean,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
) {
  const c = worldToScreen(center, vp, w, h);
  ctx.beginPath();
  ctx.arc(
    c.x,
    c.y,
    radius * vp.scale,
    -startAngle,
    -endAngle,
    ccw,
  );
  ctx.stroke();
}

function drawMeasurementWitness(
  ctx: CanvasRenderingContext2D,
  m: InlineMeasurement,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
  selected: boolean,
) {
  ctx.save();
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = selected
    ? "rgba(11, 95, 255, 0.45)"
    : "rgba(11, 95, 255, 0.28)";
  if (m.from && m.to) {
    const a = worldToScreen(m.from, vp, w, h);
    const b = worldToScreen(m.to, vp, w, h);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  const at = worldToScreen(m.at, vp, w, h);
  const origin = m.from && m.to
    ? worldToScreen(
        { x: (m.from.x + m.to.x) / 2, y: (m.from.y + m.to.y) / 2 },
        vp,
        w,
        h,
      )
    : at;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(origin.x, origin.y);
  ctx.lineTo(at.x, at.y);
  ctx.stroke();
  ctx.restore();
}

function drawEditHandle(
  ctx: CanvasRenderingContext2D,
  handle: EditHandle,
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
) {
  const s = worldToScreen(handle.at, vp, w, h);
  ctx.save();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = "#0b5fff";
  ctx.fillStyle = "#ffffff";
  const r = 4.5;
  ctx.beginPath();
  if (handle.kind === "body") {
    ctx.moveTo(s.x, s.y - r);
    ctx.lineTo(s.x + r, s.y);
    ctx.lineTo(s.x, s.y + r);
    ctx.lineTo(s.x - r, s.y);
    ctx.closePath();
  } else if (
    handle.kind === "radius" ||
    handle.kind === "rx" ||
    handle.kind === "ry"
  ) {
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
  } else if (handle.kind === "edge") {
    ctx.rect(s.x - r - 1, s.y - r + 1, (r + 1) * 2, (r - 1) * 2);
  } else {
    ctx.rect(s.x - r, s.y - r, r * 2, r * 2);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawSnapGuides(
  ctx: CanvasRenderingContext2D,
  guides: SnapGuide[],
  vp: { center: Vec2; scale: number },
  w: number,
  h: number,
) {
  ctx.save();
  ctx.strokeStyle = "rgba(70, 130, 200, 0.9)";
  ctx.fillStyle = "rgba(70, 130, 200, 0.9)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.lineCap = "butt";
  for (const g of guides) {
    const a = worldToScreen(g.from, vp, w, h);
    const b = worldToScreen(g.to, vp, w, h);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const g of guides) {
    const src = g.sourcePoint ?? g.from;
    const p = worldToScreen(src, vp, w, h);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

/** Distinct snap marker per kind (CAD-ish). */
function drawSnapGlyph(
  ctx: CanvasRenderingContext2D,
  s: Vec2,
  kind: SnapKind,
) {
  ctx.save();
  ctx.strokeStyle = "#c45c26";
  ctx.fillStyle = "rgba(196, 92, 38, 0.15)";
  ctx.lineWidth = 1.5;
  const r = 6;
  if (kind === "endpoint") {
    ctx.strokeRect(s.x - r, s.y - r, r * 2, r * 2);
  } else if (kind === "midpoint") {
    ctx.beginPath();
    ctx.moveTo(s.x, s.y - r);
    ctx.lineTo(s.x + r, s.y + r);
    ctx.lineTo(s.x - r, s.y + r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === "center") {
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s.x - r - 2, s.y);
    ctx.lineTo(s.x + r + 2, s.y);
    ctx.moveTo(s.x, s.y - r - 2);
    ctx.lineTo(s.x, s.y + r + 2);
    ctx.stroke();
  } else if (kind === "quadrant") {
    ctx.beginPath();
    ctx.moveTo(s.x, s.y - r);
    ctx.lineTo(s.x + r, s.y);
    ctx.lineTo(s.x, s.y + r);
    ctx.lineTo(s.x - r, s.y);
    ctx.closePath();
    ctx.stroke();
  } else if (kind === "intersection") {
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s.x - r, s.y - r);
    ctx.lineTo(s.x + r, s.y + r);
    ctx.moveTo(s.x + r, s.y - r);
    ctx.lineTo(s.x - r, s.y + r);
    ctx.stroke();
  } else if (kind === "collinear") {
    ctx.beginPath();
    ctx.moveTo(s.x - r - 2, s.y);
    ctx.lineTo(s.x + r + 2, s.y);
    ctx.moveTo(s.x - r, s.y - 3);
    ctx.lineTo(s.x + r, s.y - 3);
    ctx.stroke();
  } else if (kind === "alignment") {
    ctx.beginPath();
    ctx.moveTo(s.x - r - 2, s.y);
    ctx.lineTo(s.x + r + 2, s.y);
    ctx.moveTo(s.x, s.y - r - 2);
    ctx.lineTo(s.x, s.y + r + 2);
    ctx.stroke();
  } else if (kind === "perpendicular") {
    ctx.beginPath();
    ctx.moveTo(s.x - r, s.y);
    ctx.lineTo(s.x + r, s.y);
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x, s.y - r);
    ctx.stroke();
    ctx.strokeRect(s.x, s.y - 3, 3, 3);
  } else if (kind === "nearest") {
    ctx.beginPath();
    ctx.moveTo(s.x - r, s.y - r);
    ctx.lineTo(s.x + r, s.y + r);
    ctx.moveTo(s.x + r, s.y - r);
    ctx.lineTo(s.x - r, s.y + r);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
