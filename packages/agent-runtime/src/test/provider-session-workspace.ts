import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { createAgentRuntime } from "../runtime.js";
import type { AgentRuntime } from "../types.js";
import { resolveIntegrationBridgeLaunch } from "./integration-provider-bridges.js";

export const LOCAL_PROVIDER_TEST_WORKSPACE_ROOT =
  "/tmp/thinkdeepwide-test-workspaces";
export const REMOTE_PROVIDER_TEST_WORKSPACE_ROOT =
  "/tmp/thinkdeepwide-remote-test-workspaces";
export const PROVIDER_TEST_WORKSPACE_ROOT_ENV =
  "BB_PROVIDER_TEST_WORKSPACE_ROOT";
export const LIVE_WORKSPACE_MAC_ROOT_ENV =
  "BB_LIVE_WORKSPACE_MAC_ROOT";

const CODEX_ACTIVE_SESSIONS_SUBDIR = "sessions";
const CODEX_ARCHIVED_SESSIONS_SUBDIR = "archived_sessions";
const CODEX_SHELL_SNAPSHOTS_SUBDIR = "shell_snapshots";
const CODEX_WRITER_LOCKS_SUBDIR = "thread-writer-locks";
const CLAUDE_PROJECT_KEY_MAX_LENGTH = 200;

interface ProviderSessionWorkspacePolicy {
  approvedRoot: string;
  sourceCheckout: string;
  workspace: string;
}

export interface ProviderSessionWorkspace {
  approvedRoot: string;
  path: string;
}

export interface CodexSessionRecordForWorkspace {
  archived: boolean;
  createdAtMs: number;
  historyMode: string;
  id: string;
  rolloutPath: string;
}

export interface ProviderSessionCleanupResult {
  claudeProjectDirectory: string | null;
  claudeProjectDirectoryRemoved: boolean;
  cleanupErrors: string[];
  codexDeleteAttemptCount: number;
  codexDeleteErrorCount: number;
  matchingCodexSessionCount: number | null;
  remainingCodexArtifactPaths: string[];
  scenarioDirectoryRemoved: boolean;
}

interface CleanupProviderSessionArtifactsArgs {
  claudeConfigDir?: string;
  codexAppServerPath?: string;
  codexCliPath?: string;
  codexHome?: string;
  codexSessionStateHome?: string;
  codexSqliteHome?: string;
  removeWorkspace: boolean;
  workspace: string;
}

interface CleanupProviderSessionArtifactsWithDeleteArgs {
  claudeConfigDir: string;
  codexHome: string;
  codexSessionStateHome?: string;
  codexSqliteHome?: string;
  deleteCodexThread: (record: CodexSessionRecordForWorkspace) => Promise<void>;
  finishCodexDelete?: () => Promise<void>;
  removeWorkspace: boolean;
  workspace: string;
}

function isStrictChild(parent: string, child: string): boolean {
  return child !== parent && child.startsWith(`${parent}${sep}`);
}

function isPathWithin(parent: string, child: string): boolean {
  const pathFromParent = relative(parent, child);
  return (
    pathFromParent === "" ||
    (pathFromParent !== ".." &&
      !pathFromParent.startsWith(`..${sep}`) &&
      !pathFromParent.startsWith(sep))
  );
}

function assertRealDirectoryWithoutSymlinks(
  path: string,
  label: string,
): string {
  const resolvedPath = resolve(path);
  const canonicalPath = realpathSync(resolvedPath);
  if (canonicalPath !== resolvedPath) {
    throw new Error(
      `${label} must not contain or resolve through a symlink: ${resolvedPath}`,
    );
  }
  return canonicalPath;
}

export function assertApprovedProviderSessionWorkspace(
  policy: ProviderSessionWorkspacePolicy,
): void {
  const canonicalRoot = assertRealDirectoryWithoutSymlinks(
    policy.approvedRoot,
    "Provider test Workspace root",
  );
  const canonicalWorkspace = assertRealDirectoryWithoutSymlinks(
    policy.workspace,
    "Provider test Workspace",
  );
  const canonicalSourceCheckout = realpathSync(resolve(policy.sourceCheckout));

  if (!isStrictChild(canonicalRoot, canonicalWorkspace)) {
    throw new Error(
      `Provider test Workspace must be a scenario below ${canonicalRoot}: ${canonicalWorkspace}`,
    );
  }
  if (
    canonicalWorkspace === canonicalSourceCheckout ||
    isStrictChild(canonicalSourceCheckout, canonicalWorkspace)
  ) {
    throw new Error(
      `Provider test Workspace must not use the source checkout: ${canonicalWorkspace}`,
    );
  }
}

