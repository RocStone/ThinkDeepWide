import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const launcherPath = join(repoRoot, "scripts", "bb-dev-app");

function writeExecutable(path, source) {
  writeFileSync(path, source);
  chmodSync(path, 0o755);
}

function nodeWrapper(version, abi) {
  return `#!/usr/bin/env bash
if [[ "\${1:-}" == "-p" && "\${2:-}" == "process.version" ]]; then
  printf '%s\\n' ${JSON.stringify(`v${version}`)}
  exit 0
fi
if [[ "\${1:-}" == "-p" && "\${2:-}" == "process.versions.modules" ]]; then
  printf '%s\\n' ${JSON.stringify(abi)}
  exit 0
fi
if [[ "\${1:-}" == "-p" && "\${2:-}" == "process.versions.node.split('.')[0]" ]]; then
  printf '%s\\n' ${JSON.stringify(version.split(".")[0])}
  exit 0
fi
exec ${JSON.stringify(process.execPath)} "$@"
`;
}

function runLauncher(args, options) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("bash", [launcherPath, ...args], options);
    let stderr = "";
    let stdout = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", rejectPromise);
    child.once("close", (status) => {
      resolvePromise({ status, stderr, stdout });
    });
  });
}

describe("bb-dev-app", () => {
  it("uses the Node 26 pin from BB_DEV_NODE_BIN_DIR", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "bb-dev-node-"));
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(join(callerBin, "node"), nodeWrapper("26.5.0", "147"));
      writeExecutable(
        join(callerBin, "screen"),
        "#!/usr/bin/env bash\nexit 1\n",
      );
      writeExecutable(join(callerBin, "lsof"), "#!/usr/bin/env bash\nexit 0\n");

      const result = spawnSync("bash", [launcherPath, "status"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_REPO_ROOT: repoRoot,
          HOME: tempRoot,
          PATH: `${callerBin}:${process.env.PATH ?? ""}`,
          BB_DEV_NODE_BIN_DIR: callerBin,
        },
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain(
        `Node: v26.5.0 (ABI 147) at ${join(realpathSync(callerBin), "node")}`,
      );
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it.each([".bb-dev", ".chattree-dev"])(
    "status leaves the legacy %s root in place",
    (legacyRootName) => {
      const tempRoot = mkdtempSync(join(tmpdir(), "bb-dev-root-migrate-"));
      try {
        const callerBin = join(tempRoot, "caller-bin");
        mkdirSync(callerBin, { recursive: true });
        writeExecutable(join(callerBin, "node"), nodeWrapper("26.5.0", "147"));
        writeExecutable(
          join(callerBin, "screen"),
          "#!/usr/bin/env bash\nexit 1\n",
        );
        writeExecutable(
          join(callerBin, "lsof"),
          "#!/usr/bin/env bash\nexit 0\n",
        );
        const legacyLauncher = join(
          tempRoot,
          legacyRootName,
          "launchers",
          "sample",
        );
        mkdirSync(legacyLauncher, { recursive: true });
        writeFileSync(join(legacyLauncher, "keep.txt"), "ok\n");

        const result = spawnSync("bash", [launcherPath, "status"], {
          cwd: repoRoot,
          encoding: "utf8",
          env: {
            ...process.env,
            BB_DEV_REPO_ROOT: repoRoot,
            HOME: tempRoot,
            PATH: `${callerBin}:${process.env.PATH ?? ""}`,
            BB_DEV_NODE_BIN_DIR: callerBin,
          },
        });

        expect(result.status).toBe(0);
        expect(existsSync(join(tempRoot, legacyRootName))).toBe(true);
        expect(readFileSync(join(legacyLauncher, "keep.txt"), "utf8")).toBe(
          "ok\n",
        );
        expect(
          existsSync(
            join(tempRoot, ".thinkdeepwide-dev", "launchers", "sample"),
          ),
        ).toBe(false);
      } finally {
        rmSync(tempRoot, { recursive: true, force: true });
      }
    },
  );

  it("uses the official data dir for sessions by default", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "bb-dev-data-dir-"));
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(join(callerBin, "node"), nodeWrapper("26.5.0", "147"));
      writeExecutable(
        join(callerBin, "screen"),
        "#!/usr/bin/env bash\nexit 1\n",
      );
      writeExecutable(join(callerBin, "lsof"), "#!/usr/bin/env bash\nexit 0\n");

      const result = spawnSync("bash", [launcherPath, "status"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_REPO_ROOT: repoRoot,
          HOME: tempRoot,
          PATH: `${callerBin}:${process.env.PATH ?? ""}`,
          BB_DEV_NODE_BIN_DIR: callerBin,
        },
      });

      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        `Data dir: ${join(tempRoot, ".thinkdeepwide")}`,
      );
      expect(result.stdout).toContain(
        `Desktop user data: ${join(tempRoot, ".thinkdeepwide-dev")}`,
      );
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("reuses a persisted isolated data dir on status", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "bb-dev-persisted-data-"));
    const launcherName = "test-persisted-data";
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(join(callerBin, "node"), nodeWrapper("26.5.0", "147"));
      writeExecutable(
        join(callerBin, "screen"),
        "#!/usr/bin/env bash\nexit 1\n",
      );
      writeExecutable(join(callerBin, "lsof"), "#!/usr/bin/env bash\nexit 0\n");
      const logRoot = join(
        tempRoot,
        ".thinkdeepwide-dev",
        "launchers",
        launcherName,
      );
      mkdirSync(logRoot, { recursive: true });
      writeFileSync(join(logRoot, "dev-data-dir"), "isolated\n");

      const result = spawnSync("bash", [launcherPath, "status"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_REPO_ROOT: repoRoot,
          BB_DEV_LAUNCHER_NAME: launcherName,
          HOME: tempRoot,
          PATH: `${callerBin}:${process.env.PATH ?? ""}`,
          BB_DEV_NODE_BIN_DIR: callerBin,
        },
      });

      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        `Data dir: ${join(tempRoot, ".thinkdeepwide-dev")}`,
      );
      expect(result.stdout).not.toContain(
        `Data dir: ${join(tempRoot, ".thinkdeepwide")}\n`,
      );
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("pins the root engine floor for primary development", () => {
    const packageJson = JSON.parse(
      readFileSync(join(repoRoot, "package.json"), "utf8"),
    );
    const nodePin = readFileSync(join(repoRoot, ".nvmrc"), "utf8").trim();

    expect(packageJson.engines.node).toBe(`>=${nodePin}`);
  });

  it("keeps the Spotlight ensure command and reopens desktop with full argv", () => {
    const source = readFileSync(launcherPath, "utf8");

    expect(source).toMatch(/^\s*ensure\)$/m);
    expect(source).toContain("major >= 26");
    expect(source).toContain("first process whose unix id is");
    expect(source).toContain('open -a "${bundle}" --args');
    expect(source).toContain('"${REPO_ROOT}/apps/desktop"');
  });

  it("does not restart a live desktop session on ensure", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "bb-dev-ensure-"));
    const launcherName = "test-ensure";
    const userDataDir = join(tempRoot, "live-desktop");
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(join(callerBin, "node"), nodeWrapper("26.5.0", "147"));
      writeExecutable(
        join(callerBin, "screen"),
        `#!/usr/bin/env bash
if [[ "\${1:-}" == "-ls" ]]; then
  cat <<'EOF'
There are screens on:
	11111.bb-dev-app-${launcherName}-dev	(Detached)
	22222.bb-dev-app-${launcherName}-desktop	(Detached)
EOF
  exit 0
fi
printf 'unexpected screen invocation: %s\\n' "$*" >&2
exit 1
`,
      );
      writeExecutable(join(callerBin, "lsof"), "#!/usr/bin/env bash\nexit 0\n");
      writeExecutable(
        join(callerBin, "ps"),
        `#!/usr/bin/env bash
if [[ "\${1:-}" == "-axo" ]]; then
  printf '456 /tmp/ThinkDeepWide Live.app/Contents/MacOS/Electron --user-data-dir=%s .\\n' "\${BB_DESKTOP_USER_DATA_DIR}"
  exit 0
fi
printf 'unexpected ps invocation: %s\\n' "\$*" >&2
exit 1
`,
      );
      writeExecutable(
        join(callerBin, "osascript"),
        `#!/usr/bin/env bash
printf '%s\\n' "\$@" > "\${HOME}/osascript-call"
`,
      );
      writeExecutable(
        join(callerBin, "open"),
        `#!/usr/bin/env bash
printf '%s\\n' "\$@" > "\${HOME}/open-call"
`,
      );
      writeExecutable(
        join(callerBin, "pnpm"),
        `#!/usr/bin/env bash
printf 'pnpm should not run during a live ensure\\n' >&2
exit 1
`,
      );

      const result = spawnSync("bash", [launcherPath, "ensure", "--desktop"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_REPO_ROOT: repoRoot,
          BB_DEV_LAUNCHER_NAME: launcherName,
          BB_DESKTOP_USER_DATA_DIR: userDataDir,
          HOME: tempRoot,
          PATH: `${callerBin}:${process.env.PATH ?? ""}`,
        },
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toContain("Dev server already running");
      expect(result.stderr).toContain("Desktop already running");
      expect(result.stderr).not.toContain("Unknown command: ensure");
      expect(result.stderr).not.toContain("pnpm should not run");
      expect(result.stdout).toContain("Dev session: running");
      expect(result.stdout).toContain("Desktop session: running");
      expect(readFileSync(join(tempRoot, "open-call"), "utf8")).toBe(
        `-a
/tmp/ThinkDeepWide Live.app
--args
--user-data-dir=${userDataDir}
${join(repoRoot, "apps", "desktop")}
`,
      );
      expect(existsSync(join(tempRoot, "osascript-call"))).toBe(false);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("starts a missing desktop session without reinstalling current workspace deps", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "bb-dev-ensure-desktop-"));
    const launcherName = "test-ensure-desktop";
    const realPnpm = spawnSync("bash", ["-lc", "command -v pnpm"], {
      encoding: "utf8",
      env: process.env,
    }).stdout.trim();
    expect(realPnpm).toContain("pnpm");
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(
        join(callerBin, "screen"),
        `#!/usr/bin/env bash
log_root="\${HOME}/.thinkdeepwide-dev/launchers/${launcherName}"
started="\${log_root}/started-sessions"
mkdir -p "\${log_root}"
touch "\${started}"
if [[ "\${1:-}" == "-ls" ]]; then
  printf 'There are screens on:\\n'
  printf '\\t11111.bb-dev-app-${launcherName}-dev\\t(Detached)\\n'
  if grep -q "bb-dev-app-${launcherName}-desktop" "\${started}"; then
    printf '\\t22222.bb-dev-app-${launcherName}-desktop\\t(Detached)\\n'
  fi
  exit 0
fi
if [[ "\${1:-}" == "-dmS" ]]; then
  printf '%s\\n' "\${2:-}" >> "\${started}"
  printf '%s\\n' "@bb/desktop: app http://localhost:18634" > "\${log_root}/desktop.log"
  exit 0
fi
printf 'unexpected screen invocation: %s\\n' "\$*" >&2
exit 1
`,
      );
      writeExecutable(
        join(callerBin, "pnpm"),
        `#!/usr/bin/env bash
for arg in "$@"; do
  if [[ "\$arg" == "install" ]]; then
    printf 'pnpm should not reinstall current workspace deps\\n' >&2
    exit 1
  fi
done
exec ${JSON.stringify(realPnpm)} "\$@"
`,
      );
      writeExecutable(
        join(callerBin, "osascript"),
        `#!/usr/bin/env bash
touch "\${HOME}/osascript-called"
`,
      );

      const result = spawnSync("bash", [launcherPath, "ensure", "--desktop"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_REPO_ROOT: repoRoot,
          BB_DEV_LAUNCHER_NAME: launcherName,
          HOME: tempRoot,
          PATH: `${callerBin}:${process.env.PATH ?? ""}`,
        },
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toContain("Workspace dependencies already current");
      expect(result.stderr).toContain("Dev server already running");
      expect(result.stderr).toContain("Starting desktop session");
      expect(result.stderr).not.toContain("Installing workspace dependencies");
      expect(result.stderr).not.toContain("pnpm should not reinstall");
      expect(result.stdout).toContain("Dev session: running");
      expect(result.stdout).toContain("Desktop session: running");
      expect(existsSync(join(tempRoot, "osascript-called"))).toBe(false);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 30_000);

  it("reopens the matching Electron bundle when reusing an external desktop", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "bb-dev-ensure-user-data-"));
    const launcherName = "test-ensure-user-data";
    const userDataDir = join(tempRoot, "qa-desktop");
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(join(callerBin, "node"), nodeWrapper("26.5.0", "147"));
      writeExecutable(
        join(callerBin, "screen"),
        `#!/usr/bin/env bash
if [[ "\${1:-}" == "-ls" ]]; then
  printf 'There are screens on:\\n'
  printf '\\t11111.bb-dev-app-${launcherName}-dev\\t(Detached)\\n'
  exit 0
fi
printf 'desktop should have been reused: %s\\n' "$*" >&2
exit 1
`,
      );
      writeExecutable(join(callerBin, "lsof"), "#!/usr/bin/env bash\nexit 0\n");
      writeExecutable(
        join(callerBin, "ps"),
        `#!/usr/bin/env bash
if [[ "\${1:-}" == "-axo" ]]; then
  printf '778 /tmp/Other.app/Contents/MacOS/Electron --user-data-dir=${userDataDir}-other .\\n'
  printf '777 /tmp/ThinkDeepWide QA.app/Contents/MacOS/Electron --user-data-dir=${userDataDir} .\\n'
  exit 0
fi
printf 'unexpected ps invocation: %s\\n' "\$*" >&2
exit 1
`,
      );
      writeExecutable(
        join(callerBin, "osascript"),
        `#!/usr/bin/env bash
printf '%s\\n' "\$@" > "\${HOME}/osascript-call"
`,
      );
      writeExecutable(
        join(callerBin, "open"),
        `#!/usr/bin/env bash
printf '%s\\n' "\$@" > "\${HOME}/open-call"
`,
      );
      writeExecutable(
        join(callerBin, "pnpm"),
        "#!/usr/bin/env bash\nprintf 'pnpm should not run for an existing desktop\\n' >&2\nexit 1\n",
      );

      const result = spawnSync("bash", [launcherPath, "ensure", "--desktop"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_REPO_ROOT: repoRoot,
          BB_DEV_LAUNCHER_NAME: launcherName,
          BB_DESKTOP_USER_DATA_DIR: userDataDir,
          HOME: tempRoot,
          PATH: `${callerBin}:${process.env.PATH ?? ""}`,
        },
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toContain("Desktop already running");
      expect(result.stderr).not.toContain("desktop should have been reused");
      expect(result.stderr).not.toContain("pnpm should not run");
      expect(readFileSync(join(tempRoot, "open-call"), "utf8")).toBe(
        `-a
/tmp/ThinkDeepWide QA.app
--args
--user-data-dir=${userDataDir}
${join(repoRoot, "apps", "desktop")}
`,
      );
      expect(existsSync(join(tempRoot, "osascript-call"))).toBe(false);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("does not treat a user-data directory prefix as an existing desktop", () => {
    const tempRoot = mkdtempSync(
      join(tmpdir(), "bb-dev-ensure-user-data-prefix-"),
    );
    const launcherName = "test-ensure-user-data-prefix";
    const userDataDir = join(tempRoot, "qa-desktop");
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(
        join(callerBin, "screen"),
        `#!/usr/bin/env bash
log_root="\${HOME}/.thinkdeepwide-dev/launchers/${launcherName}"
started="\${log_root}/started-sessions"
mkdir -p "\${log_root}"
if [[ "\${1:-}" == "-ls" ]]; then
  printf 'There are screens on:\\n'
  printf '\\t11111.bb-dev-app-${launcherName}-dev\\t(Detached)\\n'
  if [[ -f "\${started}" ]]; then
    printf '\\t22222.bb-dev-app-${launcherName}-desktop\\t(Detached)\\n'
  fi
  exit 0
fi
if [[ "\${1:-}" == "-dmS" ]]; then
  touch "\${started}"
  printf '%s\\n' '@bb/desktop: app http://localhost:18634' > "\${log_root}/desktop.log"
  exit 0
fi
printf 'unexpected screen invocation: %s\\n' "$*" >&2
exit 1
`,
      );
      writeExecutable(
        join(callerBin, "node"),
        `#!/usr/bin/env bash
if [[ "$*" == *"ensure-native-modules.mjs"* ]]; then exit 0; fi
exec ${JSON.stringify(process.execPath)} "$@"
`,
      );
      writeExecutable(join(callerBin, "lsof"), "#!/usr/bin/env bash\nexit 0\n");
      writeExecutable(
        join(callerBin, "ps"),
        `#!/usr/bin/env bash
if [[ "\${1:-}" == "-axo" ]]; then
  printf '778 /tmp/ThinkDeepWide QA.app/Contents/MacOS/Electron --user-data-dir=${userDataDir}-other .\\n'
fi
`,
      );

      const result = spawnSync("bash", [launcherPath, "ensure", "--desktop"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_REPO_ROOT: repoRoot,
          BB_DEV_LAUNCHER_NAME: launcherName,
          BB_DESKTOP_USER_DATA_DIR: userDataDir,
          BB_DEV_SKIP_NODE_PIN: "1",
          HOME: tempRoot,
          PATH: `${callerBin}:${process.env.PATH ?? ""}`,
        },
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toContain("Starting desktop session");
      expect(result.stderr).not.toContain("Desktop already running");
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 30_000);

  it("reports a stranded recovery lock without removing it", () => {
    const tempRoot = mkdtempSync(
      join(tmpdir(), "bb-dev-ensure-recovery-lock-"),
    );
    const launcherName = "test-ensure-recovery-lock";
    const logRoot = join(
      tempRoot,
      ".thinkdeepwide-dev",
      "launchers",
      launcherName,
    );
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(join(callerBin, "node"), nodeWrapper("26.5.0", "147"));
      writeExecutable(
        join(callerBin, "screen"),
        "#!/usr/bin/env bash\nexit 0\n",
      );
      writeExecutable(join(callerBin, "lsof"), "#!/usr/bin/env bash\nexit 0\n");
      writeExecutable(join(callerBin, "pnpm"), "#!/usr/bin/env bash\nexit 0\n");
      const lockDir = join(logRoot, "ensure.lock");
      const recoveryLock = join(logRoot, "ensure.recovery.lock");
      mkdirSync(lockDir, { recursive: true });
      writeFileSync(join(lockDir, "pid"), "2147483647\n");
      mkdirSync(recoveryLock);

      const result = spawnSync("bash", [launcherPath, "ensure", "--desktop"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DEV_REPO_ROOT: repoRoot,
          BB_DEV_LAUNCHER_NAME: launcherName,
          HOME: tempRoot,
          PATH: `${callerBin}:${process.env.PATH ?? ""}`,
        },
      });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        "Timed out waiting for stale launcher lock recovery",
      );
      expect(existsSync(recoveryLock)).toBe(true);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 15_000);

  it("serializes concurrent ensures and recovers a stale launcher lock", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "bb-dev-ensure-lock-"));
    const launcherName = "test-ensure-lock";
    const lockDir = join(
      tempRoot,
      ".thinkdeepwide-dev",
      "launchers",
      launcherName,
      "ensure.lock",
    );
    try {
      const callerBin = join(tempRoot, "caller-bin");
      mkdirSync(callerBin, { recursive: true });
      writeExecutable(
        join(callerBin, "screen"),
        `#!/usr/bin/env bash
log_root="\${HOME}/.thinkdeepwide-dev/launchers/${launcherName}"
started="\${log_root}/desktop-starts"
fail_start="\${log_root}/fail-start"
mkdir -p "\${log_root}"
if [[ "\${1:-}" == "-ls" ]]; then
  printf 'There are screens on:\\n'
  printf '\\t11111.bb-dev-app-${launcherName}-dev\\t(Detached)\\n'
  if [[ -f "\${started}" ]]; then
    printf '\\t22222.bb-dev-app-${launcherName}-desktop\\t(Detached)\\n'
  fi
  exit 0
fi
if [[ "\${1:-}" == "-dmS" ]]; then
  [[ -f "\${fail_start}" ]] && exit 1
  printf 'start\\n' >> "\${started}"
  printf '%s\\n' '@bb/desktop: app http://localhost:18634' > "\${log_root}/desktop.log"
  exit 0
fi
printf 'unexpected screen invocation: %s\\n' "$*" >&2
exit 1
`,
      );
      writeExecutable(
        join(callerBin, "node"),
        `#!/usr/bin/env bash
if [[ "$*" == *"ensure-native-modules.mjs"* ]]; then sleep 1; exit 0; fi
exec ${JSON.stringify(process.execPath)} "$@"
`,
      );
      writeExecutable(join(callerBin, "lsof"), "#!/usr/bin/env bash\nexit 0\n");
      const env = {
        ...process.env,
        BB_DEV_REPO_ROOT: repoRoot,
        BB_DEV_LAUNCHER_NAME: launcherName,
        BB_DEV_SKIP_NODE_PIN: "1",
        HOME: tempRoot,
        PATH: `${callerBin}:${process.env.PATH ?? ""}`,
      };

      mkdirSync(lockDir, { recursive: true });
      writeFileSync(join(lockDir, "pid"), "2147483647\n");
      const [firstRecovered, secondRecovered] = await Promise.all([
        runLauncher(["ensure", "--desktop"], { cwd: repoRoot, env }),
        runLauncher(["ensure", "--desktop"], { cwd: repoRoot, env }),
      ]);
      expect(firstRecovered.status).toBe(0);
      expect(secondRecovered.status).toBe(0);
      expect(existsSync(lockDir)).toBe(false);
      expect(
        readFileSync(
          join(
            tempRoot,
            ".thinkdeepwide-dev",
            "launchers",
            launcherName,
            "desktop-starts",
          ),
          "utf8",
        )
          .trim()
          .split("\n"),
      ).toEqual(["start"]);

      rmSync(
        join(
          tempRoot,
          ".thinkdeepwide-dev",
          "launchers",
          launcherName,
          "desktop-starts",
        ),
      );
      const launcherLogRoot = join(
        tempRoot,
        ".thinkdeepwide-dev",
        "launchers",
        launcherName,
      );
      writeFileSync(join(launcherLogRoot, "fail-start"), "yes\n");
      const failed = await runLauncher(["ensure", "--desktop"], {
        cwd: repoRoot,
        env,
      });
      expect(failed.status).not.toBe(0);
      expect(existsSync(lockDir)).toBe(false);
      rmSync(join(launcherLogRoot, "fail-start"));
      const succeeded = await runLauncher(["ensure", "--desktop"], {
        cwd: repoRoot,
        env,
      });
      expect(succeeded.status).toBe(0);
      const starts = readFileSync(
        join(
          tempRoot,
          ".thinkdeepwide-dev",
          "launchers",
          launcherName,
          "desktop-starts",
        ),
        "utf8",
      )
        .trim()
        .split("\n");
      expect(starts).toEqual(["start"]);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 45_000);
});
