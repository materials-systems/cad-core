#!/usr/bin/env node
/**
 * Self-test for scripts/check-core-boundary.mjs resolvers.
 * Does not write into packages/cad-core — uses a fake from-file path.
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectCoreBoundaryErrors,
  DEMO_APP_RELATIVE,
  isAllowedResolved,
  isAppsWebImport,
  isBrandImport,
  isForbiddenBareSpecifier,
  isProductBootstrapImport,
  isProductImport,
  isProductSliceImport,
  listCoreBoundaryScanFiles,
  MARKERS,
  markerHits,
  NEUTRAL_PACKAGE_RELATIVE,
  resolveSpecifier,
  scanSpecifiersForBrandAndProduct,
  specifiersIn,
} from "./check-core-boundary.mjs";

/** Join marker fragments so private names are not stored verbatim here. */
const j = (...parts) => parts.join("");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fromCore = join(root, "packages/cad-core/src/core/slots/HeaderSlot.tsx");
const fromDemo = join(root, "apps/demo/src/main.tsx");
const coreRoot = join(root, NEUTRAL_PACKAGE_RELATIVE);
const demoRoot = join(root, DEMO_APP_RELATIVE);
const roots = { coreRoot, demoRoot };

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function allowed(fromFile, spec) {
  return isAllowedResolved(fromFile, resolveSpecifier(fromFile, spec), roots);
}

function posix(p) {
  return p.replaceAll("\\", "/");
}

assert(
  specifiersIn(`import { x } from "../../ui/SimulationPanel";`).includes(
    "../../ui/SimulationPanel",
  ),
  "parses relative from-import",
);
assert(
  specifiersIn(`import type { CadDocument } from "../../domain/types";`).includes(
    "../../domain/types",
  ),
  "parses type import",
);
assert(
  specifiersIn(`import { probe } from "../../simulation/campusLookup";`).includes(
    "../../simulation/campusLookup",
  ),
  "parses simulation import",
);

assert(allowed(fromCore, "react") === true, "bare specifier react is allowed");
assert(
  allowed(fromCore, "cad-core") === true,
  "workspace package specifier is allowed",
);
assert(
  allowed(fromCore, "./useExtensions") === true,
  "relative import inside core is allowed",
);
assert(
  allowed(fromCore, "../config") === true,
  "relative import inside packages/cad-core is allowed",
);
assert(
  allowed(fromCore, "../../../../apps/web/src/ui/SimulationPanel") === false,
  "apps/web UI import must fail",
);
assert(
  allowed(fromCore, "../../../../apps/web/src/simulation/campusLookup") === false,
  "apps/web simulation import must fail",
);
assert(
  allowed(fromCore, "../../../../apps/web/src/product/register") === false,
  "product import must fail",
);
assert(
  allowed(fromDemo, "cad-core") === true,
  "demo may import the core package",
);
assert(
  allowed(fromDemo, "@materials-systems/cad-core") === true,
  "demo may import the scoped core package",
);
assert(
  allowed(fromDemo, "../../web/src/main.tsx") === false,
  "demo must not import apps/web",
);

assert(isForbiddenBareSpecifier(j("@supa", "base/supa", "base-js")) === true, j("@supa", "base is forbidden"));
assert(isAppsWebImport("../../../apps/web/src/mcp/documentOps") === true, "apps/web path is detected");

assert(isBrandImport("../../ui/BrandBar") === true, "BrandBar import is brand");
assert(
  isBrandImport("../../ui/brand-bar.css") === true,
  "brand-bar.css import is brand",
);
assert(
  isBrandImport("../branding/ProductMark") === true,
  "ProductMark import is brand",
);
assert(
  isBrandImport("/favicon.svg") === true,
  "favicon.svg import is brand",
);
assert(isBrandImport("./NeutralHeader") === false, "core header is not brand");