function assertApprovedProviderSessionWorkspaceLocation(
  policy: ProviderSessionWorkspacePolicy,
): void {
  if (existsSync(policy.workspace)) {
    assertApprovedProviderSessionWorkspace(policy);
    return;
  }
  const canonicalRoot = assertRealDirectoryWithoutSymlinks(
    policy.approvedRoot,
    "Provider test Workspace root",
  );
  const workspace = resolve(policy.workspace);
  const canonicalSourceCheckout = realpathSync(resolve(policy.sourceCheckout));
  if (!isStrictChild(canonicalRoot, workspace)) {
    throw new Error(
      `Provider test Workspace must be a scenario below ${canonicalRoot}: ${workspace}`,
    );
  }
  if (
    workspace === canonicalSourceCheckout ||
    isStrictChild(canonicalSourceCheckout, workspace)
  ) {
    throw new Error(
      `Provider test Workspace must not use the source checkout: ${workspace}`,
    );
  }
}

function defaultApprovedRoot(): string {
  const liveConfigured = process.env[LIVE_WORKSPACE_MAC_ROOT_ENV]?.trim();
  if (liveConfigured) {
    if (!isAbsolute(liveConfigured)) {
      throw new Error(
        `${LIVE_WORKSPACE_MAC_ROOT_ENV} must be an absolute path`,
      );
    }
    return resolve(liveConfigured);
  }
  const configured = process.env[PROVIDER_TEST_WORKSPACE_ROOT_ENV]?.trim();
  if (configured) {
    const resolvedConfigured = resolve(configured);
    if (
      resolvedConfigured !== LOCAL_PROVIDER_TEST_WORKSPACE_ROOT &&
      resolvedConfigured !== REMOTE_PROVIDER_TEST_WORKSPACE_ROOT
    ) {
      throw new Error(
        `${PROVIDER_TEST_WORKSPACE_ROOT_ENV} must be one of the approved test roots`,
      );
    }
    return resolvedConfigured;
  }
  const homeDirectory = homedir();
  if (homeDirectory === "/tmp/local-test-home") {
    return LOCAL_PROVIDER_TEST_WORKSPACE_ROOT;
  }
  if (homeDirectory === "/tmp/remote-test-home") {
    return REMOTE_PROVIDER_TEST_WORKSPACE_ROOT;
  }
  throw new Error(
    `${PROVIDER_TEST_WORKSPACE_ROOT_ENV} is required on hosts without a product-approved test root`,
  );
}

export function createProviderSessionWorkspace(args: {
  prefix: string;
  sourceCheckout: string;
}): ProviderSessionWorkspace {
  const approvedRoot = resolve(defaultApprovedRoot());
  mkdirSync(approvedRoot, { recursive: true });
  assertRealDirectoryWithoutSymlinks(
    approvedRoot,
    "Provider test Workspace root",
  );
  const workspace = mkdtempSync(resolve(approvedRoot, `${args.prefix}-`));
  try {
    assertApprovedProviderSessionWorkspace({
      approvedRoot,
      sourceCheckout: args.sourceCheckout,
      workspace,
    });
    return { approvedRoot, path: workspace };
  } catch (error) {
    rmSync(workspace, { recursive: true, force: true });
    throw error;
  }
}

function escapeSql(value: string): string {
  return value.replaceAll("'", "''");
}

function sqliteJsonRows(databasePath: string, sql: string): unknown[] {
  const result = spawnSync("sqlite3", ["-json", databasePath, sql], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`sqlite3 failed: ${result.stderr.trim()}`);
  }
  const raw = result.stdout.trim();
  if (raw.length === 0) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("sqlite3 did not return a JSON row array");
  }
  return parsed;
}

