import { useRef, useState } from "react";
import { PanelRightClose } from "lucide-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Panel,
  PanelBody,
  PanelCollapse,
  PanelField,
  PanelHeader,
} from "../components/ui/panel";
import { SelectNative } from "../components/ui/select-native";
import { constraintLabel } from "../domain/constraints";
import {
  formatAreaMm2,
  formatLengthMm,
  formatVec3,
  formatVolumeMm3,
  inspectMultiSelection,
  inspectSelection,
  type InspectorBodyView,
  type InspectorFaceView,
  type InspectorMultiView,
  type InspectorSketchView,
} from "../domain/inspectorSelection";
import {
  applyEntityField,
  fieldsForEntity,
  formatFieldValue,
  parseFieldInput,
  type EntityField,
  type EntityFieldKind,
} from "../domain/entityEdit";
import {
  entityAcceptsMaterial,
  resolveEntityMaterial,
} from "../domain/materials";
import { GDT_CHARACTERISTICS, normalizeDatumLetter } from "../domain/gdt";
import type {
  CadConstraint,
  CadEntity,
  DimensionTolerance,
  GdtCharacteristic,
  GdtDatumRef,
  GdtMaterialCondition,
  LineStyle,
  Unit,
} from "../domain/types";
import { STROKE_WIDTH_PRESETS_MM } from "../domain/types";
import { useMessages } from "../i18n";
import { useCadStore } from "../store/cadStore";
import { groupGeomFields } from "./inspectorLayout";
import { MaterialRow } from "./MaterialPicker";
import { SheetControls } from "./SheetControls";

function constraintTouches(
  c: CadConstraint,
  selectedIds: string[],
): boolean {
  if (c.type === "coincident" || c.type === "distance") {
    return (
      selectedIds.includes(c.a.entityId) ||
      selectedIds.includes(c.b.entityId)
    );
  }
  if (c.type === "horizontal" || c.type === "vertical") {
    return selectedIds.includes(c.entityId);
  }
  if (c.type === "tangent") {
    return (
      selectedIds.includes(c.lineEntityId) ||
      selectedIds.includes(c.circleEntityId)
    );
  }
  return (
    selectedIds.includes(c.aEntityId) ||
    selectedIds.includes(c.bEntityId)
  );
}

function Readout({ value }: { value: string }) {
  return (
    <span className="inspector-readout" title={value}>
      {value}
    </span>
  );
}

/**
 * Local-draft numeric field: Enter / blur apply, Escape reverts.
 * Invalid or meaningless values are rejected and the last good display restored.
 */
