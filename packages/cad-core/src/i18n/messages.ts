import { HELP_UI } from "./helpMessages";
import type { Locale } from "./locale";

export type CadMessages = {
  groups: Record<string, string>;
  tools: Record<string, { label: string; tooltip: string }>;
  subtools: Record<string, { label: string; tooltip: string }>;
  ui: Record<string, string>;
};

const en: CadMessages = {
  groups: {
    navigate: "Navigate",
    draw: "2D",
    solid: "3D",
    modify: "Modify",
    boolean: "Boolean",
    constraint: "Constraints",
  },
  tools: {
    select: {
      label: "Select",
      tooltip: "Select entities. Subtools: pointer, object, lasso, ellipse.",
    },
    pan: { label: "Pan", tooltip: "Pan the 2D view (or middle-drag)" },
    zoom: {
      label: "Zoom",
      tooltip: "Click to zoom in · Shift-click to zoom out · drag a window",
    },
    focus: {
      label: "Focus",
      tooltip: "Fit all drawing elements in the view",
    },
    line: {
      label: "Line",
      tooltip: "Straight segment. Subtools: two-point, center-point, polygon.",
    },
    rect: { label: "Rectangle", tooltip: "Axis-aligned rectangle by two corners" },
    circle: {
      label: "Circle",
      tooltip: "Circle, ellipse, or pill. Subtools on hover.",
    },
    arc: { label: "Arc", tooltip: "Three-point circular arc" },
    polyline: {
      label: "Polyline",
      tooltip:
        "Multi-segment polyline — double-click or Enter to finish open; click start to close",
    },
    spline: {
      label: "Spline",
      tooltip: "Spline. Subtools: fit (Enter) or 3-point.",
    },
    text: { label: "Text", tooltip: "Place drafting text (height in mm)" },
    dimension: {
      label: "Dimension",
      tooltip: "Linear dimension (DIN EN ISO 129-1 style)",
    },
    move: { label: "Move", tooltip: "Move selection by two points" },
    copy: { label: "Copy", tooltip: "Copy selection by two points" },
    rotate: { label: "Rotate", tooltip: "Rotate selection about a point" },
    mirror: {
      label: "Mirror",
      tooltip: "Mirror selection across a two-point axis",
    },
    offset: { label: "Offset", tooltip: "Offset closed profiles / edges" },
    trim: {
      label: "Trim",
      tooltip:
        "Power trim: drag a dashed stroke over curves. Closed shapes and splines explode to segments first.",
    },
    extend: {
      label: "Extend",
      tooltip:
        "Drag a line end — dashed preview follows the cursor; release to set. Click alone extends to the next boundary.",
    },
    group: { label: "Group", tooltip: "Group selected entities (select 2+)" },
    ungroup: { label: "Ungroup", tooltip: "Ungroup selected entities" },
    array: {
      label: "Array",
      tooltip:
        "Rectangular array — enter cols rows, then two points for column spacing",
    },
    extrude: {
      label: "Extrude",
      tooltip: "Extrude selected closed profile(s) into a solid",
    },
    revolve: {
      label: "Revolve",
      tooltip:
        "Revolve selected closed profile(s) about a sketch line (rotation axis)",
    },
    fillet: {
      label: "Fillet",
      tooltip: "Fillet edges on the active solid feature",
    },
    shell: {
      label: "Shell",
      tooltip:
        "Hollow the active solid with a wall thickness; click faces to open",
    },
    cut: {
      label: "Cut",
      tooltip: "Boolean cut of the last two solid features",
    },
    fuse: {
      label: "Fuse",
      tooltip: "Boolean fuse (union) of the last two solid features",
    },
    common: {
      label: "Common",
      tooltip: "Boolean common (intersection) of the last two solid features",
    },
    union: {
      label: "Union",
      tooltip: "Boolean union of selected closed profiles",
    },
    difference: {
      label: "Difference",
      tooltip: "Boolean difference (first minus rest)",
    },
    intersect: { label: "Intersect", tooltip: "Boolean intersection" },
    xor: { label: "XOR", tooltip: "Boolean exclusive or" },
    coincident: {
      label: "Coincident",
      tooltip: "Constraint: make two points coincident",
    },
    distance: {
      label: "Distance",
      tooltip: "Constraint: fixed distance between points",
    },
    horizontal: {
      label: "Horizontal",
      tooltip: "Constraint: line horizontal",
    },
    vertical: { label: "Vertical", tooltip: "Constraint: line vertical" },
    parallel: {
      label: "Parallel",
      tooltip: "Constraint: two lines parallel",
    },
    equal: { label: "Equal", tooltip: "Constraint: equal length" },
    angle: { label: "Angle", tooltip: "Constraint: angle between lines" },
    tangent: {
      label: "Tangent",
      tooltip: "Constraint: line tangent to circle",
    },
    measure: {
      label: "Measure",
      tooltip: "3D: click two points on a solid (or XY plane) to measure distance",
    },
    sectionSlice: {
      label: "Section slice",
      tooltip:
        "Non-destructive 3D clipping plane (axis, offset, flip). Does not change geometry.",
    },
    explodedView: {
      label: "Exploded view",
      tooltip:
        "Separate multiple 3D bodies outward from the assembly centre (visual only)",
    },
    chamfer: {
      label: "Chamfer",
      tooltip: "Chamfer edges on the active solid feature",
    },
    pattern: {
      label: "Pattern",
      tooltip: "Rectangular linear pattern of the active solid feature",
    },
    loft: {
      label: "Loft",
      tooltip: "Loft through 2+ sketch features (select sketches in Features)",
    },
    sweep: {
      label: "Sweep",
      tooltip: "Sweep active profile sketch along selected path entities",
    },
    pipe: {
      label: "Pipe",
      tooltip: "Circular pipe along selected path entities",
    },
    featureMirror: {
      label: "Mirror",
      tooltip: "Mirror the active solid across Top/Front/Side",
    },
    thicken: {
      label: "Thicken",
      tooltip: "Offset / thicken the active solid",
    },
    draft: {
      label: "Draft",
      tooltip: "Draft faces of the active solid",
    },
    hole: {
      label: "Hole",
      tooltip: "Cut a cylindrical hole in the active solid",
    },
    faceOffset: {
      label: "Face offset",
      tooltip:
        "Offset a face along its normal (planar or freeform; pick face → distance mm)",
    },
    edgeMove: {
      label: "Edge move",
      tooltip: "Move a solid edge by dx dy dz (mm); adjacent faces update",
    },
    imprint: {
      label: "Imprint",
      tooltip:
        "Imprint a sketch onto a planar face and pad/pocket (pick face → sketch → distance)",
    },
    surface: {
      label: "Surface",
      tooltip:
        "Create a ruled/loft surface from sketches; optional thickness. CV edit = edit source sketches.",
    },
    fuseAll: {
      label: "Fuse all",
      tooltip: "Fuse all independent solid bodies into one",
    },
  },
  subtools: {
    "select-pointer": {
      label: "Pointer",
      tooltip: "Click to select; Shift adds",
    },
    "select-object": {
      label: "Object",
      tooltip: "Click picks whole object / closed profile",
    },
    "select-lasso": {
      label: "Lasso",
      tooltip:
        "Drag a freehand polygon; entities with samples inside are selected",
    },
    "select-ellipse": {
      label: "Ellipse",
      tooltip: "Drag an elliptical marquee to select entities inside",
    },
    "line-two-point": {
      label: "Two-point",
      tooltip: "Click start, click end",
    },
    "line-center-point": {
      label: "Center-point",
      tooltip: "Center then end point (symmetric)",
    },
    "line-polygon": {
      label: "Polygon line",
      tooltip:
        "Chain into polyline — double-click or Enter to finish open; click start to close",
    },
    "circle-center": { label: "Circle", tooltip: "Center + radius" },
    "circle-ellipse": {
      label: "Ellipse",
      tooltip: "Center + corner (axis-aligned)",
    },
    "circle-pill": {
      label: "Pill",
      tooltip: "Stadium / pill by two corners",
    },
    "spline-fit": {
      label: "Fit",
      tooltip: "Multi control points — Enter to finish (min 2)",
    },
    "spline-3pt": {
      label: "3-point",
      tooltip: "Three control points — commits on third click",
    },
  },
  ui: {
    file: "File",
    save: "Save JSON",
    share: "Share",
    print: "Print PDF (document sheet or full drawing)",
    undo: "Undo",
    redo: "Redo",
    commandPalette: "Command palette",
    cloudProjects: "Cloud projects",
    viewportMode: "Viewport mode",
    viewport3d: "3D viewport",
    inspector: "Inspector",
    hideInspector: "Hide inspector",
    showInspector: "Show inspector",
    showLayers: "Show layers & features",
    hideLayers: "Hide layers & features",
    layers: "Layers",
    addLayer: "Add layer",
    document: "Document",
    name: "Name",
    unit: "Unit",
    sheet: "Sheet",
    view: "View",
    orientation: "Orientation",
    portrait: "Portrait",
    landscape: "Landscape",
    infinite: "Infinite",
    documentView: "Document",
    titleBlock: "Title block",
    showOnSheet: "Show on sheet",
    titleBlockStyle: "Title-block style",
    titleBlockDin6771: "DIN 6771-1",
    titleBlockIso7200: "ISO 7200",
    sheetFrame: "Sheet frame",
    sheetFrameNone: "None",
    sheetFrameIso5457: "ISO 5457",
    sheetFrameGrid: "Grid reference",
    sheetFrameTrimMarks: "Trimming marks",
    topStrip: "Top strip",
    signatures: "Signatures",
    identification: "Identification",
    identifying: "Identifying",
    descriptive: "Descriptive",
    administrative: "Administrative",
    selectEntity: "Select an entity to inspect.",
    lineStyle: "Line style",
    thickness: "Thickness (mm)",
    color: "Color",
    content: "Content",
    heightMm: "Height (mm)",
    tool: "Tool",
    zoom: "Zoom",
    entities: "ent",
    osnap: "OSNAP",
    snap: "SNAP",
    grid: "GRID",
    ortho: "ORTHO",
    objectSnap: "Object snap (end/mid/cen/nea/per)",
    gridSnap: "Grid snap",
    showGrid: "Show grid",
    orthoHint: "Ortho (or hold Shift)",
    features: "Features",
    layersAndActions: "Layers & Actions",
    parameters: "Parameters",
    actions: "Actions",
    otherFeatures: "Other features",
    bom: "BOM",
    commandLine: "Command line",
    chromeModel: "Model",
    chromeSelect: "Select",
    chromeSketch: "Sketch",
    chromeDisplay: "Display",
    chromeAids: "Aids",
    planesOff: "Sketch planes off",
    planesActive: "Sketch plane: active layer",
    planesAll: "Sketch planes: all layers",
    layerVisibility: "Layer visibility",
    layerVisShow: "Show",
    layerVisHideLayerAndContent: "Hide layer & content",
    layerVisHideLayerAndContentHint:
      "Hide this layer's plane fill, outline, lines, and objects",
    layerVisHideLayerOnly: "Hide layer only",
    layerVisHideLayerOnlyHint:
      "Hide this layer's plane fill and outline; keep lines and objects",
    layerVisShowOnlyThis: "Show only this layer & content",
    layerVisShowAll: "Show all layers",
    language: "Language",
    toolButtonDisplay: "Tool buttons",
    toolButtonDisplayIcons: "Icons only",
    toolButtonDisplayIconsAndText: "Text and icons",
    toolButtonDisplayText: "Text only",
    sectionSliceAxis: "Axis",
    sectionSliceOffset: "Offset",
    sectionSliceFlip: "Flip side",
    sectionSliceReset: "Section off",
    explodedViewAmount: "Explosion",
    explodedViewNeedBodies: "Needs 2+ bodies",
    material: "Material",
    materialNone: "None",
    materialCustomColor: "Custom color",
    materialSearch: "Search materials",
    materialBrowseLibrary: "Browse Material Library",
    materialUnlink: "Clear material",
    materialResetColor: "Reset color",
    materialMass: "Mass",
    materialDensity: "Density",
    materialCategoryMetal: "Metal",
    materialCategoryWood: "Wood",
    materialCategoryPolymer: "Polymer",
    materialCategoryGlass: "Glass",
    materialCategoryMineral: "Mineral",
    materialCategoryElastomer: "Elastomer",
    materialCategoryOther: "Other",
    tolerance: "Tolerance",
    toleranceNone: "None",
    toleranceSymmetric: "Symmetric ±",
    toleranceDeviation: "Deviation",
    toleranceLimits: "Limits",
    toleranceFit: "Fit",
    toleranceValue: "Value",
    toleranceUpper: "Upper",
    toleranceLower: "Lower",
    toleranceDesignation: "Class",
  },
};

