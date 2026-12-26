// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { addEntity, createDefaultDocument } from "../domain/document";
import {
  addFeature,
  createExtrudeFeature,
  createSketchFeature,
} from "../domain/features";
import type { CadEntity } from "../domain/types";
import { useCadStore } from "../store/cadStore";
import { Inspector } from "./Inspector";

function seedRect() {
  const doc = createDefaultDocument("inspect");
  const layerId = doc.layers[0]!.id;
  const rect: CadEntity = {
    id: "e-rect",
    type: "rect",
    layerId,
    origin: { x: 0, y: 0 },
    width: 10,
    height: 20,
  };
  useCadStore.setState({
    doc: addEntity(doc, rect),
    selectedIds: ["e-rect"],
    sceneSelection: [],
    activeFeatureId: null,
    selectedFace: null,
    selectedFaceInfo: null,
    planViewMeshes: [],
    bodyMassById: {},
  });
}

describe("Inspector density + field commit", () => {
  beforeEach(() => {
    seedRect();
  });

  afterEach(() => {
    cleanup();
  });

  it("lays Width/Height and X/Y on paired rows and keeps every field", () => {
    render(<Inspector />);
    const width = screen.getByLabelText("Width");
    const height = screen.getByLabelText("Height");
    const x = screen.getByLabelText("X");
    const y = screen.getByLabelText("Y");
    expect(width.closest(".inspector-pair")).toBe(
      height.closest(".inspector-pair"),
    );
    expect(x.closest(".inspector-pair")).toBe(y.closest(".inspector-pair"));
    expect(width.closest(".inspector-pair")).not.toBe(x.closest(".inspector-pair"));
  });

  it("applies a typed size on Enter and restores on Escape", () => {
    render(<Inspector />);
    const width = screen.getByLabelText("Width") as HTMLInputElement;
    fireEvent.focus(width);
    fireEvent.change(width, { target: { value: "30" } });
    fireEvent.keyDown(width, { key: "Enter" });
    fireEvent.blur(width);
    const afterEnter = useCadStore.getState().doc.entities["e-rect"];
    expect(afterEnter && afterEnter.type === "rect" ? afterEnter.width : 0).toBe(
      30,
    );

    fireEvent.focus(width);
    fireEvent.change(width, { target: { value: "99" } });
    fireEvent.keyDown(width, { key: "Escape" });
    fireEvent.blur(width);
    const afterEsc = useCadStore.getState().doc.entities["e-rect"];
    expect(afterEsc && afterEsc.type === "rect" ? afterEsc.width : 0).toBe(30);
    expect(width.value).toBe("30.00");
  });

  it("shows GD&T characteristic, value, and datum fields", () => {
    const doc = createDefaultDocument("gdt-inspect");
    const layerId = doc.layers[0]!.id;
    useCadStore.setState({
      doc: addEntity(doc, {
        id: "e-gdt",
        type: "gdtFrame",
        layerId,
        origin: { x: 5, y: 5 },
        characteristic: "position",
        value: 0.1,
        diameter: true,
        primary: { letter: "A" },
      }),
      selectedIds: ["e-gdt"],
      sceneSelection: [],
      activeFeatureId: null,
      selectedFace: null,
      selectedFaceInfo: null,
      planViewMeshes: [],
      bodyMassById: {},
    });
    render(<Inspector />);
    expect(screen.getByLabelText("Characteristic")).toBeTruthy();
    expect((screen.getByLabelText("Characteristic") as HTMLSelectElement).value).toBe(
      "position",
    );
    expect(screen.getByLabelText("Tolerance")).toBeTruthy();
    expect(screen.getByLabelText("Primary datum")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Characteristic"), {
      target: { value: "flatness" },
    });
    const after = useCadStore.getState().doc.entities["e-gdt"];
    expect(after && after.type === "gdtFrame" ? after.characteristic : "").toBe(
      "flatness",
    );
  });

  it("shows sketch counts on one stats row and body volume/area as a pair", () => {
    let doc = createDefaultDocument("inspect");
    const layerId = doc.layers[0]!.id;
    const rect: CadEntity = {
      id: "e-rect",
      type: "rect",
      layerId,
      origin: { x: 0, y: 0 },
      width: 10,
      height: 20,
    };
    doc = addEntity(doc, rect);
    const sketch = createSketchFeature(["e-rect"]);
    sketch.id = "feat-sk";
    sketch.name = "Seat";
    doc = addFeature(doc, sketch);
    const extrude = createExtrudeFeature("feat-sk", 5, "none");
    extrude.id = "feat-ex";
    extrude.name = "Seat pad";
    doc = addFeature(doc, extrude);

    useCadStore.setState({
      doc,
      selectedIds: ["e-rect"],
      sceneSelection: [],
      activeFeatureId: null,
      selectedFace: null,
      selectedFaceInfo: null,
      planViewMeshes: [],
      bodyMassById: {},
    });
    const { rerender } = render(<Inspector />);
    expect(screen.getByTitle("Entities").textContent).toMatch(/Ent/);
    expect(screen.getByTitle("Closed profiles").textContent).toMatch(/Closed/);
    expect(screen.getByTitle("Dimensions").textContent).toMatch(/Dim/);
    expect(screen.getByTitle("Constraints").textContent).toMatch(/Con/);

    useCadStore.setState({
      selectedIds: [],
      activeFeatureId: "feat-ex",
      bodyMassById: {
        "feat-ex": { volumeMm3: 1000, areaMm2: 700 },
      },
    });
    rerender(<Inspector />);
    const volume = screen.getByText("1000.0 mm³");
    const area = screen.getByText("700.0 mm²");
    expect(volume.closest(".inspector-pair")).toBe(area.closest(".inspector-pair"));
    expect(screen.getByText("Seat pad")).toBeTruthy();
    expect(screen.getByText("Material")).toBeTruthy();
    expect(screen.getByText("None")).toBeTruthy();
  });
});
