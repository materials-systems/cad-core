# Kernel comparison fixtures

Each case is a folder `tests/fixtures/<case>/` with:

- `expected.json` — volume, face counts, bounding box, watertight
- optional serialized native body (`body.json`) written by the fixture test

A fixture is never deleted or loosened to make a test pass. If behaviour
changes on purpose, the PR must explain the change.

## Phase 1

- `box-60x40x20` — 48 000 mm³ (48.00 cm³). Planar extrude of a 60×40 rectangle
  to depth 20.

## Phase 2

- `box-through-hole-d10` — 46.429 cm³ (`48000 − 500π` mm³). Extrude of a
  60×40 rectangle with a Ø10 circular through-hole; 7 faces (OCCT match).
  Volume is analytic, not a faceted polygon.

## Phase 4

- `occt-box-cut.step` — OCCT XCAF export of a 60×40×20 box minus a 20×20×20
  through-hole (volume 40 000 mm³, 10 faces). Uses `FACE_BOUND` (no
  `FACE_OUTER_BOUND`) and `ADVANCED_FACE` `same_sense=.F.` on several
  planes, which is the importer's OCCT boolean-cut case.

## Phase 5

- `shell-2mm-60x40x20` — 15.74 cm³ (`15744` mm³). Closed inward 2 mm shell of
  the 60×40×20 box (`60×40×20 − 56×36×16`). 12 faces (6 outer + 6 inner
  void), watertight. Matches the OCCT `occtShell.selftest` regression.

## Phase 6

- Loft / sweep of two 60×40 rectangles separated by 20 mm: 48 000 mm³, 6
  faces (2 planar caps + 4 NURBS sides). Matches extrude of the same
  profile.
- Pipe Ø20 along a 20 mm line: volume within 8% of `π r² L` (32-gon
  circular section). Annular pipe (inner Ø10) subtracts the bore.