const de: CadMessages = {
  groups: {
    navigate: "Navigation",
    draw: "2D",
    solid: "3D",
    modify: "Ändern",
    boolean: "Boolesch",
    constraint: "Bedingungen",
  },
  tools: {
    select: {
      label: "Auswahl",
      tooltip: "Objekte wählen. Unterwerkzeuge: Zeiger, Objekt, Lasso, Ellipse.",
    },
    pan: { label: "Schwenken", tooltip: "2D-Ansicht schwenken (oder mittlere Maustaste)" },
    zoom: {
      label: "Zoom",
      tooltip: "Klick zoomen · Umschalt+Klick herauszoomen · Fenster ziehen",
    },
    focus: {
      label: "Fokus",
      tooltip: "Alle Zeichnungselemente in die Ansicht einpassen",
    },
    line: {
      label: "Linie",
      tooltip: "Gerade. Unterwerkzeuge: zwei Punkte, Mittelpunkt, Polygonzug.",
    },
    rect: { label: "Rechteck", tooltip: "Achsenparalleles Rechteck über zwei Ecken" },
    circle: {
      label: "Kreis",
      tooltip: "Kreis, Ellipse oder Stadium. Unterwerkzeuge per Hover.",
    },
    arc: { label: "Bogen", tooltip: "Kreisbogen über drei Punkte" },
    polyline: {
      label: "Polylinie",
      tooltip:
        "Mehrsegment-Polylinie — Doppelklick oder Enter öffnet beenden; Start anklicken zum Schließen",
    },
    spline: {
      label: "Spline",
      tooltip: "Spline. Unterwerkzeuge: Fit (Enter) oder 3-Punkt.",
    },
    text: { label: "Text", tooltip: "Beschriftung platzieren (Höhe in mm)" },
    dimension: {
      label: "Bemaßung",
      tooltip: "Lineare Bemaßung (DIN EN ISO 129-1)",
    },
    move: { label: "Verschieben", tooltip: "Auswahl über zwei Punkte verschieben" },
    copy: { label: "Kopieren", tooltip: "Auswahl über zwei Punkte kopieren" },
    rotate: { label: "Drehen", tooltip: "Auswahl um einen Punkt drehen" },
    mirror: {
      label: "Spiegeln",
      tooltip: "Auswahl an einer Achse aus zwei Punkten spiegeln",
    },
    offset: { label: "Versatz", tooltip: "Geschlossene Profile / Kanten versetzen" },
    trim: {
      label: "Stutzen",
      tooltip: "Power-Trim: gestrichelten Strich über Kurven ziehen.",
    },
    extend: {
      label: "Dehnen",
      tooltip: "Linienende ziehen — Vorschau folgt; Loslassen setzt.",
    },
    group: { label: "Gruppieren", tooltip: "Ausgewählte Objekte gruppieren (mind. 2)" },
    ungroup: { label: "Gruppierung aufheben", tooltip: "Gruppierung der Auswahl aufheben" },
    array: {
      label: "Anordnung",
      tooltip:
        "Rechteckige Anordnung — Spalten Zeilen eingeben, dann zwei Punkte für Spaltenabstand",
    },
    extrude: {
      label: "Extrudieren",
      tooltip: "Ausgewählte geschlossene Profile zu einem Volumen extrudieren",
    },
    revolve: {
      label: "Drehen",
      tooltip: "Ausgewählte geschlossene Profile um eine Achse drehen",
    },
    fillet: {
      label: "Verrundung",
      tooltip: "Kanten am aktiven Volumen verrunden",
    },
    shell: {
      label: "Schale",
      tooltip:
        "Aktives Volumen aushöhlen (Wandstärke); Flächen anklicken zum Öffnen",
    },
    cut: {
      label: "Schneiden",
      tooltip: "Boolescher Schnitt der letzten beiden Volumen",
    },
    fuse: {
      label: "Vereinigen",
      tooltip: "Boolesche Vereinigung der letzten beiden Volumen",
    },
    common: {
      label: "Gemeinsam",
      tooltip: "Boolesche Schnittmenge der letzten beiden Volumen",
    },
    union: { label: "Vereinigung", tooltip: "Boolesche Vereinigung geschlossener Profile" },
    difference: {
      label: "Differenz",
      tooltip: "Boolesche Differenz (erstes minus rest)",
    },
    intersect: { label: "Schnitt", tooltip: "Boolesche Schnittmenge" },
    xor: { label: "XOR", tooltip: "Boolesches exklusives Oder" },
    coincident: {
      label: "Koinzident",
      tooltip: "Bedingung: zwei Punkte zusammenfallen",
    },
    distance: {
      label: "Abstand",
      tooltip: "Bedingung: fester Abstand zwischen Punkten",
    },
    horizontal: {
      label: "Horizontal",
      tooltip: "Bedingung: Linie horizontal",
    },
    vertical: { label: "Vertikal", tooltip: "Bedingung: Linie vertikal" },
    parallel: {
      label: "Parallel",
      tooltip: "Bedingung: zwei Linien parallel",
    },
    equal: { label: "Gleich", tooltip: "Bedingung: gleiche Länge" },
    angle: { label: "Winkel", tooltip: "Bedingung: Winkel zwischen Linien" },
    tangent: {
      label: "Tangente",
      tooltip: "Bedingung: Linie tangential zum Kreis",
    },
    measure: {
      label: "Messen",
      tooltip: "3D: zwei Punkte auf einem Volumen (oder XY-Ebene) klicken",
    },
    sectionSlice: {
      label: "Schnittebene",
      tooltip:
        "Nicht-destruktive 3D-Clipping-Ebene (Achse, Versatz, umkehren). Ändert die Geometrie nicht.",
    },
    explodedView: {
      label: "Explosionsansicht",
      tooltip:
        "Mehrere 3D-Körper vom Baugruppenmittelpunkt nach außen trennen (nur visuell)",
    },
    chamfer: {
      label: "Fase",
      tooltip: "Kanten am aktiven Volumen anfasen",
    },
    pattern: {
      label: "Muster",
      tooltip: "Rechteckiges lineares Muster des aktiven Volumens",
    },
    loft: {
      label: "Loft",
      tooltip: "Loft durch 2+ Skizzen (Skizzen in Features wählen)",
    },
    sweep: {
      label: "Sweep",
      tooltip: "Aktives Profil entlang gewählter Pfad-Elemente führen",
    },
    pipe: {
      label: "Rohr",
      tooltip: "Kreisrohr entlang gewählter Pfad-Elemente",
    },
    featureMirror: {
      label: "Feature-Spiegeln",
      tooltip: "Aktives Volumen an Oben/Vorne/Seite spiegeln",
    },
    thicken: {
      label: "Verdicken",
      tooltip: "Aktives Volumen versetzen / verdicken",
    },
    draft: {
      label: "Formschräge",
      tooltip: "Flächen des aktiven Volumens anstellen",
    },
    hole: {
      label: "Bohrung",
      tooltip: "Zylindrische Bohrung ins aktive Volumen",
    },
    faceOffset: {
      label: "Flächenversatz",
      tooltip: "Fläche entlang der Normalen versetzen (plan oder Freiform)",
    },
    edgeMove: {
      label: "Kante verschieben",
      tooltip: "Volumenkante um dx dy dz (mm) verschieben",
    },
    imprint: {
      label: "Prägen",
      tooltip: "Skizze auf planare Fläche prägen und auftragen/taschen",
    },
    surface: {
      label: "Fläche",
      tooltip: "Regel-/Loftfläche aus Skizzen; optionale Dicke",
    },
    fuseAll: {
      label: "Alle vereinigen",
      tooltip: "Alle unabhängigen Volumenkörper zu einem vereinen",
    },
  },
  subtools: {
    "select-pointer": {
      label: "Zeiger",
      tooltip: "Klicken zum Auswählen; Umschalt addiert",
    },
    "select-object": {
      label: "Objekt",
      tooltip: "Klick wählt ganzes Objekt / geschlossenes Profil",
    },
    "select-lasso": {
      label: "Lasso",
      tooltip: "Freihand-Polygon ziehen; Objekte darin werden gewählt",
    },
    "select-ellipse": {
      label: "Ellipse",
      tooltip: "Ellipsen-Auswahlrahmen ziehen",
    },
    "line-two-point": {
      label: "Zwei Punkte",
      tooltip: "Start klicken, Ende klicken",
    },
    "line-center-point": {
      label: "Mittelpunkt",
      tooltip: "Mitte, dann Endpunkt (symmetrisch)",
    },
    "line-polygon": {
      label: "Polygonzug",
      tooltip:
        "Als Polylinie ketten — Doppelklick/Enter öffnet beenden; Start zum Schließen",
    },
    "circle-center": { label: "Kreis", tooltip: "Mittelpunkt + Radius" },
    "circle-ellipse": {
      label: "Ellipse",
      tooltip: "Mittelpunkt + Ecke (achsenparallel)",
    },
    "circle-pill": {
      label: "Stadium",
      tooltip: "Stadium / Pill über zwei Ecken",
    },
    "spline-fit": {
      label: "Fit",
      tooltip: "Mehrere Kontrollpunkte — Enter beendet (min. 2)",
    },
    "spline-3pt": {
      label: "3-Punkt",
      tooltip: "Drei Kontrollpunkte — Commit beim dritten Klick",
    },
  },
  ui: {
    file: "Datei",
    save: "JSON speichern",
    share: "Teilen",
    print: "PDF drucken (Blatt oder gesamte Zeichnung)",
    undo: "Rückgängig",
    redo: "Wiederholen",
    commandPalette: "Befehlspalette",
    cloudProjects: "Cloud-Projekte",
    viewportMode: "Ansichtsmodus",
    viewport3d: "3D-Ansicht",
    inspector: "Inspektor",
    hideInspector: "Inspektor ausblenden",
    showInspector: "Inspektor einblenden",
    showLayers: "Ebenen & Features einblenden",
    hideLayers: "Ebenen & Features ausblenden",
    layers: "Ebenen",
    addLayer: "Ebene hinzufügen",
    document: "Dokument",
    name: "Name",
    unit: "Einheit",
    sheet: "Blatt",
    view: "Ansicht",
    orientation: "Ausrichtung",
    portrait: "Hochformat",
    landscape: "Querformat",
    infinite: "Unendlich",
    documentView: "Dokument",
    titleBlock: "Schriftfeld",
    showOnSheet: "Auf Blatt anzeigen",
    titleBlockStyle: "Schriftfeld-Stil",
    titleBlockDin6771: "DIN 6771-1",
    titleBlockIso7200: "ISO 7200",
    sheetFrame: "Blattrahmen",
    sheetFrameNone: "Keiner",
    sheetFrameIso5457: "ISO 5457",
    sheetFrameGrid: "Koordinatennetz",
    sheetFrameTrimMarks: "Beschnittmarken",
    topStrip: "Kopfzeile",
    signatures: "Unterschriften",
    identification: "Kennzeichnung",
    identifying: "Identifizierend",
    descriptive: "Beschreibend",
    administrative: "Administrativ",
    selectEntity: "Objekt zum Prüfen auswählen.",
    lineStyle: "Linienstil",
    thickness: "Stärke (mm)",
    color: "Farbe",
    content: "Inhalt",
    heightMm: "Höhe (mm)",
    tool: "Werkzeug",
    zoom: "Zoom",
    entities: "Obj.",
    osnap: "OSNAP",
    snap: "SNAP",
    grid: "RASTER",
    ortho: "ORTHO",
    objectSnap: "Objektfang (End/Mit/Zen/Nah/Lot)",
    gridSnap: "Rasterfang",
    showGrid: "Raster anzeigen",
    orthoHint: "Ortho (oder Umschalt halten)",
    features: "Features",
    layersAndActions: "Ebenen & Aktionen",
    parameters: "Parameter",
    actions: "Aktionen",
    otherFeatures: "Weitere Features",
    bom: "Stückliste",
    commandLine: "Befehlszeile",
    chromeModel: "Modell",
    chromeSelect: "Auswahl",
    chromeSketch: "Skizze",
    chromeDisplay: "Anzeige",
    chromeAids: "Hilfen",
    planesOff: "Skizzenebenen aus",
    planesActive: "Skizzenebene: aktive Ebene",
    planesAll: "Skizzenebenen: alle Ebenen",
    layerVisibility: "Ebenensichtbarkeit",
    layerVisShow: "Einblenden",
    layerVisHideLayerAndContent: "Ebene und Inhalt ausblenden",
    layerVisHideLayerAndContentHint:
      "Füllung, Umriss, Linien und Objekte dieser Ebene ausblenden",
    layerVisHideLayerOnly: "Nur Ebene ausblenden",
    layerVisHideLayerOnlyHint:
      "Nur Füllung und Umriss ausblenden; Linien und Objekte bleiben",
    layerVisShowOnlyThis: "Nur diese Ebene und Inhalt zeigen",
    layerVisShowAll: "Alle Ebenen einblenden",
    language: "Sprache",
    toolButtonDisplay: "Werkzeugschaltflächen",
    toolButtonDisplayIcons: "Nur Symbole",
    toolButtonDisplayIconsAndText: "Text und Symbole",
    toolButtonDisplayText: "Nur Text",
    sectionSliceAxis: "Achse",
    sectionSliceOffset: "Versatz",
    sectionSliceFlip: "Seite umkehren",
    sectionSliceReset: "Schnitt aus",
    explodedViewAmount: "Explosion",
    explodedViewNeedBodies: "Mindestens 2 Körper",
    material: "Material",
    materialNone: "Keine",
    materialCustomColor: "Benutzerdefinierte Farbe",
    materialSearch: "Materialien suchen",
    materialBrowseLibrary: "Materialbibliothek öffnen",
    materialUnlink: "Material entfernen",
    materialResetColor: "Farbe zurücksetzen",
    materialMass: "Masse",
    materialDensity: "Dichte",
    materialCategoryMetal: "Metall",
    materialCategoryWood: "Holz",
    materialCategoryPolymer: "Polymer",
    materialCategoryGlass: "Glas",
    materialCategoryMineral: "Mineral",
    materialCategoryElastomer: "Elastomer",
    materialCategoryOther: "Sonstiges",
    tolerance: "Toleranz",
    toleranceNone: "Keine",
    toleranceSymmetric: "Symmetrisch ±",
    toleranceDeviation: "Abmaß",
    toleranceLimits: "Grenzmaße",
    toleranceFit: "Passung",
    toleranceValue: "Wert",
    toleranceUpper: "Oberes",
    toleranceLower: "Unteres",
    toleranceDesignation: "Klasse",
  },
};