function resolveCodexStateDb(codexHome: string): string | null {
  if (!existsSync(codexHome)) return null;
  const candidates = readdirSync(codexHome)
    .map((fileName) => {
      const match = /^state_(\d+)\.sqlite$/u.exec(fileName);
      return match
        ? { fileName, version: Number.parseInt(match[1] ?? "0", 10) }
        : null;
    })
    .filter((candidate) => candidate !== null)
    .sort((left, right) => right.version - left.version);
  const latest = candidates[0];
  return latest ? resolve(codexHome, latest.fileName) : null;
}

export function listCodexSessionsForWorkspace(args: {
  codexHome: string;
  codexSqliteHome?: string;
  workspace: string;
}): CodexSessionRecordForWorkspace[] {
  const stateDb = resolveCodexStateDb(args.codexSqliteHome ?? args.codexHome);
  if (!stateDb) return [];
  return sqliteJsonRows(
    stateDb,
    `SELECT id, archived, rollout_path AS rolloutPath, history_mode AS historyMode, created_at_ms AS createdAtMs
     FROM threads
     WHERE cwd = '${escapeSql(resolve(args.workspace))}'
     ORDER BY created_at_ms DESC, id DESC;`,
  ).map((row, index) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new Error(`Invalid Codex Session row at index ${index}`);
    }
    const archived = Reflect.get(row, "archived");
    const createdAtMs = Reflect.get(row, "createdAtMs");
    const historyMode = Reflect.get(row, "historyMode");
    const id = Reflect.get(row, "id");
    const rolloutPath = Reflect.get(row, "rolloutPath");
    if (
      (archived !== 0 && archived !== 1) ||
      typeof createdAtMs !== "number" ||
      !Number.isSafeInteger(createdAtMs) ||
      typeof historyMode !== "string" ||
      typeof id !== "string" ||
      id.length === 0 ||
      typeof rolloutPath !== "string"
    ) {
      throw new Error(`Invalid Codex Session fields at index ${index}`);
    }
    return {
      archived: archived === 1,
      createdAtMs,
      historyMode,
      id,
      rolloutPath,
    };
  });
}

export function countCodexSessionsForWorkspace(args: {
  codexHome: string;
  codexSqliteHome?: string;
  workspace: string;
}): number {
  return listCodexSessionsForWorkspace(args).length;
}

function rolloutFileVariants(path: string): string[] {
  if (path.endsWith(".jsonl.zst")) {
    return [path.slice(0, -4), path];
  }
  if (path.endsWith(".jsonl")) {
    return [path, `${path}.zst`];
  }
  return [path];
}

function rolloutArtifactCandidates(
  codexHome: string,
  rolloutPath: string,
): string[] {
  if (rolloutPath.length === 0) return [];
  const resolvedRolloutPath = resolve(rolloutPath);
  const activeRoot = resolve(codexHome, CODEX_ACTIVE_SESSIONS_SUBDIR);
  const archivedRoot = resolve(codexHome, CODEX_ARCHIVED_SESSIONS_SUBDIR);
  const roots = [activeRoot, archivedRoot];
  const containingRoot = roots.find((root) =>
    isPathWithin(root, resolvedRolloutPath),
  );
  if (!containingRoot) {
    return rolloutFileVariants(resolvedRolloutPath);
  }
  const relativeRolloutPath = relative(containingRoot, resolvedRolloutPath);
  return roots.flatMap((root) =>
    rolloutFileVariants(resolve(root, relativeRolloutPath)),
  );
}

function threadScopedDirectoryEntries(
  directory: string,
  threadId: string,
): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter(
      (fileName) =>
        fileName === `${threadId}.lock` || fileName.startsWith(`${threadId}.`),
    )
    .map((fileName) => resolve(directory, fileName));
}

function existingCodexArtifactPaths(args: {
  codexHome: string;
  records: readonly CodexSessionRecordForWorkspace[];
}): string[] {
  const candidates = new Set<string>();
  for (const record of args.records) {
    for (const path of rolloutArtifactCandidates(
      args.codexHome,
      record.rolloutPath,
    )) {
      candidates.add(path);
    }
    for (const path of threadScopedDirectoryEntries(
      resolve(args.codexHome, CODEX_WRITER_LOCKS_SUBDIR),
      record.id,
    )) {
      candidates.add(path);
    }
    for (const path of threadScopedDirectoryEntries(
      resolve(args.codexHome, CODEX_SHELL_SNAPSHOTS_SUBDIR),
      record.id,
    )) {
      candidates.add(path);
    }
  }
  return [...candidates].filter(existsSync).sort();
}

