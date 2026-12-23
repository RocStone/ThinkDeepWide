import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SSH_REMOTE_ENGINE_INSTALL } from "./remote-daemon.js";

const ENGINE_NAMES = [
  "codex-app-server",
  "codex-code-mode-host",
  "xai-grok-pager",
] as const;

function sha256(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

async function writeExecutable(path: string, body: string): Promise<void> {
  await writeFile(path, body, { mode: 0o755 });
  await chmod(path, 0o755);
}

async function setupInstallHome(): Promise<{
  home: string;
  dataDir: string;
  feedDir: string;
  tunnelDir: string;
  binDir: string;
  curlLog: string;
}> {
  const home = await mkdtemp(join(tmpdir(), "remote-engine-install-"));
  const dataDir = join(home, "data");
  const feedDir = join(home, "feed");
  const tunnelDir = join(home, "tunnel");
  const binDir = join(home, "bin");
  await mkdir(join(dataDir, "engines"), { recursive: true });
  await mkdir(feedDir, { recursive: true });
  await mkdir(tunnelDir, { recursive: true });
  await mkdir(binDir, { recursive: true });
  const curlLog = join(home, "curl.log");
  await writeExecutable(
    join(binDir, "curl"),
    `#!/bin/sh
echo "$@" >> ${JSON.stringify(curlLog)}
dest=""
url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) dest=$2; shift 2 ;;
    --connect-timeout|--max-time) shift 2 ;;
    -f|-sS) shift ;;
    http*) url=$1; shift ;;
    *) shift ;;
  esac
done
[ -n "$dest" ] && [ -n "$url" ] || exit 1
name=\${url##*/}
case "$url" in
  https://github.com/*) source_dir=${JSON.stringify(feedDir)} ;;
  http://127.0.0.1:9/*) source_dir=${JSON.stringify(tunnelDir)} ;;
  *) exit 1 ;;
esac
[ -f "$source_dir/$name" ] || exit 1
cp "$source_dir/$name" "$dest"
`,
  );
  return { home, dataDir, feedDir, tunnelDir, binDir, curlLog };
}

async function seedPinAndBodies(
  dir: string,
  bodies: Record<(typeof ENGINE_NAMES)[number], string>,
): Promise<void> {
  const pin: Record<string, { sha256: string }> = {};
  for (const name of ENGINE_NAMES) {
    await writeFile(join(dir, name), bodies[name], { mode: 0o644 });
    pin[name] = { sha256: sha256(bodies[name]) };
  }
  await writeFile(join(dir, "pin.json"), `${JSON.stringify(pin, null, 2)}\n`);
}

function runInstall(args: {
  home: string;
  dataDir: string;
  binDir: string;
  extraPath?: string;
}): { status: number; stderr: string } {
  const script = `set -eu
data_dir=${JSON.stringify(args.dataDir)}
server_url=http://127.0.0.1:9
platform=linux-x64
BB_REMOTE_ENGINE_FEED_REPO=RocStone/ThinkDeepWide
BB_REMOTE_ENGINE_FEED_TAG=remote-engines-linux-x64-d01de3f55a04-5602b060abb7
export BB_REMOTE_ENGINE_FEED_REPO BB_REMOTE_ENGINE_FEED_TAG
${SSH_REMOTE_ENGINE_INSTALL}
`;
  const result = spawnSync("sh", ["-c", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: args.home,
      PATH: `${args.binDir}${args.extraPath ? `:${args.extraPath}` : ""}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    },
  });
  return { status: result.status ?? 1, stderr: result.stderr ?? "" };
}

describe("SSH remote engine install", () => {
  it("fetches anonymously from the public feed when the remote has egress", async () => {
    const dirs = await setupInstallHome();
    const bodies = {
      "codex-app-server": "codex-direct",
      "codex-code-mode-host": "host-direct",
      "xai-grok-pager": "grok-direct",
    };
    await seedPinAndBodies(dirs.feedDir, bodies);
    const result = runInstall(dirs);
    expect(result.status).toBe(0);
    expect(
      await readFile(join(dirs.dataDir, "engines/codex-app-server"), "utf8"),
    ).toBe("codex-direct");
    expect(
      await readFile(join(dirs.dataDir, "engines/pin.json"), "utf8"),
    ).toContain(sha256("codex-direct"));
    expect(await readFile(dirs.curlLog, "utf8")).toContain(
      "https://github.com/RocStone/ThinkDeepWide/releases/download/remote-engines-linux-x64-d01de3f55a04-5602b060abb7/codex-app-server",
    );
    expect(await readFile(dirs.curlLog, "utf8")).not.toContain("Authorization");
  });

  it("falls back to the Mac tunnel when the public feed cannot be reached", async () => {
    const dirs = await setupInstallHome();
    const bodies = {
      "codex-app-server": "codex-tunnel",
      "codex-code-mode-host": "host-tunnel",
      "xai-grok-pager": "grok-tunnel",
    };
    await seedPinAndBodies(dirs.tunnelDir, bodies);
    const result = runInstall(dirs);
    expect(result.status).toBe(0);
    expect(
      await readFile(join(dirs.dataDir, "engines/xai-grok-pager"), "utf8"),
    ).toBe("grok-tunnel");
    const curlLog = await readFile(dirs.curlLog, "utf8");
    expect(curlLog).toContain(
      "https://github.com/RocStone/ThinkDeepWide/releases/download/remote-engines-linux-x64-d01de3f55a04-5602b060abb7/pin.json",
    );
    expect(curlLog).toContain("/install/engines/linux-x64/");
  });

  it("skips downloads when local hashes already match the pin", async () => {
    const dirs = await setupInstallHome();
    const bodies = {
      "codex-app-server": "codex-keep",
      "codex-code-mode-host": "host-keep",
      "xai-grok-pager": "grok-keep",
    };
    await seedPinAndBodies(dirs.feedDir, bodies);
    for (const name of ENGINE_NAMES) {
      await writeExecutable(join(dirs.dataDir, "engines", name), bodies[name]);
    }
    const result = runInstall(dirs);
    expect(result.status).toBe(0);
    const curlLog = await readFile(dirs.curlLog, "utf8");
    expect(curlLog).toContain("/releases/download/");
    expect(curlLog).toContain("/pin.json");
    expect(curlLog).not.toContain("/codex-app-server\n");
  });

  it("does not write a new pin when a downloaded file fails the hash", async () => {
    const dirs = await setupInstallHome();
    await seedPinAndBodies(dirs.feedDir, {
      "codex-app-server": "codex-good",
      "codex-code-mode-host": "host-good",
      "xai-grok-pager": "grok-good",
    });
    await writeFile(join(dirs.feedDir, "xai-grok-pager"), "grok-corrupt");
    await writeExecutable(
      join(dirs.dataDir, "engines/xai-grok-pager"),
      "grok-old",
    );
    const result = runInstall(dirs);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ThinkDeepWide engines are not available");
    expect(
      await readFile(join(dirs.dataDir, "engines/xai-grok-pager"), "utf8"),
    ).toBe("grok-old");
    await expect(
      readFile(join(dirs.dataDir, "engines/pin.json"), "utf8"),
    ).rejects.toThrow();
  });
});