const sv: CadMessages = {
  groups: {
    navigate: "Navigera",
    draw: "2D",
    solid: "3D",
    modify: "Ändra",
    boolean: "Boolesk",
    constraint: "Villkor",
  },
  tools: {
    select: {
      label: "Markera",
      tooltip: "Markera objekt. Underverktyg: pekare, objekt, lasso, ellips.",
    },
    pan: { label: "Panorera", tooltip: "Panorera 2D-vyn (eller mittenklick-dra)" },
    zoom: {
      label: "Zoom",
      tooltip: "Klicka för att zooma in · Skift-klick ut · dra ett fönster",
    },
    focus: {
      label: "Fokus",
      tooltip: "Anpassa vyn till alla ritningselement",
    },
    line: {
      label: "Linje",
      tooltip: "Rak segment. Underverktyg: två punkter, mittpunkt, polygon.",
    },
    rect: { label: "Rektangel", tooltip: "Axelparallel rektangel med två hörn" },
    circle: {
      label: "Cirkel",
      tooltip: "Cirkel, ellips eller stadium. Underverktyg vid hover.",
    },
    arc: { label: "Båge", tooltip: "Cirkelbåge med tre punkter" },
    polyline: {
      label: "Polylinje",
      tooltip:
        "Flersegments polylinje — dubbelklick eller Enter avslutar öppen; klicka start för att stänga",
    },
    spline: {
      label: "Spline",
      tooltip: "Spline. Underverktyg: fit (Enter) eller 3-punkt.",
    },
    text: { label: "Text", tooltip: "Placera ritningstext (höjd i mm)" },
    dimension: {
      label: "Mått",
      tooltip: "Linjärt mått (DIN EN ISO 129-1)",
    },
    move: { label: "Flytta", tooltip: "Flytta markering med två punkter" },
    copy: { label: "Kopiera", tooltip: "Kopiera markering med två punkter" },
    rotate: { label: "Rotera", tooltip: "Rotera markering kring en punkt" },
    mirror: {
      label: "Spegla",
      tooltip: "Spegla markering över en axel med två punkter",
    },
    offset: { label: "Offset", tooltip: "Offset slutna profiler / kanter" },
    trim: {
      label: "Trimma",
      tooltip: "Power-trim: dra streckad stroke över kurvor.",
    },
    extend: {
      label: "Förläng",
      tooltip: "Dra linjens ände — streckad förhandsvisning följer.",
    },
    group: { label: "Gruppera", tooltip: "Gruppera markerade objekt (minst 2)" },
    ungroup: { label: "Dela grupp", tooltip: "Ta bort gruppering för markering" },
    array: {
      label: "Array",
      tooltip:
        "Rektangulär array — ange kolumner rader, sedan två punkter för kolumnavstånd",
    },
    extrude: {
      label: "Extrudera",
      tooltip: "Extrudera valda slutna profiler till en solid",
    },
    revolve: {
      label: "Rotera",
      tooltip: "Rotera valda slutna profiler runt en axel",
    },
    fillet: {
      label: "Filé",
      tooltip: "Filékanter på aktiv solidfunktion",
    },
    shell: {
      label: "Skal",
      tooltip:
        "Holka ur den aktiva soliden med en väggtjocklek; klicka ytor för att öppna",
    },
    cut: {
      label: "Skär",
      tooltip: "Boolesk skärning av de två senaste soliderna",
    },
    fuse: {
      label: "Sammanfoga",
      tooltip: "Boolesk sammanfogning av de två senaste soliderna",
    },
    common: {
      label: "Gemensam",
      tooltip: "Boolesk skärningsmängd av de två senaste soliderna",
    },
    union: { label: "Union", tooltip: "Boolesk union av slutna profiler" },
    difference: {
      label: "Differens",
      tooltip: "Boolesk differens (första minus övriga)",
    },
    intersect: { label: "Skärning", tooltip: "Boolesk skärning" },
    xor: { label: "XOR", tooltip: "Boolesk exklusiv eller" },
    coincident: {
      label: "Sammanfallande",
      tooltip: "Villkor: två punkter sammanfaller",
    },
    distance: {
      label: "Avstånd",
      tooltip: "Villkor: fast avstånd mellan punkter",
    },
    horizontal: {
      label: "Horisontell",
      tooltip: "Villkor: linje horisontell",
    },
    vertical: { label: "Vertikal", tooltip: "Villkor: linje vertikal" },
    parallel: {
      label: "Parallell",
      tooltip: "Villkor: två linjer parallella",
    },
    equal: { label: "Lika", tooltip: "Villkor: lika längd" },
    angle: { label: "Vinkel", tooltip: "Villkor: vinkel mellan linjer" },
    tangent: {
      label: "Tangent",
      tooltip: "Villkor: linje tangent till cirkel",
    },
    measure: {
      label: "Mät",
      tooltip: "3D: klicka två punkter på en solid (eller XY-plan)",
    },
    sectionSlice: {
      label: "Sektionsvy",
      tooltip:
        "Icke-förstörande 3D-klippplan (axel, förskjutning, vänd). Ändrar inte geometrin.",
    },
    explodedView: {
      label: "Sprängvy",
      tooltip:
        "Separera flera 3D-kroppar utåt från sammanställningens centrum (endast visuellt)",
    },
    chamfer: {
      label: "Fas",
      tooltip: "Fasa kanter på den aktiva soliden",
    },
    pattern: {
      label: "Mönster",
      tooltip: "Rektangulärt linjärt mönster av den aktiva soliden",
    },
    loft: {
      label: "Loft",
      tooltip: "Lofta genom 2+ skisser (välj skisser i Features)",
    },
    sweep: {
      label: "Svep",
      tooltip: "Svep aktiv profilskiss längs valda banentiteter",
    },
    pipe: {
      label: "Rör",
      tooltip: "Cirkulärt rör längs valda banentiteter",
    },
    featureMirror: {
      label: "Funktionsspegling",
      tooltip: "Spegla den aktiva soliden över Topp/Fram/Sida",
    },
    thicken: {
      label: "Förtjocka",
      tooltip: "Förskjut / förtjocka den aktiva soliden",
    },
    draft: {
      label: "Släppning",
      tooltip: "Släppning på den aktiva solidens ytor",
    },
    hole: {
      label: "Hål",
      tooltip: "Skär ett cylindriskt hål i den aktiva soliden",
    },
    faceOffset: {
      label: "Ytförskjutning",
      tooltip: "Förskjut en yta längs normalen",
    },
    edgeMove: {
      label: "Flytta kant",
      tooltip: "Flytta en solidkant med dx dy dz (mm)",
    },
    imprint: {
      label: "Prägla",
      tooltip: "Prägla en skiss på en plan yta och pad/pocket",
    },
    surface: {
      label: "Yta",
      tooltip: "Skapa ruled/loft-yta från skisser; valfri tjocklek",
    },
    fuseAll: {
      label: "Sammanfoga alla",
      tooltip: "Sammanfoga alla oberoende solider till en",
    },
  },
  subtools: {
    "select-pointer": {
      label: "Pekare",
      tooltip: "Klicka för att markera; Shift lägger till",
    },
    "select-object": {
      label: "Objekt",
      tooltip: "Klick tar hela objektet / sluten profil",
    },
    "select-lasso": {
      label: "Lasso",
      tooltip: "Dra frihandspolygon; objekt inuti markeras",
    },
    "select-ellipse": {
      label: "Ellips",
      tooltip: "Dra elliptisk markeringsram",
    },
    "line-two-point": {
      label: "Två punkter",
      tooltip: "Klicka start, klicka slut",
    },
    "line-center-point": {
      label: "Mittpunkt",
      tooltip: "Mitten sedan slutpunkt (symmetrisk)",
    },
    "line-polygon": {
      label: "Polygonlinje",
      tooltip:
        "Kedja till polylinje — dubbelklick/Enter avslutar öppen; start för att stänga",
    },
    "circle-center": { label: "Cirkel", tooltip: "Centrum + radie" },
    "circle-ellipse": {
      label: "Ellips",
      tooltip: "Centrum + hörn (axelparallell)",
    },
    "circle-pill": {
      label: "Stadium",
      tooltip: "Stadium / pill med två hörn",
    },
    "spline-fit": {
      label: "Fit",
      tooltip: "Flera kontrollpunkter — Enter avslutar (min 2)",
    },
    "spline-3pt": {
      label: "3-punkt",
      tooltip: "Tre kontrollpunkter — klar vid tredje klick",
    },
  },
  ui: {
    file: "Fil",
    save: "Spara JSON",
    share: "Dela",
    print: "Skriv ut PDF (ark eller hela ritningen)",
    undo: "Ångra",
    redo: "Gör om",
    commandPalette: "Kommandopalett",
    cloudProjects: "Molnprojekt",
    viewportMode: "Visningsläge",
    viewport3d: "3D-vy",
    inspector: "Inspektör",
    hideInspector: "Dölj inspektör",
    showInspector: "Visa inspektör",
    showLayers: "Visa lager & features",
    hideLayers: "Dölj lager & features",
    layers: "Lager",
    addLayer: "Lägg till lager",
    document: "Dokument",
    name: "Namn",
    unit: "Enhet",
    sheet: "Ark",
    view: "Vy",
    orientation: "Orientering",
    portrait: "Stående",
    landscape: "Liggande",
    infinite: "Oändlig",
    documentView: "Dokument",
    titleBlock: "Namnlist",
    showOnSheet: "Visa på arket",
    titleBlockStyle: "Namnliststil",
    titleBlockDin6771: "DIN 6771-1",
    titleBlockIso7200: "ISO 7200",
    sheetFrame: "Arksram",
    sheetFrameNone: "Ingen",
    sheetFrameIso5457: "ISO 5457",
    sheetFrameGrid: "Rutnät",
    sheetFrameTrimMarks: "Skärmärken",
    topStrip: "Övre list",
    signatures: "Signaturer",
    identification: "Identifiering",
    identifying: "Identifierande",
    descriptive: "Beskrivande",
    administrative: "Administrativ",
    selectEntity: "Markera ett objekt att inspektera.",
    lineStyle: "Linjestil",
    thickness: "Tjocklek (mm)",
    color: "Färg",
    content: "Innehåll",
    heightMm: "Höjd (mm)",
    tool: "Verktyg",
    zoom: "Zoom",
    entities: "obj",
    osnap: "OSNAP",
    snap: "SNAP",
    grid: "RUTNÄT",
    ortho: "ORTHO",
    objectSnap: "Objektknapp (ände/mitt/cen/nära/norm)",
    gridSnap: "Rutnätsknapp",
    showGrid: "Visa rutnät",
    orthoHint: "Ortho (eller håll Shift)",
    features: "Features",
    layersAndActions: "Lager & åtgärder",
    parameters: "Parametrar",
    actions: "Åtgärder",
    otherFeatures: "Övriga features",
    bom: "BOM",
    commandLine: "Kommandorad",
    chromeModel: "Modell",
    chromeSelect: "Markera",
    chromeSketch: "Skiss",
    chromeDisplay: "Visning",
    chromeAids: "Hjälpmedel",
    planesOff: "Skissplan av",
    planesActive: "Skissplan: aktivt lager",
    planesAll: "Skissplan: alla lager",
    layerVisibility: "Lagersynlighet",
    layerVisShow: "Visa",
    layerVisHideLayerAndContent: "Dölj lager och innehåll",
    layerVisHideLayerAndContentHint:
      "Dölj lagrets planfyllning, kontur, linjer och objekt",
    layerVisHideLayerOnly: "Dölj endast lager",
    layerVisHideLayerOnlyHint:
      "Dölj planfyllning och kontur; linjer och objekt syns",
    layerVisShowOnlyThis: "Visa endast detta lager och innehåll",
    layerVisShowAll: "Visa alla lager",
    language: "Språk",
    toolButtonDisplay: "Verktygsknappar",
    toolButtonDisplayIcons: "Endast ikoner",
    toolButtonDisplayIconsAndText: "Text och ikoner",
    toolButtonDisplayText: "Endast text",
    sectionSliceAxis: "Axel",
    sectionSliceOffset: "Förskjutning",
    sectionSliceFlip: "Vänd sida",
    sectionSliceReset: "Sektion av",
    explodedViewAmount: "Explosion",
    explodedViewNeedBodies: "Kräver 2+ kroppar",
    material: "Material",
    materialNone: "Ingen",
    materialCustomColor: "Anpassad färg",
    materialSearch: "Sök material",
    materialBrowseLibrary: "Öppna materialbibliotek",
    materialUnlink: "Rensa material",
    materialResetColor: "Återställ färg",
    materialMass: "Massa",
    materialDensity: "Densitet",
    materialCategoryMetal: "Metall",
    materialCategoryWood: "Trä",
    materialCategoryPolymer: "Polymer",
    materialCategoryGlass: "Glas",
    materialCategoryMineral: "Mineral",
    materialCategoryElastomer: "Elastomer",
    materialCategoryOther: "Övrigt",
    tolerance: "Tolerans",
    toleranceNone: "Ingen",
    toleranceSymmetric: "Symmetrisk ±",
    toleranceDeviation: "Avvikelse",
    toleranceLimits: "Gränsmått",
    toleranceFit: "Passning",
    toleranceValue: "Värde",
    toleranceUpper: "Övre",
    toleranceLower: "Undre",
    toleranceDesignation: "Klass",
  },
};