function removeCodexThreadPrivateArtifacts(args: {
  codexHome: string;
  records: readonly CodexSessionRecordForWorkspace[];
}): void {
  for (const record of args.records) {
    for (const path of [
      ...threadScopedDirectoryEntries(
        resolve(args.codexHome, CODEX_WRITER_LOCKS_SUBDIR),
        record.id,
      ),
      ...threadScopedDirectoryEntries(
        resolve(args.codexHome, CODEX_SHELL_SNAPSHOTS_SUBDIR),
        record.id,
      ),
    ]) {
      rmSync(path, { force: true });
    }
  }
}

function resolveDefaultCodexHome(): string {
  const configured = process.env.CODEX_HOME?.trim();
  return resolve(configured || join(homedir(), ".codex"));
}

function resolveDefaultCodexSqliteHome(codexHome: string): string {
  const configured = process.env.CODEX_SQLITE_HOME?.trim();
  return resolve(configured || codexHome);
}

function resolveDefaultCodexSessionStateHome(codexHome: string): string {
  const configured = process.env.CODEX_SESSION_STATE_HOME?.trim();
  return resolve(configured || codexHome);
}

function resolveDefaultClaudeConfigDir(): string {
  const configured = process.env.CLAUDE_CONFIG_DIR?.trim();
  return resolve(configured || join(homedir(), ".claude"));
}

export function resolveClaudeProjectSessionDirectory(args: {
  claudeConfigDir: string;
  workspace: string;
}): string {
  const canonicalWorkspace = realpathSync(resolve(args.workspace));
  const projectKey = canonicalWorkspace.replaceAll(/[^a-zA-Z0-9]/gu, "-");
  if (projectKey.length > CLAUDE_PROJECT_KEY_MAX_LENGTH) {
    throw new Error(
      `Claude test Workspace path is too long for an exact project mapping: ${canonicalWorkspace}`,
    );
  }
  return resolve(args.claudeConfigDir, "projects", projectKey);
}

function cleanupErrorMessage(label: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `${label}: ${message}`;
}

