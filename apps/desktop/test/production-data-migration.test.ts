import { DatabaseSync } from "node:sqlite";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  inspectProductionDataMigration,
  migrateProductionData,
} from "../src/production-data-migration.js";

const temporaryDirectories: string[] = [];

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "ThinkDeepWide-migration-"));
  temporaryDirectories.push(directory);
  return directory;
}

async function writeCodexStateDatabase(
  sourceDir: string,
  rolloutPath: string,
): Promise<void> {
  const databaseDirectory = join(sourceDir, "runtime", "codex", "sqlite");
  await mkdir(databaseDirectory, { recursive: true });
  const database = new DatabaseSync(join(databaseDirectory, "state_1.sqlite"));
  try {
    database.exec(
      "CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL);",
    );
    database
      .prepare("INSERT INTO threads (id, rollout_path) VALUES (?, ?)")
      .run("thread-1", rolloutPath);
  } finally {
    database.close();
  }
}

async function writeHostDaemonDatabase(
  sourceDir: string,
  sourceDataDir: string,
  externalDataDir: string,
): Promise<void> {
  const database = new DatabaseSync(join(sourceDir, "bb.db"));
  try {
    database.exec(`
      CREATE TABLE host_daemon_sessions (
        id TEXT PRIMARY KEY,
        data_dir TEXT NOT NULL
      );
      CREATE TABLE project_sources (path TEXT NOT NULL);
      CREATE TABLE environments (path TEXT NOT NULL);
    `);
    const hostSession = database.prepare(
      "INSERT INTO host_daemon_sessions (id, data_dir) VALUES (?, ?)",
    );
    hostSession.run("host-source", sourceDataDir);
    hostSession.run("host-external", externalDataDir);
    hostSession.run("host-child", join(sourceDataDir, "nested"));
    database
      .prepare("INSERT INTO project_sources (path) VALUES (?)")
      .run(join(sourceDataDir, "project"));
    database
      .prepare("INSERT INTO environments (path) VALUES (?)")
      .run(join(sourceDataDir, "environment"));
  } finally {
    database.close();
  }
}