assert(
  MARKERS.some(
    (m) =>
      m.label === j("mate", "rials-systems") &&
      m.re.test(j("cad-core must not contain mate", "rials-systems")),
  ),
  j("mate", "rials-systems is a forbidden marker"),
);
assert(
  MARKERS.some(
    (m) => m.label === j("mate", "rials systems") && m.re.test(j("Mate", "rials Systems CAD")),
  ),
  j("mate", "rials systems phrase is a forbidden marker"),
);
assert(
  MARKERS.some(
    (m) => m.label === j("mate", "rial-index") && m.re.test(j("mate", "rial-index-theme")),
  ),
  j("mate", "rial-index theme key is a forbidden marker"),
);

assert(
  markerHits("packages/cad-core/src/core/slots/shell.css", "/* CAD chrome */")
    .length === 0,
  "neutral CSS has no marker hits",
);
assert(
  markerHits(
    "packages/cad-core/src/core/slots/shell.css",
    j("/* built for mate", "rials.systems */"),
  ).some((e) => e.includes("shell.css") && e.includes(j("mate", "rials.systems"))),
  "CSS comments with brand host must fail",
);
assert(
  markerHits("apps/demo/index.html", j("<title>CAD — mate", "rials.systems</title>"))
    .length >= 1,
  "demo HTML title with brand host must fail",
);
assert(
  markerHits("apps/demo/src/main.tsx", "no product branding").length === 0,
  "neutral entry comment is allowed",
);
assert(
  markerHits(
    "packages/cad-core/src/store/cadStore.ts",
    j('themeStorageKey: "mate', 'rial-index-theme"'),
  ).some((e) => e.includes(j("mate", "rial-index"))),
  j("store theme key mate", "rial-index-theme must fail"),
);
assert(
  markerHits(
    "packages/cad-core/src/i18n/locale.ts",
    j('export const LOCALE_KEY = "mate', 'rials-systems-locale";'),
  ).some((e) => e.includes(j("mate", "rials-systems"))),
  j("core locale key mate", "rials-systems-locale must fail"),
);
assert(
  markerHits(
    "packages/cad-core/package.json",
    j('"name": "@mate', 'rials-systems/cad-core"'),
  ).length === 0,
  j("scoped npm package name @mate", "rials-systems/cad-core is allowed"),
);
assert(
  markerHits(
    "packages/cad-core/README.md",
    "hello@" + j("mate", "rials.systems"),
  ).length === 0,
  "LGPL written-offer contact email is allowed",
);
assert(
  markerHits(
    "packages/cad-core/package.json",
    '"url": "git+https://github.com/' +
      j("mate", "rials-systems") +
      '/cad-core.git"',
  ).length === 0,
  "GitHub repository URL for this project is allowed",
);
assert(
  MARKERS.some((m) => m.label === j("rja", "soy") && m.re.test(j("rja", "soyrzdsbqxdatilwp"))),
  j("rja", "soy project id is a forbidden marker"),
);
assert(
  MARKERS.some((m) => m.label === j("blvt", "jyz") && m.re.test(j("blvt", "jyzabcdefgh"))),
  j("blvt", "jyz project id is a forbidden marker"),
);
assert(
  MARKERS.some((m) => m.label === j("chm", "pdb") && m.re.test(j("chm", "pdbxyz"))),
  j("chm", "pdb project id is a forbidden marker"),
);
assert(
  MARKERS.some((m) => m.label === j("ydm", "va") && m.re.test(j("ydm", "vaxyz"))),
  j("ydm", "va project id is a forbidden marker"),
);
assert(
  markerHits("apps/demo/src/main.tsx", j('const url = "https://rja', 'soy.example";')).some(
    (e) => e.includes(j("rja", "soy")),
  ),
  j("demo mentioning rja", "soy must fail"),
);

assert(
  isProductImport("../product/bootstrap") === true,
  "product/bootstrap is a product import",
);
assert(
  isProductBootstrapImport("../product/bootstrap") === true,
  "relative product/bootstrap is detected",
);
assert(
  isProductBootstrapImport("../product/store/bomSlice") === false,
  "product store slices are not bootstrap",
);
assert(
  isProductSliceImport("../product/store/bomSlice") === true,
  "bomSlice is a product store slice",
);
assert(
  isProductSliceImport("../product/store/simulationSlice") === true,
  "simulationSlice is a product store slice",
);
assert(
  isProductSliceImport("../product/store/textToCadSlice") === true,
  "textToCadSlice is a product store slice",
);
assert(
  isProductSliceImport("../product/bootstrap") === false,
  "bootstrap is not a store slice",
);

