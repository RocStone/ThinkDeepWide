import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const testDir = dirname(fileURLToPath(import.meta.url));
const wrapperPath = resolve(testDir, "../../../scripts/with-build-lock.mjs");

async function runLocked(args: {
  command: string;
  lockRoot: string;
  name: string;
}) {
  return execFileAsync(
    process.execPath,
    [wrapperPath, args.name, "--", process.execPath, "-e", args.command],
    {
      env: {
        ...process.env,
        BB_BUILD_LOCK_DIR: args.lockRoot,
        BB_BUILD_LOCK_POLL_MS: "10",
        BB_BUILD_LOCK_STALE_MS: "1000",
        BB_BUILD_LOCK_TIMEOUT_MS: "5000",
      },
    },
  );
}

describe("with-build-lock", () => {
  it("serializes commands that mutate the same build output", async () => {
    const root = await mkdtemp(join(tmpdir(), "bb-build-lock-test-"));
    const activePath = join(root, "active");
    const orderPath = join(root, "order");
    const command = (label: string) => `
      const fs = require("node:fs");
      const active = ${JSON.stringify(activePath)};
      const order = ${JSON.stringify(orderPath)};
      const handle = fs.openSync(active, "wx");
      fs.appendFileSync(order, ${JSON.stringify(`${label}:start\n`)});
      setTimeout(() => {
        fs.closeSync(handle);
        fs.unlinkSync(active);
        fs.appendFileSync(order, ${JSON.stringify(`${label}:end\n`)});
      }, 150);
    `;

    await Promise.all([
      runLocked({ command: command("a"), lockRoot: root, name: "app-dist" }),
      runLocked({ command: command("b"), lockRoot: root, name: "app-dist" }),
    ]);

    const order = (await readFile(orderPath, "utf8")).trim().split("\n");
    expect(order).toHaveLength(4);
    expect(order[0]?.split(":")[0]).toBe(order[1]?.split(":")[0]);
    expect(order[2]?.split(":")[0]).toBe(order[3]?.split(":")[0]);
    expect(order[0]).toMatch(/:start$/u);
    expect(order[1]).toMatch(/:end$/u);
    expect(order[2]).toMatch(/:start$/u);
    expect(order[3]).toMatch(/:end$/u);
  });

  it("recovers a lock whose owner process no longer exists", async () => {
    const root = await mkdtemp(join(tmpdir(), "bb-build-lock-stale-"));
    const lockDir = join(root, "app-dist.lock");
    await mkdir(lockDir);
    await writeFile(
      join(lockDir, "owner.json"),
      JSON.stringify({ pid: 2_147_483_647 }),
    );

    const result = await runLocked({
      command: 'process.stdout.write("recovered")',
      lockRoot: root,
      name: "app-dist",
    });

    expect(result.stdout).toBe("recovered");
  });
});