async function writeDatabasePathReferenceFixture(
  sourceDir: string,
): Promise<{ commonGitDir: string; workspacePath: string }> {
  const workspacePath = join(sourceDir, "workspaces", "project");
  const commonGitDir = join(
    dirname(sourceDir),
    "external-repo",
    ".git",
    "worktrees",
    "project",
  );
  await mkdir(workspacePath, { recursive: true });
  await mkdir(commonGitDir, { recursive: true });
  await writeFile(
    join(workspacePath, ".git"),
    `gitdir: ${commonGitDir}\n`,
    "utf8",
  );
  await writeFile(
    join(commonGitDir, "gitdir"),
    `${join(workspacePath, ".git")}\n`,
    "utf8",
  );
  const database = new DatabaseSync(join(sourceDir, "bb.db"));
  try {
    database.exec(`
      CREATE TABLE plugins (
        id TEXT PRIMARY KEY,
        source_path TEXT,
        root_dir TEXT
      );
      CREATE TABLE plugin_artifacts (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        git_checkout_root TEXT
      );
      CREATE TABLE plugin_state_snapshots (
        id TEXT PRIMARY KEY,
        snapshot_path TEXT NOT NULL,
        database_path TEXT,
        state_path TEXT NOT NULL,
        secrets_path TEXT,
        registration_path TEXT
      );
      CREATE TABLE project_sources (
        id TEXT PRIMARY KEY,
        path TEXT
      );
      CREATE TABLE environments (
        id TEXT PRIMARY KEY,
        path TEXT
      );
      CREATE TABLE terminal_sessions (
        id TEXT PRIMARY KEY,
        initial_cwd TEXT NOT NULL
      );
    `);
    database
      .prepare(
        "INSERT INTO plugins (id, source_path, root_dir) VALUES (?, ?, ?)",
      )
      .run(
        "plugin-internal",
        join(sourceDir, "plugins", "source"),
        join(sourceDir, "plugins", "installed"),
      );
    database
      .prepare(
        "INSERT INTO plugins (id, source_path, root_dir) VALUES (?, ?, ?)",
      )
      .run(
        "plugin-external",
        join(sourceDir, "plugins", "external"),
        "/tmp/external-plugin",
      );
    database
      .prepare(
        "INSERT INTO plugin_artifacts (id, path, git_checkout_root) VALUES (?, ?, ?)",
      )
      .run(
        "artifact-internal",
        join(sourceDir, "plugins", "artifacts", "one"),
        "/tmp/external-checkout",
      );
    database
      .prepare(
        `INSERT INTO plugin_state_snapshots
          (id, snapshot_path, database_path, state_path, secrets_path, registration_path)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "snapshot-internal",
        join(sourceDir, "plugins", "snapshots", "one"),
        join(sourceDir, "plugins", "snapshots", "one", "data.db"),
        join(sourceDir, "plugins", "snapshots", "one", "host-state.json"),
        join(sourceDir, "plugins", "snapshots", "one", "secrets"),
        join(sourceDir, "plugins", "snapshots", "one", "registration.json"),
      );
    database
      .prepare("INSERT INTO project_sources (id, path) VALUES (?, ?)")
      .run("project-internal", workspacePath);
    database
      .prepare("INSERT INTO project_sources (id, path) VALUES (?, ?)")
      .run("project-external", "/tmp/external-project");
    database
      .prepare("INSERT INTO environments (id, path) VALUES (?, ?)")
      .run("environment-internal", workspacePath);
    database
      .prepare("INSERT INTO environments (id, path) VALUES (?, ?)")
      .run("environment-external", "/tmp/external-environment");
    database
      .prepare("INSERT INTO terminal_sessions (id, initial_cwd) VALUES (?, ?)")
      .run("terminal-internal", workspacePath);
    database
      .prepare("INSERT INTO terminal_sessions (id, initial_cwd) VALUES (?, ?)")
      .run("terminal-external", "/tmp/external-terminal");
  } finally {
    database.close();
  }
  return { commonGitDir, workspacePath };
}

async function readHostDaemonDataDirs(databasePath: string): Promise<string[]> {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return (
      database
        .prepare(
          "SELECT data_dir AS dataDir FROM host_daemon_sessions ORDER BY id",
        )
        .all() as Array<{ dataDir?: unknown }>
    ).map((row) => {
      if (typeof row.dataDir !== "string") {
        throw new Error("Missing host daemon data directory in fixture");
      }
      return row.dataDir;
    });
  } finally {
    database.close();
  }
}

async function readSinglePath(
  databasePath: string,
  tableName: "project_sources" | "environments",
): Promise<string> {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = database.prepare(`SELECT path FROM ${tableName}`).get() as
      | { path?: unknown }
      | undefined;
    if (typeof row?.path !== "string") {
      throw new Error(`Missing ${tableName} path in fixture`);
    }
    return row.path;
  } finally {
    database.close();
  }
}

async function readCodexRolloutPath(databasePath: string): Promise<string> {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = database
      .prepare("SELECT rollout_path AS rolloutPath FROM threads WHERE id = ?")
      .get("thread-1") as { rolloutPath?: unknown } | undefined;
    if (typeof row?.rolloutPath !== "string") {
      throw new Error("Missing rollout path in fixture");
    }
    return row.rolloutPath;
  } finally {
    database.close();
  }
}

async function writeReadyFixture(sourceDir: string): Promise<{
  rolloutPath: string;
}> {
  const rolloutPath = join(
    sourceDir,
    "runtime",
    "codex",
    "session-state",
    "sessions",
    "thread-1.jsonl",
  );
  await mkdir(
    join(sourceDir, "runtime", "codex", "session-state", "sessions"),
    {
      recursive: true,
    },
  );
  await writeFile(rolloutPath, "rollout\n", "utf8");
  await writeCodexStateDatabase(sourceDir, rolloutPath);
  await writeFile(
    join(sourceDir, "config.json"),
    JSON.stringify(
      {
        config: {
          BB_CODEX_SESSION_STATE_HOME: join(
            sourceDir,
            "runtime",
            "codex",
            "session-state",
          ),
          BB_CODEX_SQLITE_HOME: join(sourceDir, "runtime", "codex", "sqlite"),
          BB_GROK_SESSION_STATE_HOME: join(
            sourceDir,
            "runtime",
            "grok",
            "session-state",
          ),
        },
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  await writeFile(
    join(sourceDir, "env.json"),
    JSON.stringify(
      {
        env: {
          BB_CODEX_SQLITE_HOME: join(sourceDir, "runtime", "codex", "sqlite"),
        },
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  await writeFile(join(sourceDir, "bb.db"), "main database\n", "utf8");
  await mkdir(join(sourceDir, "thread-storage", "thread-1"), {
    recursive: true,
  });
  await writeFile(
    join(sourceDir, "thread-storage", "thread-1", "notes.md"),
    "persistent note\n",
    "utf8",
  );
  await writeFile(join(sourceDir, "daemon.lock"), "", "utf8");
  await writeFile(
    join(sourceDir, "bb-app-runtime.json"),
    '{"pid":1234}\n',
    "utf8",
  );
  await mkdir(join(sourceDir, "logs"), { recursive: true });
  await writeFile(join(sourceDir, "logs", "server.log"), "log\n", "utf8");
  await mkdir(join(sourceDir, "runtime", "global-skills", "catalog-hash"), {
    recursive: true,
  });
  await writeFile(
    join(sourceDir, "runtime", "global-skills", "catalog-hash", "SKILL.md"),
    "staging\n",
    "utf8",
  );
  await mkdir(
    join(sourceDir, "runtime", "codex", "session-state", "thread-writer-locks"),
    { recursive: true },
  );
  await writeFile(
    join(
      sourceDir,
      "runtime",
      "codex",
      "session-state",
      "thread-writer-locks",
      "thread-1.lock",
    ),
    "lock\n",
    "utf8",
  );
  const userOwnedFiles = [
    ["worktrees", "project-1", "Cargo.lock"],
    ["personal-workspaces", "workspace-1", "draft.tmp"],
    ["thread-storage", "thread-1", "note.lock"],
    ["attachments", "upload-1", "attachment.tmp"],
    ["plugins", "plugin-1", "plugin.lock"],
  ] as const;
  for (const pathSegments of userOwnedFiles) {
    const filePath = join(sourceDir, ...pathSegments);
    await mkdir(join(sourceDir, ...pathSegments.slice(0, -1)), {
      recursive: true,
    });
    await writeFile(filePath, `${pathSegments.at(-1)}\n`, "utf8");
  }
  return { rolloutPath };
}

async function expectMigrationError(
  work: () => Promise<unknown>,
  code: string,
): Promise<void> {
  await expect(work()).rejects.toMatchObject({
    code,
    name: "ProductionDataMigrationError",
  });
}

afterEach(async () => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory !== undefined) {
      await rm(directory, { force: true, recursive: true });
    }
  }
});

describe("production data migration", () => {
  it("inspects and atomically copies persistent data while rewriting owned paths", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    const targetDir = join(parent, "new-data");
    await mkdir(sourceDir, { recursive: true });
    const fixture = await writeReadyFixture(sourceDir);
    const toolchainPath = join("plugins", "toolchain-0.28.1-4.3.0");
    await mkdir(join(sourceDir, toolchainPath, "node_modules", ".bin"), {
      recursive: true,
    });
    await symlink(
      "../esbuild/bin/esbuild",
      join(sourceDir, toolchainPath, "node_modules", ".bin", "esbuild"),
    );

    await expect(
      inspectProductionDataMigration({ sourceDir, targetDir }),
    ).resolves.toMatchObject({
      kind: "ready",
      rewrittenConfigPathCount: 4,
      rewrittenRolloutPathCount: 1,
    });

    await expect(
      migrateProductionData({ sourceDir, targetDir }),
    ).resolves.toMatchObject({
      kind: "migrated",
      rewrittenConfigPathCount: 4,
      rewrittenRolloutPathCount: 1,
    });
    await expect(readFile(join(targetDir, "bb.db"), "utf8")).resolves.toBe(
      "main database\n",
    );
    await expect(lstat(join(targetDir, toolchainPath))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(
      (
        await lstat(
          join(sourceDir, toolchainPath, "node_modules", ".bin", "esbuild"),
        )
      ).isSymbolicLink(),
    ).toBe(true);
    await expect(
      readFile(
        join(targetDir, "thread-storage", "thread-1", "notes.md"),
        "utf8",
      ),
    ).resolves.toBe("persistent note\n");
    await expect(
      readFile(
        join(
          targetDir,
          "runtime",
          "codex",
          "session-state",
          "sessions",
          "thread-1.jsonl",
        ),
        "utf8",
      ),
    ).resolves.toBe("rollout\n");
    await expect(
      readFile(join(targetDir, "worktrees", "project-1", "Cargo.lock"), "utf8"),
    ).resolves.toBe("Cargo.lock\n");
    await expect(
      readFile(
        join(targetDir, "personal-workspaces", "workspace-1", "draft.tmp"),
        "utf8",
      ),
    ).resolves.toBe("draft.tmp\n");
    await expect(
      readFile(
        join(targetDir, "thread-storage", "thread-1", "note.lock"),
        "utf8",
      ),
    ).resolves.toBe("note.lock\n");
    await expect(
      readFile(
        join(targetDir, "attachments", "upload-1", "attachment.tmp"),
        "utf8",
      ),
    ).resolves.toBe("attachment.tmp\n");
    await expect(
      readFile(join(targetDir, "plugins", "plugin-1", "plugin.lock"), "utf8"),
    ).resolves.toBe("plugin.lock\n");
    await expect(lstat(join(targetDir, "daemon.lock"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      lstat(join(targetDir, "bb-app-runtime.json")),
    ).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(lstat(join(targetDir, "logs"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      lstat(join(targetDir, "runtime", "global-skills")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      lstat(
        join(
          targetDir,
          "runtime",
          "codex",
          "session-state",
          "thread-writer-locks",
        ),
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });

    const targetConfig = JSON.parse(
      await readFile(join(targetDir, "config.json"), "utf8"),
    ) as { config: Record<string, string> };
    expect(targetConfig.config.BB_CODEX_SESSION_STATE_HOME).toBe(
      join(targetDir, "runtime", "codex", "session-state"),
    );
    expect(targetConfig.config.BB_CODEX_SQLITE_HOME).toBe(
      join(targetDir, "runtime", "codex", "sqlite"),
    );
    expect(targetConfig.config.BB_GROK_SESSION_STATE_HOME).toBe(
      join(targetDir, "runtime", "grok", "session-state"),
    );
    expect(
      await readCodexRolloutPath(
        join(targetDir, "runtime", "codex", "sqlite", "state_1.sqlite"),
      ),
    ).toBe(
      join(
        targetDir,
        "runtime",
        "codex",
        "session-state",
        "sessions",
        "thread-1.jsonl",
      ),
    );

    await expect(readFile(fixture.rolloutPath, "utf8")).resolves.toBe(
      "rollout\n",
    );
    expect(
      await readCodexRolloutPath(
        join(sourceDir, "runtime", "codex", "sqlite", "state_1.sqlite"),
      ),
    ).toBe(fixture.rolloutPath);
  });

  it("rewrites only the exact host data directory in the main database", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    const targetDir = join(parent, "new-data");
    await mkdir(sourceDir, { recursive: true });
    await writeHostDaemonDatabase(
      sourceDir,
      sourceDir,
      join(sourceDir, "external-host-data"),
    );

    await expect(
      inspectProductionDataMigration({ sourceDir, targetDir }),
    ).resolves.toMatchObject({
      kind: "ready",
      rewrittenDatabasePathCount: 0,
      rewrittenHostDataDirPathCount: 1,
    });
    await expect(
      migrateProductionData({ sourceDir, targetDir }),
    ).resolves.toMatchObject({
      kind: "migrated",
      rewrittenDatabasePathCount: 0,
      rewrittenHostDataDirPathCount: 1,
    });

    await expect(
      readHostDaemonDataDirs(join(targetDir, "bb.db")),
    ).resolves.toEqual([
      join(sourceDir, "nested"),
      join(sourceDir, "external-host-data"),
      targetDir,
    ]);
    await expect(
      readSinglePath(join(targetDir, "bb.db"), "project_sources"),
    ).resolves.toBe(join(sourceDir, "project"));
    await expect(
      readSinglePath(join(targetDir, "bb.db"), "environments"),
    ).resolves.toBe(join(sourceDir, "environment"));
  });

  it("rewrites persistent database path fields while preserving external paths", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    const targetDir = join(parent, "new-data");
    await mkdir(sourceDir, { recursive: true });
    const fixture = await writeDatabasePathReferenceFixture(sourceDir);

    await expect(
      inspectProductionDataMigration({ sourceDir, targetDir }),
    ).resolves.toMatchObject({
      kind: "ready",
      rewrittenDatabasePathCount: 9,
    });
    await expect(
      migrateProductionData({ sourceDir, targetDir }),
    ).resolves.toMatchObject({
      kind: "migrated",
      rewrittenDatabasePathCount: 9,
    });

    const database = new DatabaseSync(join(targetDir, "bb.db"), {
      readOnly: true,
    });
    try {
      expect(
        database
          .prepare(
            "SELECT source_path AS sourcePath, root_dir AS rootDir FROM plugins WHERE id = ?",
          )
          .get("plugin-internal"),
      ).toEqual({
        sourcePath: join(targetDir, "plugins", "source"),
        rootDir: join(targetDir, "plugins", "installed"),
      });
      expect(
        database
          .prepare(
            "SELECT source_path AS sourcePath, root_dir AS rootDir FROM plugins WHERE id = ?",
          )
          .get("plugin-external"),
      ).toEqual({
        sourcePath: join(targetDir, "plugins", "external"),
        rootDir: "/tmp/external-plugin",
      });
      expect(
        database
          .prepare(
            "SELECT path, git_checkout_root AS gitCheckoutRoot FROM plugin_artifacts WHERE id = ?",
          )
          .get("artifact-internal"),
      ).toEqual({
        path: join(targetDir, "plugins", "artifacts", "one"),
        gitCheckoutRoot: "/tmp/external-checkout",
      });
      expect(
        database
          .prepare(
            `SELECT snapshot_path AS snapshotPath, database_path AS databasePath,
                    state_path AS statePath, secrets_path AS secretsPath,
                    registration_path AS registrationPath
               FROM plugin_state_snapshots WHERE id = ?`,
          )
          .get("snapshot-internal"),
      ).toEqual({
        snapshotPath: join(targetDir, "plugins", "snapshots", "one"),
        databasePath: join(targetDir, "plugins", "snapshots", "one", "data.db"),
        statePath: join(
          targetDir,
          "plugins",
          "snapshots",
          "one",
          "host-state.json",
        ),
        secretsPath: join(targetDir, "plugins", "snapshots", "one", "secrets"),
        registrationPath: join(
          targetDir,
          "plugins",
          "snapshots",
          "one",
          "registration.json",
        ),
      });
      expect(
        database
          .prepare("SELECT path FROM project_sources WHERE id = ?")
          .get("project-internal"),
      ).toEqual({ path: fixture.workspacePath });
      expect(
        database
          .prepare("SELECT path FROM project_sources WHERE id = ?")
          .get("project-external"),
      ).toEqual({ path: "/tmp/external-project" });
      expect(
        database
          .prepare("SELECT path FROM environments WHERE id = ?")
          .get("environment-internal"),
      ).toEqual({ path: fixture.workspacePath });
      expect(
        database
          .prepare(
            "SELECT initial_cwd AS initialCwd FROM terminal_sessions WHERE id = ?",
          )
          .get("terminal-internal"),
      ).toEqual({ initialCwd: fixture.workspacePath });
      expect(
        database
          .prepare(
            "SELECT initial_cwd AS initialCwd FROM terminal_sessions WHERE id = ?",
          )
          .get("terminal-external"),
      ).toEqual({ initialCwd: "/tmp/external-terminal" });
    } finally {
      database.close();
    }
    await expect(
      readFile(join(targetDir, "workspaces", "project", ".git"), "utf8"),
    ).resolves.toBe(`gitdir: ${fixture.commonGitDir}\n`);
    await expect(
      readFile(join(fixture.commonGitDir, "gitdir"), "utf8"),
    ).resolves.toBe(`${join(fixture.workspacePath, ".git")}\n`);
  });

  it("returns a no-op for a completed migration and refuses a non-empty target", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    const targetDir = join(parent, "new-data");
    await mkdir(sourceDir, { recursive: true });
    await writeReadyFixture(sourceDir);

    await migrateProductionData({ sourceDir, targetDir });
    await expect(
      migrateProductionData({ sourceDir, targetDir }),
    ).resolves.toEqual({ kind: "already-migrated", sourceDir, targetDir });

    const conflictSource = join(parent, "conflict-source");
    const conflictTarget = join(parent, "conflict-target");
    await mkdir(conflictSource, { recursive: true });
    await writeFile(join(conflictSource, "bb.db"), "source\n", "utf8");
    await mkdir(conflictTarget, { recursive: true });
    await writeFile(join(conflictTarget, "existing.txt"), "keep\n", "utf8");
    await expectMigrationError(
      () =>
        migrateProductionData({
          sourceDir: conflictSource,
          targetDir: conflictTarget,
        }),
      "target-conflict",
    );
    await expect(
      readFile(join(conflictTarget, "existing.txt"), "utf8"),
    ).resolves.toBe("keep\n");
  });

  it("includes committed SQLite WAL data without modifying the retained source", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    const targetDir = join(parent, "new-data");
    await mkdir(sourceDir, { recursive: true });
    const sourcePath = join(sourceDir, "bb.db");
    const writer = new DatabaseSync(sourcePath);
    try {
      writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
      writer.exec("CREATE TABLE migration_fixture (content TEXT)");
      writer
        .prepare("INSERT INTO migration_fixture VALUES (?)")
        .run("saved in WAL");
      const before = await readFile(sourcePath);
      const walBefore = await readFile(`${sourcePath}-wal`);
      expect(walBefore.length).toBeGreaterThan(0);
      await expect(
        migrateProductionData({ sourceDir, targetDir }),
      ).resolves.toMatchObject({
        kind: "migrated",
      });
      const imported = new DatabaseSync(join(targetDir, "bb.db"), {
        readOnly: true,
      });
      try {
        expect(
          imported.prepare("SELECT content FROM migration_fixture").all(),
        ).toEqual([{ content: "saved in WAL" }]);
      } finally {
        imported.close();
      }
      expect(await readFile(sourcePath)).toEqual(before);
      expect(await readFile(`${sourcePath}-wal`)).toEqual(walBefore);
    } finally {
      writer.close();
    }
  });

  it("skips an unrelated Codex index only when ThinkDeepWide has no sessions", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "source");
    const targetDir = join(parent, "target");
    const officialRollout = join(parent, "official-rollout.jsonl");
    await writeFile(officialRollout, "official history\n");
    await writeCodexStateDatabase(sourceDir, officialRollout);
    const mainDatabase = new DatabaseSync(join(sourceDir, "bb.db"));
    mainDatabase.exec("CREATE TABLE threads (id TEXT PRIMARY KEY);");
    mainDatabase.close();
    await writeFile(join(sourceDir, "preferences.json"), '{"theme":"dark"}');

    const result = await migrateProductionData({ sourceDir, targetDir });
    expect(result.kind).toBe("migrated");
    if (result.kind !== "migrated") throw new Error("Expected migration");
    expect(result.skippedEntries).toContain(join("runtime", "codex", "sqlite"));
    await expect(
      lstat(join(targetDir, "runtime", "codex", "sqlite")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(targetDir, "preferences.json"), "utf8")).toBe(
      '{"theme":"dark"}',
    );
    expect(
      await readCodexRolloutPath(
        join(sourceDir, "runtime", "codex", "sqlite", "state_1.sqlite"),
      ),
    ).toBe(officialRollout);
    expect(await readFile(officialRollout, "utf8")).toBe("official history\n");
    expect(
      (await inspectProductionDataMigration({ sourceDir, targetDir })).kind,
    ).toBe("already-migrated");
  });

  it.each(["thread record", "session files", "internal index row"])(
    "keeps refusing an external Codex index when there is a %s",
    async (ownedState) => {
      const parent = await createTemporaryDirectory();
      const sourceDir = join(parent, "source");
      await writeCodexStateDatabase(
        sourceDir,
        join(parent, "official-rollout.jsonl"),
      );
      const database = new DatabaseSync(join(sourceDir, "bb.db"));
      database.exec("CREATE TABLE threads (id TEXT PRIMARY KEY);");
      if (ownedState === "thread record")
        database.exec("INSERT INTO threads VALUES ('owned');");
      database.close();
      if (ownedState === "session files")
        await mkdir(join(sourceDir, "runtime", "codex", "session-state"));
      if (ownedState === "internal index row") {
        const index = new DatabaseSync(
          join(sourceDir, "runtime", "codex", "sqlite", "state_1.sqlite"),
        );
        index
          .prepare("INSERT INTO threads VALUES (?, ?)")
          .run("owned", join(sourceDir, "owned-rollout.jsonl"));
        index.close();
      }
      await expectMigrationError(
        () =>
          migrateProductionData({
            sourceDir,
            targetDir: join(parent, "target"),
          }),
        "source-path-reference",
      );
    },
  );

  it("refuses active, external-index, invalid sidecar, and symlink sources with actionable errors", async () => {
    const parent = await createTemporaryDirectory();

    const activeSource = join(parent, "active-source");
    await mkdir(join(activeSource, "daemon.lock.lock"), { recursive: true });
    await expectMigrationError(
      () =>
        inspectProductionDataMigration({
          sourceDir: activeSource,
          targetDir: join(parent, "active-target"),
        }),
      "source-active",
    );

    const externalSource = join(parent, "external-source");
    await mkdir(externalSource, { recursive: true });
    await writeCodexStateDatabase(
      externalSource,
      join(parent, "outside", "rollout.jsonl"),
    );
    await expectMigrationError(
      () =>
        inspectProductionDataMigration({
          sourceDir: externalSource,
          targetDir: join(parent, "external-target"),
        }),
      "source-path-reference",
    );

    const sidecarSource = join(parent, "sidecar-source");
    await mkdir(sidecarSource, { recursive: true });
    await writeFile(join(sidecarSource, "bb.db"), "db\n", "utf8");
    await writeFile(join(sidecarSource, "bb.db-wal"), "wal\n", "utf8");
    await expectMigrationError(
      () =>
        inspectProductionDataMigration({
          sourceDir: sidecarSource,
          targetDir: join(parent, "sidecar-target"),
        }),
      "source-database-sidecar",
    );

    const symlinkSource = join(parent, "symlink-source");
    await mkdir(symlinkSource, { recursive: true });
    await symlink(
      join(parent, "outside-file"),
      join(symlinkSource, "external"),
    );
    await expectMigrationError(
      () =>
        inspectProductionDataMigration({
          sourceDir: symlinkSource,
          targetDir: join(parent, "symlink-target"),
        }),
      "symlink",
    );
  });

  it("cleans staging after a failed copy and permits a retry", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    const targetDir = join(parent, "new-data");
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, "before-symlink"), "before\n", "utf8");
    await symlink(join(parent, "outside-file"), join(sourceDir, "bad-link"));

    await expectMigrationError(
      () => migrateProductionData({ sourceDir, targetDir }),
      "symlink",
    );
    await expect(lstat(targetDir)).rejects.toMatchObject({ code: "ENOENT" });
    const parentEntries = await readdir(parent);
    expect(
      parentEntries.some(
        (entry) => entry.includes("migration.json") && entry.endsWith(".tmp"),
      ),
    ).toBe(false);

    await rm(join(sourceDir, "bad-link"));
    await expect(
      migrateProductionData({ sourceDir, targetDir }),
    ).resolves.toMatchObject({
      kind: "migrated",
    });
    await expect(
      readFile(join(targetDir, "before-symlink"), "utf8"),
    ).resolves.toBe("before\n");
  });

  it("does not follow symlinked migration parents", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    const realTargetParent = join(parent, "real-target-parent");
    const targetParentLink = join(parent, "target-parent-link");
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, "bb.db"), "db\n", "utf8");
    await mkdir(realTargetParent, { recursive: true });
    await symlink(realTargetParent, targetParentLink);
    await expectMigrationError(
      () =>
        migrateProductionData({
          sourceDir,
          targetDir: join(targetParentLink, "new-data"),
        }),
      "symlink",
    );
    await expect(
      lstat(join(realTargetParent, "new-data")),
    ).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("rejects invalid managed path JSON instead of copying an old override", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, "config.json"), "[]\n", "utf8");
    await expectMigrationError(
      () =>
        inspectProductionDataMigration({
          sourceDir,
          targetDir: join(parent, "new-data"),
        }),
      "source-path-reference",
    );
  });

  it("does not turn source permissions into a writable shared target", async () => {
    const parent = await createTemporaryDirectory();
    const sourceDir = join(parent, "old-data");
    const targetDir = join(parent, "new-data");
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, "secret"), "secret\n", { mode: 0o600 });
    await chmod(join(sourceDir, "secret"), 0o600);
    await migrateProductionData({ sourceDir, targetDir });
    const targetMode = (await lstat(join(targetDir, "secret"))).mode & 0o777;
    expect(targetMode).toBe(0o600);
  });
});
