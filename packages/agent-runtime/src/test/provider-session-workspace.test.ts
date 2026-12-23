import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertApprovedProviderSessionWorkspace,
  assertProviderSessionCleanupSucceeded,
  cleanupProviderSessionArtifactsWithDelete,
  createProviderSessionWorkspace,
  listCodexSessionsForWorkspace,
  resolveClaudeProjectSessionDirectory,
  type CodexSessionRecordForWorkspace,
  LIVE_WORKSPACE_MAC_ROOT_ENV,
  PROVIDER_TEST_WORKSPACE_ROOT_ENV,
} from "./provider-session-workspace.js";

const temporaryPaths: string[] = [];

const rootThreadId = "00000000-0000-0000-0000-000000000101";
const childThreadId = "00000000-0000-0000-0000-000000000102";
const otherThreadId = "00000000-0000-0000-0000-000000000103";

function temporaryDirectory(prefix: string): string {
  const path = mkdtempSync(join(tmpdir(), prefix));
  temporaryPaths.push(path);
  return realpathSync(path);
}

function runSql(databasePath: string, sql: string): void {
  const result = spawnSync("sqlite3", [databasePath, sql], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`sqlite3 test setup failed: ${result.stderr}`);
  }
}

function createStateDatabase(codexHome: string): string {
  mkdirSync(codexHome, { recursive: true });
  const databasePath = join(codexHome, "state_5.sqlite");
  runSql(
    databasePath,
    "CREATE TABLE threads (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, archived INTEGER NOT NULL, rollout_path TEXT NOT NULL DEFAULT '', history_mode TEXT NOT NULL DEFAULT 'legacy', created_at_ms INTEGER NOT NULL DEFAULT 0);",
  );
  return databasePath;
}

function insertSession(args: {
  archived: boolean;
  createdAtMs: number;
  databasePath: string;
  id: string;
  rolloutPath: string;
  workspace: string;
}): void {
  runSql(
    args.databasePath,
    `INSERT INTO threads(id,cwd,archived,rollout_path,history_mode,created_at_ms)
     VALUES ('${args.id}','${args.workspace}',${args.archived ? 1 : 0},'${args.rolloutPath}','paginated',${args.createdAtMs});`,
  );
}

function createCodexArtifacts(args: {
  archived: boolean;
  codexHome: string;
  id: string;
}): { artifactPaths: string[]; rolloutPath: string } {
  const relativeRolloutPath = join(
    "2026",
    "08",
    "11",
    `rollout-2026-08-11T00-00-00-${args.id}.jsonl`,
  );
  const activePath = join(args.codexHome, "sessions", relativeRolloutPath);
  const archivedPath = join(
    args.codexHome,
    "archived_sessions",
    relativeRolloutPath,
  );
  const writerLockPath = join(
    args.codexHome,
    "thread-writer-locks",
    `${args.id}.lock`,
  );
  const shellSnapshotPath = join(
    args.codexHome,
    "shell_snapshots",
    `${args.id}.123456.sh`,
  );
  for (const path of [
    activePath,
    archivedPath,
    writerLockPath,
    shellSnapshotPath,
  ]) {
    mkdirSync(resolve(path, ".."), { recursive: true });
  }
  writeFileSync(activePath, "active", "utf8");
  writeFileSync(`${archivedPath}.zst`, "archived compressed", "utf8");
  writeFileSync(writerLockPath, "lock", "utf8");
  writeFileSync(shellSnapshotPath, "snapshot", "utf8");
  return {
    artifactPaths: [
      activePath,
      `${archivedPath}.zst`,
      writerLockPath,
      shellSnapshotPath,
    ],
    rolloutPath: args.archived ? archivedPath : activePath,
  };
}

