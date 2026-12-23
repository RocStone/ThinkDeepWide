import { describe, expect, it } from "vitest";
import {
  bbDesktopInfoSchema,
  createBbDesktopVersionFeedFileName,
} from "@bb/desktop-contract";
import { resolveBbDesktopPlatform } from "../src/desktop-platform.js";
import {
  createDesktopReleaseConfig,
  resolveDesktopBuildPlatform,
} from "../scripts/desktop-release-channel.mjs";
import { resolvePackagedAppBinary } from "../scripts/packaged-app-paths.mjs";
import { join } from "node:path";
import { createLogTailCommand } from "../src/log-viewer.js";

describe("Windows desktop platform boundary", () => {
  it("keeps runtime, build and update metadata on the same platform", () => {
    const platform = resolveBbDesktopPlatform("win32");
    expect(platform).toBe("windows");
    expect(resolveDesktopBuildPlatform("win32")).toBe(platform);
    expect(bbDesktopInfoSchema.shape.platform.parse(platform)).toBe(platform);
    expect(createBbDesktopVersionFeedFileName(platform)).toBe(
      "desktop-version-windows.json",
    );
    expect(
      createDesktopReleaseConfig("latest").updateMetadataFileNames[platform],
    ).toBe("latest.yml");
    expect(
      createDesktopReleaseConfig("nightly").updateMetadataFileNames[platform],
    ).toBe("nightly.yml");
    expect(resolveBbDesktopPlatform("darwin")).toBe("macos");
    expect(resolveBbDesktopPlatform("linux")).toBe("linux");
    expect(() => resolveBbDesktopPlatform("freebsd")).toThrow(
      "Unsupported desktop platform",
    );
  });

  it("locates the Windows executable including product names with spaces", async () => {
    await expect(
      resolvePackagedAppBinary({
        executableName: "bb-nightly",
        platform: "win32",
        productName: "bb Nightly",
        releaseDir: "release",
      }),
    ).resolves.toBe(join("release", "win-unpacked", "bb Nightly.exe"));
  });

  it("treats Windows log paths as literal data and emits UTF-8", () => {
    const command = createLogTailCommand(
      "C:\\用户\\it's [log];$x.txt",
      "win32",
      { SystemRoot: "D:\\Windows" },
    );
    expect(command.command).toBe(
      "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
    const script = Buffer.from(command.args.at(-1)!, "base64").toString(
      "utf16le",
    );
    expect(script).toContain("-LiteralPath 'C:\\用户\\it''s [log];$x.txt'");
    expect(script).toContain("-Encoding UTF8 -Tail 400 -Wait");
    expect(script).toContain("[Console]::OutputEncoding");
    expect(createLogTailCommand("/tmp/a b.log", "darwin")).toEqual({
      command: "tail",
      args: ["-n", "400", "-F", "/tmp/a b.log"],
    });
  });
});