export async function cleanupProviderSessionArtifactsWithDelete(
  args: CleanupProviderSessionArtifactsWithDeleteArgs,
): Promise<ProviderSessionCleanupResult> {
  const exactWorkspace = resolve(args.workspace);
  const cleanupErrors: string[] = [];
  let claudeProjectDirectory: string | null = null;
  let codexRecords: CodexSessionRecordForWorkspace[] = [];
  let codexDeleteAttemptCount = 0;
  let codexDeleteErrorCount = 0;

  try {
    claudeProjectDirectory = resolveClaudeProjectSessionDirectory({
      claudeConfigDir: args.claudeConfigDir,
      workspace: exactWorkspace,
    });
  } catch (error) {
    cleanupErrors.push(
      cleanupErrorMessage("Failed to resolve Claude project Session", error),
    );
  }

  try {
    codexRecords = listCodexSessionsForWorkspace({
      codexHome: args.codexHome,
      codexSqliteHome: args.codexSqliteHome ?? args.codexHome,
      workspace: exactWorkspace,
    });
  } catch (error) {
    cleanupErrors.push(
      cleanupErrorMessage("Failed to list exact Codex Sessions", error),
    );
  }

  let pendingCodexRecords = codexRecords;
  const deletedCodexRecords: CodexSessionRecordForWorkspace[] = [];
  const codexDeleteErrors = new Map<string, unknown>();
  while (pendingCodexRecords.length > 0) {
    const failedRecords: CodexSessionRecordForWorkspace[] = [];
    let successfulDeleteCount = 0;
    for (const record of pendingCodexRecords) {
      codexDeleteAttemptCount += 1;
      try {
        await args.deleteCodexThread(record);
        codexDeleteErrors.delete(record.id);
        deletedCodexRecords.push(record);
        successfulDeleteCount += 1;
      } catch (error) {
        codexDeleteErrors.set(record.id, error);
        failedRecords.push(record);
      }
    }
    pendingCodexRecords = failedRecords;
    if (successfulDeleteCount === 0) break;
  }
  codexDeleteErrorCount = pendingCodexRecords.length;
  for (const record of pendingCodexRecords) {
    cleanupErrors.push(
      cleanupErrorMessage(
        `Failed to permanently delete Codex Session ${record.id}`,
        codexDeleteErrors.get(record.id),
      ),
    );
  }

  if (args.finishCodexDelete !== undefined) {
    try {
      await args.finishCodexDelete();
    } catch (error) {
      cleanupErrors.push(
        cleanupErrorMessage("Failed to close Codex cleanup runtime", error),
      );
    }
  }

  try {
    removeCodexThreadPrivateArtifacts({
      codexHome: args.codexSessionStateHome ?? args.codexHome,
      records: deletedCodexRecords,
    });
  } catch (error) {
    cleanupErrors.push(
      cleanupErrorMessage(
        "Failed to remove Codex thread-private artifacts",
        error,
      ),
    );
  }

  let matchingCodexSessionCount: number | null = null;
  let remainingCodexRecords: CodexSessionRecordForWorkspace[] = [];
  try {
    remainingCodexRecords = listCodexSessionsForWorkspace({
      codexHome: args.codexHome,
      codexSqliteHome: args.codexSqliteHome ?? args.codexHome,
      workspace: exactWorkspace,
    });
    matchingCodexSessionCount = remainingCodexRecords.length;
  } catch (error) {
    cleanupErrors.push(
      cleanupErrorMessage("Failed to verify Codex Session database", error),
    );
  }

  let remainingCodexArtifactPaths: string[] = [];
  try {
    remainingCodexArtifactPaths = existingCodexArtifactPaths({
      codexHome: args.codexSessionStateHome ?? args.codexHome,
      records: [...codexRecords, ...remainingCodexRecords],
    });
  } catch (error) {
    cleanupErrors.push(
      cleanupErrorMessage("Failed to verify Codex physical artifacts", error),
    );
  }

  if (claudeProjectDirectory !== null) {
    try {
      rmSync(claudeProjectDirectory, { recursive: true, force: true });
    } catch (error) {
      cleanupErrors.push(
        cleanupErrorMessage("Failed to delete Claude project Session", error),
      );
    }
  }

  if (
    args.removeWorkspace &&
    cleanupErrors.length === 0 &&
    matchingCodexSessionCount === 0 &&
    remainingCodexArtifactPaths.length === 0
  ) {
    try {
      rmSync(exactWorkspace, { recursive: true, force: true });
    } catch (error) {
      cleanupErrors.push(
        cleanupErrorMessage("Failed to delete Provider test Workspace", error),
      );
    }
  }

  return {
    claudeProjectDirectory,
    claudeProjectDirectoryRemoved:
      claudeProjectDirectory !== null && !existsSync(claudeProjectDirectory),
    cleanupErrors,
    codexDeleteAttemptCount,
    codexDeleteErrorCount,
    matchingCodexSessionCount,
    remainingCodexArtifactPaths,
    scenarioDirectoryRemoved:
      !args.removeWorkspace || !existsSync(exactWorkspace),
  };
}

