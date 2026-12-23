import {
  execFile as execFileCallback,
  spawn as spawnProcess,
} from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import { createInterface } from "node:readline";
import path from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ThreadEventRow } from "@bb/domain";
import {
  createPublicApiClient,
  projectResponseSchema,
} from "@bb/server-contract";
import { describe, expect, it } from "vitest";
import {
  createHostThread,
  createProject,
  deleteProject,
  forkThread,
  getThreadEvents,
  getThreadOutput,
} from "../helpers/api.js";
import { waitForThreadStatus } from "../helpers/assertions.js";

const execFile = promisify(execFileCallback);
const LIVE_GATE = process.env.BB_RUN_GROK_ISOLATION_GATE === "1";
const GATE_TIMEOUT_MS = 15 * 60_000;
const POLL_INTERVAL_MS = 250;
const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ALLOWED_REMOTE_SSH_HOST = process.env.BB_GROK_SSH_HOST?.trim() || "remote-host";

type GateMode = "local" | "uts";
type JsonRecord = Record<string, unknown>;

const GROK_ENGINE_MANIFEST_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../docs/GROK_ENGINE_BUILD_MANIFEST.yaml",
);
const LIVE_WORKSPACE_SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../scripts/live-workspace",
);
const GROK_ENGINE_PLATFORM_BY_MODE: Record<GateMode, string> = {
  local: "aarch64-apple-darwin",
  uts: "x86_64-unknown-linux-gnu",
};

type PublicApiClient = ReturnType<typeof createPublicApiClient>;

export interface GrokEngineArtifact {
  binary: string;
  modifiedCommit: string;
  platform: string;
  sha256: string;
  version: string;
}

export interface GrokIsolationGateConfig {
  engine: GrokEngineArtifact;
  enginePath: string;
  evidencePath: string;
  grokHome: string;
  hostId: string;
  mode: GateMode;
  model: string;
  projectSourcePath: string;
  serverUrl: string;
  sessionStateHome: string;
  sessionStateRoot: string;
  sshHost: string | null;
  runId: string;
  workspacePath: string;
  workspaceRoot: string;
}

export interface GrokHistoryBase {
  inclusivePromptIndex: number | null;
  sessionId: string;
  sourceCwd: string;
}

export interface GrokSessionSummary {
  cacheSessionId: string | null;
  cwd: string;
  grokHome: string | null;
  historyBase: GrokHistoryBase | null;
  id: string;
  parentSessionId: string | null;
  sessionKind: string | null;
}

export interface GrokSessionRecord extends GrokSessionSummary {
  directoryPath: string;
  summaryPath: string;
}

export interface ExecutionIdentity {
  providerSessionId: string | null;
  providerThreadId: string;
}

export interface IdentityEventLike {
  data: Record<string, unknown>;
  type: string;
}

export interface CleanupBoundary {
  approvedRoot: string;
  candidate: string;
  sourceCheckout?: string;
}

interface Probe {
  ensureDirectory(pathname: string): Promise<void>;
  exists(pathname: string): Promise<boolean>;
  isDirectory(pathname: string): Promise<boolean>;
  listFiles(root: string): Promise<string[]>;
  listSummaryFiles(root: string): Promise<string[]>;
  readNativeSearchIndex(
    pathname: string,
    workspacePath: string,
    sessionIds: readonly string[],
  ): Promise<NativeSearchIndexCounts>;
  readText(pathname: string): Promise<string>;
  removePath(pathname: string): Promise<void>;
  removeWorkspacePath(pathname: string): Promise<void>;
  verifyGitRepository(pathname: string): Promise<void>;
}

interface GateEvidence {
  bbCommit: string;
  model: string;
  reasoningLevel: "low";
  completedAt: string;
  engine: {
    expected: GrokEngineArtifact;
    path: string;
    sha256: string | null;
    version: string | null;
  };
  host: {
    daemon: HostProcessProbe | null;
    runtimeEnvironment: {
      root: Record<string, string> | null;
      child: Record<string, string> | null;
    };
  };
  child: {
    bbThreadId: string;
    execution: ExecutionIdentity;
    native: GrokSessionRecord;
  } | null;
  cleanup: {
    failures: string[];
    nativeDeleteMethod: string;
    nativeDeleteSessionIds: string[];
    nativeDeleteVerified: boolean;
    nativeRemainingFilePaths: string[];
    nativeRemainingGlobalFilePaths: string[];
    nativeRemainingSessionFilePaths: string[];
    nativeRemainingSummaryPaths: string[];
    nativeRemainingWorkspaceRecordIds: string[];
    officialWorkspaceRecords: number;
    projectDeleted: boolean;
    remainingProviderPids: number[];
    threadDeleted: {
      child: boolean;
      root: boolean;
    };
    sessionStateHomeRemoved: boolean;
    workspaceRemoved: boolean;
  };
  failures: string[];
  mode: GateMode;
  root: {
    bbThreadId: string;
    execution: ExecutionIdentity;
    native: GrokSessionRecord;
  } | null;
  runId: string;
  serverUrl: string;
  workspacePath: string;
}

interface CleanupAttempt {
  evidence: GateEvidence["cleanup"];
  failures: string[];
}

interface HostProcessProbe {
  command: string;
  enginePath: string;
  pid: number;
  sessionStateHome: string;
}

