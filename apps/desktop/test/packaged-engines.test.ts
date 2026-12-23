import { mkdtemp, mkdir, writeFile, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { configurePackagedChannelRuntime } from "../src/desktop-app-identity.js";
import { configurePackagedEngines } from "../src/packaged-engines.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "roc-packaged-engines-"));
  directories.push(root);
  await mkdir(join(root, "engines"));
  for (const name of [
    "codex-app-server",
    "codex-code-mode-host",
    "xai-grok-pager",
  ]) {
    await writeFile(join(root, "engines", name), "fixture", { mode: 0o755 });
  }
  return root;
}

describe("packaged Engine ownership", () => {
  it("uses the packaged engines independently of cwd, PATH and inherited development paths", async () => {
    const root = await fixture();
    const env: NodeJS.ProcessEnv = {
      PATH: "/usr/bin",
      BB_CODEX_APP_SERVER_PATH: "/checkout/dev/codex-app-server",
      BB_GROK_CLI_PATH: "/checkout/dev/grok",
    };
    configurePackagedEngines({
      isPackaged: true,
      resourcesPath: root,
      platform: "darwin",
      env,
    });
    expect(env.BB_CODEX_APP_SERVER_PATH).toBe(
      join(root, "engines", "codex-app-server"),
    );
    expect(env.BB_GROK_CLI_PATH).toBe(join(root, "engines", "xai-grok-pager"));
    expect(env.PATH).toBe("/usr/bin");
  });
  it("falls back to external engine discovery when bundled engines are incomplete", async () => {
    const root = await fixture();
    await rm(join(root, "engines", "codex-code-mode-host"));
    const env: NodeJS.ProcessEnv = {};
    configurePackagedEngines({
      isPackaged: true,
      resourcesPath: root,
      platform: "darwin",
      env,
    });
    expect(env.BB_CODEX_APP_SERVER_PATH).toBeUndefined();
    expect(env.BB_GROK_CLI_PATH).toBeUndefined();
  });
  it("ignores a non-executable bundled engine", async () => {
    const root = await fixture();
    await chmod(join(root, "engines", "xai-grok-pager"), 0o644);
    const env: NodeJS.ProcessEnv = {};
    configurePackagedEngines({
      isPackaged: true,
      resourcesPath: root,
      platform: "darwin",
      env,
    });
    expect(env.BB_CODEX_APP_SERVER_PATH).toBeUndefined();
  });
  it("leaves the development engine selection alone", () => {
    const env: NodeJS.ProcessEnv = { BB_CODEX_APP_SERVER_PATH: "/dev/engine" };
    configurePackagedEngines({
      isPackaged: false,
      resourcesPath: "/nonexistent",
      platform: "darwin",
      env,
    });
    expect(env).toEqual({ BB_CODEX_APP_SERVER_PATH: "/dev/engine" });
  });
});

it("keeps packaged preview data and listeners separate from production", () => {
  const env: NodeJS.ProcessEnv = {};
  configurePackagedChannelRuntime({
    isPackaged: true,
    channel: "nightly",
    homeDir: "/home/tester",
    env,
  });
  expect(env).toEqual({
    BB_DATA_DIR: "/home/tester/.thinkdeepwide-nightly",
    BB_SERVER_PORT: "38888",
    BB_HOST_DAEMON_PORT: "38889",
  });
  const explicit: NodeJS.ProcessEnv = {
    BB_DATA_DIR: "/qa",
    BB_SERVER_PORT: "40000",
    BB_HOST_DAEMON_PORT: "40001",
  };
  configurePackagedChannelRuntime({
    isPackaged: true,
    channel: "nightly",
    homeDir: "/home/tester",
    env: explicit,
  });
  expect(explicit).toEqual({
    BB_DATA_DIR: "/qa",
    BB_SERVER_PORT: "40000",
    BB_HOST_DAEMON_PORT: "40001",
  });
  const dev = {};
  configurePackagedChannelRuntime({
    isPackaged: false,
    channel: "nightly",
    homeDir: "/home/tester",
    env: dev,
  });
  expect(dev).toEqual({});
});

it("keeps packaged nightly data directory under ~/.thinkdeepwide-nightly", () => {
  const env: NodeJS.ProcessEnv = {};
  configurePackagedChannelRuntime({
    isPackaged: true,
    channel: "nightly",
    homeDir: "/home/tester",
    env,
  });
  expect(env.BB_DATA_DIR).toBe("/home/tester/.thinkdeepwide-nightly");
});

it("preserves explicit BB_DATA_DIR on release builds", () => {
  const explicit: NodeJS.ProcessEnv = { BB_DATA_DIR: "/explicit/data" };
  configurePackagedChannelRuntime({
    isPackaged: true,
    channel: "latest",
    homeDir: "/home/tester",
    env: explicit,
  });
  expect(explicit.BB_DATA_DIR).toBe("/explicit/data");
});
