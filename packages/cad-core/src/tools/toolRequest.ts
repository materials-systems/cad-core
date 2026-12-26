import type { ToolId } from "../domain/types";

export type ToolRequestInputKind =
  | "number"
  | "length-angle"
  | "text"
  | "cols-rows"
  | "fields";

export type ToolGuideField = {
  id: string;
  label: string;
  placeholder?: string;
};

export type ToolGuideStep = {
  id: string;
  /** Short label for the step rail */
  label: string;
  body: string;
  /** When set, step shows an input + Next confirms it. */
  input?: {
    kind: ToolRequestInputKind;
    placeholder: string;
    /** One labeled number field per axis (pattern / array). */
    fields?: ToolGuideField[];
  };
  /** Waiting for canvas selection. */
  awaitingSelection?: boolean;
  /** Waiting for a canvas click / drag (no typed input). */
  awaitingClick?: boolean;
};

export type ToolGuide = {
  title: string;
  steps: ToolGuideStep[];
  /** Index of the active step (0-based). */
  stepIndex: number;
};

/** Tools that keep their mode but temporarily act as Select until something is selected. */
export function toolAwaitsSelection(tool: ToolId): boolean {
  return (
    tool === "move" ||
    tool === "copy" ||
    tool === "rotate" ||
    tool === "mirror" ||
    tool === "offset" ||
    tool === "array" ||
    tool === "extrude" ||
    tool === "revolve"
  );
}

export type ToolGuideOpts = {
  selectedCount: number;
  draftPointCount: number;
  hasPendingText?: boolean;
  hasPendingArray?: boolean;
  hasPendingRevolveAxis?: boolean;
};

/**
 * Multi-step guide for gated tools. UI shows steps with Back / Next.
 * `stepIndex` is derived from live tool state.
 */