const fi: CadMessages = {
  groups: {
    navigate: "Navigointi",
    draw: "2D",
    solid: "3D",
    modify: "Muokkaa",
    boolean: "Boolean",
    constraint: "Ehdot",
  },
  tools: {
    select: {
      label: "Valitse",
      tooltip: "Valitse kohteita. Alityökalut: osoitin, objekti, lasso, ellipsi.",
    },
    pan: { label: "Vieritä", tooltip: "Vieritä 2D-näkymää (tai keskinäppäin)" },
    zoom: {
      label: "Zoom",
      tooltip: "Napsauta lähentääksesi · Vaihto+napsautus loitontaa · vedä ikkuna",
    },
    focus: {
      label: "Kohdista",
      tooltip: "Sovita kaikki piirustuksen elementit näkymään",
    },
    line: {
      label: "Viiva",
      tooltip: "Suora. Alityökalut: kaksi pistettä, keskipiste, moniviiva.",
    },
    rect: { label: "Suorakulmio", tooltip: "Akselisuora suorakulmio kahdella kulmalla" },
    circle: {
      label: "Ympyrä",
      tooltip: "Ympyrä, ellipsi tai stadium. Alityökalut hoverilla.",
    },
    arc: { label: "Kaari", tooltip: "Ympyränkaari kolmella pisteellä" },
    polyline: {
      label: "Moniviiva",
      tooltip:
        "Monisegmenttinen moniviiva — kaksoisnapsautus tai Enter lopettaa auki; alkuun napsautus sulkee",
    },
    spline: {
      label: "Spline",
      tooltip: "Spline. Alityökalut: fit (Enter) tai 3-piste.",
    },
    text: { label: "Teksti", tooltip: "Sijoita piirustusteksti (korkeus mm)" },
    dimension: {
      label: "Mitoitus",
      tooltip: "Lineaarinen mitoitus (DIN EN ISO 129-1)",
    },
    move: { label: "Siirrä", tooltip: "Siirrä valinta kahdella pisteellä" },
    copy: { label: "Kopioi", tooltip: "Kopioi valinta kahdella pisteellä" },
    rotate: { label: "Kierrä", tooltip: "Kierrä valintaa pisteen ympäri" },
    mirror: {
      label: "Peilaa",
      tooltip: "Peilaa valinta kahden pisteen akselilla",
    },
    offset: { label: "Offset", tooltip: "Offset suljetuille profiileille / reunoille" },
    trim: {
      label: "Trimmaa",
      tooltip: "Power-trim: vedä katkoviivaa käyrien yli.",
    },
    extend: {
      label: "Jatka",
      tooltip: "Vedä viivan päätä — katkoviivaesikatselu seuraa.",
    },
    group: { label: "Ryhmittä", tooltip: "Ryhmittä valitut (vähintään 2)" },
    ungroup: { label: "Pura ryhmä", tooltip: "Poista valinnan ryhmitys" },
    array: {
      label: "Taulukko",
      tooltip:
        "Suorakulmainen taulukko — anna sarakkeet rivit, sitten kaksi pistettä sarakkeelle",
    },
    extrude: {
      label: "Pursota",
      tooltip: "Pursota valitut suljetut profiilit kiinteäksi",
    },
    revolve: {
      label: "Pyöräytä",
      tooltip: "Pyöräytä valitut suljetut profiilit akselin ympäri",
    },
    fillet: {
      label: "Pyöristys",
      tooltip: "Pyöristä aktiivisen kiinteän ominaisuuden reunat",
    },
    shell: {
      label: "Kuori",
      tooltip:
        "Onteloi aktiivinen kappale seinämäpaksuudella; avaa pinnat napsauttamalla",
    },
    cut: {
      label: "Leikkaus",
      tooltip: "Kahden viimeisen kiinteän ominaisuuden boolean-leikkaus",
    },
    fuse: {
      label: "Yhdistä",
      tooltip: "Kahden viimeisen kiinteän ominaisuuden boolean-yhdistys",
    },
    common: {
      label: "Yhteinen",
      tooltip: "Kahden viimeisen kiinteän ominaisuuden boolean-leikkauspinta",
    },
    union: { label: "Unioni", tooltip: "Boolean-unioni suljetuille profiileille" },
    difference: {
      label: "Erotus",
      tooltip: "Boolean-erotus (ensimmäinen miinus muut)",
    },
    intersect: { label: "Leikkaus", tooltip: "Boolean-leikkaus" },
    xor: { label: "XOR", tooltip: "Boolean XOR" },
    coincident: {
      label: "Yhteensattuva",
      tooltip: "Ehto: kaksi pistettä samaan paikkaan",
    },
    distance: {
      label: "Etäisyys",
      tooltip: "Ehto: kiinteä etäisyys pisteiden välillä",
    },
    horizontal: {
      label: "Vaaka",
      tooltip: "Ehto: viiva vaakasuora",
    },
    vertical: { label: "Pysty", tooltip: "Ehto: viiva pystysuora" },
    parallel: {
      label: "Rinnakkain",
      tooltip: "Ehto: kaksi viivaa rinnakkain",
    },
    equal: { label: "Yhtäsuuri", tooltip: "Ehto: sama pituus" },
    angle: { label: "Kulma", tooltip: "Ehto: kulma viivojen välillä" },
    tangent: {
      label: "Tangentti",
      tooltip: "Ehto: viiva ympyrän tangentti",
    },
    measure: {
      label: "Mittaa",
      tooltip: "3D: napsauta kahta pistettä kappaleessa (tai XY-tasossa)",
    },
    sectionSlice: {
      label: "Leikkausnäkymä",
      tooltip:
        "Ei-tuhoava 3D-leikkaustaso (akseli, siirros, kääntö). Ei muuta geometriaa.",
    },
    explodedView: {
      label: "Räjäytysnäkymä",
      tooltip:
        "Erota useita 3D-kappaleita kokoonpanon keskipisteestä ulospäin (vain visuaalinen)",
    },
    chamfer: {
      label: "Viiste",
      tooltip: "Viistä aktiivisen kappaleen särmät",
    },
    pattern: {
      label: "Kuvio",
      tooltip: "Suorakulmainen lineaarinen kuvio aktiivisesta kappaleesta",
    },
    loft: {
      label: "Loft",
      tooltip: "Loftaa 2+ luonnoksen kautta (valitse luonnokset Features-paneelista)",
    },
    sweep: {
      label: "Pyyhkäisy",
      tooltip: "Pyyhkäise aktiivinen profiili valittuja polkuja pitkin",
    },
    pipe: {
      label: "Putki",
      tooltip: "Ympyräputki valittuja polkuja pitkin",
    },
    featureMirror: {
      label: "Piirrepeilaus",
      tooltip: "Peilaa aktiivinen kappale Ylä/Etu/Sivu-tasoon",
    },
    thicken: {
      label: "Paksunna",
      tooltip: "Siirrä / paksunna aktiivista kappaletta",
    },
    draft: {
      label: "Vetokulma",
      tooltip: "Lisää vetokulma aktiivisen kappaleen pinnoille",
    },
    hole: {
      label: "Reikä",
      tooltip: "Leikkaa lieriöreikä aktiiviseen kappaleeseen",
    },
    faceOffset: {
      label: "Pinnan siirto",
      tooltip: "Siirrä pintaa normaalin suuntaan",
    },
    edgeMove: {
      label: "Särmän siirto",
      tooltip: "Siirrä kappaleen särmää dx dy dz (mm)",
    },
    imprint: {
      label: "Paina",
      tooltip: "Paina luonnos tasopinnalle ja pad/pocket",
    },
    surface: {
      label: "Pinta",
      tooltip: "Luo ruled/loft-pinta luonnoksista; valinnainen paksuus",
    },
    fuseAll: {
      label: "Yhdistä kaikki",
      tooltip: "Yhdistä kaikki erilliset kappaleet yhdeksi",
    },
  },
  subtools: {
    "select-pointer": {
      label: "Osoitin",
      tooltip: "Napsauta valitaksesi; Shift lisää",
    },
    "select-object": {
      label: "Objekti",
      tooltip: "Napsautus valitsee koko objektin / suljetun profiilin",
    },
    "select-lasso": {
      label: "Lasso",
      tooltip: "Vedä vapaamuotoinen monikulmio; sisällä olevat valitaan",
    },
    "select-ellipse": {
      label: "Ellipsi",
      tooltip: "Vedä elliptinen valintakeke",
    },
    "line-two-point": {
      label: "Kaksi pistettä",
      tooltip: "Napsauta alku, napsauta loppu",
    },
    "line-center-point": {
      label: "Keskipiste",
      tooltip: "Keskipiste sitten päätepiste (symmetrinen)",
    },
    "line-polygon": {
      label: "Moniviiva",
      tooltip:
        "Ketjuta moniviivaksi — kaksoisnapsautus/Enter lopettaa auki; alku sulkee",
    },
    "circle-center": { label: "Ympyrä", tooltip: "Keskipiste + säde" },
    "circle-ellipse": {
      label: "Ellipsi",
      tooltip: "Keskipiste + kulma (akselisuora)",
    },
    "circle-pill": {
      label: "Stadium",
      tooltip: "Stadium / pill kahdella kulmalla",
    },
    "spline-fit": {
      label: "Fit",
      tooltip: "Useita kontrollipisteitä — Enter lopettaa (min 2)",
    },
    "spline-3pt": {
      label: "3-piste",
      tooltip: "Kolme kontrollipistettä — valmis kolmannella napsautuksella",
    },
  },
  ui: {
    file: "Tiedosto",
    save: "Tallenna JSON",
    share: "Jaa",
    print: "Tulosta PDF (arkki tai koko piirustus)",
    undo: "Kumoa",
    redo: "Tee uudelleen",
    commandPalette: "Komentopaletti",
    cloudProjects: "Pilviprojektit",
    viewportMode: "Näkymätila",
    viewport3d: "3D-näkymä",
    inspector: "Tarkastaja",
    hideInspector: "Piilota tarkastaja",
    showInspector: "Näytä tarkastaja",
    showLayers: "Näytä tasot & featuret",
    hideLayers: "Piilota tasot & featuret",
    layers: "Tasot",
    addLayer: "Lisää taso",
    document: "Asiakirja",
    name: "Nimi",
    unit: "Yksikkö",
    sheet: "Arkki",
    view: "Näkymä",
    orientation: "Suunta",
    portrait: "Pysty",
    landscape: "Vaaka",
    infinite: "Ääretön",
    documentView: "Asiakirja",
    titleBlock: "Nimilehti",
    showOnSheet: "Näytä arkilla",
    titleBlockStyle: "Nimilehden tyyli",
    titleBlockDin6771: "DIN 6771-1",
    titleBlockIso7200: "ISO 7200",
    sheetFrame: "Arkkikehys",
    sheetFrameNone: "Ei kehystä",
    sheetFrameIso5457: "ISO 5457",
    sheetFrameGrid: "Ruudukko",
    sheetFrameTrimMarks: "Leikkausmerkit",
    topStrip: "Yläkaista",
    signatures: "Allekirjoitukset",
    identification: "Tunnistus",
    identifying: "Tunnistavat",
    descriptive: "Kuvailevat",
    administrative: "Hallinnolliset",
    selectEntity: "Valitse tarkastettava kohde.",
    lineStyle: "Viivatyyli",
    thickness: "Paksuus (mm)",
    color: "Väri",
    content: "Sisältö",
    heightMm: "Korkeus (mm)",
    tool: "Työkalu",
    zoom: "Zoom",
    entities: "kohdetta",
    osnap: "OSNAP",
    snap: "SNAP",
    grid: "RUUDUKKO",
    ortho: "ORTHO",
    objectSnap: "Objektinapsaus (pää/keski/kesk/lähellä/norm)",
    gridSnap: "Ruudukkonapsaus",
    showGrid: "Näytä ruudukko",
    orthoHint: "Ortho (tai pidä Shift)",
    features: "Featuret",
    layersAndActions: "Tasot & toiminnot",
    parameters: "Parametrit",
    actions: "Toiminnot",
    otherFeatures: "Muut featuret",
    bom: "OSALUETTELO",
    commandLine: "Komentorivi",
    chromeModel: "Malli",
    chromeSelect: "Valinta",
    chromeSketch: "Luonnos",
    chromeDisplay: "Näyttö",
    chromeAids: "Aputoiminnot",
    planesOff: "Luonnostasot pois",
    planesActive: "Luonnostaso: aktiivinen taso",
    planesAll: "Luonnostasot: kaikki tasot",
    layerVisibility: "Tason näkyvyys",
    layerVisShow: "Näytä",
    layerVisHideLayerAndContent: "Piilota taso ja sisältö",
    layerVisHideLayerAndContentHint:
      "Piilota tason täyttö, ääriviiva, viivat ja objektit",
    layerVisHideLayerOnly: "Piilota vain taso",
    layerVisHideLayerOnlyHint:
      "Piilota täyttö ja ääriviiva; viivat ja objektit jäävät",
    layerVisShowOnlyThis: "Näytä vain tämä taso ja sisältö",
    layerVisShowAll: "Näytä kaikki tasot",
    language: "Kieli",
    toolButtonDisplay: "Työkalupainikkeet",
    toolButtonDisplayIcons: "Vain kuvakkeet",
    toolButtonDisplayIconsAndText: "Teksti ja kuvakkeet",
    toolButtonDisplayText: "Vain teksti",
    sectionSliceAxis: "Akseli",
    sectionSliceOffset: "Siirros",
    sectionSliceFlip: "Käännä puoli",
    sectionSliceReset: "Leikkaus pois",
    explodedViewAmount: "Räjäytys",
    explodedViewNeedBodies: "Vaatii 2+ kappaletta",
    material: "Materiaali",
    materialNone: "Ei mitään",
    materialCustomColor: "Mukautettu väri",
    materialSearch: "Hae materiaaleja",
    materialBrowseLibrary: "Avaa materiaalikirjasto",
    materialUnlink: "Poista materiaali",
    materialResetColor: "Palauta väri",
    materialMass: "Massa",
    materialDensity: "Tiheys",
    materialCategoryMetal: "Metalli",
    materialCategoryWood: "Puu",
    materialCategoryPolymer: "Polymeeri",
    materialCategoryGlass: "Lasi",
    materialCategoryMineral: "Mineraali",
    materialCategoryElastomer: "Elastomeeri",
    materialCategoryOther: "Muu",
    tolerance: "Toleranssi",
    toleranceNone: "Ei",
    toleranceSymmetric: "Symmetrinen ±",
    toleranceDeviation: "Poikkeama",
    toleranceLimits: "Raja-arvot",
    toleranceFit: "Sovite",
    toleranceValue: "Arvo",
    toleranceUpper: "Ylä",
    toleranceLower: "Ala",
    toleranceDesignation: "Luokka",
  },
};