const sliceHits = scanSpecifiersForBrandAndProduct(
  "packages/cad-core/src/store/cadStore.ts",
  [
    'import { createBomActions } from "../product/store/bomSlice";',
    'import { createSimulationActions } from "../product/store/simulationSlice";',
    'import { mergeGeneratedPatchIntoDoc } from "../product/store/textToCadSlice";',
  ].join("\n"),
  { forbidProduct: true, forbidSlices: true, forbidBootstrap: true },
);
assert(
  sliceHits.some((e) => e.includes("bomSlice")),
  "core-graph cadStore importing bomSlice must fail",
);
assert(
  sliceHits.some((e) => e.includes("simulationSlice")),
  "core-graph cadStore importing simulationSlice must fail",
);
assert(
  sliceHits.some((e) => e.includes("textToCadSlice")),
  "core-graph cadStore importing textToCadSlice must fail",
);

assert(
  MARKERS.some(
    (m) =>
      m.label === "textToCad message key" &&
      m.re.test('textToCad: "Text to CAD"') &&
      m.re.test("textToCadExpand"),
  ),
  "textToCad message keys are forbidden in core",
);
assert(
  MARKERS.some(
    (m) =>
      m.label === "mcp message key" &&
      m.re.test('mcpNav: "Connect"') &&
      m.re.test("mcpHeroLink"),
  ),
  "mcp message keys are forbidden in core",
);
assert(
  markerHits(
    "packages/cad-core/src/i18n/messages.ts",
    'textToCad: "Text to CAD"',
  ).some((e) => e.includes("textToCad message key")),
  "core messages with textToCad keys must fail",
);
assert(
  markerHits("packages/cad-core/src/i18n/messages.ts", 'mcpTitle: "x"').some(
    (e) => e.includes("mcp message key"),
  ),
  "core messages with mcp keys must fail",
);
assert(
  MARKERS.some(
    (m) =>
      m.label === "fonts.googleapis.com" &&
      m.re.test("https://fonts.googleapis.com/css2"),
  ),
  "Google Fonts CSS host is a forbidden marker",
);
assert(
  markerHits(
    "apps/demo/index.html",
    '<link href="https://fonts.gstatic.com/s/ibmplexsans" />',
  ).some((e) => e.includes("fonts.gstatic.com")),
  "demo HTML loading fonts.gstatic.com must fail",
);

const listed = listCoreBoundaryScanFiles(root);
const listedRel = listed.all.map((f) => posix(f));
assert(
  listedRel.some((f) => f.endsWith("packages/cad-core/src/core/slots/shell.css")),
  "scan list includes core/slots/shell.css",
);
assert(
  listedRel.some((f) => f.endsWith("apps/demo/src/main.tsx")),
  "scan list includes apps/demo/src/main.tsx",
);
assert(
  listedRel.some((f) => f.endsWith("apps/demo/index.html")),
  "scan list includes apps/demo/index.html",
);
assert(
  listedRel.some((f) => f.endsWith("packages/cad-core/src/store/cadStore.ts")),
  "scan list includes store/cadStore.ts",
);
assert(
  listedRel.some((f) => f.endsWith("packages/cad-core/README.md")),
  "scan list includes packages/cad-core/README.md",
);
assert(
  listedRel.some((f) => f.endsWith("packages/cad-core/package.json")),
  "scan list includes packages/cad-core/package.json",
);
assert(
  listedRel.some((f) => f.endsWith("packages/cad-core/THIRD_PARTY_NOTICES")),
  "scan list includes packages/cad-core/THIRD_PARTY_NOTICES",
);
assert(
  NEUTRAL_PACKAGE_RELATIVE === "packages/cad-core" &&
    DEMO_APP_RELATIVE === "apps/demo",
  "neutral roots are packages/cad-core and apps/demo",
);

const live = collectCoreBoundaryErrors(root);
assert(live.length === 0, `live tree should pass, got:\n${live.join("\n")}`);

console.log("Core boundary self-test ok");
