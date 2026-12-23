import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

export const THINKDEEPWIDE_DEV_APP_NAME = "ThinkDeepWide Dev";

export function resolveElectronAppBundle(electronBinary) {
  return resolve(electronBinary, "..", "..", "..");
}

export function resolveNamedElectronBinary(args) {
  const sourceApp = resolveElectronAppBundle(args.electronBinary);
  const destApp = join(args.cacheDir, `${args.appName}.app`);
  const stampPath = join(args.cacheDir, "source-app.txt");
  const sourcePlist = join(sourceApp, "Contents", "Info.plist");
  const sourceStamp = `${sourceApp}\n${statSync(sourcePlist).mtimeMs}`;
  if (
    !existsSync(destApp) ||
    !existsSync(stampPath) ||
    readFileSync(stampPath, "utf8") !== sourceStamp
  ) {
    mkdirSync(args.cacheDir, { recursive: true });
    rmSync(destApp, { force: true, recursive: true });
    copyAppBundle(sourceApp, destApp);
    writeFileSync(stampPath, sourceStamp);
  }
  applyBundleIdentity({
    appName: args.appName,
    appPath: destApp,
    bundleId: args.bundleId,
    iconIcnsPath: args.iconIcnsPath,
  });
  return join(destApp, "Contents", "MacOS", "Electron");
}

function copyAppBundle(sourceApp, destApp) {
  if (process.platform === "darwin") {
    const copied = spawnSync("ditto", [sourceApp, destApp], {
      encoding: "utf8",
    });
    if (copied.status === 0) {
      return;
    }
  }
  cpSync(sourceApp, destApp, { recursive: true });
}

function applyBundleIdentity(args) {
  const plist = join(args.appPath, "Contents", "Info.plist");
  replacePlistString(plist, "CFBundleName", args.appName);
  replacePlistString(plist, "CFBundleDisplayName", args.appName);
  replacePlistString(plist, "CFBundleIdentifier", args.bundleId);
  if (args.iconIcnsPath !== undefined && existsSync(args.iconIcnsPath)) {
    cpSync(
      args.iconIcnsPath,
      join(args.appPath, "Contents", "Resources", "electron.icns"),
    );
  }
}

function replacePlistString(plist, key, value) {
  const result = spawnSync(
    "plutil",
    ["-replace", key, "-string", value, plist],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(
      `Failed to set ${key} on ${plist}: ${result.stderr || result.stdout}`,
    );
  }
}
