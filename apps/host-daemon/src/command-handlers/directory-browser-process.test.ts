import { type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DirectoryBrowserProcess } from "./directory-browser-process.js";

const tempDirs: string[] = [];
const SOURCE_CHILD_DEADLINE_MS = 30_000;
const SOURCE_CHILD_TEST_TIMEOUT_MS = 45_000;

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(directory);
  return directory;
}

class ControlledChildProcess extends EventEmitter {
  readonly stderr = new PassThrough();
  readonly stdout = new PassThrough();
  readonly kill = vi.fn(() => true);
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((directory) => fs.rm(directory, { recursive: true, force: true })),
  );
});

describe("DirectoryBrowserProcess", () => {
  it(
    "runs the complete one-level browse in an isolated source child",
    async () => {
      const root = await makeTempDir("bb-directory-child-");
      await fs.mkdir(path.join(root, "docs"));
      await fs.writeFile(path.join(root, "README.md"), "hello", "utf8");
      await fs.writeFile(
        path.join(root, "docs", "nested.md"),
        "nested",
        "utf8",
      );
      // Source checkouts start Node through tsx, whose transform can be queued
      // behind the rest of the packages shard. Production uses the bundled
      // .mjs child; the controlled-child test below owns timeout semantics.
      const runner = new DirectoryBrowserProcess({
        deadlineMs: SOURCE_CHILD_DEADLINE_MS,
      });

      await expect(
        runner.browse({ type: "host.browse_directory", path: root }),
      ).resolves.toMatchObject({
        directory: await fs.realpath(root),
        entries: [
          { kind: "directory", name: "docs" },
          { kind: "file", name: "README.md" },
        ],
      });
      expect(runner.activeProcessCount).toBe(0);
    },
    SOURCE_CHILD_TEST_TIMEOUT_MS,
  );

  it("keeps a timed-out child in the capacity limit until it actually closes", async () => {
    const child = new ControlledChildProcess();
    const runner = new DirectoryBrowserProcess({
      deadlineMs: 10,
      maxActiveProcesses: 1,
      resolveLaunch: () => ({ command: process.execPath, args: [] }),
      spawnProcess: () => child as unknown as ChildProcess,
    });
    const command = { type: "host.browse_directory" as const, path: "/tmp" };

    await expect(runner.browse(command)).rejects.toMatchObject({
      code: "directory_browser_timeout",
    });
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(runner.activeProcessCount).toBe(1);
    expect(() => runner.browse(command)).toThrow(
      expect.objectContaining({ code: "directory_browser_busy" }),
    );

    child.emit("close", null, "SIGKILL");
    expect(runner.activeProcessCount).toBe(0);
  });

  it(
    "preserves child-side path errors without running filesystem work in the parent",
    async () => {
      const root = await makeTempDir("bb-directory-child-file-");
      const filePath = path.join(root, "not-a-directory.txt");
      await fs.writeFile(filePath, "x", "utf8");
      const runner = new DirectoryBrowserProcess({
        deadlineMs: SOURCE_CHILD_DEADLINE_MS,
      });

      await expect(
        runner.browse({ type: "host.browse_directory", path: filePath }),
      ).rejects.toMatchObject({
        code: "invalid_path",
        message: expect.stringContaining("is not a directory"),
      });
    },
    SOURCE_CHILD_TEST_TIMEOUT_MS,
  );
});
