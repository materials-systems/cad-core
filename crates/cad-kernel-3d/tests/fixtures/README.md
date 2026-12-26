# Kernel comparison fixtures

Each case is a folder `tests/fixtures/<case>/` with:

- `expected.json` — volume, face counts, bounding box, watertight
- optional serialized native body (`body.json`) written by the fixture test

A fixture is never deleted or loosened to make a test pass. If behaviour
changes on purpose, the PR must explain the change.

## Phase 1

- `box-60x40x20` — 48 000 mm³ (48.00 cm³). Planar extrude of a 60×40 rectangle
  to depth 20.

## Later phases

- `box-through-hole-d10` — 46.43 cm³ (Phase 2 exact cylinder)
- `shell-2mm-60x40x20` — 15.74 cm³ (Phase 5)
