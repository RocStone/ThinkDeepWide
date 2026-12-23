import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connectSharedRuntime } from "@bb/config/shared-runtime";
import {
  resolveCurrentDevInstanceConfig,
  toDevProcessEnv,
} from "@bb/config/runtime";
import {
  THINKDEEPWIDE_DEV_APP_NAME,
  LEGACY_THINKDEEPWIDE_DEV_BUNDLE_ID,
  resolveNamedElectronBinary,
} from "./named-electron-app.mjs";

const require = createRequire(import.meta.url);
const electronBinary = require("electron");
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDirectory, "..", "..", "..");
const desktopPackageRoot = resolve(scriptDirectory, "..");

function resolveDesktopUserDataDir(env, defaultDesktopUserDataDir) {
  const rawUserDataDir = env.BB_DESKTOP_USER_DATA_DIR?.trim();
  if (rawUserDataDir === undefined || rawUserDataDir.length === 0) {
    return defaultDesktopUserDataDir;
  }
  return resolve(rawUserDataDir);
}

const VITE_PROBE_TIMEOUT_MS = 2_000;
const VITE_PROBE_RETRY_MS = 20_000;
const VITE_PROBE_GAP_MS = 250;

function createElectronAppEnv(env, config) {
  const childEnv = toDevProcessEnv({
    baseEnv: env,
    config,
  });
  childEnv.BB_DESKTOP_NODE_EXEC_PATH = process.execPath;
  delete childEnv.ELECTRON_RUN_AS_NODE;
  return childEnv;
}

// Detect whether `pnpm dev` is already serving the Vite app on its port. When it
// is, the desktop shell loads that URL (live source + HMR) instead of the built
// UI; when it is not, the desktop falls back to starting its own bb-app runtime.
async function isViteDevServerReachable(appUrl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VITE_PROBE_TIMEOUT_MS);
  try {
    // Any HTTP response (even a non-2xx) means something is listening; only a
    // network error (nothing bound to the port) counts as unreachable.
    await fetch(appUrl, { method: "GET", signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function waitForViteDevServer(appUrl) {
  const deadline = Date.now() + VITE_PROBE_RETRY_MS;
  while (Date.now() < deadline) {
    if (await isViteDevServerReachable(appUrl)) {
      return true;
    }
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, VITE_PROBE_GAP_MS);
    });
  }
  return false;
}

let devConfig = resolveCurrentDevInstanceConfig(repoRoot);
const sharedRuntime = await connectSharedRuntime(devConfig.dataDir);
if (sharedRuntime !== null) {
  devConfig = {
    ...devConfig,
    serverUrl: `http://127.0.0.1:${sharedRuntime.info.serverPort}`,
    ports: {
      ...devConfig.ports,
      serverPort: sharedRuntime.info.serverPort,
      hostDaemonPort: sharedRuntime.info.hostDaemonPort,
    },
  };
  sharedRuntime.close();
}
const childEnv = createElectronAppEnv(process.env, devConfig);
const dataDir = devConfig.dataDir;
const desktopUserDataDir = resolveDesktopUserDataDir(
  childEnv,
  devConfig.desktopUserDataDir,
);

const appUrl = `http://127.0.0.1:${devConfig.ports.appPort}`;
const viteReachable = await waitForViteDevServer(appUrl);
if (viteReachable) {
  childEnv.BB_DESKTOP_APP_URL = appUrl;
}

process.stdout.write(`@bb/desktop: instance ${devConfig.instanceId}\n`);
process.stdout.write(`@bb/desktop: data ${dataDir}\n`);
process.stdout.write(
  `@bb/desktop: server http://127.0.0.1:${devConfig.ports.serverPort}\n`,
);
process.stdout.write(
  `@bb/desktop: daemon http://127.0.0.1:${devConfig.ports.hostDaemonPort}\n`,
);
process.stdout.write(
  viteReachable
    ? `@bb/desktop: app ${appUrl} (Vite dev server — live reload)\n`
    : `@bb/desktop: app (own bb-app runtime — no Vite dev server on ${appUrl})\n`,
);
process.stdout.write(`@bb/desktop: user-data ${desktopUserDataDir}\n`);

// Extra Chromium/Electron switches for dev automation (e.g.
// BB_DESKTOP_ELECTRON_ARGS="--remote-debugging-port=9223" for CDP-driven QA).
const extraElectronArgs = (process.env.BB_DESKTOP_ELECTRON_ARGS ?? "")
  .split(" ")
  .map((arg) => arg.trim())
  .filter((arg) => arg.length > 0);

const namedElectronBinary =
  process.platform === "darwin"
    ? resolveNamedElectronBinary({
        appName: THINKDEEPWIDE_DEV_APP_NAME,
        bundleId: LEGACY_THINKDEEPWIDE_DEV_BUNDLE_ID,
        cacheDir: join(devConfig.instanceRoot, "runtime", "electron-app"),
        electronBinary,
        iconIcnsPath: join(
          desktopPackageRoot,
          "assets",
          "thinkdeepwide",
          "ThinkDeepWide.icns",
        ),
      })
    : electronBinary;

const child = spawn(
  namedElectronBinary,
  [`--user-data-dir=${desktopUserDataDir}`, ...extraElectronArgs, "."],
  {
    cwd: process.cwd(),
    env: childEnv,
    stdio: "inherit",
  },
);

process.once("SIGINT", () => {
  child.kill("SIGINT");
});
process.once("SIGTERM", () => {
  child.kill("SIGTERM");
});

const [code, signal] = await once(child, "exit");
if (typeof code === "number") {
  process.exitCode = code;
} else {
  process.exitCode = signal === null ? 1 : 128;
}
