#!/usr/bin/env node
/**
 * Fail if packages/cad-core or apps/demo import the product app, backend clients,
 * VITE_ env vars, private brand markers, Google Fonts, or brand assets.
 *
 * The extractable core and the standalone demo must stay brand-neutral.
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

/** Relative to the repo root. Neutral packages live here. */
export const NEUTRAL_PACKAGE_RELATIVE = "packages/cad-core";
export const DEMO_APP_RELATIVE = "apps/demo";

/** Relative imports of brand chrome / logos must not appear in core/demo. */
export const BRAND_IMPORT_RE =
  /(BrandBar|brand-bar\.css|ProductMark|LandingWireframeBg|favicon\.svg|favicon-32|apple-touch-icon)/i;


/** Join marker fragments so the private names are not stored verbatim here. */
function j(...parts) {
  return parts.join("");
}
function mk(...parts) {
  const flags = /^[gimsuy]+$/.test(parts[parts.length - 1]) && parts.length > 2 ? parts.pop() : "";
  return new RegExp(parts.join(""), flags);
}

export const MARKERS = [
  { re: mk("mater", "ials-systems", "i"), label: j("mater", "ials-systems") },
  { re: mk("mater", "ials\\.systems", "i"), label: j("mater", "ials.systems") },
  { re: mk("mater", "ials\\s+systems", "i"), label: j("mater", "ials systems") },
  { re: mk("mater", "ials buil", "der", "i"), label: j("mater", "ials buil", "der") },
  { re: mk("mater", "ial-index", "i"), label: j("mater", "ial-index") },
  { re: mk("\\bcompos", "er\\b", "i"), label: j("compos", "er") },
  { re: mk("\\bmanag", "er\\b", "i"), label: j("manag", "er") },
  { re: mk("\\bsupa", "base\\b", "i"), label: j("supa", "base") },
  { re: mk("@supa", "base/"), label: j("@supa", "base") },
  { re: mk("\\brjas", "oy", "i"), label: j("rjas", "oy") },
  { re: mk("\\bblvt", "jyz", "i"), label: j("blvt", "jyz") },
  { re: mk("\\bchmp", "db", "i"), label: j("chmp", "db") },
  { re: mk("\\bydm", "va", "i"), label: j("ydm", "va") },
  { re: /\bVITE_[A-Z0-9_]+\b/, label: "VITE_ env var" },
  { re: /fonts\.googleapis\.com/i, label: "fonts.googleapis.com" },
  { re: /fonts\.gstatic\.com/i, label: "fonts.gstatic.com" },
  { re: /\btextToCad/, label: "textToCad message key" },
  { re: /\bmcp[A-Z][A-Za-z]*/, label: "mcp message key" },
];

/** Product Zustand slices that must not be imported from the core graph. */
export const PRODUCT_SLICE_RE =
  /(?:^|[\\/])product\/store\/(bomSlice|simulationSlice|textToCadSlice)(?:\.[a-z]+)?$/;

