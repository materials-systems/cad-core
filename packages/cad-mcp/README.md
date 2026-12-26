# `@materialssystems/cad-mcp`

Agent tools for `@materialssystems/cad-core` drawings. This package is
separate from cad-core so the core stays host-neutral (the core boundary
check rejects agent-protocol message keys).

MCP tools and the non-interactive CLI share one operation layer. Call
`help` / `spec` (or `cad-mcp spec`) for the complete grammar on one screen.
A bundled agent skill is at [`SKILL.md`](./SKILL.md).

Dimension entities accept an optional `tolerance` (`none`, `symmetric`,
`deviation`, `limits`, `fit`). Fit designations are user-entered labels;
this package does not look up ISO 286 tables.

`gdtFrame` and `datumTag` add ISO 1101 / ASME Y14.5 feature control frames
and datum letters. Drawings without them are unchanged.

Operations:

- `help` / `spec`
- `create_drawing`
- `add_entities`
- `list_entities`
- `set_title_block`
- `run_checks`
- `export_drawing` (`json`, `dxf`, `svg`)

Every drawing operation returns a machine-readable `checks` object: 2D
closed/open outlines, bounding box, out-of-sheet entities, overlaps,
dimension mismatch, plus the full cad-core drawing-check reports. When a
check cannot run, the field `couldNotCheck` says so. 3D checks are out of
scope.

Not offered: 3D solids and STEP. cad-core loads OpenCascade WASM with Vite
`?url` imports and a browser worker; that does not run as a Node API here.

DWG: convert to ASCII DXF with an outside converter (for example the ODA
File Converter), then use cad-core’s DXF importer. Do not link LibreDWG
(GPL-3.0; cad-core is Apache-2.0).

```sh
# MCP stdio
node packages/cad-mcp/dist/index.js

# CLI (same operations; drawing JSON in --doc)
node packages/cad-mcp/dist/index.js spec
node packages/cad-mcp/dist/index.js create_drawing --name bracket
node packages/cad-mcp/dist/index.js add_entities --json '{"entities":[{"type":"rect","origin":{"x":10,"y":10},"width":40,"height":20}]}'
```

This is original tooling for cad-core. It is not a port of other CAD agent
servers.