export function toolGuide(
  tool: ToolId,
  opts: ToolGuideOpts,
): ToolGuide | null {
  const {
    selectedCount,
    draftPointCount,
    hasPendingText = false,
    hasPendingArray = false,
    hasPendingRevolveAxis = false,
  } = opts;

  if (tool === "array") {
    const steps: ToolGuideStep[] = [
      {
        id: "select",
        label: "Select",
        body: "Click entities to array — the tool stays active.",
        awaitingSelection: true,
      },
      {
        id: "size",
        label: "Size",
        body: "X count and Y count (sketch-plane axes).",
        input: {
          kind: "fields",
          placeholder: "e.g. 4 3",
          fields: [
            { id: "countX", label: "X count", placeholder: "4" },
            { id: "countY", label: "Y count (plane V)", placeholder: "3" },
          ],
        },
      },
      {
        id: "base",
        label: "Base",
        body: "Click the base point on the canvas.",
        awaitingClick: true,
      },
      {
        id: "spacing",
        label: "Spacing",
        body: "X spacing and Y spacing (mm), or click two points for the column (row = 90° CCW).",
        input: {
          kind: "fields",
          placeholder: "e.g. 20 15",
          fields: [
            { id: "spacingX", label: "X spacing", placeholder: "20" },
            { id: "spacingY", label: "Y spacing (plane V)", placeholder: "15" },
          ],
        },
        awaitingClick: true,
      },
    ];
    let stepIndex = 0;
    if (selectedCount === 0) stepIndex = 0;
    else if (!hasPendingArray) stepIndex = 1;
    else if (draftPointCount === 0) stepIndex = 2;
    else stepIndex = 3;
    return { title: "ARRAY", steps, stepIndex };
  }

  if (tool === "text") {
    const steps: ToolGuideStep[] = [
      {
        id: "content",
        label: "Text",
        body: "Type the text content.",
        input: { kind: "text", placeholder: "Enter text…" },
      },
      {
        id: "place",
        label: "Place",
        body: "Click the insertion point on the canvas (you can still edit the text).",
        input: { kind: "text", placeholder: "Enter text…" },
        awaitingClick: true,
      },
    ];
    return {
      title: "TEXT",
      steps,
      stepIndex: hasPendingText ? 1 : 0,
    };
  }

  if (tool === "gdtFrame") {
    return {
      title: "GD&T",
      steps: [
        {
          id: "place",
          label: "Place",
          body: "Click the bottom-left of the feature control frame. Edit symbol, value, and datums in the inspector.",
          awaitingClick: true,
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "datumTag") {
    return {
      title: "DATUM",
      steps: [
        {
          id: "letter",
          label: "Letter",
          body: "Type the datum letter (A–Z). Leave blank for A.",
          input: { kind: "text", placeholder: "A" },
        },
        {
          id: "place",
          label: "Place",
          body: "Click the triangle tip on the feature.",
          input: { kind: "text", placeholder: "A" },
          awaitingClick: true,
        },
      ],
      stepIndex: hasPendingText ? 1 : 0,
    };
  }

  if (tool === "offset") {
    const steps: ToolGuideStep[] = [
      {
        id: "select",
        label: "Select",
        body: "Click entities to offset — Offset stays active.",
        awaitingSelection: true,
      },
      {
        id: "distance",
        label: "Distance",
        body: "Enter offset distance (mm), or click the side to offset toward.",
        input: { kind: "number", placeholder: "e.g. 10" },
        awaitingClick: true,
      },
    ];
    return {
      title: "OFFSET",
      steps,
      stepIndex: selectedCount === 0 ? 0 : 1,
    };
  }

  if (tool === "extrude") {
    const steps: ToolGuideStep[] = [
      {
        id: "select",
        label: "Profile",
        body: "Select closed profile(s) — Extrude stays active.",
        awaitingSelection: true,
      },
      {
        id: "depth",
        label: "Depth",
        body: "Enter extrude depth (mm).",
        input: { kind: "number", placeholder: "e.g. 20" },
      },
    ];
    return {
      title: "EXTRUDE",
      steps,
      stepIndex: selectedCount === 0 ? 0 : 1,
    };
  }

  if (tool === "revolve") {
    const steps: ToolGuideStep[] = [
      {
        id: "select",
        label: "Profile",
        body: "Select closed profile(s) — Revolve stays active.",
        awaitingSelection: true,
      },
      {
        id: "axis",
        label: "Axis",
        body: "Click a sketch line — that edge is the rotation axis (center).",
        awaitingClick: true,
      },
      {
        id: "angle",
        label: "Angle",
        body: "Enter revolve angle (degrees).",
        input: { kind: "number", placeholder: "e.g. 360" },
      },
    ];
    let stepIndex = 0;
    if (selectedCount === 0) stepIndex = 0;
    else if (!hasPendingRevolveAxis) stepIndex = 1;
    else stepIndex = 2;
    return { title: "REVOLVE", steps, stepIndex };
  }

  if (tool === "fillet") {
    return {
      title: "FILLET",
      steps: [
        {
          id: "radius",
          label: "Radius",
          body: "Enter fillet radius (mm). Uses the active solid; pick edges in 3D.",
          input: { kind: "number", placeholder: "e.g. 2" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "chamfer") {
    return {
      title: "CHAMFER",
      steps: [
        {
          id: "distance",
          label: "Distance",
          body: "Enter chamfer distance (mm). Uses the active solid; pick edges in 3D.",
          input: { kind: "number", placeholder: "e.g. 1" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "pattern") {
    return {
      title: "PATTERN",
      steps: [
        {
          id: "size",
          label: "Size",
          body: "X/Y count and spacing for a grid of the active solid.",
          input: {
            kind: "fields",
            placeholder: "e.g. 2 2 50 50",
            fields: [
              { id: "countX", label: "X count", placeholder: "2" },
              { id: "spacingX", label: "X spacing", placeholder: "50" },
              { id: "countY", label: "Y count (plane V)", placeholder: "2" },
              { id: "spacingY", label: "Y spacing (plane V)", placeholder: "50" },
            ],
          },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "loft") {
    return {
      title: "LOFT",
      steps: [
        {
          id: "go",
          label: "Loft",
          body: "Select ≥2 sketch features in the Features panel (or tree), then press Enter.",
          input: { kind: "text", placeholder: "Enter to loft" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "sweep") {
    return {
      title: "SWEEP",
      steps: [
        {
          id: "path",
          label: "Path",
          body: "Select path entities, then Enter. Uses the active sketch feature as profile.",
          input: { kind: "text", placeholder: "Enter to sweep" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "pipe") {
    return {
      title: "PIPE",
      steps: [
        {
          id: "radius",
          label: "Radius",
          body: "Select path entities, then enter pipe radius (mm).",
          input: { kind: "number", placeholder: "e.g. 5" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "featureMirror") {
    return {
      title: "MIRROR",
      steps: [
        {
          id: "plane",
          label: "Plane",
          body: "Enter plane: top, front, or side (default front). Uses the active solid.",
          input: { kind: "text", placeholder: "front" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "faceOffset") {
    return {
      title: "FACE OFFSET",
      steps: [
        {
          id: "distance",
          label: "Distance",
          body: "Pick a face in 3D, then drag up/down to preview distance or type mm. + grows, − shrinks.",
          input: { kind: "number", placeholder: "e.g. 10" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "edgeMove") {
    return {
      title: "EDGE MOVE",
      steps: [
        {
          id: "delta",
          label: "Delta",
          body: "Pick an edge in 3D, then enter dx dy dz (mm).",
          input: { kind: "text", placeholder: "e.g. 0 5 0" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "imprint") {
    return {
      title: "IMPRINT",
      steps: [
        {
          id: "distance",
          label: "Distance",
          body: "Pick a planar face, select a sketch feature, then enter pad/pocket distance (mm).",
          input: { kind: "number", placeholder: "e.g. 2" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "surface") {
    return {
      title: "SURFACE",
      steps: [
        {
          id: "go",
          label: "Create",
          body: "Select sketches then Enter. Or type: ruled | loft | extrude [depth] [t] | fill [degree] | nurbs.",
          input: { kind: "text", placeholder: "fill  or  nurbs" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "shell") {
    return {
      title: "SHELL",
      steps: [
        {
          id: "thickness",
          label: "Thickness",
          body: "Enter wall thickness (mm) on the active solid. Then click faces in 3D to open (0 = closed cavity). Inward/outward is in Features.",
          input: { kind: "number", placeholder: "e.g. 2" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "thicken") {
    return {
      title: "THICKEN",
      steps: [
        {
          id: "distance",
          label: "Distance",
          body: "Enter offset distance (mm). Uses the active solid.",
          input: { kind: "number", placeholder: "e.g. 1" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "draft") {
    return {
      title: "DRAFT",
      steps: [
        {
          id: "angle",
          label: "Angle",
          body: "Enter draft angle (degrees). Uses the active solid.",
          input: { kind: "number", placeholder: "e.g. 3" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (tool === "hole") {
    return {
      title: "HOLE",
      steps: [
        {
          id: "size",
          label: "Size",
          body: "Enter diameter and depth in mm (e.g. 8 20). Center at 0,0 on Top.",
          input: { kind: "cols-rows", placeholder: "e.g. 8 20" },
        },
      ],
      stepIndex: 0,
    };
  }

  if (
    tool === "move" ||
    tool === "copy" ||
    tool === "rotate" ||
    tool === "mirror"
  ) {
    const label = tool.toUpperCase();
    const steps: ToolGuideStep[] = [
      {
        id: "select",
        label: "Select",
        body:
          tool === "mirror"
            ? "Click entities to select — Mirror stays active."
            : `Click entities to select — ${label.charAt(0) + label.slice(1).toLowerCase()} stays active.`,
        awaitingSelection: true,
      },
    ];
    if (tool === "mirror") {
      steps.push(
        {
          id: "axis-a",
          label: "Axis 1",
          body: "Click the first point of the mirror axis.",
          awaitingClick: true,
        },
        {
          id: "axis-b",
          label: "Axis 2",
          body: "Click the second point of the mirror axis.",
          awaitingClick: true,
        },
      );
    } else if (tool === "rotate") {
      steps.push(
        {
          id: "base",
          label: "Center",
          body: "Click the rotation center.",
          awaitingClick: true,
        },
        {
          id: "angle",
          label: "Angle",
          body: "Click a reference point for the angle.",
          awaitingClick: true,
        },
      );
    } else {
      steps.push(
        {
          id: "base",
          label: "From",
          body: "Click the base point.",
          awaitingClick: true,
        },
        {
          id: "to",
          label: "To",
          body: "Click the destination, or type length [or length<angle].",
          input: {
            kind: "length-angle",
            placeholder: "e.g. 100 or 100<45",
          },
          awaitingClick: true,
        },
      );
    }
    let stepIndex = 0;
    if (selectedCount === 0) stepIndex = 0;
    else if (draftPointCount === 0) stepIndex = 1;
    else stepIndex = Math.min(2, steps.length - 1);
    return { title: label, steps, stepIndex };
  }

  if (
    draftPointCount === 1 &&
    (tool === "line" ||
      tool === "rect" ||
      tool === "circle" ||
      tool === "dimension")
  ) {
    const titles: Record<string, string> = {
      line: "LINE",
      rect: "RECT",
      circle: "CIRCLE",
      dimension: "DIM",
    };
    return {
      title: titles[tool] ?? tool.toUpperCase(),
      steps: [
        {
          id: "start",
          label: "Start",
          body: "First point placed.",
          awaitingClick: true,
        },
        {
          id: "end",
          label: "End",
          body: "Click second point, or type length [or length<angle].",
          input: {
            kind: "length-angle",
            placeholder: "e.g. 100 or 100<45",
          },
          awaitingClick: true,
        },
      ],
      stepIndex: 1,
    };
  }

  return null;
}

/** Current step fields (compat helper for callers that only need the active step). */
export type ToolRequest = {
  title: string;
  body: string;
  input?: ToolGuideStep["input"];
  awaitingSelection?: boolean;
  awaitingClick?: boolean;
  guide: ToolGuide;
  step: ToolGuideStep;
};

export function toolRequest(
  tool: ToolId,
  opts: ToolGuideOpts,
): ToolRequest | null {
  const guide = toolGuide(tool, opts);
  if (!guide) return null;
  const step = guide.steps[guide.stepIndex]!;
  return {
    title: guide.title,
    body: step.body,
    input: step.input,
    awaitingSelection: step.awaitingSelection,
    awaitingClick: step.awaitingClick,
    guide,
    step,
  };
}
