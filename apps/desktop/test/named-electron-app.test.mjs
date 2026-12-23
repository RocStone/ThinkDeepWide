import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  THINKDEEPWIDE_DEV_APP_NAME,
  resolveNamedElectronBinary,
} from "../scripts/named-electron-app.mjs";

const temporaryDirectories = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("named electron app", () => {
  it("copies Electron.app and stamps the ThinkDeepWide name and icon", () => {
    const root = mkdtempSync(join(tmpdir(), "named-electron-"));
    temporaryDirectories.push(root);
    const sourceApp = join(root, "Electron.app");
    mkdirSync(join(sourceApp, "Contents", "MacOS"), { recursive: true });
    mkdirSync(join(sourceApp, "Contents", "Resources"), { recursive: true });
    writeFileSync(
      join(sourceApp, "Contents", "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDisplayName</key>
	<string>Electron</string>
	<key>CFBundleIdentifier</key>
	<string>com.github.Electron</string>
	<key>CFBundleName</key>
	<string>Electron</string>
</dict>
</plist>
`,
    );
    writeFileSync(join(sourceApp, "Contents", "MacOS", "Electron"), "binary\n");
    chmodSync(join(sourceApp, "Contents", "MacOS", "Electron"), 0o755);
    writeFileSync(
      join(sourceApp, "Contents", "Resources", "electron.icns"),
      "old\n",
    );
    writeFileSync(join(root, "icon-dev.icns"), "new-icon\n");

    const binary = resolveNamedElectronBinary({
      appName: THINKDEEPWIDE_DEV_APP_NAME,
      bundleId: "com.thinkdeepwide.app.dev",
      cacheDir: join(root, "cache"),
      electronBinary: join(sourceApp, "Contents", "MacOS", "Electron"),
      iconIcnsPath: join(root, "icon-dev.icns"),
    });

    const destApp = join(root, "cache", `${THINKDEEPWIDE_DEV_APP_NAME}.app`);
    expect(binary).toBe(join(destApp, "Contents", "MacOS", "Electron"));
    const plist = readFileSync(join(destApp, "Contents", "Info.plist"), "utf8");
    expect(plist).toContain(THINKDEEPWIDE_DEV_APP_NAME);
    expect(plist).toContain("com.thinkdeepwide.app.dev");
    expect(plist).not.toContain("com.github.Electron");
    expect(
      readFileSync(
        join(destApp, "Contents", "Resources", "electron.icns"),
        "utf8",
      ),
    ).toBe("new-icon\n");
  });
});