export async function cleanupProviderSessionArtifacts(
  args: CleanupProviderSessionArtifactsArgs,
): Promise<ProviderSessionCleanupResult> {
  const codexHome = resolve(args.codexHome ?? resolveDefaultCodexHome());
  const codexSqliteHome = resolve(
    args.codexSqliteHome ?? resolveDefaultCodexSqliteHome(codexHome),
  );
  const codexSessionStateHome = resolve(
    args.codexSessionStateHome ??
      resolveDefaultCodexSessionStateHome(codexHome),
  );
  const cleanupRuntime: { current: AgentRuntime | null } = { current: null };
  let result: ProviderSessionCleanupResult | null = null;
  try {
    result = await cleanupProviderSessionArtifactsWithDelete({
      claudeConfigDir: resolve(
        args.claudeConfigDir ?? resolveDefaultClaudeConfigDir(),
      ),
      codexHome,
      codexSessionStateHome,
      codexSqliteHome,
      deleteCodexThread: async (record) => {
        cleanupRuntime.current ??= createAgentRuntime({
          ...(args.codexAppServerPath !== undefined
            ? { codexAppServerPath: args.codexAppServerPath }
            : {}),
          ...(args.codexCliPath !== undefined
            ? { codexCliPath: args.codexCliPath }
            : {}),
          codexSqliteHome,
          env: {
            CODEX_HOME: codexHome,
            CODEX_SESSION_STATE_HOME: codexSessionStateHome,
            CODEX_SQLITE_HOME: codexSqliteHome,
            OPENAI_API_KEY: "",
          },
          onEvent: () => {},
          onInteractiveRequest: async () => {
            throw new Error(
              "Provider Session cleanup must not request interactive input",
            );
          },
          onToolCall: async () => ({
            contentItems: [
              {
                type: "inputText",
                text: "Provider Session cleanup does not execute tools",
              },
            ],
            success: false,
          }),
          workspacePath: resolve(args.workspace),
        });
        await cleanupRuntime.current.deleteThread({
          bridgeLaunch: resolveIntegrationBridgeLaunch("codex"),
          providerId: "codex",
          providerThreadId: record.id,
          threadId: `provider-session-cleanup-${randomUUID()}`,
        });
      },
      finishCodexDelete: async () => {
        const runtime = cleanupRuntime.current;
        cleanupRuntime.current = null;
        if (runtime !== null) await runtime.shutdown();
      },
      removeWorkspace: args.removeWorkspace,
      workspace: args.workspace,
    });
  } finally {
    if (cleanupRuntime.current !== null) {
      const runtime = cleanupRuntime.current;
      cleanupRuntime.current = null;
      try {
        await runtime.shutdown();
      } catch (error) {
        if (result !== null) {
          result.cleanupErrors.push(
            cleanupErrorMessage("Failed to close Codex cleanup runtime", error),
          );
        } else {
          throw error;
        }
      }
    }
  }
  if (result === null) {
    throw new Error("Provider Session cleanup returned no result");
  }
  return result;
}

export async function cleanupProviderSessionWorkspace(args: {
  appServerPath?: string;
  claudeConfigDir?: string;
  codexCliPath?: string;
  codexHome: string;
  codexSessionStateHome?: string;
  codexSqliteHome?: string;
  repositoryRoot: string;
  workspace: ProviderSessionWorkspace;
}): Promise<ProviderSessionCleanupResult> {
  assertApprovedProviderSessionWorkspaceLocation({
    approvedRoot: args.workspace.approvedRoot,
    sourceCheckout: args.repositoryRoot,
    workspace: args.workspace.path,
  });
  return cleanupProviderSessionArtifacts({
    ...(args.claudeConfigDir !== undefined
      ? { claudeConfigDir: args.claudeConfigDir }
      : {}),
    ...(args.appServerPath !== undefined
      ? { codexAppServerPath: args.appServerPath }
      : {}),
    ...(args.codexCliPath !== undefined
      ? { codexCliPath: args.codexCliPath }
      : {}),
    codexHome: args.codexHome,
    ...(args.codexSessionStateHome !== undefined
      ? { codexSessionStateHome: args.codexSessionStateHome }
      : {}),
    ...(args.codexSqliteHome !== undefined
      ? { codexSqliteHome: args.codexSqliteHome }
      : {}),
    removeWorkspace: true,
    workspace: args.workspace.path,
  });
}

export function assertProviderSessionCleanupSucceeded(
  result: ProviderSessionCleanupResult,
): void {
  if (result.cleanupErrors.length > 0) {
    throw new Error(
      `Provider Session cleanup failed:\n${result.cleanupErrors.join("\n")}`,
    );
  }
  if (result.codexDeleteErrorCount !== 0) {
    throw new Error(
      `${result.codexDeleteErrorCount} Codex Session delete requests failed`,
    );
  }
  if (result.matchingCodexSessionCount !== 0) {
    throw new Error(
      `${result.matchingCodexSessionCount ?? "unknown"} Codex Session database records remain for the scenario`,
    );
  }
  if (result.remainingCodexArtifactPaths.length > 0) {
    throw new Error(
      `Codex Session physical artifacts remain:\n${result.remainingCodexArtifactPaths.join("\n")}`,
    );
  }
  if (!result.claudeProjectDirectoryRemoved) {
    throw new Error("Claude project Session directory was not removed");
  }
  if (!result.scenarioDirectoryRemoved) {
    throw new Error("Provider test Workspace was not removed");
  }
}
