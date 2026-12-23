import test from "node:test";
import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { extname, join, relative } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const distRoot = join(root, "dist");

// Generic public-safe structural checks only. Any personal or private-repo
// identifier denylists live strictly in private release tooling outside this repo.
const FORBIDDEN_PATHS = [
  "pricing",
  "zh/pricing",
  "cn",
  "refunds",
  "zh/refunds",
  "terms",
  "zh/terms",
  "account",
  "content",
  "pricing.css",
  "wishlist.js",
  "downloads.js",
  "download-trust.js",
  "release-client.js",
  "config.js",
  "site-region.js",
  "language-routing.js",
];

const DENYLIST = [
  /\/Users\/[A-Za-z0-9._-]+/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\/web\/v2\/billing/i,
];

const TEXT_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".md",
  ".xml",
  ".txt",
  ".json",
  ".jsonc",
  ".m3u8",
  "",
]);

async function walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "vendor" && relative(root, full).endsWith("assets/vendor")) {
        continue;
      }
      files.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

test("no forbidden commercial or legacy routing files exist in website/ or dist/", async () => {
  for (const base of [root, distRoot]) {
    for (const rel of FORBIDDEN_PATHS) {
      await assert.rejects(
        () => access(join(base, rel)),
        `Forbidden path must not exist: ${relative(root, join(base, rel))}`,
      );
    }
  }
});

test("every text file in website/ and website/dist/ (including _headers) passes generic cleanliness checks", async () => {
  const allFiles = await walkFiles(root);
  const distFiles = await walkFiles(distRoot);
  assert.ok(distFiles.length > 0, "dist/ must be built before running cleanliness scan");

  const scanned = [];
  for (const file of allFiles) {
    const baseName = file.split("/").pop();
    const ext = extname(file);
    if (!TEXT_EXTENSIONS.has(ext) && baseName !== "_headers") continue;
    const content = await readFile(file, "utf8");
    const rel = relative(root, file);
    if (rel === "scripts/privacy-and-cleanliness.test.mjs") continue;
    for (const pattern of DENYLIST) {
      assert.ok(
        !pattern.test(content),
        `Denylist hit in ${rel} matching /${pattern.source}/${pattern.flags}`,
      );
    }
    scanned.push(rel);
  }
  assert.ok(scanned.includes("dist/_headers"), "dist/_headers must be scanned");
  assert.ok(scanned.includes("dist/index.html"), "dist/index.html must be scanned");
  assert.ok(scanned.includes("dist/zh/index.html"), "dist/zh/index.html must be scanned");
  assert.ok(scanned.includes("dist/privacy/index.html"), "dist/privacy/index.html must be scanned");
  assert.ok(scanned.includes("dist/zh/privacy/index.html"), "dist/zh/privacy/index.html must be scanned");
});