function DimInput({
  value,
  kind,
  unit,
  onCommit,
  "aria-label": ariaLabel,
}: {
  value: number;
  kind: EntityFieldKind;
  unit: Unit;
  onCommit: (parsed: number) => boolean;
  "aria-label"?: string;
}) {
  const display = formatFieldValue(value, kind, unit);
  const [text, setText] = useState(display);
  const [focused, setFocused] = useState(false);
  const cancelRef = useRef(false);

  const commit = () => {
    const parsed = parseFieldInput(text, kind, unit);
    if (parsed == null) {
      setText(display);
      return;
    }
    const same =
      kind === "angle" || kind === "raw"
        ? parsed === value
        : Math.abs(parsed - value) < 1e-9;
    if (same) {
      setText(display);
      return;
    }
    if (!onCommit(parsed)) setText(display);
  };

  return (
    <Input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      className="inspector-num"
      value={focused ? text : display}
      onFocus={() => {
        cancelRef.current = false;
        setText(display);
        setFocused(true);
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (cancelRef.current) {
          cancelRef.current = false;
          setText(display);
        } else {
          commit();
        }
        setFocused(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancelRef.current = true;
          setText(display);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

type ToleranceKind = DimensionTolerance["kind"] | "none";

function toleranceKindOf(t: DimensionTolerance | undefined): ToleranceKind {
  return t?.kind ?? "none";
}

function defaultTolerance(
  kind: ToleranceKind,
  measuredMm: number,
): DimensionTolerance | undefined {
  switch (kind) {
    case "none":
      return undefined;
    case "symmetric":
      return { kind: "symmetric", value: 0.1 };
    case "deviation":
      return { kind: "deviation", upper: 0.1, lower: -0.1 };
    case "limits":
      return {
        kind: "limits",
        upper: Math.round((measuredMm + 0.1) * 1000) / 1000,
        lower: Math.round((measuredMm - 0.1) * 1000) / 1000,
      };
    case "fit":
      return { kind: "fit", designation: "H7" };
  }
}

function DimensionToleranceFields({
  entity,
  unit,
}: {
  entity: Extract<CadEntity, { type: "dimension" }>;
  unit: Unit;
}) {
  const applyEntityUpdate = useCadStore((s) => s.applyEntityUpdate);
  const msg = useMessages();
  const kind = toleranceKindOf(entity.tolerance);
  const measured = Math.hypot(
    entity.to.x - entity.from.x,
    entity.to.y - entity.from.y,
  );

  const setTolerance = (next: DimensionTolerance | undefined) => {
    applyEntityUpdate({ ...entity, tolerance: next });
  };

  const commitNumber = (
    field: "value" | "upper" | "lower",
    parsed: number,
  ): boolean => {
    if (!Number.isFinite(parsed)) return false;
    const current = entity.tolerance;
    if (!current || current.kind === "none") return false;
    if (current.kind === "symmetric" && field === "value") {
      if (parsed < 0) return false;
      setTolerance({ kind: "symmetric", value: parsed });
      return true;
    }
    if (
      (current.kind === "deviation" || current.kind === "limits") &&
      (field === "upper" || field === "lower")
    ) {
      setTolerance({ ...current, [field]: parsed });
      return true;
    }
    if (current.kind === "fit" && (field === "upper" || field === "lower")) {
      setTolerance({
        ...current,
        upper: field === "upper" ? parsed : (current.upper ?? 0),
        lower: field === "lower" ? parsed : (current.lower ?? 0),
      });
      return true;
    }
    return false;
  };

  return (
    <div className="dimension-tolerance">
      <PanelField label={msg.ui.tolerance} className="px-0">
        <SelectNative
          aria-label={msg.ui.tolerance}
          value={kind}
          onChange={(e) =>
            setTolerance(defaultTolerance(e.target.value as ToleranceKind, measured))
          }
        >
          <option value="none">{msg.ui.toleranceNone}</option>
          <option value="symmetric">{msg.ui.toleranceSymmetric}</option>
          <option value="deviation">{msg.ui.toleranceDeviation}</option>
          <option value="limits">{msg.ui.toleranceLimits}</option>
          <option value="fit">{msg.ui.toleranceFit}</option>
        </SelectNative>
      </PanelField>
      {kind === "symmetric" && entity.tolerance?.kind === "symmetric" && (
        <PanelField label={msg.ui.toleranceValue} className="px-0">
          <DimInput
            value={entity.tolerance.value}
            kind="length"
            unit={unit}
            aria-label={msg.ui.toleranceValue}
            onCommit={(parsed) => commitNumber("value", parsed)}
          />
        </PanelField>
      )}
      {(kind === "deviation" || kind === "limits") &&
        (entity.tolerance?.kind === "deviation" ||
          entity.tolerance?.kind === "limits") && (
          <div className="inspector-pair">
            <PanelField label={msg.ui.toleranceUpper} className="px-0">
              <DimInput
                value={entity.tolerance.upper}
                kind={kind === "limits" ? "length" : "signed"}
                unit={unit}
                aria-label={msg.ui.toleranceUpper}
                onCommit={(parsed) => commitNumber("upper", parsed)}
              />
            </PanelField>
            <PanelField label={msg.ui.toleranceLower} className="px-0">
              <DimInput
                value={entity.tolerance.lower}
                kind={kind === "limits" ? "length" : "signed"}
                unit={unit}
                aria-label={msg.ui.toleranceLower}
                onCommit={(parsed) => commitNumber("lower", parsed)}
              />
            </PanelField>
          </div>
        )}
      {kind === "fit" && entity.tolerance?.kind === "fit" && (
        <>
          <PanelField label={msg.ui.toleranceDesignation} className="px-0">
            <Input
              aria-label={msg.ui.toleranceDesignation}
              value={entity.tolerance.designation}
              onChange={(ev) =>
                setTolerance({
                  ...entity.tolerance!,
                  kind: "fit",
                  designation: ev.target.value,
                })
              }
            />
          </PanelField>
          <div className="inspector-pair">
            <PanelField label={msg.ui.toleranceUpper} className="px-0">
              <DimInput
                value={entity.tolerance.upper ?? 0}
                kind="signed"
                unit={unit}
                aria-label={msg.ui.toleranceUpper}
                onCommit={(parsed) => commitNumber("upper", parsed)}
              />
            </PanelField>
            <PanelField label={msg.ui.toleranceLower} className="px-0">
              <DimInput
                value={entity.tolerance.lower ?? 0}
                kind="signed"
                unit={unit}
                aria-label={msg.ui.toleranceLower}
                onCommit={(parsed) => commitNumber("lower", parsed)}
              />
            </PanelField>
          </div>
        </>
      )}
    </div>
  );
}

const GDT_LABEL_KEY: Record<GdtCharacteristic, string> = {
  straightness: "gdtStraightness",
  flatness: "gdtFlatness",
  circularity: "gdtCircularity",
  cylindricity: "gdtCylindricity",
  profileOfLine: "gdtProfileOfLine",
  profileOfSurface: "gdtProfileOfSurface",
  angularity: "gdtAngularity",
  parallelism: "gdtParallelism",
  perpendicularity: "gdtPerpendicularity",
  position: "gdtPosition",
  concentricity: "gdtConcentricity",
  symmetry: "gdtSymmetry",
  circularRunout: "gdtCircularRunout",
  totalRunout: "gdtTotalRunout",
};

function GdtFrameFields({
  entity,
  unit,
}: {
  entity: Extract<CadEntity, { type: "gdtFrame" }>;
  unit: Unit;
}) {
  const applyEntityUpdate = useCadStore((s) => s.applyEntityUpdate);
  const msg = useMessages();

  const setRef = (
    field: "primary" | "secondary" | "tertiary",
    next: GdtDatumRef | undefined,
  ) => {
    applyEntityUpdate({ ...entity, [field]: next });
  };

  const patchRef = (
    field: "primary" | "secondary" | "tertiary",
    letter: string,
    materialCondition: GdtMaterialCondition | undefined,
  ) => {
    const trimmed = normalizeDatumLetter(letter);
    if (!trimmed) {
      setRef(field, undefined);
      return;
    }
    setRef(field, {
      letter: trimmed,
      ...(materialCondition ? { materialCondition } : {}),
    });
  };

  return (
    <div className="gdt-frame-fields">
      <PanelField label={msg.ui.gdtCharacteristic} className="px-0">
        <SelectNative
          aria-label={msg.ui.gdtCharacteristic}
          value={entity.characteristic}
          onChange={(e) =>
            applyEntityUpdate({
              ...entity,
              characteristic: e.target.value as GdtCharacteristic,
            })
          }
        >
          {GDT_CHARACTERISTICS.map((c) => (
            <option key={c} value={c}>
              {msg.ui[GDT_LABEL_KEY[c]] ?? c}
            </option>
          ))}
        </SelectNative>
      </PanelField>
      <PanelField label={msg.ui.gdtValue} className="px-0">
        <DimInput
          value={entity.value}
          kind="length"
          unit={unit}
          aria-label={msg.ui.gdtValue}
          onCommit={(parsed) => {
            if (!(parsed > 0)) return false;
            applyEntityUpdate({ ...entity, value: parsed });
            return true;
          }}
        />
      </PanelField>
      <div className="inspector-pair">
        <PanelField label={msg.ui.gdtDiameter} className="px-0">
          <SelectNative
            aria-label={msg.ui.gdtDiameter}
            value={entity.diameter ? "yes" : "no"}
            onChange={(e) =>
              applyEntityUpdate({
                ...entity,
                diameter: e.target.value === "yes" ? true : undefined,
              })
            }
          >
            <option value="no">{msg.ui.gdtNo}</option>
            <option value="yes">{msg.ui.gdtYes}</option>
          </SelectNative>
        </PanelField>
        <PanelField label={msg.ui.gdtMaterial} className="px-0">
          <SelectNative
            aria-label={msg.ui.gdtMaterial}
            value={entity.materialCondition ?? "none"}
            onChange={(e) => {
              const v = e.target.value;
              applyEntityUpdate({
                ...entity,
                materialCondition:
                  v === "mmc" || v === "lmc" ? v : undefined,
              });
            }}
          >
            <option value="none">{msg.ui.gdtMaterialNone}</option>
            <option value="mmc">{msg.ui.gdtMmc}</option>
            <option value="lmc">{msg.ui.gdtLmc}</option>
          </SelectNative>
        </PanelField>
      </div>
      {(
        [
          ["primary", entity.primary, msg.ui.gdtPrimary],
          ["secondary", entity.secondary, msg.ui.gdtSecondary],
          ["tertiary", entity.tertiary, msg.ui.gdtTertiary],
        ] as const
      ).map(([field, ref, label]) => (
        <div key={field} className="inspector-pair">
          <PanelField label={label} className="px-0">
            <Input
              aria-label={label}
              value={ref?.letter ?? ""}
              onChange={(ev) =>
                patchRef(
                  field,
                  ev.target.value,
                  ref?.materialCondition,
                )
              }
            />
          </PanelField>
          <PanelField label={msg.ui.gdtMaterial} className="px-0">
            <SelectNative
              aria-label={`${label} ${msg.ui.gdtMaterial}`}
              value={ref?.materialCondition ?? "none"}
              disabled={!ref}
              onChange={(e) => {
                const v = e.target.value;
                if (!ref) return;
                patchRef(
                  field,
                  ref.letter,
                  v === "mmc" || v === "lmc" ? v : undefined,
                );
              }}
            >
              <option value="none">{msg.ui.gdtMaterialNone}</option>
              <option value="mmc">{msg.ui.gdtMmc}</option>
              <option value="lmc">{msg.ui.gdtLmc}</option>
            </SelectNative>
          </PanelField>
        </div>
      ))}
    </div>
  );
}

function DatumTagFields({
  entity,
}: {
  entity: Extract<CadEntity, { type: "datumTag" }>;
}) {
  const applyEntityUpdate = useCadStore((s) => s.applyEntityUpdate);
  const msg = useMessages();
  return (
    <div className="datum-tag-fields">
      <PanelField label={msg.ui.gdtLetter} className="px-0">
        <Input
          aria-label={msg.ui.gdtLetter}
          value={entity.letter}
          onChange={(ev) => {
            const letter = normalizeDatumLetter(ev.target.value);
            applyEntityUpdate({ ...entity, letter });
          }}
        />
      </PanelField>
      <PanelField label={msg.ui.gdtFilled} className="px-0">
        <SelectNative
          aria-label={msg.ui.gdtFilled}
          value={entity.filled === false ? "hollow" : "filled"}
          onChange={(e) =>
            applyEntityUpdate({
              ...entity,
              filled: e.target.value === "hollow" ? false : undefined,
            })
          }
        >
          <option value="filled">{msg.ui.gdtFilledSolid}</option>
          <option value="hollow">{msg.ui.gdtFilledHollow}</option>
        </SelectNative>
      </PanelField>
    </div>
  );
}

function EntityGeomFields({
  entity,
  unit,
}: {
  entity: CadEntity;
  unit: Unit;
}) {
  const applyEntityUpdate = useCadStore((s) => s.applyEntityUpdate);
  const groups = groupGeomFields(fieldsForEntity(entity));

  const commitField = (field: EntityField, parsed: number): boolean => {
    const next = applyEntityField(entity, field.id, parsed);
    if (!next) return false;
    applyEntityUpdate(next);
    return true;
  };

  const renderField = (field: EntityField) => (
    <PanelField key={field.id} label={field.label} className="px-0">
      <DimInput
        value={field.value}
        kind={field.kind}
        unit={unit}
        aria-label={field.label}
        onCommit={(parsed) => commitField(field, parsed)}
      />
    </PanelField>
  );

  return (
    <>
      {groups.map((group) =>
        group.length === 2 ? (
          <div key={group[0]!.id} className="inspector-pair">
            {group.map(renderField)}
          </div>
        ) : (
          renderField(group[0]!)
        ),
      )}
    </>
  );
}

function ColorRow({
  value,
  custom,
  onChange,
  onReset,
}: {
  value: string;
  custom: boolean;
  onChange: (hex: string) => void;
  onReset: () => void;
}) {
  return (
    <div className="body-color-row">
      <input
        type="color"
        className="swatch-input"
        value={value}
        title="Color"
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="body-color-reset"
        disabled={!custom}
        onClick={onReset}
      >
        Reset color
      </button>
    </div>
  );
}

function planeLabel(plane: InspectorSketchView["plane"]): string {
  if (plane === "top") return "Top";
  if (plane === "front") return "Front";
  if (plane === "side") return "Side";
  return "Custom";
}

function faceTypeLabel(type: InspectorFaceView["type"]): string {
  if (type === "planar") return "Planar";
  if (type === "cylindrical") return "Cylindrical";
  return "Other";
}

function BodyInspect({
  view,
  unit,
}: {
  view: InspectorBodyView;
  unit: Unit;
}) {
  const setBodyColor = useCadStore((s) => s.setBodyColor);
  const setBodyMaterial = useCadStore((s) => s.setBodyMaterial);
  const msg = useMessages();
  return (
    <div className="entity-card">
      <div className="entity-card-head">
        <strong>Body</strong>
      </div>
      <PanelField label="Name" className="px-0">
        <Readout value={view.name} />
      </PanelField>
      <PanelField label="Source" className="px-0">
        <Readout value={view.source?.name ?? "—"} />
      </PanelField>
      <div className="inspector-pair">
        <PanelField label="Volume" className="px-0">
          <Readout
            value={
              view.volumeMm3 != null
                ? formatVolumeMm3(view.volumeMm3, unit)
                : "—"
            }
          />
        </PanelField>
        <PanelField label="Area" className="px-0">
          <Readout
            value={
              view.areaMm2 != null ? formatAreaMm2(view.areaMm2, unit) : "—"
            }
          />
        </PanelField>
      </div>
      <PanelField label="Box" className="px-0">
        <Readout
          value={
            view.bboxMm
              ? `${formatLengthMm(view.bboxMm.x, unit)} × ${formatLengthMm(view.bboxMm.y, unit)} × ${formatLengthMm(view.bboxMm.z, unit)}`
              : "—"
          }
        />
      </PanelField>
      <PanelField label="Faces" className="px-0">
        <Readout
          value={view.faceCount != null ? String(view.faceCount) : "—"}
        />
      </PanelField>
      <PanelField label={msg.ui.material} className="px-0">
        <MaterialRow
          assigned={view.material}
          color={view.color}
          colorIsCustom={view.colorIsCustom}
          massKg={view.estimatedMassKg}
          libraryUrl={view.material?.libraryUrl}
          onAssign={(m) => setBodyMaterial(view.featureId, m)}
          onColor={(hex) => setBodyColor(view.featureId, hex)}
          onResetColor={() => setBodyColor(view.featureId, null)}
        />
      </PanelField>
    </div>
  );
}

function FaceInspect({
  view,
  unit,
}: {
  view: InspectorFaceView;
  unit: Unit;
}) {
  const setFaceColor = useCadStore((s) => s.setFaceColor);
  const resetAppearanceColor = useCadStore((s) => s.resetAppearanceColor);
  const requestSketchOnSelectedFace = useCadStore(
    (s) => s.requestSketchOnSelectedFace,
  );
  const sceneCount = useCadStore((s) => s.sceneSelection.length);
  return (
    <div className="entity-card">
      <div className="entity-card-head">
        <strong>Face</strong>
      </div>
      <div className="inspector-pair">
        <PanelField label="Type" className="px-0">
          <Readout
            value={
              view.type === "other" && view.surfaceKind !== "unknown"
                ? `Other (${view.surfaceKind})`
                : faceTypeLabel(view.type)
            }
          />
        </PanelField>
        <PanelField label="Area" className="px-0">
          <Readout
            value={
              view.areaMm2 != null ? formatAreaMm2(view.areaMm2, unit) : "—"
            }
          />
        </PanelField>
      </div>
      {view.type === "planar" && (
        <PanelField label="Normal" className="px-0">
          <Readout value={view.normal ? formatVec3(view.normal) : "—"} />
        </PanelField>
      )}
      {view.type === "cylindrical" && (
        <PanelField label="Radius" className="px-0">
          <Readout
            value={
              view.radiusMm != null ? formatLengthMm(view.radiusMm, unit) : "—"
            }
          />
        </PanelField>
      )}
      <div className="inspector-pair">
        <PanelField label="Parent" className="px-0">
          <Readout value={view.parentName} />
        </PanelField>
        <PanelField label="Color" className="px-0">
          <ColorRow
            value={view.color}
            custom={view.colorIsCustom}
            onChange={(hex) =>
              setFaceColor(view.featureId, view.faceKey, hex)
            }
            onReset={() =>
              resetAppearanceColor(view.featureId, view.faceKey)
            }
          />
        </PanelField>
      </div>
      {sceneCount <= 1 && (
        <div className="inspector-action">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!view.planar}
            title={view.planar ? undefined : "Face is not flat"}
            onClick={() => requestSketchOnSelectedFace()}
          >
            Sketch on this face
          </Button>
        </div>
      )}
    </div>
  );
}

function MultiInspect({
  view,
  unit,
}: {
  view: InspectorMultiView;
  unit: Unit;
}) {
  const setSceneAppearance = useCadStore((s) => s.setSceneAppearance);
  const setSceneMaterial = useCadStore((s) => s.setSceneMaterial);
  const msg = useMessages();
  const parts = [
    view.bodyCount
      ? `${view.bodyCount} ${view.bodyCount === 1 ? "body" : "bodies"}`
      : null,
    view.faceCount
      ? `${view.faceCount} ${view.faceCount === 1 ? "face" : "faces"}`
      : null,
    view.sketchCount
      ? `${view.sketchCount} ${view.sketchCount === 1 ? "sketch" : "sketches"}`
      : null,
  ].filter(Boolean);
  return (
    <div className="entity-card">
      <div className="entity-card-head">
        <strong>Selection</strong>
      </div>
      <PanelField label="Items" className="px-0">
        <Readout value={parts.join(" · ") || "—"} />
      </PanelField>
      {view.bodyCount > 0 && (
        <>
          <PanelField label="Volume" className="px-0">
            <Readout
              value={
                view.volumeMm3 != null
                  ? formatVolumeMm3(view.volumeMm3, unit)
                  : "—"
              }
            />
          </PanelField>
          <PanelField label="Box" className="px-0">
            <Readout
              value={
                view.bboxMm
                  ? `${formatLengthMm(view.bboxMm.x, unit)} × ${formatLengthMm(view.bboxMm.y, unit)} × ${formatLengthMm(view.bboxMm.z, unit)}`
                  : "—"
              }
            />
          </PanelField>
        </>
      )}
      {view.canAssignMaterial && (
        <PanelField label={msg.ui.material} className="px-0">
          <MaterialRow
            assigned={view.material}
            color={view.color}
            colorIsCustom={view.colorIsCustom}
            massKg={view.estimatedMassKg}
            onAssign={(m) => setSceneMaterial(m)}
            onColor={(hex) => setSceneAppearance(hex)}
            onResetColor={() => setSceneAppearance(null)}
          />
        </PanelField>
      )}
      {view.canColor && !view.canAssignMaterial && (
        <PanelField label="Color" className="px-0">
          <ColorRow
            value={view.color}
            custom={view.colorIsCustom}
            onChange={(hex) => setSceneAppearance(hex)}
            onReset={() => setSceneAppearance(null)}
          />
        </PanelField>
      )}
    </div>
  );
}

function SketchInspect({
  view,
  unit,
}: {
  view: InspectorSketchView;
  unit: Unit;
}) {
  const plane = planeLabel(view.plane);
  const planeDetail =
    view.plane === "custom" && view.frameOrigin
      ? `${plane} · origin ${formatVec3(view.frameOrigin)}`
      : `${plane} · offset ${formatLengthMm(view.offsetMm, unit)}`;
  return (
    <div className="entity-card">
      <div className="entity-card-head">
        <strong>Sketch</strong>
      </div>
      <PanelField label="Name" className="px-0">
        <Readout value={view.name} />
      </PanelField>
      <PanelField label="Plane" className="px-0">
        <Readout value={`${view.layerName} · ${planeDetail}`} />
      </PanelField>
      <div className="inspector-stats">
        <div className="inspector-stat" title="Entities">
          <span className="inspector-stat-k">Ent</span>
          <span className="inspector-stat-v">{view.entityCount}</span>
        </div>
        <div className="inspector-stat" title="Closed profiles">
          <span className="inspector-stat-k">Closed</span>
          <span className="inspector-stat-v">{view.closedProfileCount}</span>
        </div>
        <div className="inspector-stat" title="Dimensions">
          <span className="inspector-stat-k">Dim</span>
          <span className="inspector-stat-v">{view.dimensionCount}</span>
        </div>
        <div className="inspector-stat" title="Constraints">
          <span className="inspector-stat-k">Con</span>
          <span className="inspector-stat-v">{view.constraintCount}</span>
        </div>
      </div>
    </div>
  );
}

export function Inspector() {
  const doc = useCadStore((s) => s.doc);
  const selectedIds = useCadStore((s) => s.selectedIds);
  const sceneSelection = useCadStore((s) => s.sceneSelection);
  const activeFeatureId = useCadStore((s) => s.activeFeatureId);
  const selectedFace = useCadStore((s) => s.selectedFace);
  const selectedFaceInfo = useCadStore((s) => s.selectedFaceInfo);
  const planViewMeshes = useCadStore((s) => s.planViewMeshes);
  const bodyMassById = useCadStore((s) => s.bodyMassById);
  const renameDoc = useCadStore((s) => s.renameDoc);
  const setEntityLineStyle = useCadStore((s) => s.setEntityLineStyle);
  const setEntityStroke = useCadStore((s) => s.setEntityStroke);
  const setSceneMaterial = useCadStore((s) => s.setSceneMaterial);
  const setEntityMaterial = useCadStore((s) => s.setEntityMaterial);
  const removeConstraint = useCadStore((s) => s.removeConstraint);
  const updateConstraint = useCadStore((s) => s.updateConstraint);
  const resolveConstraints = useCadStore((s) => s.resolveConstraints);
  const applyEntityUpdate = useCadStore((s) => s.applyEntityUpdate);
  const toggleInspector = useCadStore((s) => s.toggleInspector);
  const msg = useMessages();

  const selected = selectedIds
    .map((id) => doc.entities[id])
    .filter(Boolean);

  const relatedConstraints = (doc.constraints ?? []).filter((c) =>
    constraintTouches(c, selectedIds),
  );

  const inspectInput = {
    doc,
    activeFeatureId,
    selectedFace,
    selectedFaceInfo,
    selectedIds,
    meshes: planViewMeshes,
    bodyMassById,
  };
  const inspect =
    sceneSelection.length > 1
      ? inspectMultiSelection(sceneSelection, inspectInput)
      : inspectSelection(inspectInput);

  return (
    <Panel className="inspector">
      <PanelHeader
        title={msg.ui.inspector}
        className="inspector-header"
        actions={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6 text-[var(--muted)]"
            onClick={toggleInspector}
            title={msg.ui.hideInspector}
            aria-label={msg.ui.hideInspector}
          >
            <PanelRightClose size={14} />
          </Button>
        }
      />
      <PanelBody className="inspector-body">
        <PanelCollapse title={msg.ui.document}>
          <div className="inspector-pair">
            <PanelField label={msg.ui.name} className="px-0">
              <Input
                value={doc.name}
                onChange={(e) => renameDoc(e.target.value)}
              />
            </PanelField>
            <PanelField label={msg.ui.unit} className="px-0">
              <Input value={doc.unit} readOnly />
            </PanelField>
          </div>
        </PanelCollapse>
        <SheetControls />
        {inspect.kind === "multi" && (
          <MultiInspect view={inspect} unit={doc.unit} />
        )}
        {inspect.kind === "body" && (
          <BodyInspect view={inspect} unit={doc.unit} />
        )}
        {inspect.kind === "face" && (
          <FaceInspect view={inspect} unit={doc.unit} />
        )}
        {inspect.kind === "sketch" && (
          <SketchInspect view={inspect} unit={doc.unit} />
        )}
        {selected.length === 0 && inspect.kind === "none" && (
          <p className="inspector-empty">
            {msg.ui.selectEntity}
          </p>
        )}
        {selected.length > 0 && (
          <div className="inspector-stroke">
            <PanelField label={msg.ui.lineStyle} className="px-0">
              <SelectNative
                value={selected[0]!.lineStyle ?? "solid"}
                onChange={(e) =>
                  setEntityLineStyle(
                    selectedIds,
                    e.target.value as LineStyle,
                  )
                }
              >
                <option value="solid">Solid</option>
                <option value="dashed">Dashed</option>
                <option value="center">Center</option>
              </SelectNative>
            </PanelField>
            <PanelField label={msg.ui.thickness} className="px-0">
              <SelectNative
                value={String(selected[0]!.strokeWidthMm ?? 0.25)}
                onChange={(e) =>
                  setEntityStroke(selectedIds, {
                    strokeWidthMm: Number(e.target.value),
                  })
                }
              >
                {STROKE_WIDTH_PRESETS_MM.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </SelectNative>
            </PanelField>
            <PanelField label={msg.ui.color} className="px-0">
              <Input
                type="color"
                className="swatch-input cursor-pointer"
                value={selected[0]!.stroke ?? "#1a1a1a"}
                onChange={(e) =>
                  setEntityStroke(selectedIds, { stroke: e.target.value })
                }
              />
            </PanelField>
          </div>
        )}
        {(() => {
          const closed = selected.filter(
            (e): e is CadEntity => !!e && entityAcceptsMaterial(e),
          );
          if (closed.length === 0) return null;
          const first = closed[0]!;
          const assigned = resolveEntityMaterial(first);
          const shared = closed.every(
            (e) => (e.materialId ?? null) === (first.materialId ?? null),
          );
          const color = assigned?.color ?? first.stroke ?? "#1a1a1a";
          return (
            <div className="entity-card">
              <PanelField label={msg.ui.material} className="px-0">
                <MaterialRow
                  assigned={shared ? assigned : null}
                  color={color}
                  colorIsCustom={false}
                  libraryUrl={assigned?.libraryUrl}
                  onAssign={(m) => {
                    if (closed.length === 1) setEntityMaterial(first.id, m);
                    else setSceneMaterial(m);
                  }}
                  onColor={(hex) =>
                    setEntityStroke(
                      closed.map((e) => e.id),
                      { stroke: hex },
                    )
                  }
                  onResetColor={() =>
                    setEntityStroke(
                      closed.map((e) => e.id),
                      { stroke: undefined },
                    )
                  }
                />
              </PanelField>
            </div>
          );
        })()}
        {selected.map((e) => (
          <div key={e!.id} className="entity-card">
            <div className="entity-card-head">
              <strong>{e!.type}</strong>
              <code>{e!.id}</code>
            </div>
            {e!.type === "dimension" && e.shownText?.trim() ? (
              <pre>
                {`${e.shownText} (measured ${Math.hypot(e.to.x - e.from.x, e.to.y - e.from.y).toFixed(2)} mm)`}
              </pre>
            ) : null}
            {e!.type === "dimension" ? (
              <DimensionToleranceFields entity={e} unit={doc.unit} />
            ) : null}
            {e!.type === "gdtFrame" ? (
              <GdtFrameFields entity={e} unit={doc.unit} />
            ) : null}
            {e!.type === "datumTag" ? <DatumTagFields entity={e} /> : null}
            {e!.type === "polyline" && (
              <pre>
                {`${e.vertices.length} verts · ${e.closed ? "closed" : "open"}`}
              </pre>
            )}
            {e!.type === "spline" && (
              <pre>{`${e.controlPoints.length} control points`}</pre>
            )}
            {e!.type === "text" && (
              <PanelField label={msg.ui.content} className="px-0">
                <Input
                  value={e.content}
                  onChange={(ev) =>
                    applyEntityUpdate({ ...e, content: ev.target.value })
                  }
                />
              </PanelField>
            )}
            <EntityGeomFields entity={e!} unit={doc.unit} />
          </div>
        ))}
        {(doc.constraints?.length ?? 0) > 0 && (
          <div className="entity-card">
            <div className="entity-card-head">
              <strong>Constraints</strong>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="inspector-mini-btn"
                onClick={resolveConstraints}
              >
                Resolve
              </Button>
            </div>
            <ul className="constraint-list">
              {(relatedConstraints.length
                ? relatedConstraints
                : doc.constraints!
              ).map((c) => (
                <li key={c.id}>
                  <span className="constraint-row">
                    {c.type === "distance" ? (
                      <>
                        Distance{" "}
                        <Input
                          className="constraint-num inline-flex h-5 w-14"
                          type="number"
                          min={0.01}
                          step={0.1}
                          value={c.distanceMm}
                          onChange={(e) =>
                            updateConstraint({
                              ...c,
                              distanceMm: Math.max(
                                0.01,
                                Number(e.target.value) || 0.01,
                              ),
                            })
                          }
                        />{" "}
                        mm
                      </>
                    ) : c.type === "angle" ? (
                      <>
                        Angle{" "}
                        <Input
                          className="constraint-num inline-flex h-5 w-14"
                          type="number"
                          min={0}
                          max={180}
                          step={0.5}
                          value={c.angleDeg}
                          onChange={(e) =>
                            updateConstraint({
                              ...c,
                              angleDeg: Math.max(
                                0,
                                Math.min(180, Number(e.target.value) || 0),
                              ),
                            })
                          }
                        />
                        °
                      </>
                    ) : (
                      constraintLabel(c)
                    )}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-5 w-5 text-[var(--muted)]"
                    onClick={() => removeConstraint(c.id)}
                  >
                    ×
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </PanelBody>
    </Panel>
  );
}
