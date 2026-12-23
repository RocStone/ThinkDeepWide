import { randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { backup, DatabaseSync } from "node:sqlite";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";

const DAEMON_LOCK_FILE_NAME = "daemon.lock";
const DAEMON_LOCK_DIRECTORY_NAME = "daemon.lock.lock";
const BB_DATABASE_FILE_NAME = "bb.db";
const MIGRATION_MARKER_FILE_NAME = ".thinkdeepwide-data-migration.json";
const MIGRATION_MARKER_KIND = "ThinkDeepWide-production-data-migration";
const MIGRATION_MARKER_VERSION = 1;

const STORAGE_PATH_KEYS = new Set([
  "BB_DATA_DIR",
  "BB_CODEX_SESSION_STATE_HOME",
  "BB_CODEX_SQLITE_HOME",
  "BB_GROK_SESSION_STATE_HOME",
  "CODEX_SESSION_STATE_HOME",
  "CODEX_SQLITE_HOME",
  "GROK_SESSION_STATE_HOME",
]);

const TRANSIENT_ROOT_DIRECTORIES = new Set([
  "logs",
  "plugin-host-artifacts",
  "provider-maintenance-workspace",
]);

const TRANSIENT_RUNTIME_DIRECTORIES = new Set([
  "cache",
  "global-skills",
  "install",
  "self-update",
  "skill-store",
]);

const NO_FOLLOW_FLAG = fsConstants.O_NOFOLLOW ?? 0;

type MigrationErrorCode =
  | "copy-failed"
  | "invalid-argument"
  | "invalid-source"
  | "source-active"
  | "source-database-sidecar"
  | "source-path-reference"
  | "source-schema"
  | "symlink"
  | "target-conflict"
  | "target-race";

export class ProductionDataMigrationError extends Error {
  readonly code: MigrationErrorCode;

  constructor(code: MigrationErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "ProductionDataMigrationError";
    this.code = code;
  }
}

export interface ProductionDataMigrationArgs {
  sourceDir: string;
  targetDir: string;
}

export type ProductionDataMigrationInspection =
  | {
      kind: "already-migrated";
      sourceDir: string;
      targetDir: string;
    }
  | {
      kind: "ready";
      rewrittenConfigPathCount: number;
      rewrittenDatabasePathCount: number;
      rewrittenHostDataDirPathCount: number;
      rewrittenRolloutPathCount: number;
      sourceDir: string;
      targetDir: string;
    }
  | {
      kind: "source-missing";
      sourceDir: string;
      targetDir: string;
    };

export type ProductionDataMigrationResult =
  | {
      kind: "already-migrated";
      sourceDir: string;
      targetDir: string;
    }
  | {
      kind: "migrated";
      copiedFiles: string[];
      rewrittenConfigPathCount: number;
      rewrittenDatabasePathCount: number;
      rewrittenHostDataDirPathCount: number;
      rewrittenRolloutPathCount: number;
      skippedEntries: string[];
      sourceDir: string;
      targetDir: string;
    }
  | {
      kind: "source-missing";
      sourceDir: string;
      targetDir: string;
    };

interface JsonPathRewrite {
  containerKey: "config" | "env";
  key: string;
  newValue: string;
  oldValue: string;
  relativeFile: "config.json" | "env.json";
}

interface RolloutPathRewrite {
  databaseRelativePath: string;
  id: string;
  newValue: string;
  oldValue: string;
}

interface HostDataDirPathRewrite {
  databaseRelativePath: string;
  id: string;
  newValue: string;
  oldValue: string;
}

interface DatabasePathRewrite {
  columnName: string;
  databaseRelativePath: string;
  newValue: string;
  oldValue: string;
  rowIdentifier: string | number;
  rowIdentifierColumn: "id" | "rowid";
  tableName: string;
}

interface MigrationPlan {
  databasePathRewrites: DatabasePathRewrite[];
  hostDataDirPathRewrites: HostDataDirPathRewrite[];
  jsonPathRewrites: JsonPathRewrite[];
  rolloutPathRewrites: RolloutPathRewrite[];
  skipUnownedCodexSqlite: boolean;
  sourceDir: string;
  targetDir: string;
}

interface SourceInspection {
  kind: "already-migrated" | "ready" | "source-missing";
  plan: MigrationPlan;
}

interface MigrationMarker {
  kind: typeof MIGRATION_MARKER_KIND;
  sourceDir: string;
  version: typeof MIGRATION_MARKER_VERSION;
}

function migrationErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function invalidArgument(message: string): never {
  throw new ProductionDataMigrationError("invalid-argument", message);
}

function blocked(
  code: Exclude<MigrationErrorCode, "copy-failed" | "invalid-argument">,
  message: string,
  cause?: unknown,
): never {
  throw new ProductionDataMigrationError(code, message, cause);
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

function isWithinPath(parent: string, candidate: string): boolean {
  const childPath = relative(parent, candidate);
  return (
    childPath === "" ||
    (childPath !== ".." &&
      !childPath.startsWith(`..${sep}`) &&
      !isAbsolute(childPath))
  );
}

function relativeSegments(relativePath: string): string[] {
  return relativePath.split(sep).filter((segment) => segment.length > 0);
}

function isDatabaseSidecarName(name: string): boolean {
  return /\.(?:db|sqlite)-(?:journal|shm|wal)$/u.test(name);
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTransientPath(relativePath: string): boolean {
  const segments = relativeSegments(relativePath);
  const [root, second, third, fourth] = segments;
  const baseName = segments.at(-1) ?? "";

  if (relativePath === MIGRATION_MARKER_FILE_NAME) {
    return true;
  }
  if (root !== undefined && TRANSIENT_ROOT_DIRECTORIES.has(root)) {
    return true;
  }
  // plugin-build recreates these versioned toolchains, including npm bin links.
  if (root === "plugins" && /^toolchain-\d/.test(second ?? "")) {
    return true;
  }
  if (root === "runtime" && second !== undefined) {
    if (TRANSIENT_RUNTIME_DIRECTORIES.has(second)) {
      return true;
    }
    if (
      second === "codex" &&
      third === "session-state" &&
      (fourth === "thread-writer-locks" || fourth === "shell_snapshots")
    ) {
      return true;
    }
  }
  if (
    segments.length === 1 &&
    (baseName === DAEMON_LOCK_FILE_NAME ||
      baseName === DAEMON_LOCK_DIRECTORY_NAME ||
      baseName === "bb-app-runtime.json" ||
      baseName === "owned-runtime.json")
  ) {
    return true;
  }
  if (
    segments.length === 1 &&
    ((baseName.startsWith(".config.json.") && baseName.endsWith(".tmp")) ||
      (baseName.startsWith(".env.json.") && baseName.endsWith(".tmp")) ||
      (baseName.startsWith(".client.json.") && baseName.endsWith(".tmp")) ||
      (baseName.startsWith(".owned-runtime.json.") &&
        baseName.endsWith(".tmp")) ||
      (baseName.startsWith("host-daemon-update-attempt.json.") &&
        baseName.endsWith(".tmp")) ||
      (baseName.startsWith("host-artifact.sha256.") &&
        baseName.endsWith(".tmp")))
  ) {
    return true;
  }
  if (isDatabaseSidecarName(baseName)) {
    return true;
  }
  return false;
}

async function lstatIfPresent(
  path: string,
): Promise<Awaited<ReturnType<typeof lstat>> | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if (isNotFound(error)) {
      return null;
    }
    throw error;
  }
}

async function assertNoSymlinkInAncestors(
  path: string,
  label: string,
): Promise<void> {
  let currentPath = resolve(path);
  while (true) {
    const info = await lstatIfPresent(currentPath);
    const isMacOSSystemAlias =
      process.platform === "darwin" &&
      (currentPath === "/var" || currentPath === "/tmp");
    if (info !== null && info.isSymbolicLink() && !isMacOSSystemAlias) {
      blocked("symlink", `${label} must not contain a symlink: ${currentPath}`);
    }
    const parentPath = dirname(currentPath);
    if (parentPath === currentPath) {
      return;
    }
    currentPath = parentPath;
  }
}

function resolveMigrationPaths(args: ProductionDataMigrationArgs): {
  sourceDir: string;
  targetDir: string;
} {
  if (
    typeof args.sourceDir !== "string" ||
    args.sourceDir.trim().length === 0 ||
    typeof args.targetDir !== "string" ||
    args.targetDir.trim().length === 0
  ) {
    invalidArgument(
      "Production data migration requires sourceDir and targetDir",
    );
  }
  const sourceDir = resolve(args.sourceDir);
  const targetDir = resolve(args.targetDir);
  if (sourceDir === targetDir) {
    invalidArgument(
      "Production data migration sourceDir and targetDir must differ",
    );
  }
  if (
    isWithinPath(sourceDir, targetDir) ||
    isWithinPath(targetDir, sourceDir)
  ) {
    invalidArgument(
      "Production data migration sourceDir and targetDir must be separate directories",
    );
  }
  return { sourceDir, targetDir };
}

async function readMigrationMarker(
  targetDir: string,
): Promise<MigrationMarker | null> {
  const markerPath = join(targetDir, MIGRATION_MARKER_FILE_NAME);
  const markerInfo = await lstatIfPresent(markerPath);
  if (markerInfo === null) {
    return null;
  }
  if (markerInfo.isSymbolicLink() || !markerInfo.isFile()) {
    blocked(
      "target-conflict",
      `Migration marker is not a regular file: ${markerPath}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(markerPath, "utf8"));
  } catch (error) {
    blocked(
      "target-conflict",
      `Migration marker is invalid: ${markerPath}`,
      error,
    );
  }
  if (
    !isJsonRecord(parsed) ||
    parsed.kind !== MIGRATION_MARKER_KIND ||
    parsed.version !== MIGRATION_MARKER_VERSION ||
    typeof parsed.sourceDir !== "string"
  ) {
    blocked("target-conflict", `Migration marker is invalid: ${markerPath}`);
  }
  return {
    kind: MIGRATION_MARKER_KIND,
    sourceDir: parsed.sourceDir,
    version: MIGRATION_MARKER_VERSION,
  };
}

async function inspectTarget(
  sourceDir: string,
  targetDir: string,
): Promise<"absent" | "empty" | "already-migrated"> {
  const targetInfo = await lstatIfPresent(targetDir);
  if (targetInfo === null) {
    return "absent";
  }
  if (targetInfo.isSymbolicLink()) {
    blocked("symlink", `Migration target must not be a symlink: ${targetDir}`);
  }
  if (!targetInfo.isDirectory()) {
    blocked(
      "target-conflict",
      `Migration target is not a directory: ${targetDir}`,
    );
  }
  const marker = await readMigrationMarker(targetDir);
  if (marker !== null && resolve(marker.sourceDir) === sourceDir) {
    return "already-migrated";
  }
  const entries = await readdir(targetDir);
  if (entries.length > 0) {
    blocked(
      "target-conflict",
      `Migration target is not empty; refusing to overwrite existing data: ${targetDir}`,
    );
  }
  return "empty";
}

async function inspectSourceLock(sourceDir: string): Promise<void> {
  const lockPath = join(sourceDir, DAEMON_LOCK_FILE_NAME);
  const lockDirectoryPath = join(sourceDir, DAEMON_LOCK_DIRECTORY_NAME);
  let lockDirectoryInfo: Awaited<ReturnType<typeof lstat>> | null;
  try {
    lockDirectoryInfo = await lstatIfPresent(lockDirectoryPath);
  } catch (error) {
    blocked(
      "source-active",
      `Cannot determine whether the old data directory is active; close ThinkDeepWide and retry: ${lockDirectoryPath}`,
      error,
    );
  }
  if (lockDirectoryInfo !== null) {
    blocked(
      "source-active",
      `The old ThinkDeepWide data directory is still active; close ThinkDeepWide and retry: ${sourceDir}`,
    );
  }

  let lockFileInfo: Awaited<ReturnType<typeof lstat>> | null;
  try {
    lockFileInfo = await lstatIfPresent(lockPath);
  } catch (error) {
    blocked(
      "source-active",
      `Cannot determine the old data directory lock state; close ThinkDeepWide and retry: ${lockPath}`,
      error,
    );
  }
  if (
    lockFileInfo !== null &&
    (lockFileInfo.isSymbolicLink() || !lockFileInfo.isFile())
  ) {
    blocked(
      "source-active",
      `The old data directory has an unexpected daemon lock entry; close ThinkDeepWide and retry: ${lockPath}`,
    );
  }
}

async function scanSourceForUnsafeEntries(sourceDir: string): Promise<void> {
  const sidecars: string[] = [];
  const visit = async (
    directory: string,
    relativeDirectory: string,
  ): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory);
    } catch (error) {
      blocked(
        "invalid-source",
        `Cannot inspect the old data directory; close ThinkDeepWide and retry: ${directory}`,
        error,
      );
    }
    for (const entry of entries) {
      const relativePath =
        relativeDirectory.length === 0 ? entry : join(relativeDirectory, entry);
      const isSidecar = isDatabaseSidecarName(entry);
      if (isTransientPath(relativePath) && !isSidecar) {
        continue;
      }
      const entryPath = join(directory, entry);
      const info = await lstatIfPresent(entryPath);
      if (info === null) {
        blocked(
          "invalid-source",
          `The old data directory changed while it was being inspected; close ThinkDeepWide and retry: ${entryPath}`,
        );
      }
      if (info.isSymbolicLink()) {
        blocked(
          "symlink",
          `Old data contains a symlink; remove it or migrate manually: ${entryPath}`,
        );
      }
      if (isSidecar) {
        const databasePath = entryPath.replace(/-(?:journal|shm|wal)$/, "");
        if (
          !info.isFile() ||
          entry.endsWith("-journal") ||
          !(await isSqliteFile(databasePath))
        ) {
          sidecars.push(relativePath);
        }
        continue;
      }
      if (info.isDirectory()) {
        await visit(entryPath, relativePath);
      }
    }
  };
  await visit(sourceDir, "");
  if (sidecars.length > 0) {
    blocked(
      "source-database-sidecar",
      `The old data directory has unrecoverable SQLite sidecars (${sidecars.join(", ")}); close ThinkDeepWide cleanly and retry`,
    );
  }
}

async function isSqliteFile(path: string): Promise<boolean> {
  const info = await lstatIfPresent(path);
  if (info === null || !info.isFile() || info.isSymbolicLink()) return false;
  const handle = await open(path, fsConstants.O_RDONLY | NO_FOLLOW_FLAG);
  try {
    const header = Buffer.alloc(16);
    await handle.read(header, 0, header.length, 0);
    return header.toString("utf8") === "SQLite format 3\0";
  } finally {
    await handle.close();
  }
}

function resolveMigratedStoragePath(
  value: string,
  sourceDir: string,
  targetDir: string,
  filePath: string,
  key: string,
): string {
  const trimmedValue = value.trim();
  if (trimmedValue.length === 0) {
    return value;
  }
  if (!isAbsolute(trimmedValue)) {
    blocked(
      "source-path-reference",
      `${filePath} sets ${key} to a relative path; automatic migration cannot prove which data directory it writes. Remove the override and retry`,
    );
  }
  const oldPath = resolve(trimmedValue);
  if (!isWithinPath(sourceDir, oldPath)) {
    blocked(
      "source-path-reference",
      `${filePath} sets ${key} outside the old data directory (${oldPath}); automatic migration refuses to reuse an external storage path`,
    );
  }
  const relativePath = relative(sourceDir, oldPath);
  if (isTransientPath(relativePath)) {
    blocked(
      "source-path-reference",
      `${filePath} sets ${key} to transient runtime state; remove the override and retry: ${oldPath}`,
    );
  }
  return resolve(targetDir, relativePath);
}

async function inspectManagedPathOverrides(
  sourceDir: string,
  targetDir: string,
): Promise<JsonPathRewrite[]> {
  const rewrites: JsonPathRewrite[] = [];
  const files: Array<{
    containerKey: "config" | "env";
    relativeFile: "config.json" | "env.json";
  }> = [
    { containerKey: "config", relativeFile: "config.json" },
    { containerKey: "env", relativeFile: "env.json" },
  ];
  for (const file of files) {
    const filePath = join(sourceDir, file.relativeFile);
    let raw: string;
    try {
      raw = await readFile(filePath, "utf8");
    } catch (error) {
      if (isNotFound(error)) {
        continue;
      }
      blocked("source-path-reference", `Cannot read ${filePath}`, error);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      blocked(
        "source-path-reference",
        `${filePath} is not valid JSON; automatic migration is paused`,
        error,
      );
    }
    if (!isJsonRecord(parsed)) {
      blocked(
        "source-path-reference",
        `${filePath} is not a JSON object; automatic migration is paused`,
      );
    }
    const container = parsed[file.containerKey];
    if (container === undefined) {
      continue;
    }
    if (
      typeof container !== "object" ||
      container === null ||
      Array.isArray(container)
    ) {
      blocked(
        "source-path-reference",
        `${filePath} has an invalid ${file.containerKey} object; automatic migration is paused`,
      );
    }
    for (const key of STORAGE_PATH_KEYS) {
      const value = Reflect.get(container, key);
      if (value === undefined) {
        continue;
      }
      if (typeof value !== "string") {
        blocked(
          "source-path-reference",
          `${filePath} has a non-string ${key}; automatic migration is paused`,
        );
      }
      const newValue = resolveMigratedStoragePath(
        value,
        sourceDir,
        targetDir,
        filePath,
        key,
      );
      if (newValue !== value) {
        rewrites.push({
          containerKey: file.containerKey,
          key,
          newValue,
          oldValue: value,
          relativeFile: file.relativeFile,
        });
      }
    }
  }
  return rewrites;
}

function databaseRowValue(row: unknown, key: string): unknown {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    return undefined;
  }
  return Reflect.get(row, key);
}

function isNotSqliteDatabase(error: unknown): boolean {
  return (
    error instanceof Error && /file is not a database/iu.test(error.message)
  );
}

const DATABASE_PATH_COLUMNS: ReadonlyArray<{
  columns: readonly string[];
  tableName: string;
}> = [
  { tableName: "plugins", columns: ["source_path", "root_dir"] },
  {
    tableName: "plugin_artifacts",
    columns: ["path", "git_checkout_root"],
  },
  {
    tableName: "plugin_state_snapshots",
    columns: [
      "snapshot_path",
      "database_path",
      "state_path",
      "secrets_path",
      "registration_path",
    ],
  },
];

function quoteSqlIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function resolveMigratedDatabasePath(
  value: string,
  sourceDir: string,
  targetDir: string,
  databasePath: string,
  tableName: string,
  columnName: string,
): string {
  if (value.length === 0 || !isAbsolute(value)) {
    return value;
  }
  const oldPath = resolve(value);
  if (!isWithinPath(sourceDir, oldPath)) {
    return value;
  }
  const relativePath = relative(sourceDir, oldPath);
  if (isTransientPath(relativePath)) {
    blocked(
      "source-path-reference",
      `${databasePath} ${tableName}.${columnName} points to transient state; automatic migration is paused: ${oldPath}`,
    );
  }
  return resolve(targetDir, relativePath);
}

async function inspectDatabasePathReferences(
  sourceDir: string,
  targetDir: string,
): Promise<DatabasePathRewrite[]> {
  const sourceDatabasePath = join(sourceDir, BB_DATABASE_FILE_NAME);
  const databaseInfo = await lstatIfPresent(sourceDatabasePath);
  if (databaseInfo === null) {
    return [];
  }
  if (databaseInfo.isSymbolicLink() || !databaseInfo.isFile()) {
    blocked(
      "source-schema",
      `Main bb database is not a regular file: ${sourceDatabasePath}`,
    );
  }

  let database: DatabaseSync | null = null;
  try {
    database = new DatabaseSync(sourceDatabasePath, { readOnly: true });
    let tableRows: unknown[];
    try {
      tableRows = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IS NOT NULL",
        )
        .all() as unknown[];
    } catch (error) {
      if (isNotSqliteDatabase(error)) {
        return [];
      }
      throw error;
    }
    const tableNames = new Set(
      tableRows
        .map((row) => databaseRowValue(row, "name"))
        .filter((value): value is string => typeof value === "string"),
    );
    const rewrites: DatabasePathRewrite[] = [];

    for (const spec of DATABASE_PATH_COLUMNS) {
      if (!tableNames.has(spec.tableName)) {
        continue;
      }
      const quotedTableName = quoteSqlIdentifier(spec.tableName);
      const columnRows = database
        .prepare(`PRAGMA table_info(${quotedTableName})`)
        .all() as unknown[];
      const columns = new Set(
        columnRows
          .map((row) => databaseRowValue(row, "name"))
          .filter((value): value is string => typeof value === "string"),
      );
      const pathColumns = spec.columns.filter((column) => columns.has(column));
      if (pathColumns.length === 0) {
        continue;
      }
      const hasId = columns.has("id");
      const selectedColumns = [
        ...(hasId
          ? [quoteSqlIdentifier("id")]
          : ["rowid AS __migration_rowid"]),
        ...pathColumns.map(quoteSqlIdentifier),
      ].join(", ");
      let rows: unknown[];
      try {
        rows = database
          .prepare(`SELECT ${selectedColumns} FROM ${quotedTableName}`)
          .all() as unknown[];
      } catch (error) {
        if (
          !hasId &&
          error instanceof Error &&
          /without rowid|no such column: rowid/iu.test(error.message)
        ) {
          continue;
        }
        throw error;
      }
      for (const row of rows) {
        const rowIdentifier = databaseRowValue(
          row,
          hasId ? "id" : "__migration_rowid",
        );
        if (
          (hasId &&
            typeof rowIdentifier !== "string" &&
            typeof rowIdentifier !== "number") ||
          (!hasId && typeof rowIdentifier !== "number")
        ) {
          blocked(
            "source-schema",
            `Main bb database ${spec.tableName} has an invalid row identifier: ${sourceDatabasePath}`,
          );
        }
        for (const columnName of pathColumns) {
          const value = databaseRowValue(row, columnName);
          if (value === null || value === undefined) {
            continue;
          }
          if (typeof value !== "string") {
            blocked(
              "source-schema",
              `Main bb database ${spec.tableName}.${columnName} is not text: ${sourceDatabasePath}`,
            );
          }
          const newValue = resolveMigratedDatabasePath(
            value,
            sourceDir,
            targetDir,
            sourceDatabasePath,
            spec.tableName,
            columnName,
          );
          if (newValue !== value) {
            rewrites.push({
              columnName,
              databaseRelativePath: relative(sourceDir, sourceDatabasePath),
              newValue,
              oldValue: value,
              rowIdentifier: rowIdentifier as string | number,
              rowIdentifierColumn: hasId ? "id" : "rowid",
              tableName: spec.tableName,
            });
          }
        }
      }
    }
    return rewrites;
  } catch (error) {
    if (error instanceof ProductionDataMigrationError) {
      throw error;
    }
    if (isNotSqliteDatabase(error)) {
      return [];
    }
    blocked(
      "source-schema",
      `Cannot inspect main bb database: ${sourceDatabasePath}`,
      error,
    );
    return [];
  } finally {
    try {
      database?.close();
    } catch {}
  }
}

async function inspectHostDaemonDataDirPaths(
  sourceDir: string,
  targetDir: string,
): Promise<HostDataDirPathRewrite[]> {
  const sourceDatabasePath = join(sourceDir, BB_DATABASE_FILE_NAME);
  const databaseInfo = await lstatIfPresent(sourceDatabasePath);
  if (databaseInfo === null) {
    return [];
  }
  if (databaseInfo.isSymbolicLink() || !databaseInfo.isFile()) {
    blocked(
      "source-schema",
      `Main bb database is not a regular file: ${sourceDatabasePath}`,
    );
  }
  let database: DatabaseSync | null = null;
  try {
    database = new DatabaseSync(sourceDatabasePath, { readOnly: true });
    let tableRows: unknown[];
    try {
      tableRows = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'host_daemon_sessions'",
        )
        .all() as unknown[];
    } catch (error) {
      if (isNotSqliteDatabase(error)) {
        return [];
      }
      throw error;
    }
    if (tableRows.length === 0) {
      return [];
    }
    const columnRows = database
      .prepare("PRAGMA table_info(host_daemon_sessions)")
      .all() as unknown[];
    const columns = new Set(
      columnRows
        .map((row) => databaseRowValue(row, "name"))
        .filter((value): value is string => typeof value === "string"),
    );
    if (!columns.has("id") || !columns.has("data_dir")) {
      blocked(
        "source-schema",
        `Main bb database host_daemon_sessions has no stable id/data_dir fields: ${sourceDatabasePath}`,
      );
    }
    const rows = database
      .prepare("SELECT id, data_dir FROM host_daemon_sessions")
      .all() as unknown[];
    const rewrites: HostDataDirPathRewrite[] = [];
    for (const row of rows) {
      const id = databaseRowValue(row, "id");
      const dataDir = databaseRowValue(row, "data_dir");
      if (
        typeof id !== "string" ||
        id.length === 0 ||
        typeof dataDir !== "string"
      ) {
        blocked(
          "source-schema",
          `Main bb database has an invalid host_daemon_sessions id/data_dir: ${sourceDatabasePath}`,
        );
      }
      if (dataDir === sourceDir) {
        rewrites.push({
          databaseRelativePath: relative(sourceDir, sourceDatabasePath),
          id,
          newValue: targetDir,
          oldValue: dataDir,
        });
      }
    }
    return rewrites;
  } catch (error) {
    if (error instanceof ProductionDataMigrationError) {
      throw error;
    }
    if (isNotSqliteDatabase(error)) {
      return [];
    }
    blocked(
      "source-schema",
      `Cannot inspect main bb database: ${sourceDatabasePath}`,
      error,
    );
    return [];
  } finally {
    try {
      database?.close();
    } catch {}
  }
}

const LEGACY_CODEX_RUNTIME_PATH = join("runtime", "codex");
const LEGACY_CODEX_SQLITE_PATH = join(LEGACY_CODEX_RUNTIME_PATH, "sqlite");

async function hasNoThinkDeepWideSessions(sourceDir: string): Promise<boolean> {
  if (
    await lstatIfPresent(
      join(sourceDir, LEGACY_CODEX_RUNTIME_PATH, "session-state"),
    )
  )
    return false;
  const databasePath = join(sourceDir, BB_DATABASE_FILE_NAME);
  if (!(await lstatIfPresent(databasePath))) return false;
  let database: DatabaseSync | null = null;
  try {
    database = new DatabaseSync(databasePath, { readOnly: true });
    const row: unknown = database
      .prepare("SELECT count(*) AS count FROM threads")
      .get();
    return databaseRowValue(row, "count") === 0;
  } catch {
    return false;
  } finally {
    database?.close();
  }
}

async function inspectCodexRolloutPaths(
  sourceDir: string,
  targetDir: string,
): Promise<{ rewrites: RolloutPathRewrite[]; skipUnownedSqlite: boolean }> {
  const sqliteDirectory = join(sourceDir, LEGACY_CODEX_SQLITE_PATH);
  const directoryInfo = await lstatIfPresent(sqliteDirectory);
  if (directoryInfo === null) {
    return { rewrites: [], skipUnownedSqlite: false };
  }
  if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) {
    blocked(
      "source-schema",
      `Codex SQLite directory is not a real directory: ${sqliteDirectory}`,
    );
  }
  const entries = await readdir(sqliteDirectory);
  const stateFiles = entries
    .filter((entry) => /^state_[0-9]+\.sqlite$/u.test(entry))
    .sort();
  const rewrites: RolloutPathRewrite[] = [];
  let firstExternalPath: string | null = null;
  for (const entry of stateFiles) {
    const sourceDatabasePath = join(sqliteDirectory, entry);
    const databaseInfo = await lstatIfPresent(sourceDatabasePath);
    if (databaseInfo === null) {
      blocked(
        "source-schema",
        `Codex SQLite file disappeared during inspection: ${sourceDatabasePath}`,
      );
    }
    if (databaseInfo.isSymbolicLink() || !databaseInfo.isFile()) {
      blocked(
        "source-schema",
        `Codex SQLite file is not a regular file: ${sourceDatabasePath}`,
      );
    }
    let database: DatabaseSync | null = null;
    try {
      database = new DatabaseSync(sourceDatabasePath, { readOnly: true });
      const tableRows = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'threads'",
        )
        .all() as unknown[];
      if (tableRows.length === 0) {
        blocked(
          "source-schema",
          `Codex SQLite schema is not recognized: ${sourceDatabasePath}`,
        );
      }
      const columnRows = database
        .prepare("PRAGMA table_info(threads)")
        .all() as unknown[];
      const columns = new Set(
        columnRows
          .map((row) => databaseRowValue(row, "name"))
          .filter((value): value is string => typeof value === "string"),
      );
      if (!columns.has("id") || !columns.has("rollout_path")) {
        blocked(
          "source-schema",
          `Codex threads schema has no stable rollout_path field: ${sourceDatabasePath}`,
        );
      }
      const rows = database
        .prepare("SELECT id, rollout_path FROM threads")
        .all() as unknown[];
      for (const row of rows) {
        const id = databaseRowValue(row, "id");
        const rolloutPath = databaseRowValue(row, "rollout_path");
        if (
          typeof id !== "string" ||
          id.length === 0 ||
          typeof rolloutPath !== "string"
        ) {
          blocked(
            "source-schema",
            `Codex threads has an invalid id or rollout_path: ${sourceDatabasePath}`,
          );
        }
        if (rolloutPath.length === 0) {
          continue;
        }
        if (!isAbsolute(rolloutPath)) {
          blocked(
            "source-path-reference",
            `Codex SQLite has a relative rollout_path; automatic migration cannot prove its destination: ${sourceDatabasePath}`,
          );
        }
        const oldPath = resolve(rolloutPath);
        if (!isWithinPath(sourceDir, oldPath)) {
          firstExternalPath ??= oldPath;
          continue;
        }
        const relativePath = relative(sourceDir, oldPath);
        if (isTransientPath(relativePath)) {
          blocked(
            "source-path-reference",
            `Codex SQLite rollout_path points to transient state; automatic migration is paused: ${oldPath}`,
          );
        }
        rewrites.push({
          databaseRelativePath: relative(sourceDir, sourceDatabasePath),
          id,
          newValue: resolve(targetDir, relativePath),
          oldValue: rolloutPath,
        });
      }
    } catch (error) {
      if (error instanceof ProductionDataMigrationError) {
        throw error;
      }
      blocked(
        "source-schema",
        `Cannot inspect Codex SQLite database: ${sourceDatabasePath}`,
        error,
      );
    } finally {
      try {
        database?.close();
      } catch {}
    }
  }
  if (firstExternalPath !== null) {
    if (rewrites.length === 0 && (await hasNoThinkDeepWideSessions(sourceDir)))
      return { rewrites: [], skipUnownedSqlite: true };
    blocked(
      "source-path-reference",
      `Codex SQLite rollout_path points outside the old ThinkDeepWide data directory (${firstExternalPath}); automatic migration refuses to import an external Codex index`,
    );
  }
  return { rewrites, skipUnownedSqlite: false };
}

async function inspectInternal(
  args: ProductionDataMigrationArgs,
): Promise<SourceInspection> {
  const { sourceDir, targetDir } = resolveMigrationPaths(args);
  await assertNoSymlinkInAncestors(sourceDir, "Migration source");
  await assertNoSymlinkInAncestors(
    dirname(targetDir),
    "Migration target parent",
  );

  const targetState = await inspectTarget(sourceDir, targetDir);
  const sourceInfo = await lstatIfPresent(sourceDir);
  if (targetState === "already-migrated") {
    return {
      kind: "already-migrated",
      plan: {
        databasePathRewrites: [],
        hostDataDirPathRewrites: [],
        jsonPathRewrites: [],
        rolloutPathRewrites: [],
        skipUnownedCodexSqlite: false,
        sourceDir,
        targetDir,
      },
    };
  }
  if (sourceInfo === null) {
    return {
      kind: "source-missing",
      plan: {
        databasePathRewrites: [],
        hostDataDirPathRewrites: [],
        jsonPathRewrites: [],
        rolloutPathRewrites: [],
        skipUnownedCodexSqlite: false,
        sourceDir,
        targetDir,
      },
    };
  }
  if (sourceInfo.isSymbolicLink() || !sourceInfo.isDirectory()) {
    blocked(
      "invalid-source",
      `Migration source is not a real directory: ${sourceDir}`,
    );
  }

  await inspectSourceLock(sourceDir);
  await scanSourceForUnsafeEntries(sourceDir);
  const [
    databasePathRewrites,
    hostDataDirPathRewrites,
    jsonPathRewrites,
    codexRollouts,
  ] = await Promise.all([
    inspectDatabasePathReferences(sourceDir, targetDir),
    inspectHostDaemonDataDirPaths(sourceDir, targetDir),
    inspectManagedPathOverrides(sourceDir, targetDir),
    inspectCodexRolloutPaths(sourceDir, targetDir),
  ]);
  return {
    kind: "ready",
    plan: {
      databasePathRewrites,
      hostDataDirPathRewrites,
      jsonPathRewrites,
      rolloutPathRewrites: codexRollouts.rewrites,
      skipUnownedCodexSqlite: codexRollouts.skipUnownedSqlite,
      sourceDir,
      targetDir,
    },
  };
}

export async function inspectProductionDataMigration(
  args: ProductionDataMigrationArgs,
): Promise<ProductionDataMigrationInspection> {
  const inspection = await inspectInternal(args);
  const { plan } = inspection;
  if (inspection.kind === "already-migrated") {
    return {
      kind: "already-migrated",
      sourceDir: plan.sourceDir,
      targetDir: plan.targetDir,
    };
  }
  if (inspection.kind === "source-missing") {
    return {
      kind: "source-missing",
      sourceDir: plan.sourceDir,
      targetDir: plan.targetDir,
    };
  }
  return {
    kind: "ready",
    rewrittenDatabasePathCount: plan.databasePathRewrites.length,
    rewrittenHostDataDirPathCount: plan.hostDataDirPathRewrites.length,
    rewrittenConfigPathCount: plan.jsonPathRewrites.length,
    rewrittenRolloutPathCount: plan.rolloutPathRewrites.length,
    sourceDir: plan.sourceDir,
    targetDir: plan.targetDir,
  };
}

async function createStagingDirectory(targetDir: string): Promise<string> {
  const parentDirectory = dirname(targetDir);
  await mkdir(parentDirectory, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const stagingPath = join(
      parentDirectory,
      `.${MIGRATION_MARKER_FILE_NAME}.${process.pid}.${randomUUID()}.tmp`,
    );
    try {
      await mkdir(stagingPath, { mode: 0o700 });
      return stagingPath;
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        (error as NodeJS.ErrnoException).code === "EEXIST"
      ) {
        continue;
      }
      throw error;
    }
  }
  throw new Error(
    `Could not create a unique migration staging directory beside ${targetDir}`,
  );
}

async function copyRegularFile(
  sourcePath: string,
  targetPath: string,
): Promise<void> {
  const sourceHandle = await open(
    sourcePath,
    fsConstants.O_RDONLY | NO_FOLLOW_FLAG,
  );
  let sourceStreamStarted = false;
  try {
    const sourceInfo = await sourceHandle.stat();
    if (!sourceInfo.isFile()) {
      throw new Error(
        `Source entry changed into a non-regular file: ${sourcePath}`,
      );
    }
    const mode = Number(sourceInfo.mode) & 0o777;
    const header = Buffer.alloc(16);
    await sourceHandle.read(header, 0, header.length, 0);
    if (header.toString("utf8") === "SQLite format 3\0") {
      const database = new DatabaseSync(sourcePath, { readOnly: true });
      try {
        // SQLite backup includes committed WAL contents without checkpointing
        // or otherwise rewriting the retained source database.
        await backup(database, targetPath);
      } finally {
        database.close();
      }
      await chmod(targetPath, mode);
      return;
    }
    const targetHandle = await open(
      targetPath,
      fsConstants.O_WRONLY |
        fsConstants.O_CREAT |
        fsConstants.O_EXCL |
        NO_FOLLOW_FLAG,
      mode,
    );
    let targetStreamStarted = false;
    try {
      const sourceStream = sourceHandle.createReadStream();
      sourceStreamStarted = true;
      const targetStream = targetHandle.createWriteStream();
      targetStreamStarted = true;
      await pipeline(sourceStream, targetStream);
    } finally {
      if (!targetStreamStarted) {
        await targetHandle.close().catch(() => undefined);
      }
    }
    await chmod(targetPath, mode);
  } finally {
    if (!sourceStreamStarted) {
      await sourceHandle.close().catch(() => undefined);
    }
  }
}

async function copySourceTree(
  sourceDir: string,
  stagingDir: string,
  skipUnownedCodexSqlite: boolean,
): Promise<{ copiedFiles: string[]; skippedEntries: string[] }> {
  const copiedFiles: string[] = [];
  const skippedEntries: string[] = [];
  const copyEntry = async (
    sourcePath: string,
    targetPath: string,
    relativePath: string,
  ): Promise<void> => {
    if (
      isTransientPath(relativePath) ||
      (skipUnownedCodexSqlite && relativePath === LEGACY_CODEX_SQLITE_PATH)
    ) {
      skippedEntries.push(relativePath);
      return;
    }
    const info = await lstatIfPresent(sourcePath);
    if (info === null) {
      blocked(
        "invalid-source",
        `The old data directory changed during migration; close ThinkDeepWide and retry: ${sourcePath}`,
      );
    }
    if (info.isSymbolicLink()) {
      blocked(
        "symlink",
        `Old data contains a symlink; remove it or migrate manually: ${sourcePath}`,
      );
    }
    if (info.isDirectory()) {
      const mode = Number(info.mode) & 0o777;
      await mkdir(targetPath, { mode });
      for (const entry of await readdir(sourcePath)) {
        await copyEntry(
          join(sourcePath, entry),
          join(targetPath, entry),
          join(relativePath, entry),
        );
      }
      await chmod(targetPath, mode);
      return;
    }
    if (!info.isFile()) {
      skippedEntries.push(relativePath);
      return;
    }
    await copyRegularFile(sourcePath, targetPath);
    copiedFiles.push(relativePath);
  };

  for (const entry of await readdir(sourceDir)) {
    await copyEntry(join(sourceDir, entry), join(stagingDir, entry), entry);
  }
  return { copiedFiles, skippedEntries };
}

async function rewriteManagedJsonFiles(
  stagingDir: string,
  rewrites: readonly JsonPathRewrite[],
): Promise<void> {
  const byFile = new Map<string, JsonPathRewrite[]>();
  for (const rewrite of rewrites) {
    const current = byFile.get(rewrite.relativeFile) ?? [];
    current.push(rewrite);
    byFile.set(rewrite.relativeFile, current);
  }
  for (const [relativeFile, fileRewrites] of byFile) {
    const path = join(stagingDir, relativeFile);
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    for (const rewrite of fileRewrites) {
      const container = Reflect.get(parsed as object, rewrite.containerKey);
      if (
        typeof container !== "object" ||
        container === null ||
        Array.isArray(container)
      ) {
        throw new Error(
          `Staged ${relativeFile} no longer has its expected ${rewrite.containerKey} object`,
        );
      }
      if (Reflect.get(container, rewrite.key) !== rewrite.oldValue) {
        throw new Error(
          `Staged ${relativeFile} changed before its path rewrite: ${rewrite.key}`,
        );
      }
      Reflect.set(container, rewrite.key, rewrite.newValue);
    }
    await writeFile(path, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  }
}

async function rewriteStagedDatabasePaths(
  stagingDir: string,
  rewrites: readonly DatabasePathRewrite[],
): Promise<void> {
  const byDatabase = new Map<string, DatabasePathRewrite[]>();
  for (const rewrite of rewrites) {
    const current = byDatabase.get(rewrite.databaseRelativePath) ?? [];
    current.push(rewrite);
    byDatabase.set(rewrite.databaseRelativePath, current);
  }
  for (const [relativeDatabasePath, databaseRewrites] of byDatabase) {
    const databasePath = join(stagingDir, relativeDatabasePath);
    let database: DatabaseSync | null = null;
    try {
      database = new DatabaseSync(databasePath);
      database.exec("BEGIN");
      for (const rewrite of databaseRewrites) {
        const update = database.prepare(
          `UPDATE ${quoteSqlIdentifier(rewrite.tableName)} SET ${quoteSqlIdentifier(rewrite.columnName)} = ? WHERE ${quoteSqlIdentifier(rewrite.rowIdentifierColumn)} = ? AND ${quoteSqlIdentifier(rewrite.columnName)} = ?`,
        );
        const result = update.run(
          rewrite.newValue,
          rewrite.rowIdentifier,
          rewrite.oldValue,
        );
        if (result.changes !== 1) {
          throw new Error(
            `Staged ${rewrite.tableName}.${rewrite.columnName} row changed before rewrite: ${String(rewrite.rowIdentifier)}`,
          );
        }
      }
      database.exec("COMMIT");
    } catch (error) {
      try {
        database?.exec("ROLLBACK");
      } catch {}
      throw error;
    } finally {
      try {
        database?.close();
      } finally {
        await Promise.all(
          ["-wal", "-shm", "-journal"].map((suffix) =>
            rm(`${databasePath}${suffix}`, { force: true }),
          ),
        );
      }
    }
  }
}

async function rewriteStagedHostDaemonDataDirPaths(
  stagingDir: string,
  rewrites: readonly HostDataDirPathRewrite[],
): Promise<void> {
  const byDatabase = new Map<string, HostDataDirPathRewrite[]>();
  for (const rewrite of rewrites) {
    const current = byDatabase.get(rewrite.databaseRelativePath) ?? [];
    current.push(rewrite);
    byDatabase.set(rewrite.databaseRelativePath, current);
  }
  for (const [relativeDatabasePath, databaseRewrites] of byDatabase) {
    const databasePath = join(stagingDir, relativeDatabasePath);
    let database: DatabaseSync | null = null;
    try {
      database = new DatabaseSync(databasePath);
      database.exec("BEGIN");
      const update = database.prepare(
        "UPDATE host_daemon_sessions SET data_dir = ? WHERE id = ? AND data_dir = ?",
      );
      for (const rewrite of databaseRewrites) {
        const result = update.run(
          rewrite.newValue,
          rewrite.id,
          rewrite.oldValue,
        );
        if (result.changes !== 1) {
          throw new Error(
            `Staged host daemon session changed before rewrite: ${rewrite.id}`,
          );
        }
      }
      database.exec("COMMIT");
    } catch (error) {
      try {
        database?.exec("ROLLBACK");
      } catch {}
      throw error;
    } finally {
      try {
        database?.close();
      } finally {
        await Promise.all(
          ["-wal", "-shm", "-journal"].map((suffix) =>
            rm(`${databasePath}${suffix}`, { force: true }),
          ),
        );
      }
    }
  }
}

async function rewriteStagedCodexDatabases(
  stagingDir: string,
  rewrites: readonly RolloutPathRewrite[],
): Promise<void> {
  const byDatabase = new Map<string, RolloutPathRewrite[]>();
  for (const rewrite of rewrites) {
    const current = byDatabase.get(rewrite.databaseRelativePath) ?? [];
    current.push(rewrite);
    byDatabase.set(rewrite.databaseRelativePath, current);
  }
  for (const [relativeDatabasePath, databaseRewrites] of byDatabase) {
    const databasePath = join(stagingDir, relativeDatabasePath);
    let database: DatabaseSync | null = null;
    try {
      database = new DatabaseSync(databasePath);
      database.exec("BEGIN");
      const update = database.prepare(
        "UPDATE threads SET rollout_path = ? WHERE id = ? AND rollout_path = ?",
      );
      for (const rewrite of databaseRewrites) {
        const result = update.run(
          rewrite.newValue,
          rewrite.id,
          rewrite.oldValue,
        );
        if (result.changes !== 1) {
          throw new Error(
            `Staged Codex database row changed before rewrite: ${rewrite.id}`,
          );
        }
      }
      database.exec("COMMIT");
    } catch (error) {
      try {
        database?.exec("ROLLBACK");
      } catch {}
      throw error;
    } finally {
      try {
        database?.close();
      } finally {
        await Promise.all(
          ["-wal", "-shm", "-journal"].map((suffix) =>
            rm(`${databasePath}${suffix}`, { force: true }),
          ),
        );
      }
    }
  }
}

async function writeMigrationMarker(
  stagingDir: string,
  sourceDir: string,
): Promise<void> {
  await writeFile(
    join(stagingDir, MIGRATION_MARKER_FILE_NAME),
    `${JSON.stringify(
      {
        kind: MIGRATION_MARKER_KIND,
        sourceDir,
        version: MIGRATION_MARKER_VERSION,
      } satisfies MigrationMarker,
      null,
      2,
    )}\n`,
    { encoding: "utf8", flag: "wx", mode: 0o600 },
  );
}

async function assertSourceStillInactive(sourceDir: string): Promise<void> {
  await inspectSourceLock(sourceDir);
  await scanSourceForUnsafeEntries(sourceDir);
}

async function commitStagingDirectory(
  stagingDir: string,
  targetDir: string,
): Promise<void> {
  const targetInfo = await lstatIfPresent(targetDir);
  if (targetInfo !== null) {
    if (targetInfo.isSymbolicLink() || !targetInfo.isDirectory()) {
      blocked(
        "target-race",
        `Migration target appeared during migration: ${targetDir}`,
      );
    }
    const entries = await readdir(targetDir);
    if (entries.length > 0) {
      blocked(
        "target-race",
        `Migration target became non-empty during migration: ${targetDir}`,
      );
    }
    try {
      await rmdir(targetDir);
    } catch (error) {
      blocked(
        "target-race",
        `Migration target changed during migration; retry: ${targetDir}`,
        error,
      );
    }
  }
  try {
    await rename(stagingDir, targetDir);
  } catch (error) {
    blocked(
      "target-race",
      `Could not atomically install migrated data; retry: ${targetDir}`,
      error,
    );
  }
}

export async function migrateProductionData(
  args: ProductionDataMigrationArgs,
): Promise<ProductionDataMigrationResult> {
  const inspection = await inspectInternal(args);
  const { plan } = inspection;
  if (inspection.kind === "already-migrated") {
    return {
      kind: "already-migrated",
      sourceDir: plan.sourceDir,
      targetDir: plan.targetDir,
    };
  }
  if (inspection.kind === "source-missing") {
    return {
      kind: "source-missing",
      sourceDir: plan.sourceDir,
      targetDir: plan.targetDir,
    };
  }

  let stagingDir: string | null = null;
  try {
    stagingDir = await createStagingDirectory(plan.targetDir);
    const { copiedFiles, skippedEntries } = await copySourceTree(
      plan.sourceDir,
      stagingDir,
      plan.skipUnownedCodexSqlite,
    );
    await rewriteManagedJsonFiles(stagingDir, plan.jsonPathRewrites);
    await rewriteStagedDatabasePaths(stagingDir, plan.databasePathRewrites);
    await rewriteStagedHostDaemonDataDirPaths(
      stagingDir,
      plan.hostDataDirPathRewrites,
    );
    await rewriteStagedCodexDatabases(stagingDir, plan.rolloutPathRewrites);
    await assertSourceStillInactive(plan.sourceDir);
    if (
      plan.skipUnownedCodexSqlite &&
      !(await inspectCodexRolloutPaths(plan.sourceDir, plan.targetDir))
        .skipUnownedSqlite
    )
      blocked(
        "source-path-reference",
        "Codex session ownership changed during migration; the source was preserved. Retry after closing ThinkDeepWide.",
      );
    await writeMigrationMarker(stagingDir, plan.sourceDir);
    await commitStagingDirectory(stagingDir, plan.targetDir);
    stagingDir = null;
    return {
      kind: "migrated",
      copiedFiles,
      rewrittenDatabasePathCount: plan.databasePathRewrites.length,
      rewrittenHostDataDirPathCount: plan.hostDataDirPathRewrites.length,
      rewrittenConfigPathCount: plan.jsonPathRewrites.length,
      rewrittenRolloutPathCount: plan.rolloutPathRewrites.length,
      skippedEntries,
      sourceDir: plan.sourceDir,
      targetDir: plan.targetDir,
    };
  } catch (error) {
    if (stagingDir !== null) {
      await rm(stagingDir, { force: true, recursive: true }).catch(
        () => undefined,
      );
    }
    if (error instanceof ProductionDataMigrationError) {
      throw error;
    }
    throw new ProductionDataMigrationError(
      "copy-failed",
      `Production data migration failed; the old data was kept and migration can be retried: ${migrationErrorMessage(error)}`,
      error,
    );
  }
}
