import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const workspaceArg = process.argv[2];
assert(
  workspaceArg,
  "Usage: smoke-production-data-dialog.mjs <live-workspace>",
);
const workspace = execFileSync(
  join(repo, "scripts/live-workspace"),
  ["check", workspaceArg],
  { encoding: "utf8" },
).trim();
// OS HOME is not an application data isolation mechanism on macOS.
const home = await realpath(userInfo().homedir);
assert.equal(
  await realpath(process.env.HOME ?? ""),
  home,
  "Refusing GUI QA with an overridden HOME; use explicit application data paths.",
);
const output = join(workspace, "migration-dialog-smoke");
await mkdir(output, { recursive: true });
const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  conditions: ["source"],
  external: ["electron"],
  logLevel: "warning",
};
await build({
  ...common,
  entryPoints: [join(here, "smoke-production-data-dialog.fixture.ts")],
  outfile: join(output, "main.cjs"),
});
await build({
  ...common,
  entryPoints: [resolve(here, "../src/production-data-dialog-preload.ts")],
  outfile: join(output, "preload.cjs"),
});
const require = createRequire(import.meta.url);
const child = spawn(require("electron"), [join(output, "main.cjs"), output], {
  cwd: workspace,
  env: {
    HOME: home,
    USER: process.env.USER,
    PATH: process.env.PATH,
    TMPDIR: process.env.TMPDIR,
    LANG: process.env.LANG,
  },
  stdio: "inherit",
});
let force;
const timeout = setTimeout(() => {
  child.kill("SIGTERM");
  force = setTimeout(() => child.kill("SIGKILL"), 2000);
}, 60000);
try {
  const result = await new Promise((resolveResult, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolveResult({ code, signal }));
  });
  assert.equal(result.code, 0, JSON.stringify(result));
  console.log(
    JSON.stringify({
      status: "passed",
      evidence: join(output, "result.json"),
      homePreserved: true,
    }),
  );
} finally {
  clearTimeout(timeout);
  clearTimeout(force);
}