const fr: CadMessages = {
  groups: {
    navigate: "Navigation",
    draw: "2D",
    solid: "3D",
    modify: "Modifier",
    boolean: "Booléen",
    constraint: "Contraintes",
  },
  tools: {
    select: {
      label: "Sélection",
      tooltip: "Sélectionner. Sous-outils : pointeur, objet, lasso, ellipse.",
    },
    pan: { label: "Panoramique", tooltip: "Déplacer la vue 2D (ou clic molette)" },
    zoom: {
      label: "Zoom",
      tooltip: "Clic pour zoomer · Maj+clic pour dézoomer · glisser une fenêtre",
    },
    focus: {
      label: "Cadrer",
      tooltip: "Ajuster la vue à tous les éléments du dessin",
    },
    line: {
      label: "Ligne",
      tooltip: "Segment droit. Sous-outils : deux points, centre, polygone.",
    },
    rect: { label: "Rectangle", tooltip: "Rectangle aligné par deux coins" },
    circle: {
      label: "Cercle",
      tooltip: "Cercle, ellipse ou pillule. Sous-outils au survol.",
    },
    arc: { label: "Arc", tooltip: "Arc circulaire en trois points" },
    polyline: {
      label: "Polyligne",
      tooltip:
        "Polyligne multi-segments — double-clic ou Entrée pour finir ouverte ; clic sur le départ pour fermer",
    },
    spline: {
      label: "Spline",
      tooltip: "Spline. Sous-outils : fit (Entrée) ou 3 points.",
    },
    text: { label: "Texte", tooltip: "Placer un texte (hauteur en mm)" },
    dimension: {
      label: "Cote",
      tooltip: "Cote linéaire (DIN EN ISO 129-1)",
    },
    move: { label: "Déplacer", tooltip: "Déplacer la sélection par deux points" },
    copy: { label: "Copier", tooltip: "Copier la sélection par deux points" },
    rotate: { label: "Rotation", tooltip: "Tourner la sélection autour d’un point" },
    mirror: {
      label: "Miroir",
      tooltip: "Miroir de la sélection sur un axe à deux points",
    },
    offset: { label: "Décalage", tooltip: "Décaler profils fermés / arêtes" },
    trim: {
      label: "Ajuster",
      tooltip: "Power trim : glisser un trait en pointillés sur les courbes.",
    },
    extend: {
      label: "Prolonger",
      tooltip: "Glisser l’extrémité — aperçu en pointillés.",
    },
    group: { label: "Grouper", tooltip: "Grouper la sélection (2+)" },
    ungroup: { label: "Dégrouper", tooltip: "Dégrouper la sélection" },
    array: {
      label: "Réseau",
      tooltip:
        "Réseau rectangulaire — saisir cols lignes, puis deux points pour l’espacement",
    },
    extrude: {
      label: "Extruder",
      tooltip: "Extruder le(s) profil(s) fermé(s) sélectionné(s) en solide",
    },
    revolve: {
      label: "Révolution",
      tooltip: "Faire tourner le(s) profil(s) fermé(s) autour d’un axe",
    },
    fillet: {
      label: "Congé",
      tooltip: "Congé sur les arêtes de la fonction solide active",
    },
    shell: {
      label: "Coque",
      tooltip:
        "Évider le solide actif avec une épaisseur de paroi ; cliquer les faces à ouvrir",
    },
    cut: {
      label: "Couper",
      tooltip: "Coupe booléenne des deux dernières fonctions solides",
    },
    fuse: {
      label: "Fusionner",
      tooltip: "Fusion booléenne des deux dernières fonctions solides",
    },
    common: {
      label: "Commun",
      tooltip: "Intersection booléenne des deux dernières fonctions solides",
    },
    union: { label: "Union", tooltip: "Union booléenne de profils fermés" },
    difference: {
      label: "Différence",
      tooltip: "Différence booléenne (premier moins le reste)",
    },
    intersect: { label: "Intersection", tooltip: "Intersection booléenne" },
    xor: { label: "XOR", tooltip: "Ou exclusif booléen" },
    coincident: {
      label: "Coïncident",
      tooltip: "Contrainte : deux points coïncidents",
    },
    distance: {
      label: "Distance",
      tooltip: "Contrainte : distance fixe entre points",
    },
    horizontal: {
      label: "Horizontal",
      tooltip: "Contrainte : ligne horizontale",
    },
    vertical: { label: "Vertical", tooltip: "Contrainte : ligne verticale" },
    parallel: {
      label: "Parallèle",
      tooltip: "Contrainte : deux lignes parallèles",
    },
    equal: { label: "Égal", tooltip: "Contrainte : longueurs égales" },
    angle: { label: "Angle", tooltip: "Contrainte : angle entre lignes" },
    tangent: {
      label: "Tangent",
      tooltip: "Contrainte : ligne tangente au cercle",
    },
    measure: {
      label: "Mesurer",
      tooltip: "3D : cliquer deux points sur un solide (ou plan XY)",
    },
    sectionSlice: {
      label: "Coupe",
      tooltip:
        "Plan de coupe 3D non destructif (axe, décalage, inverser). Ne modifie pas la géométrie.",
    },
    explodedView: {
      label: "Vue éclatée",
      tooltip:
        "Écarter plusieurs corps 3D depuis le centre de l’assemblage (visuel uniquement)",
    },
    chamfer: {
      label: "Chanfrein",
      tooltip: "Chanfreiner les arêtes du solide actif",
    },
    pattern: {
      label: "Motif",
      tooltip: "Motif linéaire rectangulaire du solide actif",
    },
    loft: {
      label: "Lissage",
      tooltip: "Lisser à travers 2+ esquisses (sélectionner dans Features)",
    },
    sweep: {
      label: "Balayage",
      tooltip: "Balayer l'esquisse de profil le long du chemin",
    },
    pipe: {
      label: "Tube",
      tooltip: "Tube circulaire le long des entités de chemin",
    },
    featureMirror: {
      label: "Miroir de fonction",
      tooltip: "Miroir du solide actif sur Haut/Face/Côté",
    },
    thicken: {
      label: "Épaissir",
      tooltip: "Décaler / épaissir le solide actif",
    },
    draft: {
      label: "Dépouille",
      tooltip: "Dépouille des faces du solide actif",
    },
    hole: {
      label: "Trou",
      tooltip: "Percer un trou cylindrique dans le solide actif",
    },
    faceOffset: {
      label: "Décalage de face",
      tooltip: "Décaler une face selon sa normale",
    },
    edgeMove: {
      label: "Déplacer arête",
      tooltip: "Déplacer une arête de dx dy dz (mm)",
    },
    imprint: {
      label: "Empreinte",
      tooltip: "Imprimer une esquisse sur une face plane puis pad/poche",
    },
    surface: {
      label: "Surface",
      tooltip: "Surface réglée/lissée depuis des esquisses ; épaisseur optionnelle",
    },
    fuseAll: {
      label: "Fusionner tout",
      tooltip: "Fusionner tous les solides indépendants en un",
    },
  },
  subtools: {
    "select-pointer": {
      label: "Pointeur",
      tooltip: "Clic pour sélectionner ; Maj ajoute",
    },
    "select-object": {
      label: "Objet",
      tooltip: "Le clic prend tout l’objet / profil fermé",
    },
    "select-lasso": {
      label: "Lasso",
      tooltip: "Tracer un polygone libre ; objets à l’intérieur sélectionnés",
    },
    "select-ellipse": {
      label: "Ellipse",
      tooltip: "Cadre elliptique de sélection",
    },
    "line-two-point": {
      label: "Deux points",
      tooltip: "Clic début, clic fin",
    },
    "line-center-point": {
      label: "Centre",
      tooltip: "Centre puis extrémité (symétrique)",
    },
    "line-polygon": {
      label: "Ligne polygonale",
      tooltip:
        "Enchaîner en polyligne — double-clic/Entrée finit ouverte ; départ pour fermer",
    },
    "circle-center": { label: "Cercle", tooltip: "Centre + rayon" },
    "circle-ellipse": {
      label: "Ellipse",
      tooltip: "Centre + coin (alignée)",
    },
    "circle-pill": {
      label: "Pillule",
      tooltip: "Stadium / pillule par deux coins",
    },
    "spline-fit": {
      label: "Fit",
      tooltip: "Plusieurs points de contrôle — Entrée pour finir (min 2)",
    },
    "spline-3pt": {
      label: "3 points",
      tooltip: "Trois points de contrôle — validé au 3e clic",
    },
  },
  ui: {
    file: "Fichier",
    save: "Enregistrer JSON",
    share: "Partager",
    print: "Imprimer PDF (feuille ou dessin entier)",
    undo: "Annuler",
    redo: "Rétablir",
    commandPalette: "Palette de commandes",
    cloudProjects: "Projets cloud",
    viewportMode: "Mode d’affichage",
    viewport3d: "Vue 3D",
    inspector: "Inspecteur",
    hideInspector: "Masquer l’inspecteur",
    showInspector: "Afficher l’inspecteur",
    showLayers: "Afficher calques & features",
    hideLayers: "Masquer calques & features",
    layers: "Calques",
    addLayer: "Ajouter un calque",
    document: "Document",
    name: "Nom",
    unit: "Unité",
    sheet: "Feuille",
    view: "Vue",
    orientation: "Orientation",
    portrait: "Portrait",
    landscape: "Paysage",
    infinite: "Infini",
    documentView: "Document",
    titleBlock: "Cartouche",
    showOnSheet: "Afficher sur la feuille",
    titleBlockStyle: "Style de cartouche",
    titleBlockDin6771: "DIN 6771-1",
    titleBlockIso7200: "ISO 7200",
    sheetFrame: "Cadre de feuille",
    sheetFrameNone: "Aucun",
    sheetFrameIso5457: "ISO 5457",
    sheetFrameGrid: "Repères de grille",
    sheetFrameTrimMarks: "Traits de coupe",
    topStrip: "Bandeau supérieur",
    signatures: "Signatures",
    identification: "Identification",
    identifying: "Identifiant",
    descriptive: "Descriptif",
    administrative: "Administratif",
    selectEntity: "Sélectionnez une entité à inspecter.",
    lineStyle: "Style de ligne",
    thickness: "Épaisseur (mm)",
    color: "Couleur",
    content: "Contenu",
    heightMm: "Hauteur (mm)",
    tool: "Outil",
    zoom: "Zoom",
    entities: "ent",
    osnap: "OSNAP",
    snap: "SNAP",
    grid: "GRILLE",
    ortho: "ORTHO",
    objectSnap: "Accrochage objet (ext/mil/cen/pro/per)",
    gridSnap: "Accrochage grille",
    showGrid: "Afficher la grille",
    orthoHint: "Ortho (ou maintenir Maj)",
    features: "Features",
    layersAndActions: "Calques & actions",
    parameters: "Paramètres",
    actions: "Actions",
    otherFeatures: "Autres fonctions",
    bom: "Nomenclature",
    commandLine: "Ligne de commande",
    chromeModel: "Modèle",
    chromeSelect: "Sélection",
    chromeSketch: "Esquisse",
    chromeDisplay: "Affichage",
    chromeAids: "Aides",
    planesOff: "Plans d'esquisse masqués",
    planesActive: "Plan d'esquisse : calque actif",
    planesAll: "Plans d'esquisse : tous les calques",
    layerVisibility: "Visibilité du calque",
    layerVisShow: "Afficher",
    layerVisHideLayerAndContent: "Masquer calque et contenu",
    layerVisHideLayerAndContentHint:
      "Masquer le remplissage, le contour, les lignes et les objets",
    layerVisHideLayerOnly: "Masquer le calque seulement",
    layerVisHideLayerOnlyHint:
      "Masquer le remplissage et le contour ; conserver lignes et objets",
    layerVisShowOnlyThis: "Afficher seulement ce calque et son contenu",
    layerVisShowAll: "Afficher tous les calques",
    language: "Langue",
    toolButtonDisplay: "Boutons d’outils",
    toolButtonDisplayIcons: "Icônes uniquement",
    toolButtonDisplayIconsAndText: "Texte et icônes",
    toolButtonDisplayText: "Texte uniquement",
    sectionSliceAxis: "Axe",
    sectionSliceOffset: "Décalage",
    sectionSliceFlip: "Inverser le côté",
    sectionSliceReset: "Coupe désactivée",
    explodedViewAmount: "Éclatement",
    explodedViewNeedBodies: "Nécessite 2+ corps",
    material: "Matériau",
    materialNone: "Aucun",
    materialCustomColor: "Couleur personnalisée",
    materialSearch: "Rechercher des matériaux",
    materialBrowseLibrary: "Parcourir la bibliothèque de matériaux",
    materialUnlink: "Retirer le matériau",
    materialResetColor: "Réinitialiser la couleur",
    materialMass: "Masse",
    materialDensity: "Densité",
    materialCategoryMetal: "Métal",
    materialCategoryWood: "Bois",
    materialCategoryPolymer: "Polymère",
    materialCategoryGlass: "Verre",
    materialCategoryMineral: "Minéral",
    materialCategoryElastomer: "Élastomère",
    materialCategoryOther: "Autre",
    tolerance: "Tolérance",
    toleranceNone: "Aucune",
    toleranceSymmetric: "Symétrique ±",
    toleranceDeviation: "Écart",
    toleranceLimits: "Limites",
    toleranceFit: "Ajustement",
    toleranceValue: "Valeur",
    toleranceUpper: "Supérieur",
    toleranceLower: "Inférieur",
    toleranceDesignation: "Classe",
  },
};

