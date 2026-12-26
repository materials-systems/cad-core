/**
 * One-screen tool grammar for MCP and CLI. Keep HELP_TEXT ≤ ~60 lines.
 * Both front-ends print this from the `help` / `spec` operation.
 */
export const DEFAULT_DOC_FILE = "cad-mcp-drawing.json";

export const DRAWING_OPERATIONS = [
  "create_drawing",
  "add_entities",
  "list_entities",
  "set_title_block",
  "run_checks",
  "export_drawing",
] as const;

export const HELP_OPERATIONS = ["help", "spec"] as const;

export const ALL_OPERATIONS = [
  ...HELP_OPERATIONS,
  ...DRAWING_OPERATIONS,
] as const;

export type DrawingOperation = (typeof DRAWING_OPERATIONS)[number];
export type HelpOperation = (typeof HELP_OPERATIONS)[number];
export type CadOperation = (typeof ALL_OPERATIONS)[number];

export const OPERATION_DESCRIPTIONS: Record<CadOperation, string> = {
  help: "Print the complete tool grammar, parameters, and examples (one screen).",
  spec: "Alias of help: print the complete tool grammar, parameters, and examples.",
  create_drawing:
    "Create a new empty cad-core drawing and make it the current session document.",
  add_entities:
    "Add 2D entities to the current drawing (line, circle, arc, polyline, spline, text, dimension, rect, gdtFrame, datumTag).",
  list_entities: "List entities in the current drawing (id, type, layer).",
  set_title_block:
    "Set DIN 6771 title-block fields on the current drawing. Omit fields to leave them unchanged.",
  run_checks:
    "Run drawing checks: empty title-block fields, entities outside the sheet, nearly-closed open outlines, dimension value mismatches, invalid tolerances, GD&T frames/datums, duplicates.",
  export_drawing:
    "Export the current drawing as JSON, ASCII DXF, or SVG. PDF/STEP/3D are not offered.",
};

export const HELP_TEXT = `\
cad-mcp — 2D cad-core drawings. No args = MCP stdio. No 3D/STEP.

USAGE
  cad-mcp                      MCP server (stdio)
  cad-mcp help|spec|--help     this grammar
  cad-mcp <op> [flags]         CLI; one JSON object on stdout

OPS (MCP tool = CLI op; kebab-case aliases ok)
  help | spec
  create_drawing    name?: string
  add_entities      entities: EntityDraft[] (≥1)
  list_entities     (none)
  set_title_block   title? drawingNo? bearb? gepr? company?
                    scale? surface? zulAbw? sheet? revision?
  run_checks        (none)
  export_drawing    format: json|dxf|svg

ENTITYDRAFT (discriminated by type)
  line       start:{x,y} end:{x,y} layer? lineStyle?
  circle     center:{x,y} radius layer? lineStyle?
  arc        center radius startAngle endAngle ccw? layer? lineStyle?
  polyline   vertices:{x,y}[]≥2 closed? layer? lineStyle?
  spline     controlPoints:{x,y}[]≥2 closed? layer? lineStyle?
  text       origin:{x,y} content heightMm? rotationDeg? layer?
  dimension  from:{x,y} to:{x,y} offset? shownText? tolerance? layer?
  rect       origin:{x,y} width height layer? lineStyle?
  gdtFrame   origin characteristic value Ø? MMC/LMC? datums? rot? h? layer?
  datumTag   origin letter rot? h? layer?
  lineStyle = solid|dashed|center     angles = radians
  tolerance  {kind:none|symmetric|deviation|limits|fit} user-entered; no ISO 286 table

CHECKS (\`checks\` JSON after every drawing op)
  outlines.closed[] / .open[]   2D outline entity ids
  boundingBox.box | couldNotCheck
  outOfSheet | overlaps | dimensionMismatch
    {check, lookedAt, findings[], couldNotCheck?}
  reports[]   full drawing checks (title block, sheet, outlines,
              dimensions, tolerance-invalid, gdt-invalid, duplicates) from cad-core
  threeD      {ran:false, couldNotCheck:"3D checks out of scope"}

CLI FLAGS
  --doc FILE     drawing JSON (default ${DEFAULT_DOC_FILE})
  --json JSON    args object, or entities array for add_entities
  --name STR     --format json|dxf|svg
  title-block:   --title --drawingNo --bearb --gepr --company
                 --scale --surface --zulAbw --sheet --revision

EXAMPLES
  cad-mcp spec
  cad-mcp create_drawing --name bracket
  cad-mcp add_entities --json '{"entities":[{"type":"rect","origin":{"x":10,"y":10},"width":40,"height":20}]}'
  cad-mcp set_title_block --title Bracket --drawingNo DRW-1
  cad-mcp run_checks
  cad-mcp export_drawing --format dxf

NOT OFFERED  3D, STEP, DWG (convert DWG→ASCII DXF outside).
SKILL        packages/cad-mcp/SKILL.md
`;

export function helpLineCount(): number {
  const trimmed = HELP_TEXT.replace(/\n+$/, "");
  return trimmed.length === 0 ? 0 : trimmed.split("\n").length;
}

const OP_SET = new Set<string>(ALL_OPERATIONS);

/** Map CLI tokens (`create-drawing`, `Help`) onto canonical operation names. */
export function normalizeOperationName(raw: string): CadOperation | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "--help" || trimmed === "-h") return "help";
  const key = trimmed.replace(/-/g, "_");
  if (OP_SET.has(key)) return key as CadOperation;
  return null;
}

export function isDrawingOperation(name: string): name is DrawingOperation {
  return (DRAWING_OPERATIONS as readonly string[]).includes(name);
}

export function isHelpOperation(name: string): name is HelpOperation {
  return (HELP_OPERATIONS as readonly string[]).includes(name);
}