const FROM_RE =
  /\b(?:import|export)\s+(?:type\s+)?(?:[^'"\n]+?\sfrom\s*)?["']([^"']+)["']/g;
const DYNAMIC_RE = /\bimport\s*\(\s*["']([^"']+)["']/g;
const SOURCE_EXT = /\.(ts|tsx|js|mjs|cjs)$/;
const MARKER_EXT = /\.(ts|tsx|js|mjs|cjs|css|html|md|json|txt)$/;
const MARKER_BASENAMES = new Set([
  "THIRD_PARTY_NOTICES",
  "NOTICE",
  "LICENSE",
  "README",
]);

export function isMarkerScanFile(filePath) {
  return MARKER_EXT.test(filePath) || MARKER_BASENAMES.has(basename(filePath));
}

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

export function specifiersIn(text) {
  const src = stripComments(text);
  const out = [];
  for (const re of [FROM_RE, DYNAMIC_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) out.push(m[1]);
  }
  return out;
}

function tryResolveFile(base) {
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
    join(base, "index.js"),
  ];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

function isInside(absPath, root) {
  const rel = relative(root, absPath);
  return rel === "" || (!rel.startsWith(`..`) && !rel.startsWith(`..${sep}`));
}

function posixRel(root, abs) {
  return relative(root, abs).replaceAll("\\", "/");
}

export function isBrandImport(specifier) {
  return BRAND_IMPORT_RE.test(specifier);
}

export function isProductImport(specifier) {
  return specifier.includes("/product/") || specifier.endsWith("/product");
}

export function isProductBootstrapImport(specifier) {
  return /(?:^|[\\/])product\/bootstrap(?:\.[a-z]+)?$/.test(specifier);
}

export function isProductSliceImport(specifier) {
  return PRODUCT_SLICE_RE.test(specifier);
}

export function isAppsWebImport(specifier) {
  return (
    specifier.includes("apps/web") ||
    /(?:^|[\\/])apps\/web(?:[\\/]|$)/.test(specifier)
  );
}

export function isForbiddenBareSpecifier(specifier) {
  if (specifier === j("@supa", "base/supa", "base-js") || specifier.startsWith(j("@supa", "base/"))) {
    return true;
  }
  if (specifier.includes("apps/web")) return true;
  return false;
}

/**
 * Resolve a specifier from `fromFile`. Bare specifiers return `{ kind: "bare" }`.
 * Relative/absolute specifiers return `{ kind: "file", path }` (path may not exist).
 */
export function resolveSpecifier(fromFile, specifier) {
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    const raw = specifier.startsWith("/")
      ? specifier
      : resolve(dirname(fromFile), specifier);
    const resolved = tryResolveFile(raw) ?? raw;
    return { kind: "file", path: resolved, raw };
  }
  return { kind: "bare", specifier };
}

export function isAllowedResolved(fromFile, resolved, roots) {
  const { coreRoot, demoRoot } = roots;
  if (resolved.kind === "bare") {
    return !isForbiddenBareSpecifier(resolved.specifier);
  }
  const abs = resolved.path;
  if (abs.includes(`${sep}node_modules${sep}`)) return true;
  const rel = abs.replaceAll("\\", "/");
  if (
    rel.includes("/apps/web/") ||
    rel.includes("/src/product/") ||
    rel.includes("/src/simulation/") ||
    rel.includes(j("/supa", "base/"))
  ) {
    return false;
  }
  if (isInside(fromFile, coreRoot)) {
    return isInside(abs, coreRoot);
  }
  if (isInside(fromFile, demoRoot)) {
    return isInside(abs, coreRoot) || isInside(abs, demoRoot);
  }
  return false;
}

/**
 * Public npm / legal identity is allowed (package names, LGPL written-offer
 * contact, GitHub repo URL). Host branding in UI source, CSS, and HTML is not.
 */
function stripAllowedPublicIdentity(text) {
  return text
    .replace(/@materials-systems\/[A-Za-z0-9._-]+/g, "")
    .replaceAll("hello@materials.systems", "")
    .replace(/git\+https:\/\/github\.com\/materials-systems\/cad-core\.git/g, "")
    .replace(/https:\/\/github\.com\/materials-systems\/cad-core(?:\.git)?/g, "");
}

export function markerHits(rel, text) {
  const scanned = stripAllowedPublicIdentity(text);
  const errors = [];
  for (const marker of MARKERS) {
    if (marker.re.test(scanned)) {
      errors.push(`${rel} contains forbidden marker "${marker.label}"`);
    }
  }
  return errors;
}

export function scanSpecifiersForBrandAndProduct(rel, text, opts) {
  const errors = [];
  const { forbidProduct, forbidBootstrap, forbidSlices, forbidAppsWeb } = opts;
  for (const spec of specifiersIn(text)) {
    if (isBrandImport(spec)) {
      errors.push(`${rel} imports a brand asset (${spec})`);
      continue;
    }
    if (forbidProduct && isProductImport(spec)) {
      errors.push(`${rel} imports a product module (${spec})`);
      continue;
    }
    if (forbidSlices && isProductSliceImport(spec)) {
      errors.push(`${rel} imports a product store slice (${spec})`);
      continue;
    }
    if (forbidBootstrap && isProductBootstrapImport(spec)) {
      errors.push(`${rel} imports product/bootstrap (${spec})`);
      continue;
    }
    if (forbidAppsWeb && isAppsWebImport(spec)) {
      errors.push(`${rel} imports apps/web (${spec})`);
    }
  }
  return errors;
}

export function listCoreBoundaryScanFiles(repoRoot) {
  const root = repoRoot ?? resolve(SCRIPT_DIR, "..");
  const coreRoot = join(root, NEUTRAL_PACKAGE_RELATIVE);
  const demoRoot = join(root, DEMO_APP_RELATIVE);
  const coreFiles = walk(coreRoot);
  const demoFiles = walk(demoRoot);
  const allFiles = [...coreFiles, ...demoFiles];
  const source = allFiles.filter((f) => SOURCE_EXT.test(f));
  const extra = allFiles.filter((f) => isMarkerScanFile(f) && !SOURCE_EXT.test(f));
  return {
    root,
    coreRoot,
    demoRoot,
    coreSource: coreFiles.filter((f) => SOURCE_EXT.test(f)),
    demoSource: demoFiles.filter((f) => SOURCE_EXT.test(f)),
    extra,
    all: [...source, ...extra],
  };
}

export function collectCoreBoundaryErrors(repoRoot) {
  const root = repoRoot ?? resolve(SCRIPT_DIR, "..");
  const listed = listCoreBoundaryScanFiles(root);
  const { coreRoot, demoRoot } = listed;
  const errors = [];

  if (!existsSync(coreRoot)) {
    errors.push(`missing core package: ${posixRel(root, coreRoot) || coreRoot}`);
    return errors;
  }
  if (!existsSync(demoRoot)) {
    errors.push(`missing demo app: ${posixRel(root, demoRoot) || demoRoot}`);
    return errors;
  }
  if (listed.coreSource.length === 0) {
    errors.push("packages/cad-core has no source files");
    return errors;
  }
  if (listed.demoSource.length === 0) {
    errors.push("apps/demo has no source files");
    return errors;
  }

  const roots = { coreRoot, demoRoot };

  for (const f of listed.all) {
    if (!existsSync(f)) {
      errors.push(`missing scan file: ${posixRel(root, f)}`);
      continue;
    }
    const rel = posixRel(root, f);
    const text = readFileSync(f, "utf8");
    if (isMarkerScanFile(f)) {
      errors.push(...markerHits(rel, text));
    }
    if (!SOURCE_EXT.test(f) && !/\.(css|html)$/.test(f)) continue;
    errors.push(
      ...scanSpecifiersForBrandAndProduct(rel, text, {
        forbidProduct: true,
        forbidSlices: true,
        forbidBootstrap: true,
        forbidAppsWeb: true,
      }),
    );
    if (!SOURCE_EXT.test(f)) continue;
    for (const spec of specifiersIn(text)) {
      if (isForbiddenBareSpecifier(spec)) {
        errors.push(`${rel} imports a forbidden package (${spec})`);
        continue;
      }
      const resolved = resolveSpecifier(f, spec);
      if (!isAllowedResolved(f, resolved, roots)) {
        const where =
          resolved.kind === "file" ? posixRel(root, resolved.path) : spec;
        errors.push(`${rel} imports outside the neutral core: ${spec} -> ${where}`);
      }
    }
  }

  return errors;
}

function runningAsCli() {
  try {
    return resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
  } catch {
    return false;
  }
}

if (runningAsCli()) {
  const errors = collectCoreBoundaryErrors();
  if (errors.length) {
    console.error("Core boundary check failed:");
    for (const e of errors) console.error(" -", e);
    process.exit(1);
  }
  console.log("Core boundary check ok");
}
