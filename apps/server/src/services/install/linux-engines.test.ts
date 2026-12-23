import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  readLinuxEngineInstallFile,
  readRemoteEnginePin,
} from "./linux-engines.js";

describe("remote engine install files", () => {
  it("serves pin.json from hashes when no pin file is stored", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "remote-engines-"));
    const platformDir = join(dataDir, "remote-engines", "linux-x64");
    await mkdir(platformDir, { recursive: true });
    await writeFile(join(platformDir, "codex-app-server"), "codex-bin");
    await writeFile(join(platformDir, "xai-grok-pager"), "grok-bin");

    const pinFile = await readLinuxEngineInstallFile({
      dataDir,
      name: "pin.json",
      platform: "linux-x64",
    });
    expect(pinFile).toBeDefined();
    const pin = JSON.parse(pinFile!.body.toString("utf8")) as {
      "codex-app-server": { sha256: string };
      "xai-grok-pager": { sha256: string };
    };
    expect(pin["codex-app-server"]?.sha256).toHaveLength(64);
    expect(pin["xai-grok-pager"]?.sha256).toHaveLength(64);
  });

  it("prefers packaged remote engines over the data-dir cache", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "remote-engines-data-"));
    const packaged = await mkdtemp(join(tmpdir(), "remote-engines-pkg-"));
    await mkdir(join(dataDir, "remote-engines", "linux-x64"), {
      recursive: true,
    });
    await mkdir(join(packaged, "linux-x64"), { recursive: true });
    await writeFile(
      join(dataDir, "remote-engines", "linux-x64", "codex-app-server"),
      "stale",
    );
    await writeFile(join(packaged, "linux-x64", "codex-app-server"), "fresh");

    const file = await readLinuxEngineInstallFile({
      dataDir,
      name: "codex-app-server",
      platform: "linux-x64",
      env: { BB_DESKTOP_PACKAGED_REMOTE_ENGINES_DIR: packaged },
    });
    expect(file?.body.toString("utf8")).toBe("fresh");
  });

  it("does not invent a pin when the platform has no binaries", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "remote-engines-empty-"));
    await expect(
      readRemoteEnginePin({ dataDir, platform: "linux-arm64" }),
    ).resolves.toBeUndefined();
  });
});
