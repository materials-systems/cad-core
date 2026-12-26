---
name: cad-mcp
description: Create, edit, check, and export 2D cad-core drawings via the cad-mcp MCP server or non-interactive CLI. Use when an agent needs the tool grammar, check reports, or JSON/DXF/SVG export.
---

# cad-mcp

2D drawings only. Do not offer 3D solids or STEP. Convert DWG to ASCII DXF outside this package, then import in cad-core.

## Discover the grammar first

Call the `help` or `spec` tool (MCP) or `cad-mcp spec` (CLI). That one screen is the complete operation list, parameters, and examples. Do not invent extra tools.

## Shared operations

MCP tools and CLI commands are the same layer:

| Op | Role |
|----|------|
| `create_drawing` | empty document (`name?`) |
| `add_entities` | `entities: EntityDraft[]` |
| `list_entities` | id / type / layer |
| `set_title_block` | DIN 6771 fields, omit to leave unchanged |
| `run_checks` | full drawing checks |
| `export_drawing` | `json` \| `dxf` \| `svg` |
| `help` / `spec` | grammar |

Entity types: `line`, `circle`, `arc`, `polyline`, `spline`, `text`, `dimension`, `rect`, `gdtFrame`, `datumTag`. Angles are radians. `lineStyle` is `solid` \| `dashed` \| `center`. Dimension `tolerance` is optional (`none` \| `symmetric` \| `deviation` \| `limits` \| `fit`); fit labels are user-entered (no built-in ISO 286 table). `gdtFrame` is an ISO 1101 / ASME Y14.5 feature control frame (`characteristic`, `value`, optional `diameter` / `mmc`|`lmc`, datum refs). `datumTag` is a letter tag such as `[A]`.

## Check report

Every drawing operation returns JSON with `checks`:

- `outlines.closed` / `outlines.open` — 2D outline ids
- `boundingBox.box` — 2D AABB in mm
- `outOfSheet`, `overlaps`, `dimensionMismatch` — findings from cad-core drawing checks
- `reports[]` — full PR #4 reports (including title-block)
- `couldNotCheck` — present when that check did not run (e.g. infinite sheet, non-numeric dimension text)
- `threeD.couldNotCheck` — 3D is out of scope

## CLI

Non-interactive. Persist the drawing with `--doc FILE` (default `cad-mcp-drawing.json`).

```sh
cad-mcp spec
cad-mcp create_drawing --name bracket --doc part.json
cad-mcp add_entities --doc part.json --json '{"entities":[{"type":"rect","origin":{"x":10,"y":10},"width":40,"height":20}]}'
cad-mcp set_title_block --doc part.json --title Bracket --drawingNo DRW-1
cad-mcp run_checks --doc part.json
cad-mcp export_drawing --doc part.json --format dxf
```

No args starts the MCP stdio server.