export const MESSAGES: Record<Locale, CadMessages> = {
  en,
  de,
  sv,
  fi,
  fr,
};

/** Extra `ui` strings a host registers at boot (product copy, connector, …). */
export type ExtraUiMessages = Record<string, string>;
export type ExtraMessagesByLocale = Partial<Record<Locale, ExtraUiMessages>>;

let extraUi: ExtraMessagesByLocale = {};
const mergedCache: Partial<Record<Locale, CadMessages>> = {};

function clearMergedCache(): void {
  for (const key of Object.keys(mergedCache) as Locale[]) {
    delete mergedCache[key];
  }
}

/**
 * Merge extra `ui` keys into the message tables. Hosts call this once at
 * startup (before UI renders). Later calls overlay previous extras.
 */
export function registerExtraMessages(byLocale: ExtraMessagesByLocale): void {
  const next: ExtraMessagesByLocale = { ...extraUi };
  for (const [locale, ui] of Object.entries(byLocale) as [
    Locale,
    ExtraUiMessages | undefined,
  ][]) {
    if (!ui) continue;
    next[locale] = { ...next[locale], ...ui };
  }
  extraUi = next;
  clearMergedCache();
}

/** Test-only: drop host extras. */
export function resetExtraMessages(): void {
  extraUi = {};
  clearMergedCache();
}

export function getMessages(locale: Locale): CadMessages {
  const base = MESSAGES[locale] ?? en;
  const extra = extraUi[locale];
  const help = HELP_UI[locale] ?? HELP_UI.en;
  const cached = mergedCache[locale];
  if (cached) return cached;
  const merged: CadMessages = {
    ...base,
    ui: { ...base.ui, ...help, ...extra },
  };
  mergedCache[locale] = merged;
  return merged;
}
