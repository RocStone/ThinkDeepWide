import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { resolveDesktopReleaseChannel } from "./desktop-release-channel.mjs";
import {
  javaScriptBuildOptions,
  writeJavaScriptBuildManifest,
} from "../../../scripts/javascript-build-profile.mjs";

const packageRoot = process.cwd();
const buildEnvironment = process.argv.includes("--development")
  ? { ...process.env, TDW_JAVASCRIPT_BUILD_PROFILE: "development" }
  : process.env;
const distDir = resolve(packageRoot, "dist");
const packageJsonPath = resolve(packageRoot, "package.json");
const pluginSdkPackageJsonPath = resolve(
  packageRoot,
  "..",
  "..",
  "packages",
  "plugin-sdk",
  "package.json",
);

function readPackageVersion(packageJsonText, label) {
  const packageJson = JSON.parse(packageJsonText);
  if (
    typeof packageJson !== "object" ||
    packageJson === null ||
    typeof packageJson.version !== "string" ||
    packageJson.version.length === 0
  ) {
    throw new Error(`${label} must define a version`);
  }
  return packageJson.version;
}

/**
 * The About panel reports the commit a build came from. A tarball checkout or
 * a shallow CI clone can have no usable git metadata, so an unknown commit is
 * reported as such rather than failing the build.
 */
function readBuildCommit(env) {
  const injected =
    env.BB_DESKTOP_COMMIT?.trim() ?? env.GITHUB_SHA?.trim() ?? "";
  if (injected.length > 0) {
    return injected;
  }
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: packageRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function readBuildDate(env) {
  const injected = env.BB_DESKTOP_BUILD_DATE?.trim() ?? "";
  if (injected.length > 0) {
    return injected;
  }
  return new Date().toISOString();
}

const desktopVersion = readPackageVersion(
  await readFile(packageJsonPath, "utf8"),
  "apps/desktop/package.json",
);

await rm(distDir, { force: true, recursive: true });

const pluginSdkVersion = readPackageVersion(
  await readFile(pluginSdkPackageJsonPath, "utf8"),
  "packages/plugin-sdk/package.json",
);
const desktopReleaseChannel = resolveDesktopReleaseChannel(process.env);
const desktopCommit = readBuildCommit(process.env);
const desktopBuildDate = readBuildDate(process.env);

const commonOptions = {
  ...javaScriptBuildOptions(buildEnvironment),
  bundle: true,
  define: {
    "process.env.BB_DESKTOP_BUILD_DATE": JSON.stringify(desktopBuildDate),
    "process.env.BB_DESKTOP_COMMIT": JSON.stringify(desktopCommit),
    "process.env.BB_DESKTOP_PLUGIN_SDK_VERSION":
      JSON.stringify(pluginSdkVersion),
    "process.env.BB_DESKTOP_RELEASE_CHANNEL": JSON.stringify(
      desktopReleaseChannel,
    ),
    "process.env.BB_DESKTOP_VERSION": JSON.stringify(desktopVersion),
  },
  platform: "node",
  target: "node24",
};

await Promise.all([
  build({
    ...commonOptions,
    entryPoints: [resolve(packageRoot, "src", "main.ts")],
    external: ["electron"],
    format: "cjs",
    outfile: resolve(distDir, "main.js"),
  }),
  build({
    ...commonOptions,
    entryPoints: [resolve(packageRoot, "src", "preload.ts")],
    external: ["electron"],
    format: "cjs",
    outfile: resolve(distDir, "preload.cjs"),
  }),
  build({
    ...commonOptions,
    entryPoints: [resolve(packageRoot, "src", "log-viewer-preload.ts")],
    external: ["electron"],
    format: "cjs",
    outfile: resolve(distDir, "log-viewer-preload.cjs"),
  }),
  build({
    ...commonOptions,
    entryPoints: [resolve(packageRoot, "src", "server-url-dialog-preload.ts")],
    external: ["electron"],
    format: "cjs",
    outfile: resolve(distDir, "server-url-dialog-preload.cjs"),
  }),
  build({
    ...commonOptions,
    entryPoints: [
      resolve(packageRoot, "src", "existing-server-dialog-preload.ts"),
    ],
    external: ["electron"],
    format: "cjs",
    outfile: resolve(distDir, "existing-server-dialog-preload.cjs"),
  }),
  build({
    ...commonOptions,
    entryPoints: [
      resolve(packageRoot, "src", "production-data-dialog-preload.ts"),
    ],
    external: ["electron"],
    format: "cjs",
    outfile: resolve(distDir, "production-data-dialog-preload.cjs"),
  }),
  build({
    ...commonOptions,
    entryPoints: [resolve(packageRoot, "src", "bb-app-bridge.ts")],
    external: ["bb-app", "bb-app/*"],
    format: "esm",
    outfile: resolve(distDir, "bb-app-bridge.mjs"),
  }),
]);

process.stdout.write("@bb/desktop: built Electron entries\n");
await writeJavaScriptBuildManifest(
  resolve(distDir, "javascript-build-profile.json"),
  buildEnvironment,
);
const licensesDir = resolve(distDir, "licenses");
await mkdir(licensesDir, { recursive: true });
const engineLicenseSnapshots = [
  {
    sourceCommit: "f9341187e",
    source: resolve(
      packageRoot,
      "assets/licenses/codex-LICENSE-f9341187e.txt",
    ),
    target: resolve(licensesDir, "codex-LICENSE.txt"),
  },
  {
    sourceCommit: "f9341187e",
    source: resolve(
      packageRoot,
      "assets/licenses/codex-NOTICE-f9341187e.txt",
    ),
    target: resolve(licensesDir, "codex-NOTICE.txt"),
  },
  {
    sourceCommit: "c3461b24",
    source: resolve(
      packageRoot,
      "assets/licenses/grok-LICENSE-c3461b24.txt",
    ),
    target: resolve(licensesDir, "grok-LICENSE.txt"),
  },
  {
    sourceCommit: "c3461b24",
    source: resolve(
      packageRoot,
      "assets/licenses/grok-THIRD-PARTY-NOTICES-c3461b24.txt",
    ),
    target: resolve(licensesDir, "grok-THIRD-PARTY-NOTICES.txt"),
  },
];
await Promise.all([
  copyFile(
    resolve(packageRoot, "../../LICENSE"),
    resolve(licensesDir, "bb-LICENSE.txt"),
  ),
  ...engineLicenseSnapshots.map(({ source, target }) =>
    copyFile(source, target),
  ),
]);