afterEach(() => {
  for (const path of temporaryPaths.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
});

describe("provider Session test Workspace policy", () => {
  it("lists active and archived Codex Sessions only for the exact Workspace", () => {
    const base = temporaryDirectory("bb-provider-workspace-list-");
    const codexHome = join(base, "codex-home");
    const workspace = join(base, "scenario");
    const databasePath = createStateDatabase(codexHome);
    insertSession({
      archived: false,
      createdAtMs: 1,
      databasePath,
      id: rootThreadId,
      rolloutPath: "/rollouts/root.jsonl",
      workspace,
    });
    insertSession({
      archived: true,
      createdAtMs: 2,
      databasePath,
      id: childThreadId,
      rolloutPath: "/rollouts/child.jsonl",
      workspace,
    });
    insertSession({
      archived: false,
      createdAtMs: 3,
      databasePath,
      id: otherThreadId,
      rolloutPath: "/rollouts/other.jsonl",
      workspace: `${workspace}-other`,
    });

    expect(listCodexSessionsForWorkspace({ codexHome, workspace })).toEqual([
      {
        archived: true,
        createdAtMs: 2,
        historyMode: "paginated",
        id: childThreadId,
        rolloutPath: "/rollouts/child.jsonl",
      },
      {
        archived: false,
        createdAtMs: 1,
        historyMode: "paginated",
        id: rootThreadId,
        rolloutPath: "/rollouts/root.jsonl",
      },
    ]);
  });

  it("reads SQLite and rollout paths from independent BBE roots", () => {
    const base = temporaryDirectory("bb-provider-workspace-split-home-");
    const codexHome = join(base, "codex-home");
    const codexSessionStateHome = join(base, "session-state-home");
    const codexSqliteHome = join(base, "sqlite-home");
    const workspace = join(base, "scenario");
    mkdirSync(codexHome, { recursive: true });
    const databasePath = createStateDatabase(codexSqliteHome);
    insertSession({
      archived: false,
      createdAtMs: 1,
      databasePath,
      id: rootThreadId,
      rolloutPath: join(codexSessionStateHome, "sessions", "root.jsonl"),
      workspace,
    });

    expect(
      listCodexSessionsForWorkspace({
        codexHome,
        codexSqliteHome,
        workspace,
      }),
    ).toMatchObject([
      {
        id: rootThreadId,
        rolloutPath: join(codexSessionStateHome, "sessions", "root.jsonl"),
      },
    ]);
  });

  it("accepts only a unique real directory below the approved root", () => {
    const base = temporaryDirectory("bb-provider-workspace-policy-");
    const approvedRoot = join(base, "approved");
    const sourceCheckout = join(base, "source");
    mkdirSync(sourceCheckout);

    mkdirSync(approvedRoot);
    const first = {
      approvedRoot,
      path: mkdtempSync(join(approvedRoot, "scenario-")),
    };
    const second = {
      approvedRoot,
      path: mkdtempSync(join(approvedRoot, "scenario-")),
    };

    expect(first.path).not.toBe(second.path);
    expect(() =>
      assertApprovedProviderSessionWorkspace({
        approvedRoot,
        sourceCheckout,
        workspace: first.path,
      }),
    ).not.toThrow();
  });

  it("accepts an explicit absolute Mac live root without weakening workspace safety", () => {
    const base = temporaryDirectory("bb-provider-workspace-live-root-");
    const approvedRoot = join(base, "live-root");
    const sourceCheckout = join(base, "source");
    mkdirSync(sourceCheckout);
    const previousLiveRoot = process.env[LIVE_WORKSPACE_MAC_ROOT_ENV];
    const previousProviderRoot = process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV];
    try {
      process.env[LIVE_WORKSPACE_MAC_ROOT_ENV] = approvedRoot;
      delete process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV];
      const workspace = createProviderSessionWorkspace({
        prefix: "explicit-live",
        sourceCheckout,
      });

      expect(workspace.approvedRoot).toBe(approvedRoot);
      expect(relative(approvedRoot, workspace.path).split(sep)).toHaveLength(1);
      expect(() =>
        assertApprovedProviderSessionWorkspace({
          approvedRoot,
          sourceCheckout,
          workspace: workspace.path,
        }),
      ).not.toThrow();
      rmSync(workspace.path, { recursive: true, force: true });
    } finally {
      if (previousLiveRoot === undefined) {
        delete process.env[LIVE_WORKSPACE_MAC_ROOT_ENV];
      } else {
        process.env[LIVE_WORKSPACE_MAC_ROOT_ENV] = previousLiveRoot;
      }
      if (previousProviderRoot === undefined) {
        delete process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV];
      } else {
        process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV] = previousProviderRoot;
      }
    }
  });

  it("requires an absolute Mac live root and keeps the legacy root allowlist", () => {
    const base = temporaryDirectory("bb-provider-workspace-live-root-input-");
    const sourceCheckout = join(base, "source");
    mkdirSync(sourceCheckout);
    const previousLiveRoot = process.env[LIVE_WORKSPACE_MAC_ROOT_ENV];
    const previousProviderRoot = process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV];
    try {
      process.env[LIVE_WORKSPACE_MAC_ROOT_ENV] = "relative-live-root";
      delete process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV];
      expect(() =>
        createProviderSessionWorkspace({
          prefix: "relative-live",
          sourceCheckout,
        }),
      ).toThrow(`${LIVE_WORKSPACE_MAC_ROOT_ENV} must be an absolute path`);

      delete process.env[LIVE_WORKSPACE_MAC_ROOT_ENV];
      process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV] = join(
        base,
        "unapproved-legacy-root",
      );
      expect(() =>
        createProviderSessionWorkspace({
          prefix: "legacy-root",
          sourceCheckout,
        }),
      ).toThrow(
        `${PROVIDER_TEST_WORKSPACE_ROOT_ENV} must be one of the approved test roots`,
      );
    } finally {
      if (previousLiveRoot === undefined) {
        delete process.env[LIVE_WORKSPACE_MAC_ROOT_ENV];
      } else {
        process.env[LIVE_WORKSPACE_MAC_ROOT_ENV] = previousLiveRoot;
      }
      if (previousProviderRoot === undefined) {
        delete process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV];
      } else {
        process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV] = previousProviderRoot;
      }
    }
  });

  it("rejects the root, source checkout, outside paths, and symlink escapes", () => {
    const base = temporaryDirectory("bb-provider-workspace-reject-");
    const approvedRoot = join(base, "approved");
    const sourceCheckout = join(base, "source");
    const outside = join(base, "outside");
    mkdirSync(approvedRoot);
    mkdirSync(sourceCheckout);
    mkdirSync(outside);

    expect(() =>
      assertApprovedProviderSessionWorkspace({
        approvedRoot,
        sourceCheckout,
        workspace: approvedRoot,
      }),
    ).toThrow(/scenario below/u);
    expect(() =>
      assertApprovedProviderSessionWorkspace({
        approvedRoot,
        sourceCheckout,
        workspace: outside,
      }),
    ).toThrow(/scenario below/u);

    const sourceAsScenario = join(approvedRoot, "source-scenario");
    mkdirSync(sourceAsScenario);
    expect(() =>
      assertApprovedProviderSessionWorkspace({
        approvedRoot,
        sourceCheckout: sourceAsScenario,
        workspace: sourceAsScenario,
      }),
    ).toThrow(/source checkout/u);

    const escapedChild = join(approvedRoot, "escaped-child");
    symlinkSync(outside, escapedChild);
    expect(() =>
      assertApprovedProviderSessionWorkspace({
        approvedRoot,
        sourceCheckout,
        workspace: escapedChild,
      }),
    ).toThrow(/symlink/u);

    const linkedRoot = join(base, "linked-root");
    symlinkSync(approvedRoot, linkedRoot);
    const realChild = join(approvedRoot, "real-child");
    mkdirSync(realChild);
    expect(() =>
      assertApprovedProviderSessionWorkspace({
        approvedRoot: linkedRoot,
        sourceCheckout,
        workspace: join(linkedRoot, "real-child"),
      }),
    ).toThrow(/symlink/u);
  });

  it("permanently deletes exact Codex and Claude Sessions and all physical artifacts", async () => {
    const base = temporaryDirectory("bb-provider-workspace-cleanup-");
    const codexHome = join(base, "codex-home");
    const codexSessionStateHome = join(base, "codex-session-state-home");
    const codexSqliteHome = join(base, "codex-sqlite-home");
    const claudeConfigDir = join(base, "claude-home");
    const workspace = join(base, "scenario");
    const otherWorkspace = join(base, "scenario-other");
    mkdirSync(workspace);
    mkdirSync(otherWorkspace);
    const databasePath = createStateDatabase(codexSqliteHome);
    const artifactsByThreadId = new Map<string, string[]>();

    for (const session of [
      { archived: false, createdAtMs: 3, id: rootThreadId },
      { archived: true, createdAtMs: 2, id: childThreadId },
      { archived: false, createdAtMs: 4, id: otherThreadId },
    ]) {
      const artifacts = createCodexArtifacts({
        archived: session.archived,
        codexHome: codexSessionStateHome,
        id: session.id,
      });
      artifactsByThreadId.set(session.id, artifacts.artifactPaths);
      insertSession({
        ...session,
        databasePath,
        rolloutPath: artifacts.rolloutPath,
        workspace: session.id === otherThreadId ? otherWorkspace : workspace,
      });
    }

    const claudeProjectDirectory = resolveClaudeProjectSessionDirectory({
      claudeConfigDir,
      workspace,
    });
    const otherClaudeProjectDirectory = `${claudeProjectDirectory}-other`;
    mkdirSync(claudeProjectDirectory, { recursive: true });
    mkdirSync(otherClaudeProjectDirectory, { recursive: true });
    writeFileSync(
      join(claudeProjectDirectory, "session.jsonl"),
      "test",
      "utf8",
    );
    writeFileSync(
      join(otherClaudeProjectDirectory, "session.jsonl"),
      "ordinary user Session",
      "utf8",
    );

    const deletedThreadIds: string[] = [];
    const cleanup = await cleanupProviderSessionArtifactsWithDelete({
      claudeConfigDir,
      codexHome,
      codexSessionStateHome,
      codexSqliteHome,
      deleteCodexThread: async (record) => {
        const remainingScenarioIds = listCodexSessionsForWorkspace({
          codexHome,
          codexSqliteHome,
          workspace,
        }).map((session) => session.id);
        if (
          record.id === rootThreadId &&
          remainingScenarioIds.includes(childThreadId)
        ) {
          throw new Error("forked history still references root");
        }
        deletedThreadIds.push(record.id);
        runSql(databasePath, `DELETE FROM threads WHERE id = '${record.id}';`);
        for (const path of (artifactsByThreadId.get(record.id) ?? []).filter(
          (artifactPath) =>
            artifactPath.includes("/sessions/") ||
            artifactPath.includes("/archived_sessions/"),
        )) {
          rmSync(path, { force: true });
        }
      },
      removeWorkspace: true,
      workspace,
    });

    expect(deletedThreadIds).toEqual([childThreadId, rootThreadId]);
    expect(cleanup).toMatchObject({
      claudeProjectDirectoryRemoved: true,
      cleanupErrors: [],
      codexDeleteAttemptCount: 3,
      codexDeleteErrorCount: 0,
      matchingCodexSessionCount: 0,
      remainingCodexArtifactPaths: [],
      scenarioDirectoryRemoved: true,
    });
    expect(() => assertProviderSessionCleanupSucceeded(cleanup)).not.toThrow();
    expect(existsSync(otherWorkspace)).toBe(true);
    expect(existsSync(otherClaudeProjectDirectory)).toBe(true);
    expect(
      listCodexSessionsForWorkspace({
        codexHome,
        codexSqliteHome,
        workspace: otherWorkspace,
      }).map((record) => record.id),
    ).toEqual([otherThreadId]);
    for (const path of artifactsByThreadId.get(otherThreadId) ?? []) {
      expect(existsSync(path)).toBe(true);
    }
  });

  it("preserves failed Codex cleanup state for retry while removing exact Claude state", async () => {
    const base = temporaryDirectory("bb-provider-workspace-failure-");
    const codexHome = join(base, "codex-home");
    const claudeConfigDir = join(base, "claude-home");
    const workspace = join(base, "scenario");
    mkdirSync(workspace);
    const databasePath = createStateDatabase(codexHome);
    const artifacts = createCodexArtifacts({
      archived: false,
      codexHome,
      id: rootThreadId,
    });
    insertSession({
      archived: false,
      createdAtMs: 1,
      databasePath,
      id: rootThreadId,
      rolloutPath: artifacts.rolloutPath,
      workspace,
    });
    const claudeProjectDirectory = resolveClaudeProjectSessionDirectory({
      claudeConfigDir,
      workspace,
    });
    mkdirSync(claudeProjectDirectory, { recursive: true });

    const cleanup = await cleanupProviderSessionArtifactsWithDelete({
      claudeConfigDir,
      codexHome,
      deleteCodexThread: async (_record: CodexSessionRecordForWorkspace) => {
        throw new Error("induced thread/delete failure");
      },
      finishCodexDelete: async () => {
        throw new Error("induced cleanup runtime shutdown failure");
      },
      removeWorkspace: true,
      workspace,
    });

    expect(cleanup.scenarioDirectoryRemoved).toBe(false);
    expect(existsSync(workspace)).toBe(true);
    expect(existsSync(databasePath)).toBe(true);
    for (const path of artifacts.artifactPaths)
      expect(existsSync(path)).toBe(true);
    expect(cleanup.claudeProjectDirectoryRemoved).toBe(true);
    expect(cleanup.codexDeleteErrorCount).toBe(1);
    expect(cleanup.matchingCodexSessionCount).toBe(1);
    expect(cleanup.remainingCodexArtifactPaths).toEqual(
      expect.arrayContaining(artifacts.artifactPaths),
    );
    expect(cleanup.cleanupErrors.join("\n")).toContain(
      "induced thread/delete failure",
    );
    expect(cleanup.cleanupErrors.join("\n")).toContain(
      "induced cleanup runtime shutdown failure",
    );
    expect(() => assertProviderSessionCleanupSucceeded(cleanup)).toThrow(
      /Provider Session cleanup failed/u,
    );
  });

  it("uses Claude's exact sanitized real Workspace mapping", () => {
    const base = temporaryDirectory("bb-provider-workspace-claude-key-");
    const workspace = join(base, "space and_symbols", "scenario");
    mkdirSync(workspace, { recursive: true });
    const claudeConfigDir = join(base, "claude-home");

    expect(
      relative(
        join(claudeConfigDir, "projects"),
        resolveClaudeProjectSessionDirectory({
          claudeConfigDir,
          workspace,
        }),
      ),
    ).toBe(realpathSync(workspace).replaceAll(/[^a-zA-Z0-9]/gu, "-"));
  });
});
