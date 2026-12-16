import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";

const MAX_GZIP_KB = 200;
const FORBIDDEN_MODULES = [
  "@dnd-kit",
  "card-drawer",
  "hackathon-board",
  "archive-drawer",
  "activity-grid-interactive",
  "log-activity-dialog",
];

const root = process.cwd();
const buildManifestPath = path.join(root, ".next", "build-manifest.json");
const todayManifestPath = path.join(
  root,
  ".next",
  "server",
  "app",
  "(app)",
  "today",
  "page_client-reference-manifest.js",
);

if (!fs.existsSync(buildManifestPath) || !fs.existsSync(todayManifestPath)) {
  process.stderr.write("Missing .next build output. Run `pnpm build` first.\n");
  process.exit(1);
}

const buildManifest = JSON.parse(fs.readFileSync(buildManifestPath, "utf8"));
const manifestSource = fs.readFileSync(todayManifestPath, "utf8");
const sandbox = { globalThis: {} };
vm.runInNewContext(manifestSource, sandbox);

const rscManifestMap = sandbox.globalThis.__RSC_MANIFEST ?? {};
const todayManifest = Object.values(rscManifestMap)[0];
if (!todayManifest || !todayManifest.clientModules) {
  process.stderr.write("Could not read /today client reference manifest.\n");
  process.exit(1);
}

const chunkSet = new Set(buildManifest.rootMainFiles ?? []);
const forbiddenHits = [];

for (const [modId, mod] of Object.entries(todayManifest.clientModules)) {
  const lowerId = modId.toLowerCase();
  for (const needle of FORBIDDEN_MODULES) {
    if (lowerId.includes(needle)) {
      forbiddenHits.push(modId);
    }
  }
  for (const chunk of mod.chunks ?? []) {
    if (typeof chunk === "string" && chunk.endsWith(".js")) {
      chunkSet.add(chunk);
    }
  }
}

let totalGzipBytes = 0;
for (const rawChunk of chunkSet) {
  const rel = rawChunk.replace(/^\/?_next\//, "");
  const fullPath = path.join(root, ".next", rel);
  if (fs.existsSync(fullPath)) {
    totalGzipBytes += zlib.gzipSync(fs.readFileSync(fullPath)).length;
  }
}

const totalGzipKB = totalGzipBytes / 1024;
process.stdout.write(
  `[/today budget] ${totalGzipKB.toFixed(2)} KB gzipped across ${String(chunkSet.size)} initial JS chunks (limit: ${String(MAX_GZIP_KB)} KB)\n`,
);

if (forbiddenHits.length > 0) {
  process.stderr.write(
    `FAIL: /today client manifest imported forbidden modules:\n  - ${forbiddenHits.join("\n  - ")}\n`,
  );
  process.exit(1);
}

if (totalGzipKB >= MAX_GZIP_KB) {
  process.stderr.write(
    `FAIL: /today initial JS (${totalGzipKB.toFixed(2)} KB gzipped) exceeds ${String(MAX_GZIP_KB)} KB budget.\n`,
  );
  process.exit(1);
}

process.stdout.write("PASS: /today JS budget and module boundary checks passed.\n");
