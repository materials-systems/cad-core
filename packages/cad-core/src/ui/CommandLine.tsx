import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { listFeatures } from "../domain/features";
import { parseMmInput } from "../domain/expr";
import { parameterScope } from "../domain/parameters";
import { parseColsRows } from "../tools/arrayParse";
import {
  draftPrompt,
  entityFromTwoPoints,
  parseLengthAngle,
  pointFromLengthAngle,
} from "../tools/commitDraft";
import { runCommandMacros } from "../tools/commandMacros";
import { useMessages } from "../i18n";
import { toolRequest } from "../tools/toolRequest";
import { useCadStore } from "../store/cadStore";
import { cn } from "../lib/utils";

export function CommandLine() {
  const inputRef = useRef<HTMLInputElement>(null);
  const popupInputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const activeTool = useCadStore((s) => s.activeTool);
  const draft = useCadStore((s) => s.draft);
  const cursorWorld = useCadStore((s) => s.cursorWorld);
  const activeLayerId = useCadStore((s) => s.activeLayerId);
  const selectedIds = useCadStore((s) => s.selectedIds);
  const pendingTextContent = useCadStore((s) => s.pendingTextContent);
  const pendingArray = useCadStore((s) => s.pendingArray);
  const pendingRevolveAxis = useCadStore((s) => s.pendingRevolveAxis);
  const addCommittedEntity = useCadStore((s) => s.addCommittedEntity);
  const setDraft = useCadStore((s) => s.setDraft);
  const setPendingTextContent = useCadStore((s) => s.setPendingTextContent);
  const setPendingArray = useCadStore((s) => s.setPendingArray);
  const setPendingRevolveAxis = useCadStore((s) => s.setPendingRevolveAxis);
  const setSelected = useCadStore((s) => s.setSelected);
  const statusMessage = useCadStore((s) => s.statusMessage);
  const msg = useMessages();

  const pointCount = draft?.points.length ?? 0;
  const prompt =
    draft && draft.kind === activeTool
      ? draftPrompt(activeTool, pointCount)
      : draftPrompt(activeTool, 0);

  const request = toolRequest(activeTool, {
    selectedCount: selectedIds.length,
    draftPointCount:
      draft && draft.kind === activeTool ? draft.points.length : 0,
    hasPendingText: pendingTextContent.trim().length > 0,
    hasPendingArray: !!pendingArray,
    hasPendingRevolveAxis: !!pendingRevolveAxis,
  });

  const guide = request?.guide ?? null;
  const step = request?.step ?? null;
  const stepIndex = guide?.stepIndex ?? 0;
  const stepCount = guide?.steps.length ?? 0;
  const canGoBack = !!guide && stepIndex > 0;
  const canGoNext = !!step?.input;

  useEffect(() => {
    if (activeTool !== "text" && activeTool !== "datumTag") return;
    setValue(pendingTextContent);
  }, [activeTool]);

  useEffect(() => {
    if (activeTool !== "array" || !pendingArray) return;
    setValue(`${pendingArray.cols} ${pendingArray.rows}`);
  }, [activeTool, pendingArray?.cols, pendingArray?.rows]);

  useEffect(() => {
    if (!request?.input) return;
    const id = window.setTimeout(() => popupInputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [
    request?.title,
    request?.input?.kind,
    stepIndex,
    activeTool,
    selectedIds.length,
    pendingArray?.cols,
    pendingArray?.rows,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (
        request?.input?.kind === "text" &&
        e.key.length === 1 &&
        !e.metaKey &&
        !e.ctrlKey
      ) {
        e.preventDefault();
        setValue((v) => v + e.key);
        popupInputRef.current?.focus();
        return;
      }

      if (
        request?.input &&
        request.input.kind !== "text" &&
        /^[0-9.<+-]$/.test(e.key)
      ) {
        e.preventDefault();
        setValue((v) => v + e.key);
        (popupInputRef.current ?? inputRef.current)?.focus();
        return;
      }
      if (
        draft &&
        draft.points.length === 1 &&
        /^[0-9.<+-]$/.test(e.key)
      ) {
        e.preventDefault();
        setValue((v) => v + e.key);
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft, request, setPendingTextContent]);

  const goBack = () => {
    if (!guide || stepIndex <= 0) return;
    const state = useCadStore.getState();
    const tool = state.activeTool;

    if (tool === "array") {
      if (stepIndex === 3) {
        // Spacing → Base
        state.setDraft(null);
        return;
      }
      if (stepIndex === 2) {
        // Base → Size (keep cols×rows visible in the field)
        const prev = pendingArray;
        state.setDraft(null);
        setPendingArray(null);
        if (prev) setValue(`${prev.cols} ${prev.rows}`);
        return;
      }
      if (stepIndex === 1) {
        // Size → Select
        setPendingArray(null);
        setValue("");
        setSelected([]);
        return;
      }
    }

    if (tool === "text" || tool === "datumTag") {
      // Place → Text (keep typed content in the field)
      setPendingTextContent("");
      return;
    }

    if (tool === "revolve") {
      if (stepIndex === 2) {
        setPendingRevolveAxis(null);
        setValue("");
        return;
      }
      if (stepIndex === 1) {
        setPendingRevolveAxis(null);
        setSelected([]);
        setValue("");
        return;
      }
    }

    if (
      tool === "offset" ||
      tool === "extrude" ||
      tool === "move" ||
      tool === "copy" ||
      tool === "rotate" ||
      tool === "mirror"
    ) {
      if (stepIndex >= 2) {
        const pts = state.draft?.points ?? [];
        const nextPts = pts.slice(0, -1);
        if (nextPts.length > 0) {
          state.setDraft({
            kind: tool,
            points: nextPts,
            refs: state.draft?.refs?.slice(0, -1),
          });
        } else {
          state.setDraft(null);
        }
        setValue("");
        return;
      }
      if (stepIndex === 1) {
        state.setDraft(null);
        setValue("");
        setSelected([]);
        return;
      }
    }

    if (
      tool === "line" ||
      tool === "rect" ||
      tool === "circle" ||
      tool === "dimension"
    ) {
      state.setDraft(null);
      setValue("");
    }
  };

  const submit = () => {
    const state = useCadStore.getState();
    const trimmed = value.trim();

    if (state.activeTool === "text" || state.activeTool === "datumTag") {
      if (state.activeTool === "text" && !trimmed) return;
      state.setPendingTextContent(trimmed || (state.activeTool === "datumTag" ? "A" : ""));
      popupInputRef.current?.blur();
      inputRef.current?.blur();
      return;
    }

    if (
      runCommandMacros(trimmed, {
        doc: state.doc,
        activeLayerId: state.activeLayerId,
        cursorWorld: state.cursorWorld,
        selectedIds: state.selectedIds,
        activeFeatureId: state.activeFeatureId,
        addCommittedEntity: state.addCommittedEntity,
        setSelected: state.setSelected,
        setActiveFeatureId: state.setActiveFeatureId,
        addExtrudeFromSelection: state.addExtrudeFromSelection,
        addPatternOnActive: state.addPatternOnActive,
        addFilletOnActive: state.addFilletOnActive,
        addChamferOnActive: state.addChamferOnActive,
        addShellOnActive: state.addShellOnActive,
        addMirrorOnActive: state.addMirrorOnActive,
        addPipeFromSelection: state.addPipeFromSelection,
        setStatusMessage: state.setStatusMessage,
        setMode: state.setMode,
        setTool: state.setTool,
      })
    ) {
      setValue("");
      return;
    }

    const scope = parameterScope(state.doc);
    const mm = (raw: string) => parseMmInput(raw, scope);
    const fieldNum = (id: string): number | null => {
      const raw = fieldValues[id];
      if (raw == null || raw.trim() === "") return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    };

    if (
      state.activeTool === "array" &&
      state.selectedIds.length > 0 &&
      (!state.draft || state.draft.points.length === 0) &&
      !state.pendingArray
    ) {
      const fx = fieldNum("countX");
      const fy = fieldNum("countY");
      const fromFields =
        fx != null && fy != null
          ? {
              cols: Math.max(1, Math.round(fx)),
              rows: Math.max(1, Math.round(fy)),
            }
          : null;
      const counts =
        fromFields && fromFields.cols * fromFields.rows >= 2
          ? fromFields
          : parseColsRows(trimmed);
      if (!counts) return;
      const sx = fieldNum("spacingX");
      const sy = fieldNum("spacingY");
      if (sx != null && sy != null && (sx !== 0 || sy !== 0)) {
        state.arraySelected(
          counts.cols,
          counts.rows,
          { x: 0, y: 0 },
          { x: sx, y: 0 },
          { x: 0, y: sy },
        );
        setValue("");
        setFieldValues({});
        return;
      }
      state.setPendingArray(counts);
      setValue(`${counts.cols} ${counts.rows}`);
      popupInputRef.current?.blur();
      inputRef.current?.blur();
      return;
    }

    if (state.activeTool === "offset" && state.selectedIds.length > 0) {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n === 0) return;
      state.offsetSelected(n);
      setValue("");
      return;
    }

    if (state.activeTool === "extrude" && state.selectedIds.length > 0) {
      const r = mm(trimmed);
      if (!r.ok || r.value <= 0) return;
      state.addExtrudeFromSelection(r.value, "none");
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "revolve" && state.selectedIds.length > 0) {
      const r = mm(trimmed);
      if (!r.ok || r.value <= 0) return;
      if (!state.pendingRevolveAxis) {
        state.setStatusMessage("Pick a sketch line as the revolve axis first");
        return;
      }
      state.addRevolveFromSelection(Math.min(360, r.value), "none");
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "fillet") {
      const r = mm(trimmed);
      if (!r.ok || r.value <= 0) return;
      state.addFilletOnActive(r.value);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "chamfer") {
      const r = mm(trimmed);
      if (!r.ok || r.value <= 0) return;
      state.addChamferOnActive(r.value);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "pattern") {
      const fx = fieldNum("countX");
      const fy = fieldNum("countY");
      const sx = fieldNum("spacingX");
      const sy = fieldNum("spacingY");
      const parts =
        fx != null && fy != null && sx != null && sy != null
          ? [fx, fy, sx, sy]
          : trimmed
              .split(/[\s,;]+/)
              .map(Number)
              .filter((n) => Number.isFinite(n));
      if (parts.length >= 4) {
        state.addPatternOnActive(
          Math.max(1, Math.round(parts[0]!)),
          Math.max(1, Math.round(parts[1]!)),
          parts[2]!,
          parts[3]!,
        );
        state.setTool("select");
        setValue("");
        setFieldValues({});
        return;
      }
      if (parts.length === 2) {
        state.addPatternOnActive(
          Math.max(1, Math.round(parts[0]!)),
          Math.max(1, Math.round(parts[1]!)),
          50,
          50,
        );
        state.setTool("select");
        setValue("");
        setFieldValues({});
        return;
      }
      return;
    }

    if (state.activeTool === "loft") {
      const sketchIds = listFeatures(state.doc)
        .filter((f) => f.kind === "sketch" && state.selectedIds.includes(f.id))
        .map((f) => f.id);
      const fromActive = listFeatures(state.doc)
        .filter((f) => f.kind === "sketch")
        .slice(-2)
        .map((f) => f.id);
      const ids = sketchIds.length >= 2 ? sketchIds : fromActive;
      state.addLoftFromSketches(ids);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "sweep") {
      const profileId =
        state.activeFeatureId &&
        state.doc.features?.[state.activeFeatureId]?.kind === "sketch"
          ? state.activeFeatureId
          : listFeatures(state.doc)
              .filter((f) => f.kind === "sketch")
              .at(-1)?.id;
      if (!profileId) return;
      const pathIds = state.selectedIds.filter((id) => state.doc.entities[id]);
      state.addSweepFromSelection(profileId, pathIds);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "pipe") {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) return;
      const pathIds = state.selectedIds.filter((id) => state.doc.entities[id]);
      state.addPipeFromSelection(pathIds, n);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "featureMirror") {
      const raw = trimmed.toLowerCase() || "front";
      const plane =
        raw === "top" || raw === "side" || raw === "front" ? raw : "front";
      state.addMirrorOnActive(plane);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "shell") {
      const r = mm(trimmed);
      if (!r.ok || Math.abs(r.value) < 1e-9) return;
      state.addShellOnActive(r.value);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "thicken") {
      const r = mm(trimmed);
      if (!r.ok || Math.abs(r.value) < 1e-9) return;
      state.addThickenOnActive(r.value);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "draft") {
      const r = mm(trimmed);
      if (!r.ok) return;
      state.addDraftOnActive(r.value);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "hole") {
      const parts = trimmed
        .split(/[\s,;]+/)
        .map((p) => mm(p))
        .filter((r): r is { ok: true; value: number } => r.ok);
      if (parts.length < 2) return;
      state.addHoleOnActive(parts[0]!.value, parts[1]!.value);
      state.setTool("select");
      setValue("");
      return;
    }

    if (state.activeTool === "faceOffset") {
      const r = mm(trimmed);
      if (!r.ok || Math.abs(r.value) < 1e-9) return;
      state.addFaceOffsetOnSelected(r.value);
      setValue("");
      return;
    }

    if (state.activeTool === "edgeMove") {
      const parts = trimmed
        .split(/[\s,;]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      if (parts.length < 3) return;
      state.addEdgeMoveOnSelected({
        x: parts[0]!,
        y: parts[1]!,
        z: parts[2]!,
      });
      setValue("");
      return;
    }

    if (state.activeTool === "imprint") {
      const r = mm(trimmed);
      if (!r.ok || Math.abs(r.value) < 1e-9) return;
      const sketchId =
        state.activeFeatureId &&
        state.doc.features?.[state.activeFeatureId]?.kind === "sketch"
          ? state.activeFeatureId
          : listFeatures(state.doc)
              .filter((f) => f.kind === "sketch")
              .at(-1)?.id;
      if (!sketchId) return;
      state.addImprintOnSelected(sketchId, r.value);
      setValue("");
      return;
    }

    if (state.activeTool === "surface") {
      const parts = trimmed.toLowerCase().split(/[\s,;]+/).filter(Boolean);
      const modeRaw = parts[0] || "ruled";
      const mode =
        modeRaw === "loft" ||
        modeRaw === "extrude" ||
        modeRaw === "ruled" ||
        modeRaw === "nurbs" ||
        modeRaw === "fill"
          ? modeRaw
          : "ruled";
      const depthMm = parts[1] != null ? Number(parts[1]) : undefined;
      const thicknessMm = parts[2] != null ? Number(parts[2]) : undefined;
      if (mode === "nurbs") {
        state.addSurfaceFromSketches("nurbs", [], {
          thicknessMm: Number.isFinite(depthMm) ? depthMm : undefined,
        });
        setValue("");
        return;
      }
      const selectedSketches = listFeatures(state.doc)
        .filter(
          (f) => f.kind === "sketch" && state.selectedIds.includes(f.id),
        )
        .map((f) => f.id);
      const need =
        mode === "extrude" || mode === "fill" ? 1 : 2;
      const fallback = listFeatures(state.doc)
        .filter((f) => f.kind === "sketch")
        .slice(-need)
        .map((f) => f.id);
      const ids =
        selectedSketches.length >= need ? selectedSketches : fallback;
      state.addSurfaceFromSketches(mode, ids, {
        depthMm: Number.isFinite(depthMm) ? depthMm : undefined,
        thicknessMm: Number.isFinite(thicknessMm)
          ? thicknessMm
          : mode === "fill" && Number.isFinite(depthMm)
            ? depthMm
            : undefined,
        fillDegree:
          mode === "fill" && Number.isFinite(depthMm) ? depthMm : undefined,
      });
      setValue("");
      return;
    }

    if (state.activeTool === "array" && state.pendingArray) {
      const sx = fieldNum("spacingX");
      const sy = fieldNum("spacingY");
      if (sx != null && sy != null && (sx !== 0 || sy !== 0)) {
        state.arraySelected(
          state.pendingArray.cols,
          state.pendingArray.rows,
          { x: 0, y: 0 },
          { x: sx, y: 0 },
          { x: 0, y: sy },
        );
        setValue("");
        setFieldValues({});
        return;
      }
    }

    const d = state.draft;
    if (!d || d.points.length !== 1) {
      setValue("");
      return;
    }
    const parsed = parseLengthAngle(value);
    if (!parsed) return;

    const origin = d.points[0]!;
    const end = pointFromLengthAngle(
      origin,
      parsed.length,
      parsed.angleDeg,
      state.cursorWorld,
    );

    const layer = state.doc.layers.find((l) => l.id === state.activeLayerId);
    if (!layer || layer.locked) return;

    if (d.kind === "array") {
      const counts = state.pendingArray;
      if (!counts) return;
      state.arraySelected(counts.cols, counts.rows, origin, end);
      setValue("");
      return;
    }

    if (d.kind === "move" || d.kind === "copy") {
      state.transformSelected(d.kind, origin, end);
      setDraft(null);
      setValue("");
      return;
    }

    const entity = entityFromTwoPoints(
      d.kind,
      origin,
      end,
      state.activeLayerId,
      Object.values(state.doc.entities),
    );
    if (!entity) return;
    addCommittedEntity(entity);
    setDraft(null);
    setValue("");
  };

  return (
    <>
      {request && guide && step && (
        <div
          className="tool-request-popup"
          role="dialog"
          aria-label={request.title}
        >
          <div className="tool-request-card">
            <div className="tool-request-header">
              <div className="tool-request-title">{request.title}</div>
              {stepCount > 1 && (
                <div className="tool-request-step-count" aria-live="polite">
                  Step {stepIndex + 1} of {stepCount}
                </div>
              )}
            </div>

            {stepCount > 1 && (
              <ol className="tool-request-steps" aria-label="Guide steps">
                {guide.steps.map((s, i) => (
                  <li
                    key={s.id}
                    className={cn(
                      "tool-request-step",
                      i === stepIndex && "is-current",
                      i < stepIndex && "is-done",
                    )}
                  >
                    <span className="tool-request-step-index" aria-hidden>
                      {i + 1}
                    </span>
                    <span className="tool-request-step-label">{s.label}</span>
                  </li>
                ))}
              </ol>
            )}

            <p className="tool-request-body">{step.body}</p>

            {step.input ? (
              <form
                className={
                  step.input.fields?.length
                    ? "tool-request-form tool-request-form--fields"
                    : "tool-request-form"
                }
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                {step.input.fields?.length ? (
                  <div className="tool-request-fields">
                    {step.input.fields.map((field, i) => (
                      <label key={field.id} className="tool-request-field">
                        <span>{field.label}</span>
                        <input
                          ref={i === 0 ? popupInputRef : undefined}
                          value={fieldValues[field.id] ?? ""}
                          placeholder={field.placeholder}
                          inputMode="decimal"
                          onChange={(e) =>
                            setFieldValues((prev) => ({
                              ...prev,
                              [field.id]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setFieldValues({});
                              setValue("");
                              setDraft(null);
                              (e.target as HTMLInputElement).blur();
                            }
                          }}
                          aria-label={field.label}
                        />
                      </label>
                    ))}
                  </div>
                ) : (
                  <input
                    ref={popupInputRef}
                    value={value}
                    placeholder={step.input.placeholder}
                    onChange={(e) => {
                      setValue(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setValue("");
                        if (step.input?.kind === "text") {
                          setPendingTextContent("");
                        }
                        setDraft(null);
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    aria-label={`${request.title} ${step.label} input`}
                  />
                )}
                <button type="submit">
                  {step.input.kind === "text"
                    ? stepIndex < stepCount - 1
                      ? "Next"
                      : "Ready"
                    : "Next"}
                </button>
              </form>
            ) : (
              <p className="tool-request-hint">
                {step.awaitingSelection
                  ? "Click or drag on the canvas to select — tool stays active"
                  : "Complete this step on the canvas to continue"}
              </p>
            )}

            {stepCount > 1 && (
              <div className="tool-request-nav">
                <button
                  type="button"
                  className="tool-request-nav-btn"
                  disabled={!canGoBack}
                  onClick={goBack}
                >
                  <ChevronLeft size={14} aria-hidden />
                  Back
                </button>
                <button
                  type="button"
                  className="tool-request-nav-btn tool-request-nav-btn--primary"
                  disabled={!canGoNext}
                  title={
                    canGoNext
                      ? "Confirm this step"
                      : "Finish this step on the canvas"
                  }
                  onClick={() => {
                    if (canGoNext) submit();
                  }}
                >
                  Next
                  <ChevronRight size={14} aria-hidden />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      <div className="command-line">
        <span className="command-prompt">{prompt}</span>
        <input
          ref={inputRef}
          value={value}
          placeholder={
            pointCount === 1
              ? "e.g. 100 or 100<45  Enter"
              : request?.input
                ? request.input.placeholder
                : "Type while drawing…"
          }
          onChange={(e) => {
            const next = e.target.value;
            setValue(next);
            if (activeTool === "text" || activeTool === "datumTag")
              setPendingTextContent(next);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape") {
              setValue("");
              if (activeTool === "text" || activeTool === "datumTag")
                setPendingTextContent("");
              setDraft(null);
              (e.target as HTMLInputElement).blur();
            }
          }}
          aria-label={msg.ui.commandLine}
        />
        {cursorWorld && draft?.points[0] && (
          <span className="command-hint">
            Δ{" "}
            {Math.hypot(
              cursorWorld.x - draft.points[0].x,
              cursorWorld.y - draft.points[0].y,
            ).toFixed(2)}{" "}
            mm
          </span>
        )}
        {!draft && statusMessage && (
          <span className="command-hint" title={statusMessage}>
            {statusMessage}
          </span>
        )}
        {!draft && activeLayerId && !request && !statusMessage && (
          <span className="command-hint muted">⌘K commands</span>
        )}
      </div>
    </>
  );
}