export interface NativeSearchIndexCounts {
  ownedSessionDocs: number;
  ownedSessionDocsFts: number;
  sessionDocs: number;
  sessionDocsFts: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function processEnvironmentValue(
  line: string,
  name: string,
): string | undefined {
  return line.match(
    new RegExp(`(?:^|\\s)${escapeRegExp(name)}=([^\\s]+)`, "u"),
  )?.[1];
}

function processPid(line: string): number | null {
  const pid = Number(line.match(/^(\d+)\s+/u)?.[1]);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

function hasExecutable(line: string, executable: string): boolean {
  return new RegExp(
    `(?:^|\\s)(?:[^\\s=]+/)?${escapeRegExp(executable)}(?=\\s|$)`,
    "u",
  ).test(line);
}

function commandTokens(line: string): string[] {
  return line
    .trim()
    .replace(/^\d+\s+/u, "")
    .split(/\s+/u)
    .filter(Boolean);
}

function hasHostDaemonEntrypoint(line: string): boolean {
  const tokens = commandTokens(line);
  const executable = tokens[0] ?? "";
  const basename = path.basename(executable);
  if (basename === "host-daemon") return true;
  if (basename !== "node") return false;
  return tokens
    .slice(1)
    .some(
      (token) =>
        !token.includes("=") &&
        (/(?:^|\/)bb-host-daemon\.js$/u.test(token) ||
          /(?:^|\/)host-daemon\/(?:dist|src)\/index\.(?:js|ts)$/u.test(token)),
    );
}

function hasProviderCommand(line: string, binary: string): boolean {
  const tokens = commandTokens(line);
  return (
    path.basename(tokens[0] ?? "") === binary &&
    tokens[1] === "agent" &&
    tokens[2] === "stdio"
  );
}

export function redactProcessCommand(
  line: string,
  executable: string,
  args: readonly string[] = [],
): string {
  return hasExecutable(line, executable)
    ? [executable, ...args].join(" ")
    : "<redacted>";
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function optionalString(value: unknown, label: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return requiredString(value, label);
}

function absolutePath(value: unknown, label: string): string {
  const resolved = path.resolve(requiredString(value, label));
  if (!path.isAbsolute(resolved)) {
    throw new Error(`${label} must be absolute`);
  }
  return resolved;
}

function manifestBlockLines(manifest: string, name: string): string[] {
  const lines = manifest.split(/\r?\n/u);
  const start = lines.findIndex((line) => line === `${name}:`);
  if (start < 0) {
    throw new Error(`GROK_ENGINE_BUILD_MANIFEST.yaml has no ${name} block`);
  }
  const block: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.length > 0 && !line.startsWith(" ")) break;
    block.push(line);
  }
  if (block.length === 0) {
    throw new Error(
      `GROK_ENGINE_BUILD_MANIFEST.yaml has an empty ${name} block`,
    );
  }
  return block;
}

function requiredManifestValue(lines: readonly string[], key: string): string {
  const prefix = `${key}:`;
  const line = lines.find((candidate) => candidate.startsWith(prefix));
  const raw = line?.slice(prefix.length).trim();
  if (raw === undefined || raw === "") {
    throw new Error(`GROK_ENGINE_BUILD_MANIFEST.yaml has no ${key} value`);
  }
  return raw.replace(/^(['"])(.*)\1$/u, "$2");
}

function remoteArtifactEntries(manifest: string): string[][] {
  const entries: string[][] = [];
  let current: string[] | null = null;
  for (const line of manifestBlockLines(manifest, "remote_artifacts")) {
    if (line.startsWith("  - ")) {
      current = [line.slice("  - ".length)];
      entries.push(current);
    } else if (current !== null && line.startsWith("    ")) {
      current.push(line.slice(4));
    }
  }
  if (entries.length === 0) {
    throw new Error(
      "GROK_ENGINE_BUILD_MANIFEST.yaml has no remote artifact entries",
    );
  }
  return entries;
}

export function loadGrokEngineArtifact(
  manifest: string,
  mode: GateMode,
): GrokEngineArtifact {
  const engineLines = manifestBlockLines(manifest, "engine").map((line) =>
    line.slice(2),
  );
  const modifiedCommit = requiredManifestValue(engineLines, "modified_commit");
  const candidates =
    mode === "local"
      ? [manifestBlockLines(manifest, "artifact").map((line) => line.slice(2))]
      : remoteArtifactEntries(manifest);
  const matching = candidates.filter(
    (entry) =>
      requiredManifestValue(entry, "platform") ===
      GROK_ENGINE_PLATFORM_BY_MODE[mode],
  );
  if (matching.length !== 1) {
    throw new Error(
      `GROK_ENGINE_BUILD_MANIFEST.yaml must have exactly one ${GROK_ENGINE_PLATFORM_BY_MODE[mode]} artifact`,
    );
  }
  const artifact = matching[0];
  if (artifact === undefined) {
    throw new Error("Missing selected Grok engine artifact");
  }
  const artifactCommit = requiredManifestValue(artifact, "modified_commit");
  if (artifactCommit !== modifiedCommit) {
    throw new Error(
      "GROK_ENGINE_BUILD_MANIFEST.yaml engine and selected artifact modified commits differ",
    );
  }
  const sha256 = requiredManifestValue(artifact, "sha256");
  if (!/^[a-f0-9]{64}$/u.test(sha256)) {
    throw new Error("GROK_ENGINE_BUILD_MANIFEST.yaml sha256 must be hex");
  }
  return {
    binary: path.basename(requiredManifestValue(artifact, "binary")),
    modifiedCommit,
    platform: requiredManifestValue(artifact, "platform"),
    sha256,
    version: requiredManifestValue(artifact, "version"),
  };
}

function isStrictChild(parent: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return (
    relative !== "" &&
    !relative.startsWith(`..${path.sep}`) &&
    relative !== ".." &&
    !path.isAbsolute(relative)
  );
}

export function isCleanupPathWithinApprovedRoot(
  args: CleanupBoundary,
): boolean {
  const approvedRoot = path.resolve(args.approvedRoot);
  const candidate = path.resolve(args.candidate);
  if (!isStrictChild(approvedRoot, candidate)) {
    return false;
  }
  if (args.sourceCheckout === undefined) {
    return true;
  }
  const sourceCheckout = path.resolve(args.sourceCheckout);
  return (
    candidate !== sourceCheckout && !isStrictChild(sourceCheckout, candidate)
  );
}

export function requiredV4RunId(env: NodeJS.ProcessEnv): string {
  const runId = requiredString(env.BB_GROK_GATE_RUN_ID, "BB_GROK_GATE_RUN_ID");
  if (!UUID_V4_PATTERN.test(runId)) {
    throw new Error("BB_GROK_GATE_RUN_ID must be a version-4 UUID");
  }
  return runId;
}

function requiredChildPath(
  env: NodeJS.ProcessEnv,
  valueName: string,
  rootName: string,
  runId: string,
): { root: string; value: string } {
  const root = absolutePath(env[rootName], rootName);
  const value = absolutePath(env[valueName], valueName);
  const expected = path.join(root, runId);
  if (value !== expected) {
    throw new Error(`${valueName} must equal ${expected}`);
  }
  return { root, value };
}

export function resolveGrokIsolationGateConfig(
  env: NodeJS.ProcessEnv,
): GrokIsolationGateConfig {
  const mode = requiredString(
    env.BB_GROK_ISOLATION_MODE,
    "BB_GROK_ISOLATION_MODE",
  );
  if (mode !== "local" && mode !== "uts") {
    throw new Error("BB_GROK_ISOLATION_MODE must be local or uts");
  }
  const runId = requiredV4RunId(env);
  const sessionState = requiredChildPath(
    env,
    "BB_GROK_SESSION_STATE_HOME",
    "BB_GROK_SESSION_STATE_ROOT",
    runId,
  );
  const workspace =
    mode === "uts"
      ? requiredChildPath(
          env,
          "BB_GROK_WORKSPACE_PATH",
          "BB_GROK_WORKSPACE_ROOT",
          runId,
        )
      : {
          root: absolutePath(
            env.BB_GROK_WORKSPACE_ROOT,
            "BB_GROK_WORKSPACE_ROOT",
          ),
          value: absolutePath(
            env.BB_GROK_WORKSPACE_PATH,
            "BB_GROK_WORKSPACE_PATH",
          ),
        };
  if (path.dirname(workspace.value) !== workspace.root) {
    throw new Error(
      "BB_GROK_WORKSPACE_PATH must be a direct child of BB_GROK_WORKSPACE_ROOT",
    );
  }
  const sshHost = optionalString(env.BB_GROK_SSH_HOST, "BB_GROK_SSH_HOST");
  if (mode === "uts" && sshHost !== ALLOWED_REMOTE_SSH_HOST) {
    throw new Error(
      `BB_GROK_SSH_HOST must equal ${ALLOWED_REMOTE_SSH_HOST} in remote mode`,
    );
  }
  if (mode === "local" && sshHost !== null) {
    throw new Error("BB_GROK_SSH_HOST must be unset in local mode");
  }
  const projectSourcePath = absolutePath(
    env.BB_GROK_PROJECT_SOURCE_PATH,
    "BB_GROK_PROJECT_SOURCE_PATH",
  );
  const grokHome = absolutePath(env.BB_GROK_GROK_HOME, "BB_GROK_GROK_HOME");
  const enginePath = absolutePath(env.BB_GROK_CLI_PATH, "BB_GROK_CLI_PATH");
  const engine = loadGrokEngineArtifact(
    readFileSync(GROK_ENGINE_MANIFEST_PATH, "utf8"),
    mode,
  );
  if (path.basename(enginePath) !== engine.binary) {
    throw new Error(
      `BB_GROK_CLI_PATH must end with the manifest binary ${engine.binary}`,
    );
  }
  const evidencePath = absolutePath(
    env.BB_GROK_GATE_EVIDENCE_PATH,
    "BB_GROK_GATE_EVIDENCE_PATH",
  );
  if (projectSourcePath === workspace.value) {
    throw new Error(
      "BB_GROK_PROJECT_SOURCE_PATH must not equal BB_GROK_WORKSPACE_PATH",
    );
  }
  if (
    isStrictChild(workspace.root, projectSourcePath) ||
    isStrictChild(sessionState.root, grokHome) ||
    isStrictChild(grokHome, sessionState.root) ||
    isStrictChild(workspace.root, grokHome) ||
    isStrictChild(grokHome, workspace.root) ||
    isStrictChild(sessionState.root, workspace.root) ||
    isStrictChild(workspace.root, sessionState.root)
  ) {
    throw new Error(
      "Grok official home and the per-run session/workspace roots must be separate",
    );
  }
  return {
    engine,
    enginePath,
    evidencePath,
    grokHome,
    hostId: requiredString(env.BB_GROK_HOST_ID, "BB_GROK_HOST_ID"),
    mode,
    model: requiredString(env.BB_GROK_MODEL, "BB_GROK_MODEL"),
    projectSourcePath,
    serverUrl: requiredString(env.BB_SERVER_URL, "BB_SERVER_URL"),
    sessionStateHome: sessionState.value,
    sessionStateRoot: sessionState.root,
    sshHost,
    runId,
    workspacePath: workspace.value,
    workspaceRoot: workspace.root,
  };
}

function requiredRecord(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value;
}

function requiredNullableString(
  record: JsonRecord,
  key: string,
  label: string,
): string | null {
  if (!(key in record) || record[key] === null) {
    return null;
  }
  return requiredString(record[key], label);
}

export function parseGrokSessionSummary(value: unknown): GrokSessionSummary {
  const summary = requiredRecord(value, "Grok session summary");
  const info = requiredRecord(summary.info, "Grok session summary.info");
  const id = requiredString(info.id, "Grok session summary.info.id");
  const cwd = requiredString(info.cwd, "Grok session summary.info.cwd");
  const parentSessionId = requiredNullableString(
    summary,
    "parent_session_id",
    "Grok session summary.parent_session_id",
  );
  const cacheSessionId = requiredNullableString(
    summary,
    "cache_session_id",
    "Grok session summary.cache_session_id",
  );
  const grokHome = requiredNullableString(
    summary,
    "grok_home",
    "Grok session summary.grok_home",
  );
  const sessionKind = requiredNullableString(
    summary,
    "session_kind",
    "Grok session summary.session_kind",
  );
  let historyBase: GrokHistoryBase | null = null;
  if (summary.history_base !== undefined && summary.history_base !== null) {
    const base = requiredRecord(
      summary.history_base,
      "Grok session summary.history_base",
    );
    const inclusivePromptIndexValue = base.inclusivePromptIndex;
    const inclusivePromptIndex =
      inclusivePromptIndexValue === undefined ||
      inclusivePromptIndexValue === null
        ? null
        : typeof inclusivePromptIndexValue === "number" &&
            Number.isInteger(inclusivePromptIndexValue) &&
            inclusivePromptIndexValue >= 0
          ? inclusivePromptIndexValue
          : null;
    if (
      inclusivePromptIndexValue !== undefined &&
      inclusivePromptIndexValue !== null &&
      inclusivePromptIndex === null
    ) {
      throw new Error(
        "Grok session summary.history_base.inclusivePromptIndex must be a non-negative integer or null",
      );
    }
    historyBase = {
      inclusivePromptIndex,
      sessionId: requiredString(
        base.sessionId,
        "Grok session summary.history_base.sessionId",
      ),
      sourceCwd: requiredString(
        base.sourceCwd,
        "Grok session summary.history_base.sourceCwd",
      ),
    };
  }
  return {
    cacheSessionId,
    cwd,
    grokHome,
    historyBase,
    id,
    parentSessionId,
    sessionKind,
  };
}

export function extractExecutionIdentity(
  events: readonly IdentityEventLike[],
  label: string,
): ExecutionIdentity {
  const identity = [...events]
    .reverse()
    .find((event) => event.type === "thread/identity");
  if (identity === undefined) {
    throw new Error(`${label} has no thread/identity event`);
  }
  const providerThreadId = requiredString(
    identity.data.providerThreadId,
    `${label}.providerThreadId`,
  );
  const providerSessionId = optionalString(
    identity.data.providerSessionId,
    `${label}.providerSessionId`,
  );
  return { providerSessionId, providerThreadId };
}

function assertRuntimeEnvironment(
  events: readonly IdentityEventLike[],
  execution: ExecutionIdentity,
  config: Pick<GrokIsolationGateConfig, "sessionStateHome" | "enginePath">,
): Record<string, string> {
  const event = [...events]
    .reverse()
    .find(
      (row) =>
        row.type === "provider.env-resolved" &&
        row.data.providerThreadId === execution.providerThreadId,
    );
  const entries = event?.data.entries;
  if (!Array.isArray(entries))
    throw new Error("Grok Execution has no resolved runtime environment");
  const expected = {
    GROK_SESSION_STATE_HOME: config.sessionStateHome,
    BB_GROK_CLI_PATH: config.enginePath,
  };
  for (const [name, value] of Object.entries(expected)) {
    if (
      !entries.some(
        (entry) =>
          isRecord(entry) && entry.name === name && entry.value === value,
      )
    ) {
      throw new Error(
        `Grok runtime environment does not match configured ${name}`,
      );
    }
  }
  return expected;
}

function toIdentityEventLike(event: ThreadEventRow): IdentityEventLike {
  return { data: event.data, type: event.type };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function escapeSql(value: string): string {
  return value.replaceAll("'", "''");
}

function nativeSearchIndexQuery(
  workspacePath: string,
  sessionIds: readonly string[],
): string {
  const ownedIds = [...new Set(sessionIds)]
    .filter((sessionId) => sessionId.trim() !== "")
    .map((sessionId) => `'${escapeSql(sessionId)}'`);
  const ownedPredicate = [
    `d.cwd = '${escapeSql(workspacePath)}'`,
    ...(ownedIds.length > 0
      ? [`d.session_id IN (${ownedIds.join(", ")})`]
      : []),
  ].join(" OR ");
  return [
    "SELECT",
    "(SELECT COUNT(*) FROM session_docs) AS session_docs,",
    "(SELECT COUNT(*) FROM session_docs_fts) AS session_docs_fts,",
    `(SELECT COUNT(*) FROM session_docs d WHERE ${ownedPredicate}) AS owned_session_docs,`,
    `(SELECT COUNT(*) FROM session_docs_fts f JOIN session_docs d ON d.rowid = f.rowid WHERE ${ownedPredicate}) AS owned_session_docs_fts;`,
  ].join(" ");
}

function requiredCount(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Native search index ${label} count is invalid`);
  }
  return value;
}

export function parseNativeSearchIndexCounts(
  output: string,
): NativeSearchIndexCounts {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.trim());
  } catch {
    throw new Error("Native search index query did not return JSON");
  }
  if (!Array.isArray(parsed) || parsed.length !== 1) {
    throw new Error("Native search index query returned an invalid row count");
  }
  const row = parsed[0];
  if (!isRecord(row)) {
    throw new Error("Native search index query returned an invalid row");
  }
  return {
    ownedSessionDocs: requiredCount(
      row.owned_session_docs,
      "owned session_docs",
    ),
    ownedSessionDocsFts: requiredCount(
      row.owned_session_docs_fts,
      "owned session_docs_fts",
    ),
    sessionDocs: requiredCount(row.session_docs, "session_docs"),
    sessionDocsFts: requiredCount(row.session_docs_fts, "session_docs_fts"),
  };
}

export function assertEmptyNativeSearchIndex(
  counts: NativeSearchIndexCounts,
): void {
  if (
    counts.sessionDocs !== 0 ||
    counts.sessionDocsFts !== 0 ||
    counts.ownedSessionDocs !== 0 ||
    counts.ownedSessionDocsFts !== 0
  ) {
    throw new Error(
      "Native session search index is non-empty or still contains an owned record",
    );
  }
}

function nativeSearchIndexFiles(root: string): string[] {
  const database = path.join(root, "sessions", "session_search.sqlite");
  return [database, `${database}-wal`, `${database}-shm`];
}

function nativeSearchIndexReadPath(
  database: string,
  state: { providerProcessesEmpty: boolean; hasSidecars: boolean },
): string {
  if (!state.providerProcessesEmpty || state.hasSidecars) return database;
  const url = pathToFileURL(database);
  url.searchParams.set("mode", "ro");
  url.searchParams.set("immutable", "1");
  return url.href;
}

async function runSsh(sshHost: string, command: string): Promise<string> {
  const result = await execFile("ssh", [sshHost, command], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return result.stdout;
}

async function verifyEngineFingerprint(
  config: GrokIsolationGateConfig,
): Promise<{ sha256: string; version: string }> {
  if (config.mode === "local") {
    const [binary, version] = await Promise.all([
      fs.readFile(config.enginePath),
      execFile(config.enginePath, ["--version"], { encoding: "utf8" }),
    ]);
    return {
      sha256: createHash("sha256").update(binary).digest("hex"),
      version: version.stdout.trim(),
    };
  }
  const output = await runSsh(
    config.sshHost!,
    [
      "set -eu",
      `sha256sum ${shellQuote(config.enginePath)} | awk '{print $1}'`,
      `${shellQuote(config.enginePath)} --version 2>&1`,
    ].join("; "),
  );
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const sha256 = lines[0] ?? "";
  return { sha256, version: lines.slice(1).join("\n") };
}

function assertEngineFingerprint(
  config: GrokIsolationGateConfig,
  actual: { sha256: string; version: string },
): void {
  if (actual.sha256 !== config.engine.sha256) {
    throw new Error(
      `Grok engine sha256 ${actual.sha256} does not match manifest ${config.engine.sha256}`,
    );
  }
  if (!actual.version.includes(config.engine.version)) {
    throw new Error(
      `Grok engine version ${actual.version} does not contain manifest version ${config.engine.version}`,
    );
  }
}

export function parseHostDaemonProbe(
  listing: string,
  config: GrokIsolationGateConfig,
): HostProcessProbe {
  const lines = listing
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        hasHostDaemonEntrypoint(line) &&
        processEnvironmentValue(line, "BB_HOST_ID") === config.hostId &&
        processEnvironmentValue(line, "BB_GROK_CLI_PATH") ===
          config.enginePath &&
        processEnvironmentValue(line, "BB_GROK_SESSION_STATE_HOME") ===
          config.sessionStateHome &&
        !line.includes("ps eww") &&
        !line.includes("grep"),
    );
  if (lines.length === 0) {
    throw new Error(
      `Host has no host-daemon process matching BB_HOST_ID=${config.hostId} and the configured Grok paths`,
    );
  }
  if (lines.length > 1) {
    const pids = lines
      .map(processPid)
      .filter((pid): pid is number => pid !== null);
    throw new Error(
      `Host has multiple host-daemon processes matching BB_HOST_ID=${config.hostId}: PIDs ${pids.join(", ") || "unknown"}`,
    );
  }
  const line = lines[0]!;
  const pid = processPid(line);
  if (pid === null) {
    throw new Error("Host daemon candidate has an invalid PID");
  }
  return {
    command: "host-daemon",
    enginePath: config.enginePath,
    pid,
    sessionStateHome: config.sessionStateHome,
  };
}

function matchingHostProcessLines(
  listing: string,
  config: GrokIsolationGateConfig,
): string[] {
  const binary = path.basename(config.enginePath);
  return listing
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        hasProviderCommand(line, binary) &&
        processEnvironmentValue(line, "GROK_SESSION_STATE_HOME") ===
          config.sessionStateHome &&
        processEnvironmentValue(line, "BB_GROK_CLI_PATH") ===
          config.enginePath &&
        !line.includes("ps eww") &&
        !line.includes("grep"),
    );
}

function parseHostProcessProbes(
  listing: string,
  config: GrokIsolationGateConfig,
): HostProcessProbe[] {
  const binary = path.basename(config.enginePath);
  const lines = matchingHostProcessLines(listing, config);
  return lines.map((line) => {
    const pid = processPid(line);
    if (pid === null) {
      throw new Error("Grok provider candidate has an invalid PID");
    }
    return {
      command: redactProcessCommand(line, binary, ["agent", "stdio"]),
      enginePath: config.enginePath,
      pid,
      sessionStateHome: config.sessionStateHome,
    };
  });
}

function parseHostProcessProbe(
  listing: string,
  config: GrokIsolationGateConfig,
): HostProcessProbe {
  const binary = path.basename(config.enginePath);
  const lines = matchingHostProcessLines(listing, config);
  if (lines.length === 0) {
    throw new Error(
      `Host has no live ${binary} agent stdio process matching the configured Grok paths`,
    );
  }
  if (lines.length > 1) {
    const pids = lines
      .map(processPid)
      .filter((pid): pid is number => pid !== null);
    throw new Error(
      `Host has multiple ${binary} agent stdio processes matching the configured Grok paths: PIDs ${pids.join(", ") || "unknown"}`,
    );
  }
  const line = lines[0]!;
  return parseHostProcessProbes(line, config)[0]!;
}

async function hostProcessListing(
  config: GrokIsolationGateConfig,
): Promise<string> {
  return config.mode === "local"
    ? (
        await execFile("ps", ["eww", "-axo", "pid=,command="], {
          encoding: "utf8",
        })
      ).stdout
    : await runSsh(config.sshHost!, "ps eww -eo pid=,args=");
}

async function inspectHostDaemonProcess(
  config: GrokIsolationGateConfig,
): Promise<HostProcessProbe> {
  return parseHostDaemonProbe(await hostProcessListing(config), config);
}

async function inspectRemainingHostProviderPids(
  config: GrokIsolationGateConfig,
): Promise<number[]> {
  const listing = await hostProcessListing(config);
  return parseHostProcessProbes(listing, config).map((probe) => probe.pid);
}

export function assertLocalWorkspaceReady(
  config: GrokIsolationGateConfig,
  canonicalPath: string,
  files: readonly string[],
): void {
  if (config.mode !== "local") return;
  if (
    canonicalPath !== config.workspacePath ||
    path.dirname(canonicalPath) !== config.workspaceRoot
  ) {
    throw new Error(
      "Local workspace must be the canonical unique child of the configured live-workspace root",
    );
  }
  if (files.length > 0) {
    throw new Error("Local workspace must be empty before the isolation gate");
  }
}

function nativeDeleteMessages(
  sessionIds: readonly string[],
  workspacePath: string,
): JsonRecord[] {
  const messages: JsonRecord[] = [
    {
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        clientCapabilities: {
          fs: {
            readTextFile: false,
            writeTextFile: false,
          },
          terminal: false,
        },
        clientInfo: {
          name: "thinkdeepwide-grok-isolation-gate",
          title: null,
          version: "1",
        },
        protocolVersion: 1,
      },
    },
  ];
  sessionIds.forEach((sessionId, index) => {
    messages.push({
      id: index + 2,
      jsonrpc: "2.0",
      method: "_x.ai/session/delete",
      params: { cwd: workspacePath, kind: "build", sessionId },
    });
  });
  return messages;
}

function parseNativeDeleteResponses(
  output: string,
  sessionIds: readonly string[],
): void {
  const expectedIds = new Set([1, ...sessionIds.map((_, index) => index + 2)]);
  const responses = new Map<number, JsonRecord>();
  for (const line of output.split("\n")) {
    try {
      const value: unknown = JSON.parse(line);
      if (!isRecord(value) || typeof value.id !== "number") continue;
      responses.set(value.id, value);
    } catch {}
  }
  for (const id of expectedIds) {
    const response = responses.get(id);
    if (response === undefined) {
      throw new Error(
        `Grok native delete did not return JSON-RPC response id ${id}; received response ids ${[...responses.keys()].join(", ") || "none"}`,
      );
    }
    if (response.error !== undefined && response.error !== null) {
      throw new Error(`Grok native delete response ${id} returned an error`);
    }
  }
  const initializeResult = responses.get(1)?.result;
  if (!isRecord(initializeResult) || initializeResult.protocolVersion !== 1) {
    throw new Error(
      "Grok native delete initialize response did not negotiate ACP protocol version 1",
    );
  }
  for (const id of expectedIds) {
    if (id === 1) continue;
    const result = responses.get(id)?.result;
    if (!isRecord(result) || result.success !== true) {
      throw new Error(
        `Grok native delete response ${id} did not confirm success`,
      );
    }
  }
}

async function deleteNativeSessions(
  config: GrokIsolationGateConfig,
  sessionIds: readonly string[],
): Promise<void> {
  const uniqueSessionIds = [...new Set(sessionIds)].filter(
    (sessionId) => sessionId.trim() !== "",
  );
  if (uniqueSessionIds.length === 0) return;
  const messages = nativeDeleteMessages(uniqueSessionIds, config.workspacePath);
  const remoteCommand = [
    "env",
    `GROK_HOME=${shellQuote(config.grokHome)}`,
    `GROK_SESSION_STATE_HOME=${shellQuote(config.sessionStateHome)}`,
    "GROK_CHAT_TREE_INHERIT_FORK_SESSION_ID=1",
    `${shellQuote(config.enginePath)} agent stdio`,
  ].join(" ");
  const child =
    config.mode === "uts"
      ? spawnProcess("ssh", [config.sshHost!, remoteCommand], {
          stdio: ["pipe", "pipe", "pipe"],
        })
      : spawnProcess(config.enginePath, ["agent", "stdio"], {
          cwd: config.workspacePath,
          env: {
            ...process.env,
            GROK_CHAT_TREE_INHERIT_FORK_SESSION_ID: "1",
            GROK_HOME: config.grokHome,
            GROK_SESSION_STATE_HOME: config.sessionStateHome,
          },
          stdio: ["pipe", "pipe", "pipe"],
        });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  const output: string[] = [];
  const reader = createInterface({ input: child.stdout! });
  const iterator = reader[Symbol.asyncIterator]();
  const send = (message: JsonRecord): void => {
    child.stdin?.write(`${JSON.stringify(message)}\n`);
  };
  const readResponse = async (id: number): Promise<void> => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      const next = await Promise.race([
        iterator.next(),
        new Promise<IteratorResult<string>>((resolve) =>
          setTimeout(() => resolve({ done: true, value: "" }), remaining),
        ),
      ]);
      if (next.done) {
        throw new Error(
          `Grok native delete process ended before response ${id}; stderr bytes: ${Buffer.byteLength(stderr, "utf8")}`,
        );
      }
      output.push(next.value);
      try {
        const value: unknown = JSON.parse(next.value);
        if (isRecord(value) && value.id === id) return;
      } catch {}
    }
    throw new Error(
      `Timed out waiting for Grok native delete response ${id}; stderr bytes: ${Buffer.byteLength(stderr, "utf8")}`,
    );
  };
  try {
    send(messages[0]!);
    await readResponse(1);
    for (let index = 0; index < uniqueSessionIds.length; index += 1) {
      const message = messages[index + 1]!;
      send(message);
      await readResponse(index + 2);
    }
    child.stdin?.end();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        resolve();
      }, 5_000);
      child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      child.once("error", reject);
    });
  } finally {
    reader.close();
    if (!child.killed) child.kill("SIGTERM");
  }
  parseNativeDeleteResponses(output.join("\n"), uniqueSessionIds);
}

async function localSummaryFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isNodeErrorCode(error, "ENOENT")) {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(entryPath);
      } else if (entry.isFile() && entry.name === "summary.json") {
        files.push(entryPath);
      }
    }
  };
  await visit(root);
  return files.sort();
}

async function localFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isNodeErrorCode(error, "ENOENT")) return;
      throw error;
    }
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(entryPath);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        files.push(entryPath);
      }
    }
  };
  await visit(root);
  return files.sort();
}

function isNodeErrorCode(value: unknown, code: string): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    Reflect.get(value, "code") === code
  );
}

function localProbe(): Probe {
  return {
    async ensureDirectory(pathname): Promise<void> {
      await fs.mkdir(pathname);
    },
    async exists(pathname): Promise<boolean> {
      try {
        await fs.lstat(pathname);
        return true;
      } catch (error) {
        if (isNodeErrorCode(error, "ENOENT")) return false;
        throw error;
      }
    },
    async isDirectory(pathname): Promise<boolean> {
      const stat = await fs.lstat(pathname);
      return stat.isDirectory() && !stat.isSymbolicLink();
    },
    listFiles: localFiles,
    listSummaryFiles: localSummaryFiles,
    async readNativeSearchIndex(
      pathname,
      workspacePath,
      sessionIds,
    ): Promise<NativeSearchIndexCounts> {
      const result = await execFile(
        "sqlite3",
        [
          "-readonly",
          "-json",
          pathname,
          nativeSearchIndexQuery(workspacePath, sessionIds),
        ],
        { encoding: "utf8" },
      );
      return parseNativeSearchIndexCounts(result.stdout);
    },
    async readText(pathname): Promise<string> {
      return fs.readFile(pathname, "utf8");
    },
    async removePath(pathname): Promise<void> {
      await fs.rm(pathname, { recursive: true, force: true });
    },
    async removeWorkspacePath(pathname): Promise<void> {
      await execFile(LIVE_WORKSPACE_SCRIPT_PATH, ["rm", pathname], {
        encoding: "utf8",
      });
    },
    async verifyGitRepository(pathname): Promise<void> {
      await execFile("git", ["-C", pathname, "rev-parse", "--show-toplevel"], {
        encoding: "utf8",
      });
    },
  };
}

function remoteProbe(sshHost: string): Probe {
  return {
    async ensureDirectory(pathname): Promise<void> {
      await runSsh(sshHost, `mkdir -- ${shellQuote(pathname)}`);
    },
    async exists(pathname): Promise<boolean> {
      try {
        await runSsh(
          sshHost,
          `test -e ${shellQuote(pathname)} || test -L ${shellQuote(pathname)}`,
        );
        return true;
      } catch (error) {
        if (isExecExitCode(error, 1)) return false;
        throw error;
      }
    },
    async isDirectory(pathname): Promise<boolean> {
      try {
        await runSsh(
          sshHost,
          `test -d ${shellQuote(pathname)} && test ! -L ${shellQuote(pathname)}`,
        );
        return true;
      } catch (error) {
        if (isExecExitCode(error, 1)) return false;
        throw error;
      }
    },
    async listSummaryFiles(root): Promise<string[]> {
      try {
        const output = await runSsh(
          sshHost,
          `if test -d ${shellQuote(root)}; then find ${shellQuote(root)} -type f -name summary.json -print; fi`,
        );
        return output
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .sort();
      } catch (error) {
        if (isExecExitCode(error, 1)) return [];
        throw error;
      }
    },
    async listFiles(root): Promise<string[]> {
      try {
        const output = await runSsh(
          sshHost,
          `if test -d ${shellQuote(root)}; then find ${shellQuote(root)} \\( -type f -o -type l \\) -print; fi`,
        );
        return output
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .sort();
      } catch (error) {
        if (isExecExitCode(error, 1)) return [];
        throw error;
      }
    },
    async readNativeSearchIndex(
      pathname,
      workspacePath,
      sessionIds,
    ): Promise<NativeSearchIndexCounts> {
      const output = await runSsh(
        sshHost,
        `python3 -c ${shellQuote("import json,sqlite3,sys,pathlib; target=sys.argv[1]; uri=target if target.startswith('file:') else pathlib.Path(target).as_uri()+'?mode=ro'; db=sqlite3.connect(uri,uri=True); db.row_factory=sqlite3.Row; print(json.dumps([dict(row) for row in db.execute(sys.argv[2])]))")} ${shellQuote(pathname)} ${shellQuote(nativeSearchIndexQuery(workspacePath, sessionIds))}`,
      );
      return parseNativeSearchIndexCounts(output);
    },
    readText(pathname): Promise<string> {
      return runSsh(sshHost, `cat -- ${shellQuote(pathname)}`);
    },
    async removePath(pathname): Promise<void> {
      await runSsh(sshHost, `rm -rf -- ${shellQuote(pathname)}`);
    },
    async removeWorkspacePath(pathname): Promise<void> {
      await runSsh(sshHost, `rm -rf -- ${shellQuote(pathname)}`);
    },
    async verifyGitRepository(pathname): Promise<void> {
      await runSsh(
        sshHost,
        `git -C ${shellQuote(pathname)} rev-parse --show-toplevel`,
      );
    },
  };
}

function isExecExitCode(value: unknown, code: number): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    Reflect.get(value, "code") === code
  );
}

async function readRecords(
  probe: Probe,
  root: string,
): Promise<GrokSessionRecord[]> {
  const records: GrokSessionRecord[] = [];
  for (const summaryPath of await probe.listSummaryFiles(root)) {
    const summary = parseGrokSessionSummary(
      JSON.parse(await probe.readText(summaryPath)),
    );
    records.push({
      ...summary,
      directoryPath: path.dirname(summaryPath),
      summaryPath,
    });
  }
  return records.sort((left, right) => left.id.localeCompare(right.id));
}

function recordsForWorkspace(
  records: readonly GrokSessionRecord[],
  workspacePath: string,
): GrokSessionRecord[] {
  return records.filter((record) => record.cwd === workspacePath);
}

const NON_SESSION_GLOBAL_FILE_NAMES = new Set([
  ".lock",
  "coordination.lock",
  "lock",
]);

export function classifyNativeStateFiles(
  root: string,
  files: readonly string[],
  emptySearchIndex = false,
  workspacePath?: string,
): { global: string[]; session: string[] } {
  const global: string[] = [];
  const session: string[] = [];
  const verifiedSearchFiles = new Set(
    emptySearchIndex ? nativeSearchIndexFiles(root) : [],
  );
  for (const file of files) {
    const relative = path.relative(path.resolve(root), path.resolve(file));
    const components = relative.split(path.sep);
    const isGlobalLock =
      components.length === 1 &&
      NON_SESSION_GLOBAL_FILE_NAMES.has(components[0] ?? "");
    const isVerifiedEmptySearchFile = verifiedSearchFiles.has(
      path.resolve(file),
    );
    const isOwnedPromptHistory =
      emptySearchIndex &&
      workspacePath !== undefined &&
      path.resolve(file) ===
        path.join(
          path.resolve(root),
          "sessions",
          encodeURIComponent(workspacePath),
          "prompt_history.jsonl",
        );
    if (isGlobalLock || isVerifiedEmptySearchFile || isOwnedPromptHistory) {
      global.push(file);
    } else {
      session.push(file);
    }
  }
  return { global: global.sort(), session: session.sort() };
}

function assertNoWorkspaceRecords(
  records: readonly GrokSessionRecord[],
  workspacePath: string,
  label: string,
): void {
  const matches = recordsForWorkspace(records, workspacePath);
  if (matches.length > 0) {
    throw new Error(
      `${label} contains ${matches.length} Grok session record(s) for ${workspacePath}: ${matches.map((record) => record.id).join(", ")}`,
    );
  }
}

function assertNativeForkRelationship(
  root: GrokSessionRecord,
  child: GrokSessionRecord,
): void {
  expect(child.parentSessionId).toBe(root.id);
  expect(child.historyBase).toEqual({
    inclusivePromptIndex: null,
    sessionId: root.id,
    sourceCwd: root.cwd,
  });
  expect(child.cacheSessionId).toBe(root.cacheSessionId ?? root.id);
  expect(child.sessionKind).toBe("fork");
}

async function pollUntil<T>(
  read: () => Promise<T>,
  isReady: (value: T) => boolean,
  label: string,
): Promise<T> {
  const deadline = Date.now() + GATE_TIMEOUT_MS;
  let lastValue: T | undefined;
  while (Date.now() <= deadline) {
    lastValue = await read();
    if (isReady(lastValue)) return lastValue;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error(`${label}; last value: ${JSON.stringify(lastValue)}`);
}

async function resourceExists(
  api: PublicApiClient,
  kind: "project" | "thread",
  id: string,
): Promise<boolean> {
  const response =
    kind === "project"
      ? await api.projects[":id"].$get({ param: { id } })
      : await api.threads[":id"].$get({ param: { id } });
  const status = response.status as number;
  if (status === 404) return false;
  if (status !== 200) {
    throw new Error(`GET ${kind} ${id} returned ${response.status}`);
  }
  if (kind === "project") {
    projectResponseSchema.parse(await response.json());
  } else {
    await response.json();
  }
  return true;
}

async function waitForMarker(
  api: PublicApiClient,
  threadId: string,
  marker: string,
): Promise<ThreadEventRow[]> {
  await waitForThreadStatus(api, threadId, "idle", GATE_TIMEOUT_MS);
  await pollUntil(
    async () => getThreadOutput(api, threadId),
    (output) => output?.includes(marker) === true,
    `Thread ${threadId} did not produce marker ${marker}`,
  );
  return getThreadEvents(api, threadId);
}

async function preflight(
  config: GrokIsolationGateConfig,
  probe: Probe,
): Promise<GrokSessionRecord[]> {
  if (!(await probe.isDirectory(config.workspaceRoot))) {
    throw new Error(
      `Workspace root is not a real directory: ${config.workspaceRoot}`,
    );
  }
  if (!(await probe.isDirectory(config.sessionStateRoot))) {
    throw new Error(
      `Session-state root is not a real directory: ${config.sessionStateRoot}`,
    );
  }
  if (!(await probe.isDirectory(config.grokHome))) {
    throw new Error(
      `Official GROK_HOME is not a real directory: ${config.grokHome}`,
    );
  }
  if (config.mode === "local") {
    if (!(await probe.exists(config.workspacePath))) {
      throw new Error(
        "Local workspace must be created with scripts/live-workspace create before the gate",
      );
    }
    if (!(await probe.isDirectory(config.workspacePath))) {
      throw new Error("Local workspace must be a real directory");
    }
    const check = await execFile(
      LIVE_WORKSPACE_SCRIPT_PATH,
      ["check", config.workspacePath],
      { encoding: "utf8" },
    );
    assertLocalWorkspaceReady(
      config,
      check.stdout.trim(),
      await probe.listFiles(config.workspacePath),
    );
  } else if (await probe.exists(config.workspacePath)) {
    throw new Error(
      `Per-run workspace already exists: ${config.workspacePath}`,
    );
  }
  if (await probe.exists(config.sessionStateHome)) {
    throw new Error(
      `Per-run GROK_SESSION_STATE_HOME already exists: ${config.sessionStateHome}`,
    );
  }
  await probe.verifyGitRepository(config.projectSourcePath);
  const officialRecords = await readRecords(
    probe,
    path.join(config.grokHome, "sessions"),
  );
  assertNoWorkspaceRecords(
    officialRecords,
    config.workspacePath,
    "Official GROK_HOME",
  );
  if (config.mode === "uts") {
    await probe.ensureDirectory(config.workspacePath);
  }
  return officialRecords;
}

function makeMarker(runId: string, label: "ROOT" | "CHILD"): string {
  return `BB_GROK_ISOLATION_${label}_${runId}`;
}

async function cleanupGate(args: {
  api: PublicApiClient;
  childThreadId: string | null;
  config: GrokIsolationGateConfig;
  childNativeSessionId: string | null;
  probe: Probe;
  projectId: string | null;
  rootThreadId: string | null;
  rootNativeSessionId: string | null;
  workspaceCreated: boolean;
}): Promise<CleanupAttempt> {
  const failures: string[] = [];
  let nativeDeleteSessionIds = [
    args.childNativeSessionId,
    args.rootNativeSessionId,
  ].filter((sessionId): sessionId is string => sessionId !== null);
  const evidence: GateEvidence["cleanup"] = {
    failures,
    nativeDeleteMethod: "_x.ai/session/delete",
    nativeDeleteSessionIds,
    nativeDeleteVerified: false,
    nativeRemainingFilePaths: [],
    nativeRemainingGlobalFilePaths: [],
    nativeRemainingSessionFilePaths: [],
    nativeRemainingSummaryPaths: [],
    nativeRemainingWorkspaceRecordIds: [],
    officialWorkspaceRecords: -1,
    projectDeleted: args.projectId === null,
    remainingProviderPids: [],
    threadDeleted: {
      child: args.childThreadId === null,
      root: args.rootThreadId === null,
    },
    sessionStateHomeRemoved: false,
    workspaceRemoved: !args.workspaceCreated,
  };

  const recordFailure = (label: string, error: unknown): void => {
    failures.push(`${label}: ${errorMessage(error)}`);
  };

  if (args.projectId !== null) {
    try {
      await deleteProject(args.api, args.projectId);
    } catch (error) {
      recordFailure("project deletion", error);
    }
  }
  if (args.projectId !== null) {
    try {
      await pollUntil(
        () => resourceExists(args.api, "project", args.projectId!),
        (exists) => !exists,
        `Project ${args.projectId} was not permanently deleted`,
      );
      evidence.projectDeleted = true;
    } catch (error) {
      recordFailure("project verification", error);
    }
  }
  for (const [label, threadId] of [
    ["root", args.rootThreadId],
    ["child", args.childThreadId],
  ] as const) {
    if (threadId === null) continue;
    try {
      await pollUntil(
        () => resourceExists(args.api, "thread", threadId),
        (exists) => !exists,
        `${label} Thread ${threadId} was not deleted`,
      );
      evidence.threadDeleted[label] = true;
    } catch (error) {
      recordFailure(`${label} Thread verification`, error);
    }
  }

  const bbResourcesDeleted =
    failures.length === 0 &&
    evidence.projectDeleted &&
    evidence.threadDeleted.root &&
    evidence.threadDeleted.child;

  const captureNativeState = async (
    pollForEmpty: boolean,
    providerProcessesEmpty: boolean,
  ): Promise<boolean> => {
    let recordsRead = false;
    let evidenceRead = true;
    try {
      const records = pollForEmpty
        ? await pollUntil(
            () => readRecords(args.probe, args.config.sessionStateHome),
            (records) =>
              recordsForWorkspace(records, args.config.workspacePath).length ===
              0,
            "Grok native session records were not deleted",
          )
        : await readRecords(args.probe, args.config.sessionStateHome);
      evidence.nativeRemainingWorkspaceRecordIds = recordsForWorkspace(
        records,
        args.config.workspacePath,
      ).map((record) => record.id);
      recordsRead = evidence.nativeRemainingWorkspaceRecordIds.length === 0;
      if (!recordsRead) {
        recordFailure(
          "Grok native session verification",
          `remaining records: ${evidence.nativeRemainingWorkspaceRecordIds.join(", ")}`,
        );
      }
    } catch (error) {
      recordFailure("Grok native session verification", error);
      evidenceRead = false;
    }
    let emptySearchIndex = false;
    try {
      evidence.nativeRemainingFilePaths = await args.probe.listFiles(
        args.config.sessionStateHome,
      );
      const searchFiles = nativeSearchIndexFiles(args.config.sessionStateHome);
      const databasePath = searchFiles[0]!;
      const remainingFiles = new Set(
        evidence.nativeRemainingFilePaths.map((file) => path.resolve(file)),
      );
      const hasDatabase = remainingFiles.has(path.resolve(databasePath));
      const sidecars = searchFiles
        .slice(1)
        .filter((file) => remainingFiles.has(path.resolve(file)));
      if (hasDatabase) {
        const verifySearchIndex = async (): Promise<boolean> => {
          const counts = await args.probe.readNativeSearchIndex(
            nativeSearchIndexReadPath(databasePath, {
              providerProcessesEmpty,
              hasSidecars: sidecars.length > 0,
            }),
            args.config.workspacePath,
            nativeDeleteSessionIds,
          );
          assertEmptyNativeSearchIndex(counts);
          return true;
        };
        if (pollForEmpty) {
          await pollUntil(
            verifySearchIndex,
            (empty) => empty,
            "Grok native session search index was not emptied",
          );
        } else {
          await verifySearchIndex();
        }
        emptySearchIndex = true;
      } else if (sidecars.length > 0) {
        throw new Error(
          "Native session search index sidecars exist without the exact SQLite database",
        );
      }
      const classified = classifyNativeStateFiles(
        args.config.sessionStateHome,
        evidence.nativeRemainingFilePaths,
        emptySearchIndex,
        args.config.workspacePath,
      );
      evidence.nativeRemainingGlobalFilePaths = classified.global;
      evidence.nativeRemainingSessionFilePaths = classified.session;
      if (classified.session.length > 0) {
        recordFailure(
          "Grok native session file verification",
          `remaining session files: ${classified.session.join(", ")}`,
        );
        evidenceRead = false;
      }
    } catch (error) {
      recordFailure("Grok native file evidence", error);
      evidenceRead = false;
    }
    try {
      evidence.nativeRemainingSummaryPaths = await args.probe.listSummaryFiles(
        args.config.sessionStateHome,
      );
    } catch (error) {
      recordFailure("Grok native summary evidence", error);
      evidenceRead = false;
    }
    return recordsRead && evidenceRead;
  };

  if (bbResourcesDeleted) {
    let nativeDeleteDiscoveryVerified = true;
    try {
      const currentRecords = await readRecords(
        args.probe,
        args.config.sessionStateHome,
      );
      const workspaceRecords = currentRecords.filter(
        (record) => record.cwd === args.config.workspacePath,
      );
      if (
        workspaceRecords.some(
          (record) => record.cwd !== args.config.workspacePath,
        )
      ) {
        throw new Error(
          "Grok native cleanup discovered a record outside the exact workspace boundary",
        );
      }
      nativeDeleteSessionIds = [
        ...new Set([
          ...nativeDeleteSessionIds,
          ...workspaceRecords.map((record) => record.id),
        ]),
      ];
      evidence.nativeDeleteSessionIds = nativeDeleteSessionIds;
    } catch (error) {
      nativeDeleteDiscoveryVerified = false;
      recordFailure("Grok native session discovery", error);
    }
    if (nativeDeleteDiscoveryVerified) {
      if (nativeDeleteSessionIds.length === 0) {
        evidence.nativeDeleteVerified = true;
      } else {
        try {
          await deleteNativeSessions(args.config, nativeDeleteSessionIds);
          evidence.nativeDeleteVerified = true;
        } catch (error) {
          recordFailure("Grok native deletion", error);
        }
      }
    }
    let providerProcessesEmpty = false;
    let observedProviderPids: number[] = [];
    try {
      const readProviderPids = async (): Promise<number[]> => {
        observedProviderPids = await inspectRemainingHostProviderPids(
          args.config,
        );
        return observedProviderPids;
      };
      const remainingProviderPids = evidence.nativeDeleteVerified
        ? await pollUntil(
            readProviderPids,
            (pids) => pids.length === 0,
            "Grok provider process still owns the per-run session state",
          )
        : await readProviderPids();
      evidence.remainingProviderPids = remainingProviderPids;
      providerProcessesEmpty = remainingProviderPids.length === 0;
      if (!providerProcessesEmpty) {
        recordFailure(
          "Grok provider process verification",
          `remaining PIDs: ${remainingProviderPids.join(", ")}`,
        );
      }
    } catch (error) {
      evidence.remainingProviderPids = observedProviderPids;
      recordFailure("Grok provider process verification", error);
    }
    const nativeStateEmpty = await captureNativeState(
      evidence.nativeDeleteVerified,
      providerProcessesEmpty,
    );
    const nativeCleanupVerified =
      evidence.nativeDeleteVerified &&
      providerProcessesEmpty &&
      nativeStateEmpty;
    if (nativeCleanupVerified) {
      if (args.workspaceCreated) {
        try {
          if (
            !isCleanupPathWithinApprovedRoot({
              approvedRoot: args.config.workspaceRoot,
              candidate: args.config.workspacePath,
              sourceCheckout: args.config.projectSourcePath,
            })
          ) {
            throw new Error(
              "workspace cleanup path failed the ownership boundary",
            );
          }
          await args.probe.removeWorkspacePath(args.config.workspacePath);
          if (await args.probe.exists(args.config.workspacePath)) {
            throw new Error("workspace path still exists");
          }
          evidence.workspaceRemoved = true;
        } catch (error) {
          recordFailure("workspace cleanup", error);
        }
      }
      try {
        if (
          !isCleanupPathWithinApprovedRoot({
            approvedRoot: args.config.sessionStateRoot,
            candidate: args.config.sessionStateHome,
          })
        ) {
          throw new Error(
            "session-state cleanup path failed the ownership boundary",
          );
        }
        await args.probe.removePath(args.config.sessionStateHome);
        if (await args.probe.exists(args.config.sessionStateHome)) {
          throw new Error("GROK_SESSION_STATE_HOME still exists");
        }
        evidence.sessionStateHomeRemoved = true;
      } catch (error) {
        recordFailure("Grok session-state root cleanup", error);
      }
    }
  } else {
    recordFailure(
      "Grok native cleanup",
      "BB project or thread deletion was not fully verified; per-run roots were retained",
    );
  }

  try {
    const officialAfter = await readRecords(
      args.probe,
      path.join(args.config.grokHome, "sessions"),
    );
    evidence.officialWorkspaceRecords = recordsForWorkspace(
      officialAfter,
      args.config.workspacePath,
    ).length;
    assertNoWorkspaceRecords(
      officialAfter,
      args.config.workspacePath,
      "Official GROK_HOME after cleanup",
    );
  } catch (error) {
    recordFailure("official GROK_HOME verification", error);
  }
  evidence.failures = [...failures];
  return { evidence, failures };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function writeEvidence(
  config: GrokIsolationGateConfig,
  evidence: GateEvidence,
): Promise<void> {
  await fs.mkdir(path.dirname(config.evidencePath), { recursive: true });
  await fs.writeFile(
    config.evidencePath,
    `${JSON.stringify(evidence, null, 2)}\n`,
    "utf8",
  );
}

async function runLiveGate(): Promise<void> {
  const config = resolveGrokIsolationGateConfig(process.env);
  const bbCommit = (
    await execFile("git", ["rev-parse", "HEAD"], { encoding: "utf8" })
  ).stdout.trim();
  const probe =
    config.mode === "local" ? localProbe() : remoteProbe(config.sshHost!);
  await preflight(config, probe);
  const api = createPublicApiClient(config.serverUrl);
  let projectId: string | null = null;
  let childThreadId: string | null = null;
  let childEvidenceThreadId: string | null = null;
  let workspaceCreated = true;
  let rootThreadId: string | null = null;
  let rootEvidenceThreadId: string | null = null;
  let rootExecution: ExecutionIdentity | null = null;
  let childExecution: ExecutionIdentity | null = null;
  let rootNative: GrokSessionRecord | null = null;
  let childNative: GrokSessionRecord | null = null;
  let engineFingerprint: { sha256: string; version: string } | null = null;
  let hostDaemon: HostProcessProbe | null = null;
  let rootRuntimeEnvironment: Record<string, string> | null = null;
  let childRuntimeEnvironment: Record<string, string> | null = null;
  let cleanupAttempt: CleanupAttempt | null = null;
  let ownershipActive = true;
  let failure: unknown = null;
  try {
    engineFingerprint = await verifyEngineFingerprint(config);
    assertEngineFingerprint(config, engineFingerprint);
    hostDaemon = await inspectHostDaemonProcess(config);
    const project = await createProject(api, {
      name: `grok-isolation-${config.runId}`,
      source: {
        hostId: config.hostId,
        path: config.projectSourcePath,
        type: "local_path",
      },
    });
    projectId = project.id;
    const rootMarker = makeMarker(config.runId, "ROOT");
    const root = await createHostThread(api, {
      execution: {
        model: config.model,
        permissionMode: "full",
        reasoningLevel: "low",
      },
      hostId: config.hostId,
      input: [
        {
          mentions: [],
          text: `Reply with exactly ${rootMarker} and nothing else.`,
          type: "text",
        },
      ],
      projectId,
      providerId: "grok",
      title: `Grok isolation root ${config.runId}`,
      workspace: { path: config.workspacePath, type: "unmanaged" },
    });
    rootThreadId = root.id;
    rootEvidenceThreadId = root.id;
    const rootEvents = await waitForMarker(api, root.id, rootMarker);
    rootExecution = extractExecutionIdentity(
      rootEvents.map(toIdentityEventLike),
      "Grok root Execution",
    );
    rootRuntimeEnvironment = assertRuntimeEnvironment(
      rootEvents,
      rootExecution,
      config,
    );
    const childMarker = makeMarker(config.runId, "CHILD");
    const child = await forkThread(api, {
      input: [
        {
          mentions: [],
          text: `Reply with exactly ${childMarker} and nothing else.`,
          type: "text",
        },
      ],
      origin: "sdk",
      sourceThreadId: root.id,
      title: `Grok isolation child ${config.runId}`,
      visibility: "visible",
    });
    childThreadId = child.id;
    childEvidenceThreadId = child.id;
    const childEvents = await waitForMarker(api, child.id, childMarker);
    childExecution = extractExecutionIdentity(
      childEvents.map(toIdentityEventLike),
      "Grok child Execution",
    );
    childRuntimeEnvironment = assertRuntimeEnvironment(
      childEvents,
      childExecution,
      config,
    );
    expect(child.sourceThreadId).toBe(root.id);
    expect(child.projectId).toBe(projectId);
    expect(child.providerId).toBe("grok");
    expect(childExecution.providerThreadId).not.toBe(
      rootExecution.providerThreadId,
    );
    expect(child.id).not.toBe(root.id);

    const nativeRecords = await pollUntil(
      () => readRecords(probe, config.sessionStateHome),
      (records) =>
        recordsForWorkspace(records, config.workspacePath).length === 2,
      "Grok per-run state did not contain exactly root and child records",
    );
    const workspaceRecords = recordsForWorkspace(
      nativeRecords,
      config.workspacePath,
    );
    rootNative =
      workspaceRecords.find(
        (record) => record.id === rootExecution?.providerThreadId,
      ) ?? null;
    childNative =
      workspaceRecords.find(
        (record) => record.id === childExecution?.providerThreadId,
      ) ?? null;
    if (rootNative === null || childNative === null) {
      throw new Error(
        `Native Grok records did not match BB Execution identities: ${workspaceRecords.map((record) => record.id).join(", ")}`,
      );
    }
    assertNativeForkRelationship(rootNative, childNative);
    expect(rootNative.cwd).toBe(config.workspacePath);
    expect(childNative.cwd).toBe(config.workspacePath);
    expect(rootNative.grokHome).not.toBe(config.sessionStateHome);
    expect(childNative.grokHome).not.toBe(config.sessionStateHome);
    const officialDuring = await readRecords(
      probe,
      path.join(config.grokHome, "sessions"),
    );
    assertNoWorkspaceRecords(
      officialDuring,
      config.workspacePath,
      "Official GROK_HOME during Gate",
    );

    cleanupAttempt = await cleanupGate({
      api,
      childThreadId,
      config,
      childNativeSessionId: childNative.id,
      probe,
      projectId,
      rootThreadId,
      rootNativeSessionId: rootNative.id,
      workspaceCreated,
    });
    if (cleanupAttempt.failures.length > 0) {
      throw new Error(
        `Grok isolation cleanup failed: ${cleanupAttempt.failures.join("; ")}`,
      );
    }
    ownershipActive = false;
    projectId = null;
    childThreadId = null;
    rootThreadId = null;
    workspaceCreated = false;
  } catch (error) {
    failure = error;
  } finally {
    if (ownershipActive) {
      try {
        const retry = await cleanupGate({
          api,
          childThreadId,
          config,
          childNativeSessionId: childNative?.id ?? null,
          probe,
          projectId,
          rootThreadId,
          rootNativeSessionId: rootNative?.id ?? null,
          workspaceCreated,
        });
        cleanupAttempt = retry;
        if (retry.failures.length === 0) {
          ownershipActive = false;
          projectId = null;
          childThreadId = null;
          rootThreadId = null;
          workspaceCreated = false;
        } else if (failure === null) {
          failure = new Error(
            `Grok isolation cleanup failed: ${retry.failures.join("; ")}`,
          );
        }
      } catch (error) {
        if (failure === null) {
          failure = error;
        }
      }
    }
    const cleanup =
      cleanupAttempt?.evidence ??
      ({
        failures: ["Grok cleanup did not produce evidence"],
        nativeDeleteMethod: "_x.ai/session/delete",
        nativeDeleteSessionIds: [childNative?.id, rootNative?.id].filter(
          (sessionId): sessionId is string => sessionId !== undefined,
        ),
        nativeDeleteVerified: false,
        nativeRemainingFilePaths: [],
        nativeRemainingGlobalFilePaths: [],
        nativeRemainingSessionFilePaths: [],
        nativeRemainingSummaryPaths: [],
        nativeRemainingWorkspaceRecordIds: [],
        officialWorkspaceRecords: -1,
        projectDeleted: projectId === null,
        remainingProviderPids: [],
        threadDeleted: {
          child: childThreadId === null,
          root: rootThreadId === null,
        },
        sessionStateHomeRemoved: false,
        workspaceRemoved: !workspaceCreated,
      } satisfies GateEvidence["cleanup"]);
    const cleanupFailures = cleanupAttempt?.failures ?? cleanup.failures;
    const evidence: GateEvidence = {
      bbCommit,
      model: config.model,
      reasoningLevel: "low",
      completedAt: new Date().toISOString(),
      child:
        childEvidenceThreadId !== null &&
        childExecution !== null &&
        childNative !== null
          ? {
              bbThreadId: childEvidenceThreadId,
              execution: childExecution,
              native: childNative,
            }
          : null,
      cleanup,
      engine: {
        expected: config.engine,
        path: config.enginePath,
        sha256: engineFingerprint?.sha256 ?? null,
        version: engineFingerprint?.version ?? null,
      },
      failures: [
        ...(failure === null ? [] : [errorMessage(failure)]),
        ...cleanupFailures,
      ],
      host: {
        daemon: hostDaemon,
        runtimeEnvironment: {
          root: rootRuntimeEnvironment,
          child: childRuntimeEnvironment,
        },
      },
      mode: config.mode,
      root:
        rootEvidenceThreadId !== null &&
        rootExecution !== null &&
        rootNative !== null
          ? {
              bbThreadId: rootEvidenceThreadId,
              execution: rootExecution,
              native: rootNative,
            }
          : null,
      runId: config.runId,
      serverUrl: config.serverUrl,
      workspacePath: config.workspacePath,
    };
    try {
      await writeEvidence(config, evidence);
    } catch (error) {
      if (failure === null) failure = error;
    }
  }
  if (failure !== null) {
    throw failure;
  }
}

describe("real Grok isolation boundary", () => {
  it("validates both committed Engine artifacts before any Host or model launch", () => {
    const manifest = readFileSync(GROK_ENGINE_MANIFEST_PATH, "utf8");
    const local = loadGrokEngineArtifact(manifest, "local");
    const remote = loadGrokEngineArtifact(manifest, "uts");
    expect(remote).toMatchObject({
      binary: local.binary,
      modifiedCommit: local.modifiedCommit,
      version: local.version,
      platform: "x86_64-unknown-linux-gnu",
    });
    expect(remote.binary).toBe("xai-grok-pager");
  });

  it("validates v4 run ids without starting a provider", () => {
    expect(
      requiredV4RunId({
        BB_GROK_GATE_RUN_ID: "123e4567-e89b-42d3-a456-426614174000",
      }),
    ).toBe("123e4567-e89b-42d3-a456-426614174000");
    expect(() => requiredV4RunId({ BB_GROK_GATE_RUN_ID: "run" })).toThrow(
      /version-4 UUID/u,
    );
  });

  it("keeps UUID session roots and accepts script-created local workspace names", () => {
    const env = {
      BB_GROK_GATE_RUN_ID: "123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_GROK_HOME: "/home/test/.grok",
      BB_GROK_GATE_EVIDENCE_PATH: "/tmp/grok-gate.json",
      BB_GROK_CLI_PATH: "/tmp/xai-grok-pager",
      BB_GROK_HOST_ID: "host-test",
      BB_GROK_ISOLATION_MODE: "local",
      BB_GROK_MODEL: "grok-4.5",
      BB_GROK_PROJECT_SOURCE_PATH: "/Users/test/source",
      BB_GROK_SESSION_STATE_HOME:
        "/tmp/grok-session-state/123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_SESSION_STATE_ROOT: "/tmp/grok-session-state",
      BB_GROK_WORKSPACE_PATH:
        "/tmp/grok-workspaces/123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_WORKSPACE_ROOT: "/tmp/grok-workspaces",
      BB_SERVER_URL: "http://127.0.0.1:49161",
    } satisfies NodeJS.ProcessEnv;
    const config = resolveGrokIsolationGateConfig(env);
    expect(config.workspacePath).toContain(env.BB_GROK_GATE_RUN_ID);
    const scriptWorkspace = `${env.BB_GROK_WORKSPACE_ROOT}/run-20260907T075005Z-15047`;
    expect(
      resolveGrokIsolationGateConfig({
        ...env,
        BB_GROK_WORKSPACE_PATH: scriptWorkspace,
      }).workspacePath,
    ).toBe(scriptWorkspace);
    expect(() =>
      resolveGrokIsolationGateConfig({
        ...env,
        BB_GROK_WORKSPACE_PATH: env.BB_GROK_WORKSPACE_ROOT,
      }),
    ).toThrow(/direct child/u);
    expect(() =>
      resolveGrokIsolationGateConfig({
        ...env,
        BB_GROK_ISOLATION_MODE: "uts",
        BB_GROK_SSH_HOST: "remote-host",
        BB_GROK_WORKSPACE_PATH: scriptWorkspace,
      }),
    ).toThrow(/must equal/u);
    expect(() =>
      assertLocalWorkspaceReady(config, config.workspacePath, [
        `${config.workspacePath}/existing-file`,
      ]),
    ).toThrow(/empty/u);
    expect(() =>
      assertLocalWorkspaceReady(config, `${config.workspacePath}-other`, []),
    ).toThrow(/canonical/u);
    expect(() =>
      resolveGrokIsolationGateConfig({
        ...env,
        BB_GROK_SESSION_STATE_HOME: "/tmp/grok-session-state/other",
      }),
    ).toThrow(/BB_GROK_SESSION_STATE_HOME must equal/u);
    expect(() =>
      resolveGrokIsolationGateConfig({
        ...env,
        BB_GROK_PROJECT_SOURCE_PATH: env.BB_GROK_WORKSPACE_PATH,
      }),
    ).toThrow(/PROJECT_SOURCE_PATH must not equal/u);
  });

  it("checks the manifest engine and Host daemon paths without a model", () => {
    const config = resolveGrokIsolationGateConfig({
      BB_GROK_CLI_PATH: "/tmp/xai-grok-pager",
      BB_GROK_GATE_EVIDENCE_PATH: "/tmp/grok-gate.json",
      BB_GROK_GATE_RUN_ID: "123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_GROK_HOME: "/home/test/.grok",
      BB_GROK_HOST_ID: "host-test",
      BB_GROK_ISOLATION_MODE: "local",
      BB_GROK_MODEL: "grok-4.5",
      BB_GROK_PROJECT_SOURCE_PATH: "/Users/test/source",
      BB_GROK_SESSION_STATE_HOME:
        "/tmp/grok-session-state/123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_SESSION_STATE_ROOT: "/tmp/grok-session-state",
      BB_GROK_WORKSPACE_PATH:
        "/tmp/grok-workspaces/123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_WORKSPACE_ROOT: "/tmp/grok-workspaces",
      BB_SERVER_URL: "http://127.0.0.1:49161",
    });
    expect(config.engine.binary).toBe("xai-grok-pager");
    expect(config.engine.sha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(
      parseHostDaemonProbe(
        `123 /opt/node/bin/node /opt/bb/packages/bb-app/dist/bb-host-daemon.js BB_HOST_ID=host-test BB_GROK_CLI_PATH=${config.enginePath} BB_GROK_SESSION_STATE_HOME=${config.sessionStateHome}`,
        config,
      ),
    ).toMatchObject({
      enginePath: config.enginePath,
      pid: 123,
      sessionStateHome: config.sessionStateHome,
    });
    expect(
      parseHostDaemonProbe(
        `124 node /opt/bb/apps/host-daemon/dist/index.js BB_HOST_ID=host-test BB_GROK_CLI_PATH=${config.enginePath} BB_GROK_SESSION_STATE_HOME=${config.sessionStateHome}`,
        config,
      ),
    ).toMatchObject({ pid: 124 });
    expect(() =>
      parseHostDaemonProbe(
        `123 /opt/node/bin/node /opt/bb/packages/bb-app/dist/bb-host-daemon.js BB_HOST_ID=host-test BB_GROK_CLI_PATH=${config.enginePath} BB_GROK_SESSION_STATE_HOME=/tmp/other`,
        config,
      ),
    ).toThrow(/matching/u);
  });

  it("matches exact run process environments and redacts ps environment tails", () => {
    const config = resolveGrokIsolationGateConfig({
      BB_GROK_CLI_PATH: "/tmp/xai-grok-pager",
      BB_GROK_GATE_EVIDENCE_PATH: "/tmp/grok-gate.json",
      BB_GROK_GATE_RUN_ID: "123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_GROK_HOME: "/home/test/.grok",
      BB_GROK_HOST_ID: "host-test",
      BB_GROK_ISOLATION_MODE: "local",
      BB_GROK_MODEL: "grok-4.5",
      BB_GROK_PROJECT_SOURCE_PATH: "/Users/test/source",
      BB_GROK_SESSION_STATE_HOME:
        "/tmp/grok-session-state/123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_SESSION_STATE_ROOT: "/tmp/grok-session-state",
      BB_GROK_WORKSPACE_PATH:
        "/tmp/grok-workspaces/123e4567-e89b-42d3-a456-426614174000",
      BB_GROK_WORKSPACE_ROOT: "/tmp/grok-workspaces",
      BB_SERVER_URL: "http://127.0.0.1:49161",
    });
    const secret = "grok-secret-marker";
    const daemon = parseHostDaemonProbe(
      [
        `111 /bin/sh -c /opt/node/bin/node /opt/bb/packages/bb-app/dist/bb-host-daemon.js BB_HOST_ID=host-test BB_GROK_CLI_PATH=${config.enginePath} BB_GROK_SESSION_STATE_HOME=${config.sessionStateHome} SECRET=${secret}`,
        `222 node /opt/bb/apps/host-daemon/dist/index.js BB_HOST_ID=host-test BB_GROK_CLI_PATH=${config.enginePath} BB_GROK_SESSION_STATE_HOME=${config.sessionStateHome} SECRET=${secret}`,
      ].join("\n"),
      config,
    );
    expect(daemon).toEqual({
      command: "host-daemon",
      enginePath: config.enginePath,
      pid: 222,
      sessionStateHome: config.sessionStateHome,
    });
    expect(JSON.stringify(daemon)).not.toContain(secret);

    const provider = parseHostProcessProbe(
      [
        `333 /tmp/xai-grok-pager agent stdio GROK_SESSION_STATE_HOME=/tmp/other BB_GROK_CLI_PATH=${config.enginePath} SECRET=${secret}`,
        `444 /tmp/xai-grok-pager agent stdio GROK_SESSION_STATE_HOME=${config.sessionStateHome} BB_GROK_CLI_PATH=${config.enginePath} SECRET=${secret}`,
      ].join("\n"),
      config,
    );
    expect(provider).toEqual({
      command: "xai-grok-pager agent stdio",
      enginePath: config.enginePath,
      pid: 444,
      sessionStateHome: config.sessionStateHome,
    });
    expect(JSON.stringify(provider)).not.toContain(secret);

    let thrown: unknown;
    try {
      parseHostDaemonProbe(
        `555 node /opt/bb/apps/host-daemon/dist/index.js BB_HOST_ID=host-test BB_GROK_CLI_PATH=${config.enginePath} BB_GROK_SESSION_STATE_HOME=/tmp/other SECRET=${secret}`,
        config,
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(errorMessage(thrown)).not.toContain(secret);
  });

  it("checks persisted runtime environment for the exact completed Execution", () => {
    const config = { enginePath: "/tmp/grok", sessionStateHome: "/tmp/owned" };
    const execution = {
      providerThreadId: "native-root",
      providerSessionId: null,
    };
    const events = [
      {
        type: "provider.env-resolved",
        data: {
          providerThreadId: "native-root",
          entries: [
            { name: "GROK_SESSION_STATE_HOME", value: "/tmp/owned" },
            { name: "BB_GROK_CLI_PATH", value: "/tmp/grok" },
            { name: "SECRET", value: "never-save" },
          ],
        },
      },
    ];
    expect(assertRuntimeEnvironment(events, execution, config)).toEqual({
      GROK_SESSION_STATE_HOME: "/tmp/owned",
      BB_GROK_CLI_PATH: "/tmp/grok",
    });
    expect(() =>
      assertRuntimeEnvironment(
        events,
        { ...execution, providerThreadId: "other" },
        config,
      ),
    ).toThrow(/no resolved/u);
    expect(() =>
      assertRuntimeEnvironment(events, execution, {
        ...config,
        sessionStateHome: "/tmp/other",
      }),
    ).toThrow(/GROK_SESSION_STATE_HOME/u);
  });

  it("reads checkpointed WAL indexes without creating sidecars only after Provider exit", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "bb-grok-wal-"));
    const database = path.join(root, "index.sqlite");
    try {
      const source = path.join(root, "source.sqlite");
      await execFile("sqlite3", [
        source,
        "PRAGMA journal_mode=WAL; CREATE TABLE records(id INTEGER); INSERT INTO records VALUES(1); PRAGMA wal_checkpoint(TRUNCATE);",
      ]);
      await fs.copyFile(source, database);
      const targetFiles = () =>
        fs
          .readdir(root)
          .then((files) =>
            files.filter((file) => file.startsWith("index.sqlite")),
          );
      expect(await targetFiles()).toEqual(["index.sqlite"]);
      const uri = nativeSearchIndexReadPath(database, {
        providerProcessesEmpty: true,
        hasSidecars: false,
      });
      const result = await execFile("sqlite3", [
        "-readonly",
        uri,
        "SELECT COUNT(*) FROM records;",
      ]);
      expect(result.stdout.trim()).toBe("1");
      expect(await targetFiles()).toEqual(["index.sqlite"]);
      expect(
        nativeSearchIndexReadPath(database, {
          providerProcessesEmpty: false,
          hasSidecars: false,
        }),
      ).toBe(database);
      expect(
        nativeSearchIndexReadPath(database, {
          providerProcessesEmpty: true,
          hasSidecars: true,
        }),
      ).toBe(database);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("builds ACP V1 extension frames for native session deletion", () => {
    const messages = nativeDeleteMessages(
      ["child-session", "root-session"],
      "/tmp/grok-workspace",
    );
    expect(messages[0]).toEqual({
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: {
          name: "thinkdeepwide-grok-isolation-gate",
          title: null,
          version: "1",
        },
        protocolVersion: 1,
      },
    });
    expect(messages.slice(1, 3)).toEqual([
      {
        id: 2,
        jsonrpc: "2.0",
        method: "_x.ai/session/delete",
        params: {
          cwd: "/tmp/grok-workspace",
          kind: "build",
          sessionId: "child-session",
        },
      },
      {
        id: 3,
        jsonrpc: "2.0",
        method: "_x.ai/session/delete",
        params: {
          cwd: "/tmp/grok-workspace",
          kind: "build",
          sessionId: "root-session",
        },
      },
    ]);
  });

  it("does not include native protocol diagnostics in errors", () => {
    const secret = "grok-secret-marker";
    let thrown: unknown;
    try {
      parseNativeDeleteResponses(
        [
          JSON.stringify({ id: 1, jsonrpc: "2.0", result: {} }),
          JSON.stringify({
            error: { data: secret, message: "delete failed" },
            id: 2,
            jsonrpc: "2.0",
          }),
        ].join("\n"),
        ["child-session"],
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(errorMessage(thrown)).not.toContain(secret);
  });

  it("retains native session files while separating known global locks", () => {
    expect(
      classifyNativeStateFiles("/tmp/grok-state", [
        "/tmp/grok-state/.lock",
        "/tmp/grok-state/sessions/root/events.jsonl",
      ]),
    ).toEqual({
      global: ["/tmp/grok-state/.lock"],
      session: ["/tmp/grok-state/sessions/root/events.jsonl"],
    });
  });

  it("allows only the owned workspace prompt history after an empty index is verified", () => {
    const root = "/tmp/grok-state";
    const workspace = "/tmp/owned";
    const prompt = path.join(
      root,
      "sessions",
      encodeURIComponent(workspace),
      "prompt_history.jsonl",
    );
    const sibling = path.join(
      root,
      "sessions",
      encodeURIComponent("/tmp/other"),
      "prompt_history.jsonl",
    );
    expect(
      classifyNativeStateFiles(root, [prompt, sibling], true, workspace),
    ).toEqual({ global: [prompt], session: [sibling] });
    expect(
      classifyNativeStateFiles(root, [prompt], false, workspace).session,
    ).toEqual([prompt]);
  });

  it("only allows an empty, read-only verified session search SQLite cache", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "bb-grok-index-"));
    const database = path.join(root, "sessions", "session_search.sqlite");
    await fs.mkdir(path.dirname(database), { recursive: true });
    try {
      await execFile("sqlite3", [
        "-unsafe-testing",
        database,
        [
          "CREATE TABLE session_docs (session_id TEXT PRIMARY KEY, cwd TEXT NOT NULL, updated_at INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, content_hash TEXT NOT NULL);",
          "CREATE VIRTUAL TABLE session_docs_fts USING fts5(title, content, content='session_docs', content_rowid='rowid');",
          "CREATE TRIGGER session_docs_ai AFTER INSERT ON session_docs BEGIN INSERT INTO session_docs_fts(rowid, title, content) VALUES (new.rowid, new.title, new.content); END;",
          "INSERT INTO session_docs VALUES ('owned', '/tmp/workspace', 1, 'title', 'content', 'hash');",
        ].join(" "),
      ]);
      const counts = await localProbe().readNativeSearchIndex(
        database,
        "/tmp/workspace",
        ["owned"],
      );
      expect(counts).toEqual({
        ownedSessionDocs: 1,
        ownedSessionDocsFts: 1,
        sessionDocs: 1,
        sessionDocsFts: 1,
      });
      expect(() => assertEmptyNativeSearchIndex(counts)).toThrow(/non-empty/u);
      expect(classifyNativeStateFiles(root, [database], false).session).toEqual(
        [database],
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("accepts the exact empty session search SQLite cache and its sidecars", () => {
    const root = "/tmp/grok-state";
    const database = `${root}/sessions/session_search.sqlite`;
    const counts = parseNativeSearchIndexCounts(
      '[{"owned_session_docs":0,"owned_session_docs_fts":0,"session_docs":0,"session_docs_fts":0}]',
    );
    expect(() => assertEmptyNativeSearchIndex(counts)).not.toThrow();
    expect(
      classifyNativeStateFiles(
        root,
        [database, `${database}-wal`, `${database}-shm`],
        true,
      ),
    ).toEqual({
      global: [database, `${database}-shm`, `${database}-wal`],
      session: [],
    });
  });

  it("rejects cleanup of an approved root or a source checkout", () => {
    expect(
      isCleanupPathWithinApprovedRoot({
        approvedRoot: "/tmp/approved",
        candidate: "/tmp/approved/run",
      }),
    ).toBe(true);
    expect(
      isCleanupPathWithinApprovedRoot({
        approvedRoot: "/tmp/approved",
        candidate: "/tmp/approved",
      }),
    ).toBe(false);
    expect(
      isCleanupPathWithinApprovedRoot({
        approvedRoot: "/tmp/approved",
        candidate: "/tmp/approved/run",
        sourceCheckout: "/tmp/approved/run",
      }),
    ).toBe(false);
    expect(
      isCleanupPathWithinApprovedRoot({
        approvedRoot: "/tmp/approved",
        candidate: "/tmp/approved-other/run",
      }),
    ).toBe(false);
  });

  it("parses the native Grok fork fields and keeps identities distinct", () => {
    const root = parseGrokSessionSummary({
      info: { cwd: "/tmp/workspace", id: "root-session" },
      cache_session_id: null,
    });
    const child = parseGrokSessionSummary({
      cache_session_id: "root-session",
      history_base: {
        sessionId: "root-session",
        sourceCwd: "/tmp/workspace",
      },
      info: { cwd: "/tmp/workspace", id: "child-session" },
      parent_session_id: "root-session",
      session_kind: "fork",
    });
    expect(child.historyBase?.sessionId).toBe(root.id);
    expect(child.parentSessionId).toBe(root.id);
    expect(child.cacheSessionId).toBe(root.id);
    expect(
      extractExecutionIdentity(
        [
          {
            data: { providerThreadId: "root-session" },
            type: "thread/identity",
          },
        ],
        "root",
      ).providerThreadId,
    ).not.toBe(child.id);
  });

  it.runIf(LIVE_GATE)(
    "runs root and native-fork child on the explicit Grok Host and cleans every owned boundary",
    async () => {
      await runLiveGate();
    },
    GATE_TIMEOUT_MS * 2,
  );
});
