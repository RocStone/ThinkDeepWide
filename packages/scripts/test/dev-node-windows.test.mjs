import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  isSupportedNodeVersion,
  resolveForwardedCommand,
  runDevNode,
} from "../../../scripts/dev-node.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function createFixtureDirectory(label) {
  return mkdtempSync(join(tmpdir(), `${label}-`));
}

function writeNodeFixture(directory, name, source) {
  const fixturePath = join(directory, name);
  writeFileSync(fixturePath, source);
  return fixturePath;
}

test("scripts/dev-node.mjs accepts the pinned Node major and rejects an older version", () => {
  assert.equal(isSupportedNodeVersion("26.5.0", "26.5.0"), true);
  assert.equal(isSupportedNodeVersion("26.6.0", "26.5.0"), true);
  assert.equal(isSupportedNodeVersion("25.99.0", "26.5.0"), false);
  assert.equal(isSupportedNodeVersion("27.0.0", "26.5.0"), false);
});

test("scripts/dev-node.mjs maps pnpm to its Windows command shim without changing other commands", () => {
  assert.equal(resolveForwardedCommand("pnpm", "win32"), "pnpm.cmd");
  assert.equal(resolveForwardedCommand("PNPM", "win32"), "pnpm.cmd");
  assert.equal(resolveForwardedCommand("node", "win32"), "node");
  assert.equal(resolveForwardedCommand("pnpm", "darwin"), "pnpm");
});

test("scripts/dev-node.mjs forwards arguments through a path containing spaces without shell expansion", async () => {
  const fixtureRoot = createFixtureDirectory("dev-node space & args");
  try {
    const outputPath = join(fixtureRoot, "observed.json");
    const fixturePath = writeNodeFixture(
      fixtureRoot,
      "record args.mjs",
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(outputPath)}, JSON.stringify(process.argv.slice(2)));`,
    );
    const shellCharacters = "value & echo INJECTED; $(touch injected) | < >";
    const status = await runDevNode({
      args: [process.execPath, fixturePath, shellCharacters],
      cwd: fixtureRoot,
      env: { ...process.env },
    });
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(readFileSync(outputPath, "utf8")), [
      shellCharacters,
    ]);
    assert.throws(() => readFileSync(join(fixtureRoot, "injected")));
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("scripts/dev-node.mjs returns the child process exit code without running dependency installation", async () => {
  const fixtureRoot = createFixtureDirectory("dev-node-exit");
  try {
    const markerPath = join(fixtureRoot, "native-install-marker");
    const fixturePath = writeNodeFixture(
      fixtureRoot,
      "exit.mjs",
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(markerPath)}, "child-ran");
process.exit(17);`,
    );
    const status = await runDevNode({
      args: [process.execPath, fixturePath],
      cwd: fixtureRoot,
      env: { ...process.env },
    });
    assert.equal(status, 17);
    assert.equal(readFileSync(markerPath, "utf8"), "child-ran");
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("scripts/dev-node.mjs rejects an invalid current Node before spawning the child", async () => {
  let spawned = false;
  await assert.rejects(
    runDevNode({
      args: ["pnpm", "dev"],
      currentNodeVersion: "25.18.0",
      env: { ...process.env },
      spawnImpl: () => {
        spawned = true;
        throw new Error("child must not start");
      },
    }),
    /Node 26\.5\.0 or newer/u,
  );
  assert.equal(spawned, false);
});

test("scripts/dev-node.mjs does not hide a missing override Node behind dependency installation", async () => {
  const fixtureRoot = createFixtureDirectory("dev-node-invalid-override");
  try {
    await assert.rejects(
      runDevNode({
        args: ["pnpm", "dev"],
        env: {
          ...process.env,
          BB_DEV_NODE_BIN_DIR: join(fixtureRoot, "missing node"),
        },
      }),
      /does not contain a Node executable/u,
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("scripts/dev-node.cmd keeps the Windows shim limited to Node and forwarded arguments", () => {
  const wrapper = readFileSync(
    join(repoRoot, "scripts", "dev-node.cmd"),
    "utf8",
  );
  assert.match(wrapper, /node "%~dp0dev-node\.mjs" %\*/u);
  assert.match(wrapper, /exit \/b %ERRORLEVEL%/u);
});
