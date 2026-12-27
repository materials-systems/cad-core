#!/usr/bin/env node
/**
 * Copy CSS, font notices, and the committed WASM next to tsc output,
 * and rewrite the kernel worker URL from .ts (source) to .js (dist).
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcRoot = join(pkgRoot, "src");
const distRoot = join(pkgRoot, "dist");

function copyFile(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
}

copyFile(join(srcRoot, "index.css"), join(distRoot, "index.css"));
copyFile(
  join(srcRoot, "core/slots/shell.css"),
  join(distRoot, "core/slots/shell.css"),
);
copyFile(
  join(srcRoot, "core/fonts/NOTICE.md"),
  join(distRoot, "core/fonts/NOTICE.md"),
);
copyFile(join(srcRoot, "core/fonts/OFL.txt"), join(distRoot, "core/fonts/OFL.txt"));

function copyWasmPkg(rel) {
  const wasmSrc = join(srcRoot, rel);
  const wasmDist = join(distRoot, rel);
  mkdirSync(wasmDist, { recursive: true });
  for (const name of readdirSync(wasmSrc)) {
    if (
      name.endsWith(".wasm") ||
      name.endsWith(".js") ||
      name.endsWith(".d.ts")
    ) {
      cpSync(join(wasmSrc, name), join(wasmDist, name));
    }
  }
}

copyWasmPkg("kernel/pkg");
copyWasmPkg("kernel3d/pkg");

const workerClient = join(distRoot, "kernel/workerClient.js");
const rewritten = readFileSync(workerClient, "utf8").replaceAll(
  "./worker.ts",
  "./worker.js",
);
writeFileSync(workerClient, rewritten);
