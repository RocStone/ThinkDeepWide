import {
  spawn,
  spawnSync,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assertProviderSessionCleanupSucceeded,
  cleanupProviderSessionWorkspace,
  createProviderSessionWorkspace,
} from "./test/provider-session-workspace.js";

const appServerPath = process.env.BB_CODEX_APP_SERVER_PATH;
const runGate =
  Boolean(appServerPath) && process.env.BB_RUN_CODEX_CACHE_GATE === "1";
const runDeepLineageGate =
  Boolean(appServerPath) && process.env.BB_RUN_CODEX_DEEP_LINEAGE_GATE === "1";
const runCompactionRestartGate =
  Boolean(appServerPath) &&
  process.env.BB_RUN_CODEX_COMPACTION_RESTART_GATE === "1";
const runPartialStreamRestartGate =
  Boolean(appServerPath) &&
  process.env.BB_RUN_CODEX_PARTIAL_STREAM_RESTART_GATE === "1";
// An explicit diagnostic model does not satisfy the fixed Sol compatibility contract.
const diagnosticModel = process.env.BB_CODEX_CACHE_DIAGNOSTIC_MODEL;
if (
  diagnosticModel &&
  diagnosticModel !== "gpt-5.6-luna"
) {
  throw new Error("Unsupported BB_CODEX_CACHE_DIAGNOSTIC_MODEL");
}
const model = diagnosticModel ?? "gpt-5.6-sol";
const historyMode = "paginated";
const expectedTransport = "responses_websocket";
const rootSeedBytes = 28_000;
const branchSeedBytes = 14_000;
const minimumBranchCachedDelta = 2_000;
const commonPrefixToleranceTokens = 1_024;
const liveGateTimeoutMs = 15 * 60_000;
const deepLineageGateTimeoutMs = 8 * 60_000;
const compactionRestartGateTimeoutMs = 10 * 60_000;
const partialStreamRestartGateTimeoutMs = 8 * 60_000;
const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

interface EngineBuildManifest {
  binary: string;
  commit: string;
  sha256: string;
  version: string;
}

interface GateStorageRoots {
  sessionStateHome: string;
  sqliteHome: string;
}

function requiredManifestBlock(manifest: string, name: string): string {
  const match = new RegExp(
    `^${name}:\\r?\\n((?: {2}[^\\r\\n]*(?:\\r?\\n|$))*)`,
    "m",
  ).exec(manifest);
  if (!match?.[1]) {
    throw new Error(`ENGINE_BUILD_MANIFEST.yaml has no ${name} block`);
  }
  return match[1];
}

function requiredManifestScalar(block: string, key: string): string {
  const match = new RegExp(`^  ${key}:\\s*(\\S.*?)\\s*$`, "m").exec(block);
  if (!match?.[1]) {
    throw new Error(`ENGINE_BUILD_MANIFEST.yaml has no ${key} value`);
  }
  return match[1];
}

function parseEngineBuildManifest(manifest: string): EngineBuildManifest {
  const engine = requiredManifestBlock(manifest, "engine");
  const artifact = requiredManifestBlock(manifest, "artifact");
  const commit = requiredManifestScalar(engine, "modified_commit");
  const artifactCommit = requiredManifestScalar(artifact, "modified_commit");
  if (artifactCommit !== commit) {
    throw new Error(
      "ENGINE_BUILD_MANIFEST.yaml engine and artifact modified commits differ",
    );
  }
  return {
    binary: requiredManifestScalar(artifact, "binary"),
    commit,
    sha256: requiredManifestScalar(artifact, "sha256"),
    version: requiredManifestScalar(artifact, "version"),
  };
}

function loadEngineBuildManifest(): EngineBuildManifest {
  return parseEngineBuildManifest(
    readFileSync(
      join(repositoryRoot, "docs", "ENGINE_BUILD_MANIFEST.yaml"),
      "utf8",
    ),
  );
}

function createGateStorageRoots(
  workspace: string,
  runId: string,
): GateStorageRoots {
  const root = join(workspace, ".rbbt-direct-codex-gate", runId);
  const sessionStateHome = join(root, "session-state");
  const sqliteHome = join(root, "sqlite");
  mkdirSync(sessionStateHome, { recursive: true });
  mkdirSync(sqliteHome, { recursive: true });
  return { sessionStateHome, sqliteHome };
}

type JsonPrimitive = boolean | null | number | string;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

interface JsonObject {
  [key: string]: JsonValue;
}

interface TimedNotification {
  atMs: number;
  method: string;
  params: JsonValue;
}

interface PendingRequest {
  reject: (error: Error) => void;
  resolve: (value: JsonValue) => void;
}

interface ThreadIdentity {
  forkedFromId: string | null;
  historyMode: string | null;
  id: string;
  path: string | null;
  sessionId: string;
}

interface HistoryPosition {
  endByteOffset: number;
  endOrdinalExclusive: number;
  threadId: string;
}

interface SessionMeta {
  cwd: string;
  forkedFromId: string | null;
  historyBase: HistoryPosition | null;
  historyMode: string;
  id: string;
  sessionId: string;
}

interface RawTokenUsage {
  cacheWriteInputTokens: number;
  cachedInputTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  uncachedInputTokens: number;
}

interface CacheRequestTelemetry {
  generate: boolean | null;
  inputFingerprint: string;
  inputItemFingerprints: string[];
  instructionsFingerprint: string;
  leftSentinelCount: number;
  model: string;
  previousResponseId: string;
  promptCacheKey: string;
  requestBytes: number;
  requestPropertiesFingerprint: string;
  rightSentinelCount: number;
  rootSentinelCount: number;
  timestampMs: number;
  toolsFingerprint: string;
  transport: string;
}

interface TurnTiming {
  completedAtMs: number;
  firstTokenAtMs: number;
  sentAtMs: number;
  startedAtMs: number;
  ttftMs: number;
}

interface CompletedGateTurn {
  label: GateTurnLabel;
  marker: string;
  providerResponseId: string | null;
  request: CacheRequestTelemetry;
  threadId: string;
  timing: TurnTiming;
  turnId: string;
  usage: RawTokenUsage;
  warmupRequests: CacheRequestTelemetry[];
}

type GateTurnLabel =
  | "R0"
  | "R1"
  | "R2"
  | "R3"
  | "A1"
  | "A2"
  | "B1"
  | "B2"
  | "C1"
  | "C2"
  | "P1"
  | "P2";

interface TurnStartHandle {
  completed: Promise<CompletedGateTurn>;
  sentAtMs: number;
  started: Promise<TimedNotification>;
}

interface SeedMeasurement {
  conservativeTokenEstimate: number;
  label: "root" | "A" | "B" | "P";
  utf8Bytes: number;
}

interface GateEvidence {
  diagnosticModel?: string;
  cacheChecks?: Array<{
    label: string;
    actual: number;
    minimum: number;
    passed: boolean;
  }>;
  modelProfile?: JsonObject;
  cleanup: {
    bbPersistenceTouched: false;
    errors?: string[];
    claudeProjectDirectoryRemoved: boolean;
    codexDeleteAttemptCount: number | null;
    codexDeleteErrorCount: number | null;
    deleteMethod: "AgentRuntime thread/delete";
    matchingBbThreadCount: 0;
    matchingCodexSessionCount: number | null;
    remainingCodexArtifactPaths: string[] | null;
    scenarioDirectoryRemoved: boolean;
  };
  engine: {
    binaryPath: string;
    commit: string;
    sha256: string;
    version: string;
  };
  failure: string | null;
  harness: {
    repositoryCommit: string;
    repositoryDirty: boolean;
  };
  historyMode: string;
  identity?: {
    executionThreadIds: { A: string; B: string; root: string };
    historyBase: {
      A: HistoryPosition;
      B: HistoryPosition;
      expectedR1: HistoryPosition;
    };
    promptCacheKey: string;
    rootSessionId: string;
    rolloutBytes: { A: number; B: number; root: number };
    rolloutPaths: { A: string; B: string; root: string };
  };
  model: string;
  outcome: "failed" | "passed";
  pacing?: {
    firstPhaseRequestCount: number;
    quiescenceWaitMs: number;
    cacheKeySeparationWaitMs: number;
  };
  runId: string;
  seedMeasurements: SeedMeasurement[];
  storageRoots: GateStorageRoots;
  thresholds?: {
    branchCachedDelta: { A: number; B: number; P: number };
    commonRootCachedTokens: number;
  };
  transport: string;
  turns?: Array<{
    inputItemFingerprints: string[];
    label: GateTurnLabel;
    previousResponseId: string;
    providerResponseId: string | null;
    requestBytes: number;
    requestFingerprint: string;
    sentinelCounts: { A: number; B: number; P: number; root: number };
    threadId: string;
    timing: TurnTiming;
    turnId: string;
    usage: RawTokenUsage;
    warmupRequests: Array<{
      inputItemFingerprints: string[];
      previousResponseId: string;
      requestFingerprint: string;
    }>;
  }>;
  wireRequests?: CacheRequestTelemetry[];
  workspace: string;
}

interface DeepLineageEvidence {
  cleanup: GateEvidence["cleanup"];
  engine: GateEvidence["engine"];
  failure: string | null;
  harness: GateEvidence["harness"];
  historyMode: string;
  identity?: {
    executionThreadIds: { A: string; C: string; root: string };
    historyBase: {
      A: HistoryPosition;
      C: HistoryPosition;
      expectedA1: HistoryPosition;
      expectedR1: HistoryPosition;
    };
    promptCacheKey: string;
    rootSessionId: string;
    rolloutBytes: { A: number; C: number; root: number };
    rolloutPaths: { A: string; C: string; root: string };
    storage: {
      referencedAncestorBytesEstimate: number;
      localRolloutBytes: number;
      materializedCopyEstimateBytes: number;
    };
  };
  model: string;
  outcome: "failed" | "passed";
  runId: string;
  storageRoots: GateStorageRoots;
  transport: string;
  turns?: Array<{
    inputItemFingerprints: string[];
    label: GateTurnLabel;
    previousResponseId: string;
    providerResponseId: string | null;
    requestBytes: number;
    requestFingerprint: string;
    sentinelCounts: { AAncestor: number; root: number; sourceLater: number };
    threadId: string;
    timing: TurnTiming;
    turnId: string;
    usage: RawTokenUsage;
  }>;
  wireRequests?: CacheRequestTelemetry[];
  workspace: string;
}

interface CompactionRestartEvidence {
  cleanup: GateEvidence["cleanup"];
  compaction?: {
    completedAtMs: number;
    idleAtMs: number;
    itemId: string;
    postCompactionContextUsage: RawTokenUsage;
    providerResponseId: string;
    providerUsage: RawTokenUsage;
    requestedAtMs: number;
    turnId: string;
  };
  engine: GateEvidence["engine"];
  failure: string | null;
  harness: GateEvidence["harness"];
  historyMode: string;
  identity?: {
    executionThreadIds: { A: string; B: string; root: string };
    historyBase: {
      A: HistoryPosition;
      B: HistoryPosition;
      expectedR1: HistoryPosition;
      expectedR2: HistoryPosition;
    };
    promptCacheKey: string;
    rolloutBytes: { A: number; B: number; root: number };
    rolloutPaths: { A: string; B: string; root: string };
    rootSessionId: string;
  };
  model: string;
  outcome: "failed" | "passed";
  restart?: {
    firstClientClosedAtMs: number;
    resumedAtMs: number;
    secondClientStartedAtMs: number;
    secondClientInitializedAtMs: number;
  };
  runId: string;
  storageRoots: GateStorageRoots;
  transport: string;
  turns?: DeepLineageEvidence["turns"];
  wireRequests?: CacheRequestTelemetry[];
  workspace: string;
}

interface PartialStreamRestartEvidence {
  cleanup: GateEvidence["cleanup"];
  engine: GateEvidence["engine"];
  failure: string | null;
  harness: GateEvidence["harness"];
  historyMode: string;
  identity?: {
    childHistoryBase: HistoryPosition;
    childId: string;
    childRolloutBytes: number;
    childRolloutPath: string;
    promptCacheKey: string;
    rootId: string;
    rootRolloutBytes: number;
    rootRolloutPath: string;
    rootSessionId: string;
  };
  model: string;
  outcome: "failed" | "passed";
  partial?: {
    deltaBytes: number;
    killRequestedAtMs: number;
    rawUsage: null;
    recoveredStatus: "interrupted";
    rolloutLifecycleBeforeKill: RolloutTurnLifecycle;
    turnId: string;
  };
  restart?: {
    automaticRetryRequestsAfterResume: number;
    resumedAtMs: number;
    secondClientInitializedAtMs: number;
    secondClientStartedAtMs: number;
  };
  runId: string;
  storageRoots: GateStorageRoots;
  transport: string;
  turns?: Array<{
    inputItemFingerprints: string[];
    label: GateTurnLabel;
    leftSentinelCount: number;
    previousResponseId: string;
    providerResponseId: string | null;
    requestBytes: number;
    requestFingerprint: string;
    requestTimestampMs: number;
    rootSentinelCount: number;
    threadId: string;
    turnId: string;
    usage: RawTokenUsage;
  }>;
  workspace: string;
}

interface RolloutTurnLifecycle {
  aborted: number;
  completed: number;
  started: number;
}

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonLine(line: string): JsonObject {
  const parsed = JSON.parse(line) as JsonValue;
  if (!isJsonObject(parsed)) {
    throw new Error("App Server emitted a non-object JSON line");
  }
  return parsed;
}

function requiredObject(
  value: JsonValue | undefined,
  label: string,
): JsonObject {
  if (!isJsonObject(value)) throw new Error(`${label} is not an object`);
  return value;
}

function requiredString(value: JsonValue | undefined, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} is not a string`);
  return value;
}

function optionalString(
  value: JsonValue | undefined,
  label: string,
): string | null {
  if (value === undefined || value === null) return null;
  return requiredString(value, label);
}

function requiredNumber(value: JsonValue | undefined, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} is not a finite number`);
  }
  return value;
}

function optionalNumber(
  value: JsonValue | undefined,
  label: string,
): number | null {
  if (value === undefined || value === null) return null;
  return requiredNumber(value, label);
}

function requiredBoolean(value: JsonValue | undefined, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${label} is not a boolean`);
  return value;
}

function optionalBoolean(
  value: JsonValue | undefined,
  label: string,
): boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value;
  if (value === "Some(true)" || value === "true") return true;
  if (value === "Some(false)" || value === "false") return false;
  if (value === "None") return null;
  return requiredBoolean(value, label);
}

function requiredStringArray(
  value: JsonValue | undefined,
  label: string,
): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  ) {
    throw new Error(`${label} is not a string array`);
  }
  return [...value];
}

function errorMessage(value: JsonValue | undefined): string {
  if (!isJsonObject(value)) return JSON.stringify(value);
  const message = value.message;
  return typeof message === "string" ? message : JSON.stringify(value);
}

class DirectAppServerClient {
  readonly notifications: TimedNotification[] = [];
  readonly serverRequests: Array<{ atMs: number; method: string }> = [];
  readonly stderrLines: string[] = [];

  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pendingRequests = new Map<string, PendingRequest>();
  private readonly stdoutReader: readline.Interface;
  private readonly stderrReader: readline.Interface;
  private nextRequestId = 1;
  private exited = false;

  constructor(binaryPath: string, sqliteHome: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(
      binaryPath,
      [
        "-c",
        `sqlite_home=${JSON.stringify(sqliteHome)}`,
        "--listen",
        "stdio://",
      ],
      {
        env,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    this.stdoutReader = readline.createInterface({ input: this.child.stdout });
    this.stderrReader = readline.createInterface({ input: this.child.stderr });
    this.stdoutReader.on("line", (line) => this.onStdoutLine(line));
    this.stderrReader.on("line", (line) => this.stderrLines.push(line));
    this.child.once("error", (error) => this.rejectAll(error));
    this.child.once("exit", (code, signal) => {
      this.exited = true;
      this.rejectAll(
        new Error(
          `App Server exited with code=${String(code)} signal=${String(signal)}`,
        ),
      );
    });
  }

  async initialize(): Promise<void> {
    await this.request("initialize", {
      clientInfo: {
        name: "thinkdeepwide-lineage-gate",
        title: "ThinkDeepWide lineage Gate",
        version: "1.0.0",
      },
      capabilities: { experimentalApi: true },
    });
    this.notify("initialized", {});
  }

  request(method: string, params: JsonObject): Promise<JsonValue> {
    if (this.exited) return Promise.reject(new Error("App Server has exited"));
    const id = String(this.nextRequestId++);
    const request = JSON.stringify({ id, method, params });
    return new Promise((resolvePromise, rejectPromise) => {
      this.pendingRequests.set(id, {
        reject: rejectPromise,
        resolve: resolvePromise,
      });
      this.child.stdin.write(`${request}\n`, (error) => {
        if (!error) return;
        this.pendingRequests.delete(id);
        rejectPromise(error);
      });
    });
  }

  notify(method: string, params: JsonObject): void {
    if (this.exited) throw new Error("App Server has exited");
    this.child.stdin.write(`${JSON.stringify({ method, params })}\n`);
  }

  waitForNotification(
    predicate: (notification: TimedNotification) => boolean,
    label: string,
    afterIndex = this.notifications.length,
    timeoutMs = 120_000,
  ): Promise<TimedNotification> {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolvePromise, rejectPromise) => {
      const poll = (): void => {
        const notification = this.notifications
          .slice(afterIndex)
          .find(predicate);
        if (notification) {
          resolvePromise(notification);
          return;
        }
        if (this.exited) {
          rejectPromise(
            new Error(`App Server exited while waiting for ${label}`),
          );
          return;
        }
        if (Date.now() >= deadline) {
          rejectPromise(new Error(`Timed out waiting for ${label}`));
          return;
        }
        setTimeout(poll, 20);
      };
      poll();
    });
  }

  async modelProfile(selectedModel: string): Promise<JsonObject> {
    let cursor: string | null = null;
    do {
      const response = requiredObject(
        await this.request("model/list", {
          includeHidden: true,
          limit: 100,
          cursor,
        }),
        "model/list",
      );
      if (!Array.isArray(response.data))
        throw new Error("model/list data is not an array");
      for (const entry of response.data) {
        const profile = requiredObject(entry, "model profile");
        if (profile.model === selectedModel || profile.id === selectedModel) {
          const efforts = profile.supportedReasoningEfforts;
          if (
            !Array.isArray(efforts) ||
            !efforts.some(
              (entry) =>
                requiredObject(entry, "effort").reasoningEffort === "low",
            )
          ) {
            throw new Error(
              `${selectedModel} does not advertise low reasoning`,
            );
          }
          return profile;
        }
      }
      cursor =
        typeof response.nextCursor === "string" ? response.nextCursor : null;
    } while (cursor);
    throw new Error(`Model not advertised: ${selectedModel}`);
  }

  async close(): Promise<void> {
    if (this.exited) return;
    this.child.stdin.end();
    const exited = new Promise<void>((resolvePromise) => {
      this.child.once("exit", () => resolvePromise());
    });
    const timeout = new Promise<void>((resolvePromise) => {
      setTimeout(() => {
        if (!this.exited) this.child.kill("SIGTERM");
        resolvePromise();
      }, 2_000);
    });
    await Promise.race([exited, timeout]);
    this.stdoutReader.close();
    this.stderrReader.close();
  }

  async kill(): Promise<void> {
    if (this.exited) return;
    const exited = new Promise<void>((resolvePromise) => {
      this.child.once("exit", () => resolvePromise());
    });
    if (!this.child.kill("SIGKILL")) {
      throw new Error("Unable to send SIGKILL to the App Server");
    }
    const timeout = new Promise<void>((_, rejectPromise) => {
      setTimeout(
        () =>
          rejectPromise(new Error("Timed out waiting for App Server SIGKILL")),
        5_000,
      );
    });
    await Promise.race([exited, timeout]);
    this.stdoutReader.close();
    this.stderrReader.close();
  }

  private onStdoutLine(line: string): void {
    let message: JsonObject;
    try {
      message = parseJsonLine(line);
    } catch (error) {
      this.rejectAll(
        error instanceof Error ? error : new Error("Invalid App Server JSON"),
      );
      return;
    }
    const id = message.id;
    if (typeof id === "string" || typeof id === "number") {
      const pending = this.pendingRequests.get(String(id));
      if (
        pending &&
        (message.result !== undefined || message.error !== undefined)
      ) {
        this.pendingRequests.delete(String(id));
        if (message.error !== undefined) {
          pending.reject(new Error(errorMessage(message.error)));
        } else {
          pending.resolve(message.result ?? null);
        }
        return;
      }
    }
    const method = message.method;
    if (typeof method !== "string") return;
    if (message.id !== undefined) {
      this.serverRequests.push({ atMs: Date.now(), method });
      this.child.stdin.write(
        `${JSON.stringify({
          id: message.id,
          error: {
            code: -32601,
            message: `Unexpected Gate server request: ${method}`,
          },
        })}\n`,
      );
      return;
    }
    this.notifications.push({
      atMs: Date.now(),
      method,
      params: message.params ?? null,
    });
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pendingRequests.values()) pending.reject(error);
    this.pendingRequests.clear();
  }
}

function parseThreadIdentity(result: JsonValue, label: string): ThreadIdentity {
  const response = requiredObject(result, `${label} response`);
  const thread = requiredObject(response.thread, `${label} response.thread`);
  return {
    id: requiredString(thread.id, `${label} response.thread.id`),
    sessionId: requiredString(
      thread.sessionId,
      `${label} response.thread.sessionId`,
    ),
    forkedFromId: optionalString(
      thread.forkedFromId,
      `${label} response.thread.forkedFromId`,
    ),
    historyMode: optionalString(
      thread.historyMode,
      `${label} response.thread.historyMode`,
    ),
    path: optionalString(thread.path, `${label} response.thread.path`),
  };
}

function parseTurnId(result: JsonValue, label: string): string {
  const response = requiredObject(result, `${label} response`);
  const turn = requiredObject(response.turn, `${label} response.turn`);
  return requiredString(turn.id, `${label} response.turn.id`);
}

function notificationThreadId(notification: TimedNotification): string | null {
  if (!isJsonObject(notification.params)) return null;
  return optionalString(
    notification.params.threadId,
    `${notification.method}.threadId`,
  );
}

function notificationTurnId(notification: TimedNotification): string | null {
  if (!isJsonObject(notification.params)) return null;
  const direct = optionalString(
    notification.params.turnId,
    `${notification.method}.turnId`,
  );
  if (direct) return direct;
  if (!isJsonObject(notification.params.turn)) return null;
  return optionalString(
    notification.params.turn.id,
    `${notification.method}.turn.id`,
  );
}

function parseAppServerUsage(notification: TimedNotification): RawTokenUsage {
  const params = requiredObject(notification.params, "token usage params");
  const tokenUsage = requiredObject(params.tokenUsage, "tokenUsage");
  const last = requiredObject(tokenUsage.last, "tokenUsage.last");
  const inputTokens = requiredNumber(last.inputTokens, "inputTokens");
  const cachedInputTokens = requiredNumber(
    last.cachedInputTokens,
    "cachedInputTokens",
  );
  return {
    inputTokens,
    cachedInputTokens,
    cacheWriteInputTokens:
      optionalNumber(last.cacheWriteInputTokens, "cacheWriteInputTokens") ?? 0,
    outputTokens: requiredNumber(last.outputTokens, "outputTokens"),
    reasoningOutputTokens: requiredNumber(
      last.reasoningOutputTokens,
      "reasoningOutputTokens",
    ),
    totalTokens: requiredNumber(last.totalTokens, "totalTokens"),
    uncachedInputTokens: inputTokens - cachedInputTokens,
  };
}

function parseRawResponseUsage(notification: TimedNotification): RawTokenUsage {
  const params = requiredObject(
    notification.params,
    "rawResponse/completed params",
  );
  const usage = requiredObject(params.usage, "rawResponse/completed usage");
  const inputTokens = requiredNumber(
    usage.inputTokens,
    "raw response inputTokens",
  );
  const cachedInputTokens = requiredNumber(
    usage.cachedInputTokens,
    "raw response cachedInputTokens",
  );
  return {
    inputTokens,
    cachedInputTokens,
    cacheWriteInputTokens:
      optionalNumber(
        usage.cacheWriteInputTokens,
        "raw response cacheWriteInputTokens",
      ) ?? 0,
    outputTokens: requiredNumber(
      usage.outputTokens,
      "raw response outputTokens",
    ),
    reasoningOutputTokens: requiredNumber(
      usage.reasoningOutputTokens,
      "raw response reasoningOutputTokens",
    ),
    totalTokens: requiredNumber(usage.totalTokens, "raw response totalTokens"),
    uncachedInputTokens: inputTokens - cachedInputTokens,
  };
}

function readJsonLines(path: string): JsonObject[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map(parseJsonLine);
}

function parseHistoryPosition(
  value: JsonValue | undefined,
): HistoryPosition | null {
  if (value === undefined || value === null) return null;
  const record = requiredObject(value, "history_base");
  return {
    threadId: requiredString(record.thread_id, "history_base.thread_id"),
    endOrdinalExclusive: requiredNumber(
      record.end_ordinal_exclusive,
      "history_base.end_ordinal_exclusive",
    ),
    endByteOffset: requiredNumber(
      record.end_byte_offset,
      "history_base.end_byte_offset",
    ),
  };
}

function readSessionMeta(path: string): SessionMeta {
  const first = readJsonLines(path)[0];
  if (!first || first.type !== "session_meta") {
    throw new Error(`Missing session_meta in ${path}`);
  }
  const payload = requiredObject(
    first.payload,
    `session_meta payload in ${path}`,
  );
  return {
    id: requiredString(payload.id, "session_meta.id"),
    sessionId: requiredString(payload.session_id, "session_meta.session_id"),
    forkedFromId: optionalString(
      payload.forked_from_id,
      "session_meta.forked_from_id",
    ),
    cwd: requiredString(payload.cwd, "session_meta.cwd"),
    historyMode: requiredString(
      payload.history_mode,
      "session_meta.history_mode",
    ),
    historyBase: parseHistoryPosition(payload.history_base),
  };
}

function rolloutTurnLifecycle(
  path: string,
  turnId: string,
): RolloutTurnLifecycle {
  const lifecycle: RolloutTurnLifecycle = {
    aborted: 0,
    completed: 0,
    started: 0,
  };
  for (const record of readJsonLines(path)) {
    if (record.type !== "event_msg" || !isJsonObject(record.payload)) continue;
    const payload = record.payload;
    if (optionalString(payload.turn_id, "rollout event turn_id") !== turnId)
      continue;
    switch (optionalString(payload.type, "rollout event type")) {
      case "task_started":
        lifecycle.started += 1;
        break;
      case "task_complete":
        lifecycle.completed += 1;
        break;
      case "turn_aborted":
        lifecycle.aborted += 1;
        break;
    }
  }
  return lifecycle;
}

async function waitForPersistedUnfinishedTurn(args: {
  rolloutPath: string;
  turnId: string;
}): Promise<RolloutTurnLifecycle> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const lifecycle = rolloutTurnLifecycle(args.rolloutPath, args.turnId);
    if (
      lifecycle.started === 1 &&
      lifecycle.completed === 0 &&
      lifecycle.aborted === 0
    ) {
      return lifecycle;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
  }
  throw new Error(
    `Turn ${args.turnId} was not durably persisted as unfinished before SIGKILL`,
  );
}

function threadTurns(
  result: JsonValue,
  label: string,
): Array<{
  id: string;
  status: string;
}> {
  const response = requiredObject(result, `${label} response`);
  const thread = requiredObject(response.thread, `${label} response.thread`);
  const turns = thread.turns;
  if (!Array.isArray(turns)) {
    throw new Error(`${label} response.thread.turns is not an array`);
  }
  return turns.map((turn, index) => {
    const record = requiredObject(
      turn,
      `${label} response.thread.turns[${index}]`,
    );
    return {
      id: requiredString(
        record.id,
        `${label} response.thread.turns[${index}].id`,
      ),
      status: requiredString(
        record.status,
        `${label} response.thread.turns[${index}].status`,
      ),
    };
  });
}

function readLatestRawTokenUsage(path: string): RawTokenUsage {
  const tokenRecords = readJsonLines(path).filter((record) => {
    if (record.type !== "event_msg" || !isJsonObject(record.payload))
      return false;
    return record.payload.type === "token_count";
  });
  const payload = requiredObject(
    tokenRecords.at(-1)?.payload,
    "token_count payload",
  );
  const info = requiredObject(payload.info, "token_count.info");
  const usage = requiredObject(info.last_token_usage, "last_token_usage");
  const inputTokens = requiredNumber(usage.input_tokens, "raw input_tokens");
  const cachedInputTokens = requiredNumber(
    usage.cached_input_tokens,
    "raw cached_input_tokens",
  );
  return {
    inputTokens,
    cachedInputTokens,
    cacheWriteInputTokens: requiredNumber(
      usage.cache_write_input_tokens,
      "raw cache_write_input_tokens",
    ),
    outputTokens: requiredNumber(usage.output_tokens, "raw output_tokens"),
    reasoningOutputTokens: requiredNumber(
      usage.reasoning_output_tokens,
      "raw reasoning_output_tokens",
    ),
    totalTokens: requiredNumber(usage.total_tokens, "raw total_tokens"),
    uncachedInputTokens: inputTokens - cachedInputTokens,
  };
}

function parseCacheRequestTelemetry(
  lines: readonly string[],
): CacheRequestTelemetry[] {
  const requests: CacheRequestTelemetry[] = [];
  for (const line of lines) {
    let record: JsonObject;
    try {
      record = parseJsonLine(line);
    } catch {
      continue;
    }
    const fields = isJsonObject(record.fields) ? record.fields : record;
    if (fields.gate_event !== "request") continue;
    const rawItemFingerprints = requiredString(
      fields.input_item_fingerprints,
      "input_item_fingerprints",
    );
    const parsedItemFingerprints = JSON.parse(rawItemFingerprints) as JsonValue;
    requests.push({
      transport: requiredString(fields.transport, "transport"),
      timestampMs: requiredNumber(fields.timestamp_ms, "timestamp_ms"),
      model: requiredString(fields.model, "model"),
      promptCacheKey: requiredString(
        fields.prompt_cache_key,
        "prompt_cache_key",
      ),
      previousResponseId: requiredString(
        fields.previous_response_id,
        "previous_response_id",
      ),
      generate: optionalBoolean(fields.generate, "generate"),
      instructionsFingerprint: requiredString(
        fields.instructions_fingerprint,
        "instructions_fingerprint",
      ),
      toolsFingerprint: requiredString(
        fields.tools_fingerprint,
        "tools_fingerprint",
      ),
      inputFingerprint: requiredString(
        fields.input_fingerprint,
        "input_fingerprint",
      ),
      inputItemFingerprints: requiredStringArray(
        parsedItemFingerprints,
        "parsed input_item_fingerprints",
      ),
      requestPropertiesFingerprint: requiredString(
        fields.request_properties_fingerprint,
        "request_properties_fingerprint",
      ),
      requestBytes: requiredNumber(fields.request_bytes, "request_bytes"),
      rootSentinelCount: requiredNumber(
        fields.root_sentinel_count,
        "root_sentinel_count",
      ),
      leftSentinelCount: requiredNumber(
        fields.left_sentinel_count,
        "left_sentinel_count",
      ),
      rightSentinelCount: requiredNumber(
        fields.right_sentinel_count,
        "right_sentinel_count",
      ),
    });
  }
  return requests;
}

function parseTurnTtft(
  lines: readonly string[],
  turnId: string,
): number | null {
  for (const line of lines) {
    let record: JsonObject;
    try {
      record = parseJsonLine(line);
    } catch {
      continue;
    }
    const fields = isJsonObject(record.fields) ? record.fields : record;
    if (fields.gate_event !== "turn_ttft" || fields.turn_id !== turnId)
      continue;
    return requiredNumber(
      fields.time_to_first_token_ms,
      "time_to_first_token_ms",
    );
  }
  return null;
}

function selectTurnRequest(
  requests: readonly CacheRequestTelemetry[],
  sentAtMs: number,
  completedAtMs: number,
  label: GateTurnLabel,
): { request: CacheRequestTelemetry; warmupRequests: CacheRequestTelemetry[] } {
  const candidates = requests.filter(
    (request) =>
      request.timestampMs >= sentAtMs - 50 &&
      request.timestampMs <= completedAtMs + 1_000 &&
      request.model === model,
  );
  const inferenceAttempts = candidates.filter(
    (request) => request.generate !== false,
  );
  if (inferenceAttempts.length === 0) {
    throw new Error(
      `${label} observed ${candidates.length} Provider requests but no inference attempt`,
    );
  }
  const lineageCandidates = inferenceAttempts.filter((request) => {
    if (label === "A1") {
      return request.leftSentinelCount > 0 && request.rightSentinelCount === 0;
    }
    if (label === "B1") {
      return request.rightSentinelCount > 0 && request.leftSentinelCount === 0;
    }
    return true;
  });
  const request = lineageCandidates.reduce<CacheRequestTelemetry | undefined>(
    (largest, candidate) =>
      !largest || candidate.requestBytes > largest.requestBytes
        ? candidate
        : largest,
    undefined,
  );
  if (!request) throw new Error(`Missing Provider request for ${label}`);
  return {
    request,
    warmupRequests: candidates.filter(
      (candidate) => candidate.generate === false,
    ),
  };
}

function assertFormalRequestProfile(turns: readonly CompletedGateTurn[]): void {
  const first = turns[0]?.request;
  if (!first) throw new Error("No formal Turn requests were recorded");
  for (const turn of turns) {
    expect(turn.request.instructionsFingerprint).toBe(
      first.instructionsFingerprint,
    );
    expect(turn.request.toolsFingerprint).toBe(first.toolsFingerprint);
    expect(turn.request.requestPropertiesFingerprint).toBe(
      first.requestPropertiesFingerprint,
    );
  }
}

async function waitForRequestTelemetryQuiescence(
  client: DirectAppServerClient,
): Promise<number> {
  const startedAtMs = Date.now();
  let previousCount = parseCacheRequestTelemetry(client.stderrLines).length;
  let stableSinceMs = Date.now();
  while (Date.now() - startedAtMs < 10_000) {
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    const currentCount = parseCacheRequestTelemetry(client.stderrLines).length;
    if (currentCount !== previousCount) {
      previousCount = currentCount;
      stableSinceMs = Date.now();
      continue;
    }
    if (Date.now() - stableSinceMs >= 2_000) return Date.now() - startedAtMs;
  }
  throw new Error("Provider request telemetry did not become quiescent");
}

async function separateCacheKeyRequestPhases(
  client: DirectAppServerClient,
  promptCacheKey: string,
): Promise<NonNullable<GateEvidence["pacing"]>> {
  const quiescenceWaitMs = await waitForRequestTelemetryQuiescence(client);
  const firstPhaseRequests = parseCacheRequestTelemetry(
    client.stderrLines,
  ).filter((request) => request.promptCacheKey === promptCacheKey);
  const latestTimestampMs = Math.max(
    ...firstPhaseRequests.map((request) => request.timestampMs),
  );
  const cacheKeySeparationWaitMs = Math.max(
    0,
    latestTimestampMs + 60_100 - Date.now(),
  );
  if (cacheKeySeparationWaitMs > 0) {
    await new Promise((resolveDelay) =>
      setTimeout(resolveDelay, cacheKeySeparationWaitMs),
    );
  }
  return {
    firstPhaseRequestCount: firstPhaseRequests.length,
    quiescenceWaitMs,
    cacheKeySeparationWaitMs,
  };
}

function findFinalAgentText(notification: TimedNotification): string | null {
  const params = requiredObject(notification.params, "turn/completed params");
  const turn = requiredObject(params.turn, "turn/completed turn");
  const items = turn.items;
  if (!Array.isArray(items)) return null;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!isJsonObject(item) || item.type !== "agentMessage") continue;
    return optionalString(item.text, "agentMessage.text");
  }
  return null;
}

function deterministicSeed(prefix: string, targetBytes: number): string {
  const records: string[] = [];
  let bytes = 0;
  for (let index = 0; bytes < targetBytes; index += 1) {
    const record = `${prefix} record-${String(index).padStart(5, "0")} invariant-${String(
      (index * 17) % 10_007,
    ).padStart(5, "0")} category-${index % 29}\n`;
    records.push(record);
    bytes += Buffer.byteLength(record, "utf8");
  }
  return records.join("");
}

function measureSeed(
  label: SeedMeasurement["label"],
  seed: string,
): SeedMeasurement {
  const utf8Bytes = Buffer.byteLength(seed, "utf8");
  return {
    label,
    utf8Bytes,
    conservativeTokenEstimate: Math.ceil(utf8Bytes / 4),
  };
}

function countOccurrences(content: string, marker: string): number {
  if (marker.length === 0) return 0;
  return content.split(marker).length - 1;
}

function candidateSessionDirectories(codexHome: string): string[] {
  const directories: string[] = [];
  for (const dayOffset of [-1, 0, 1]) {
    const date = new Date(Date.now() + dayOffset * 86_400_000);
    directories.push(
      join(
        codexHome,
        "sessions",
        String(date.getFullYear()),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
      ),
    );
  }
  return directories;
}

async function waitForRolloutPath(
  codexHome: string,
  threadId: string,
  timeoutMs = 20_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const directory of candidateSessionDirectories(codexHome)) {
      if (!existsSync(directory)) continue;
      const fileName = readdirSync(directory).find((candidate) =>
        candidate.endsWith(`-${threadId}.jsonl`),
      );
      if (fileName) return join(directory, fileName);
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  throw new Error(`Timed out finding rollout for ${threadId}`);
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.once("error", rejectPromise);
    stream.once("end", resolvePromise);
  });
  return hash.digest("hex");
}

function gitRepositoryState(): {
  repositoryCommit: string;
  repositoryDirty: boolean;
} {
  const commit = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  const status = spawnSync("git", ["status", "--porcelain"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  if (commit.status !== 0 || status.status !== 0) {
    throw new Error("Unable to record Gate harness repository state");
  }
  return {
    repositoryCommit: commit.stdout.trim(),
    repositoryDirty: status.stdout.trim().length > 0,
  };
}

function sqliteScalar(databasePath: string, sql: string): string {
  const result = spawnSync("sqlite3", [databasePath, sql], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`sqlite3 failed: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

function escapeSql(value: string): string {
  return value.replaceAll("'", "''");
}

function readExpectedTurnPosition(
  sqliteHome: string,
  sourceThreadId: string,
  sourceTurnId: string,
): HistoryPosition {
  const databasePath = join(sqliteHome, "thread_history_1.sqlite");
  if (!existsSync(databasePath)) {
    throw new Error(`Missing paginated history database: ${databasePath}`);
  }
  const output = sqliteScalar(
    databasePath,
    [
      "SELECT rollout_end_ordinal + 1, rollout_end_byte_offset",
      "FROM thread_turns",
      `WHERE thread_id = '${escapeSql(sourceThreadId)}'`,
      `AND turn_id = '${escapeSql(sourceTurnId)}';`,
    ].join(" "),
  );
  const [ordinalText, byteText] = output.split("|");
  const endOrdinalExclusive = Number(ordinalText);
  const endByteOffset = Number(byteText);
  if (
    !Number.isSafeInteger(endOrdinalExclusive) ||
    !Number.isSafeInteger(endByteOffset)
  ) {
    throw new Error(`Invalid history position row: ${output}`);
  }
  return { threadId: sourceThreadId, endOrdinalExclusive, endByteOffset };
}

function deriveBranchThreshold(seedContributionTokens: number): number {
  if (seedContributionTokens < minimumBranchCachedDelta) {
    throw new Error(
      `Measured branch seed contribution ${seedContributionTokens} is below ${minimumBranchCachedDelta}`,
    );
  }
  return Math.max(
    minimumBranchCachedDelta,
    Math.floor((seedContributionTokens - commonPrefixToleranceTokens) / 128) *
      128,
  );
}

function maxRequestsInRollingMinute(
  requests: readonly CacheRequestTelemetry[],
): number {
  const timestamps = requests
    .map((request) => request.timestampMs)
    .sort((left, right) => left - right);
  let maximum = 0;
  for (let start = 0; start < timestamps.length; start += 1) {
    const startTime = timestamps[start];
    if (startTime === undefined) continue;
    let end = start;
    while (
      end < timestamps.length &&
      (timestamps[end] ?? Number.POSITIVE_INFINITY) < startTime + 60_000
    ) {
      end += 1;
    }
    maximum = Math.max(maximum, end - start);
  }
  return maximum;
}

function requestForCompletedTurn(
  client: DirectAppServerClient,
  label: GateTurnLabel,
  sentAtMs: number,
  completedAtMs: number,
): { request: CacheRequestTelemetry; warmupRequests: CacheRequestTelemetry[] } {
  return selectTurnRequest(
    parseCacheRequestTelemetry(client.stderrLines),
    sentAtMs,
    completedAtMs,
    label,
  );
}

function startGateTurn(args: {
  client: DirectAppServerClient;
  label: GateTurnLabel;
  marker: string;
  prompt: string;
  rolloutPath: Promise<string> | string;
  threadId: string;
}): TurnStartHandle {
  const { client, label, marker, prompt, rolloutPath, threadId } = args;
  const exactMarkerPrompt = `${prompt}\nYour entire response must equal the following marker, character for character:\n${marker}\nDo not include punctuation, Markdown, or any other text.`;
  const notificationIndex = client.notifications.length;
  const sentAtMs = Date.now();
  const started = client.waitForNotification(
    (notification) =>
      notification.method === "turn/started" &&
      notificationThreadId(notification) === threadId,
    `${label} turn/started`,
    notificationIndex,
  );
  const completed = (async (): Promise<CompletedGateTurn> => {
    const result = await client.request("turn/start", {
      threadId,
      input: [{ type: "text", text: exactMarkerPrompt, text_elements: [] }],
      model,
      effort: "low",
      approvalPolicy: "never",
      sandboxPolicy: { type: "readOnly", networkAccess: false },
    });
    const turnId = parseTurnId(result, label);
    const startedNotification = await started;
    expect(notificationTurnId(startedNotification)).toBe(turnId);
    const completedNotification = await client.waitForNotification(
      (notification) =>
        notification.method === "turn/completed" &&
        notificationThreadId(notification) === threadId &&
        notificationTurnId(notification) === turnId,
      `${label} turn/completed`,
      notificationIndex,
    );
    const finalText = findFinalAgentText(completedNotification)?.trim();
    expect(finalText).toBe(marker);
    let usageNotification = client.notifications
      .slice(notificationIndex)
      .filter(
        (notification) =>
          notification.method === "thread/tokenUsage/updated" &&
          notificationThreadId(notification) === threadId &&
          notificationTurnId(notification) === turnId,
      )
      .at(-1);
    if (!usageNotification) {
      usageNotification = await client.waitForNotification(
        (notification) =>
          notification.method === "thread/tokenUsage/updated" &&
          notificationThreadId(notification) === threadId &&
          notificationTurnId(notification) === turnId,
        `${label} token usage`,
        notificationIndex,
      );
    }
    const appServerUsage = parseAppServerUsage(usageNotification);
    const rawResponseNotification = client.notifications
      .slice(notificationIndex)
      .find(
        (notification) =>
          notification.method === "rawResponse/completed" &&
          notificationThreadId(notification) === threadId &&
          notificationTurnId(notification) === turnId,
      );
    const providerResponseId = rawResponseNotification
      ? requiredString(
          requiredObject(
            rawResponseNotification.params,
            `${label} rawResponse/completed params`,
          ).responseId,
          `${label} rawResponse/completed responseId`,
        )
      : null;
    const resolvedRolloutPath = await rolloutPath;
    const rawRolloutUsage = readLatestRawTokenUsage(resolvedRolloutPath);
    expect(appServerUsage).toEqual(rawRolloutUsage);
    if (rawResponseNotification) {
      expect(parseRawResponseUsage(rawResponseNotification)).toEqual(
        rawRolloutUsage,
      );
    }
    const ttftMs = parseTurnTtft(client.stderrLines, turnId);
    if (ttftMs === null) throw new Error(`Missing TTFT telemetry for ${label}`);
    const { request, warmupRequests } = requestForCompletedTurn(
      client,
      label,
      sentAtMs,
      completedNotification.atMs,
    );
    console.log(
      JSON.stringify({
        stage: "cache-turn",
        model,
        label,
        usage: rawRolloutUsage,
        ttftMs,
      }),
    );
    return {
      label,
      marker,
      providerResponseId,
      request,
      threadId,
      turnId,
      usage: rawRolloutUsage,
      warmupRequests,
      timing: {
        sentAtMs,
        startedAtMs: startedNotification.atMs,
        firstTokenAtMs: startedNotification.atMs + ttftMs,
        completedAtMs: completedNotification.atMs,
        ttftMs,
      },
    };
  })();
  return { completed, sentAtMs, started };
}

async function runManualCompaction(args: {
  client: DirectAppServerClient;
  rolloutPath: string;
  threadId: string;
}): Promise<NonNullable<CompactionRestartEvidence["compaction"]>> {
  const { client, rolloutPath, threadId } = args;
  const notificationIndex = client.notifications.length;
  const requestedAtMs = Date.now();
  await client.request("thread/compact/start", { threadId });
  const started = await client.waitForNotification(
    (notification) => {
      if (
        notification.method !== "item/started" ||
        notificationThreadId(notification) !== threadId ||
        !isJsonObject(notification.params)
      ) {
        return false;
      }
      const item = notification.params.item;
      return isJsonObject(item) && item.type === "contextCompaction";
    },
    "manual compaction item/started",
    notificationIndex,
  );
  const startedParams = requiredObject(
    started.params,
    "manual compaction item/started params",
  );
  const startedItem = requiredObject(
    startedParams.item,
    "manual compaction item/started item",
  );
  const itemId = requiredString(startedItem.id, "manual compaction item id");
  const turnId = requiredString(
    startedParams.turnId,
    "manual compaction turn id",
  );
  const completed = await client.waitForNotification(
    (notification) => {
      if (
        notification.method !== "item/completed" ||
        notificationThreadId(notification) !== threadId ||
        notificationTurnId(notification) !== turnId ||
        !isJsonObject(notification.params)
      ) {
        return false;
      }
      const item = notification.params.item;
      return (
        isJsonObject(item) &&
        item.type === "contextCompaction" &&
        item.id === itemId
      );
    },
    "manual compaction item/completed",
    notificationIndex,
  );
  // contextCompaction item completion precedes the compact task's terminal
  // event. A turn/start submitted in that interval is rejected as steering a
  // non-steerable Compact turn, so wait for App Server's canonical idle state.
  const idle = await client.waitForNotification(
    (notification) => {
      if (
        notification.method !== "thread/status/changed" ||
        notificationThreadId(notification) !== threadId ||
        !isJsonObject(notification.params)
      ) {
        return false;
      }
      const status = notification.params.status;
      return isJsonObject(status) && status.type === "idle";
    },
    "manual compaction thread idle",
    notificationIndex,
  );
  const rawResponse = client.notifications
    .slice(notificationIndex)
    .find(
      (notification) =>
        notification.method === "rawResponse/completed" &&
        notificationThreadId(notification) === threadId &&
        notificationTurnId(notification) === turnId,
    );
  if (!rawResponse) {
    throw new Error("Manual compaction did not emit rawResponse/completed");
  }
  const usageNotification = client.notifications
    .slice(notificationIndex)
    .filter(
      (notification) =>
        notification.method === "thread/tokenUsage/updated" &&
        notificationThreadId(notification) === threadId &&
        notificationTurnId(notification) === turnId,
    )
    .at(-1);
  if (!usageNotification) {
    throw new Error("Manual compaction did not emit token usage");
  }
  const providerUsage = parseRawResponseUsage(rawResponse);
  // Compaction replaces history and then recomputes context usage. The
  // thread/tokenUsage update describes that new context, while rawResponse
  // describes the Provider call that produced the summary.
  const postCompactionContextUsage = readLatestRawTokenUsage(rolloutPath);
  expect(parseAppServerUsage(usageNotification)).toEqual(
    postCompactionContextUsage,
  );
  const rawParams = requiredObject(
    rawResponse.params,
    "manual compaction rawResponse/completed params",
  );
  return {
    completedAtMs: completed.atMs,
    idleAtMs: idle.atMs,
    itemId,
    postCompactionContextUsage,
    providerResponseId: requiredString(
      rawParams.responseId,
      "manual compaction response id",
    ),
    providerUsage,
    requestedAtMs,
    turnId,
  };
}

function currentInputItemFingerprint(request: CacheRequestTelemetry): string {
  const fingerprint = request.inputItemFingerprints.at(-1);
  if (!fingerprint)
    throw new Error("Seed request has no input-item fingerprint");
  return fingerprint;
}

function fingerprintCount(
  request: CacheRequestTelemetry,
  fingerprint: string,
): number {
  return request.inputItemFingerprints.filter(
    (candidate) => candidate === fingerprint,
  ).length;
}

interface EffectiveRequestContext {
  fingerprints: string[];
  sentinelCounts: { A: number; B: number; P: number; root: number };
}

function reconstructEffectiveRequestContexts(
  turns: readonly CompletedGateTurn[],
  pSeedFingerprint: string,
): Map<GateTurnLabel, EffectiveRequestContext> {
  const byResponseId = new Map<string, EffectiveRequestContext>();
  const byLabel = new Map<GateTurnLabel, EffectiveRequestContext>();
  for (const turn of turns) {
    const priorTurn = byResponseId.get(turn.request.previousResponseId);
    const warmup = turn.warmupRequests.at(-1);
    const inherited =
      priorTurn ??
      (turn.request.previousResponseId.length > 0 && warmup
        ? {
            fingerprints: warmup.inputItemFingerprints,
            sentinelCounts: {
              root: warmup.rootSentinelCount,
              A: warmup.leftSentinelCount,
              B: warmup.rightSentinelCount,
              P: fingerprintCount(warmup, pSeedFingerprint),
            },
          }
        : {
            fingerprints: [],
            sentinelCounts: { root: 0, A: 0, B: 0, P: 0 },
          });
    const context: EffectiveRequestContext = {
      fingerprints: [
        ...inherited.fingerprints,
        ...turn.request.inputItemFingerprints,
      ],
      sentinelCounts: {
        root: inherited.sentinelCounts.root + turn.request.rootSentinelCount,
        A: inherited.sentinelCounts.A + turn.request.leftSentinelCount,
        B: inherited.sentinelCounts.B + turn.request.rightSentinelCount,
        P:
          inherited.sentinelCounts.P +
          fingerprintCount(turn.request, pSeedFingerprint),
      },
    };
    if (turn.providerResponseId)
      byResponseId.set(turn.providerResponseId, context);
    byLabel.set(turn.label, context);
  }
  return byLabel;
}

function resolveProviderResponseIds(turns: readonly CompletedGateTurn[]): void {
  const byLabel = new Map(turns.map((turn) => [turn.label, turn]));
  const inferFromSuccessor = (
    sourceLabel: GateTurnLabel,
    successorLabel: GateTurnLabel,
  ): void => {
    const source = byLabel.get(sourceLabel);
    const successor = byLabel.get(successorLabel);
    if (!source || !successor || source.providerResponseId) return;
    if (successor.request.previousResponseId.length > 0) {
      source.providerResponseId = successor.request.previousResponseId;
    }
  };
  inferFromSuccessor("R0", "R1");
  inferFromSuccessor("R1", "R2");
  inferFromSuccessor("R2", "R3");
  const r1 = byLabel.get("R1");
  const a1PreviousResponseId = byLabel.get("A1")?.request.previousResponseId;
  const b1PreviousResponseId = byLabel.get("B1")?.request.previousResponseId;
  if (
    r1 &&
    !r1.providerResponseId &&
    a1PreviousResponseId &&
    a1PreviousResponseId === b1PreviousResponseId
  ) {
    r1.providerResponseId = a1PreviousResponseId;
  }
  inferFromSuccessor("R1", "P1");
  inferFromSuccessor("A1", "A2");
  inferFromSuccessor("B1", "B2");
  inferFromSuccessor("C1", "C2");
  inferFromSuccessor("P1", "P2");
}

function assertNoToolActivity(
  client: DirectAppServerClient,
  additionalAllowedTypes: readonly string[] = [],
): void {
  const allowedTypes = new Set([
    "agentMessage",
    "reasoning",
    "userMessage",
    ...additionalAllowedTypes,
  ]);
  const unexpected = client.notifications.flatMap((notification) => {
    if (
      notification.method !== "item/started" ||
      !isJsonObject(notification.params)
    ) {
      return [];
    }
    const item = notification.params.item;
    if (!isJsonObject(item) || typeof item.type !== "string")
      return ["unknown"];
    return allowedTypes.has(item.type) ? [] : [item.type];
  });
  expect(unexpected).toEqual([]);
  expect(client.serverRequests).toEqual([]);
}

function evidenceTurn(
  turn: CompletedGateTurn,
  effectiveSentinelCounts: { A: number; B: number; P: number; root: number },
): NonNullable<GateEvidence["turns"]>[number] {
  return {
    label: turn.label,
    threadId: turn.threadId,
    turnId: turn.turnId,
    timing: turn.timing,
    requestBytes: turn.request.requestBytes,
    requestFingerprint: turn.request.inputFingerprint,
    inputItemFingerprints: turn.request.inputItemFingerprints,
    previousResponseId: turn.request.previousResponseId,
    providerResponseId: turn.providerResponseId,
    sentinelCounts: effectiveSentinelCounts,
    usage: turn.usage,
    warmupRequests: turn.warmupRequests.map((request) => ({
      requestFingerprint: request.inputFingerprint,
      inputItemFingerprints: request.inputItemFingerprints,
      previousResponseId: request.previousResponseId,
    })),
  };
}

describe("direct Gate manifest and isolated storage", () => {
  it("loads the current artifact from the checked-in manifest and rejects a different commit", () => {
    const manifest = readFileSync(
      join(repositoryRoot, "docs", "ENGINE_BUILD_MANIFEST.yaml"),
      "utf8",
    );
    const artifact = loadEngineBuildManifest();
    expect(artifact.binary).toBe("codex-app-server");
    expect(artifact.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(artifact.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(artifact.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(() =>
      parseEngineBuildManifest(
        manifest.replace(
          `  modified_commit: ${artifact.commit}`,
          "  modified_commit: different",
        ),
      ),
    ).toThrow("modified commits differ");
  });

  it("reads history positions from the isolated SQLite directory", () => {
    const workspace = mkdtempSync(join(tmpdir(), "bb-direct-gate-harness-"));
    try {
      const roots = createGateStorageRoots(workspace, randomUUID());
      expect(roots.sessionStateHome).not.toBe(roots.sqliteHome);
      const database = join(roots.sqliteHome, "thread_history_1.sqlite");
      const result = spawnSync(
        "sqlite3",
        [
          database,
          "CREATE TABLE thread_turns (thread_id TEXT, turn_id TEXT, rollout_end_ordinal INTEGER, rollout_end_byte_offset INTEGER); INSERT INTO thread_turns VALUES ('thread-test', 'turn-test', 3, 400);",
        ],
        { encoding: "utf8" },
      );
      expect(result.status).toBe(0);
      expect(
        readExpectedTurnPosition(roots.sqliteHome, "thread-test", "turn-test"),
      ).toEqual({
        threadId: "thread-test",
        endOrdinalExclusive: 4,
        endByteOffset: 400,
      });
      expect(() =>
        readExpectedTurnPosition(
          roots.sessionStateHome,
          "thread-test",
          "turn-test",
        ),
      ).toThrow("Missing paginated history database");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

describe("direct modified Codex protocol and cleanup Gate", () => {
  it.runIf(
    Boolean(appServerPath) && process.env.BB_RUN_CODEX_PROTOCOL_GATE === "1",
  )(
    "starts, reads, rejects an empty-thread fork, then deletes and cleans up without sending a model turn",
    async () => {
      if (!appServerPath)
        throw new Error("BB_CODEX_APP_SERVER_PATH is required");
      const binaryPath = realpathSync(appServerPath);
      const manifest = loadEngineBuildManifest();
      expect(
        createHash("sha256").update(readFileSync(binaryPath)).digest("hex"),
      ).toBe(manifest.sha256);
      const runId = randomUUID();
      const workspaceOwner = createProviderSessionWorkspace({
        prefix: `protocol-${runId}`,
        sourceCheckout: repositoryRoot,
      });
      const storageRoots = createGateStorageRoots(workspaceOwner.path, runId);
      const codexHome = resolve(
        process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      );
      const evidencePath =
        process.env.BB_CODEX_PROTOCOL_GATE_EVIDENCE_PATH ??
        `/tmp/rbbt-codex-protocol-${runId}.json`;
      const evidence: Record<string, unknown> = {
        runId,
        workspace: workspaceOwner.path,
        storageRoots,
        manifest,
        modelTurns: 0,
        outcome: "failed",
      };
      const persist = () =>
        writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
      persist();
      let client: DirectAppServerClient | null = null;
      let failure: unknown;
      try {
        const childEnv: NodeJS.ProcessEnv = {
          ...process.env,
          CODEX_HOME: codexHome,
          CODEX_SESSION_STATE_HOME: storageRoots.sessionStateHome,
          CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID: "1",
        };
        delete childEnv.OPENAI_API_KEY;
        client = new DirectAppServerClient(
          binaryPath,
          storageRoots.sqliteHome,
          childEnv,
        );
        await client.initialize();
        const root = parseThreadIdentity(
          await client.request("thread/start", {
            cwd: workspaceOwner.path,
            model: "gpt-5.6-luna",
            approvalPolicy: "never",
            sandbox: "read-only",
            historyMode,
            experimentalRawEvents: true,
          }),
          "protocol root",
        );
        evidence.root = root;
        persist();
        expect(root.sessionId).toBe(root.id);
        expect(root.historyMode).toBe(historyMode);
        const rootRead = await client.request("thread/read", {
          includeTurns: false,
          threadId: root.id,
        });
        const readRoot = parseThreadIdentity(rootRead, "protocol root read");
        const readThread = requiredObject(
          requiredObject(rootRead, "protocol root read response").thread,
          "protocol root read response.thread",
        );
        expect(readRoot).toMatchObject({
          forkedFromId: null,
          historyMode,
          id: root.id,
          sessionId: root.id,
        });
        expect(
          requiredString(
            readThread.cwd,
            "protocol root read response.thread.cwd",
          ),
        ).toBe(workspaceOwner.path);
        expect(threadTurns(rootRead, "protocol root read")).toEqual([]);
        evidence.read = {
          cwd: workspaceOwner.path,
          threadId: readRoot.id,
          turns: 0,
        };
        persist();
        const expectedForkError = `no rollout found for thread id ${root.id}`;
        const forkFailure = await client
          .request("thread/fork", {
            threadId: root.id,
            cwd: workspaceOwner.path,
            model: "gpt-5.6-luna",
            approvalPolicy: "never",
            sandbox: "read-only",
          })
          .then(
            () => {
              throw new Error(
                "Empty protocol thread fork unexpectedly succeeded without a model turn",
              );
            },
            (error: unknown) => error,
          );
        const forkError =
          forkFailure instanceof Error
            ? forkFailure.message
            : String(forkFailure);
        expect(forkError).toBe(expectedForkError);
        evidence.fork = { error: forkError, outcome: "rejected" };
        persist();
        const deleteResult = await client.request("thread/delete", {
          threadId: root.id,
        });
        expect(
          requiredObject(
            deleteResult,
            "protocol empty root thread/delete response",
          ),
        ).toEqual({});
        await expect(
          client.request("thread/read", {
            includeTurns: false,
            threadId: root.id,
          }),
        ).rejects.toThrow(`thread not loaded: ${root.id}`);
        expect(
          client.notifications.filter(
            (notification) => notification.method === "turn/started",
          ),
        ).toEqual([]);
        evidence.delete = { threadId: root.id };
        evidence.outcome = "passed";
      } catch (error) {
        failure = error;
        evidence.failure ??=
          error instanceof Error ? error.message : String(error);
      } finally {
        await client?.close();
        const cleanup = await cleanupProviderSessionWorkspace({
          appServerPath: binaryPath,
          codexHome,
          codexSessionStateHome: storageRoots.sessionStateHome,
          codexSqliteHome: storageRoots.sqliteHome,
          repositoryRoot,
          workspace: workspaceOwner,
        });
        evidence.cleanup = cleanup;
        persist();
        try {
          assertProviderSessionCleanupSucceeded(cleanup);
        } catch (error) {
          failure ??= error;
          evidence.failure ??=
            error instanceof Error ? error.message : String(error);
          evidence.outcome = "failed";
          persist();
        }
      }
      if (failure) throw failure;
    },
    90_000,
  );
});

describe("direct modified Codex paginated lineage and Prefix Cache Gate", () => {
  it.runIf(runGate)(
    "proves the fixed eight-Turn root/A/B/continued-parent lineage without bb runtime",
    async () => {
      if (!appServerPath)
        throw new Error("BB_CODEX_APP_SERVER_PATH is required");
      const binaryPath = realpathSync(appServerPath);
      const engineManifest = loadEngineBuildManifest();
      const codexHome = resolve(
        process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      );
      const runId = randomUUID();
      const rootSentinel = `RBBT_ROOT_${runId}`;
      const aSentinel = `RBBT_A_${runId}`;
      const bSentinel = `RBBT_B_${runId}`;
      const pSentinel = `RBBT_P_${runId}`;
      const rootSeed = deterministicSeed("root-prefix", rootSeedBytes);
      const aSeed = deterministicSeed("branch-a-prefix", branchSeedBytes);
      const bSeed = deterministicSeed("branch-b-prefix", branchSeedBytes);
      const pSeed = deterministicSeed("parent-prefix", branchSeedBytes);
      const seedMeasurements = [
        measureSeed("root", rootSeed),
        measureSeed("A", aSeed),
        measureSeed("B", bSeed),
        measureSeed("P", pSeed),
      ];
      const evidencePath =
        process.env.BB_CODEX_CACHE_GATE_EVIDENCE_PATH ??
        join("/tmp", `rbbt-paginated-lineage-${runId}.json`);
      const engineHash = await sha256File(binaryPath);
      const versionResult = spawnSync(binaryPath, ["--version"], {
        encoding: "utf8",
      });
      const versionText = `${versionResult.stdout}${versionResult.stderr}`;
      expect(versionResult.status).toBe(0);
      expect(basename(binaryPath)).toBe(engineManifest.binary);
      expect(versionText).toContain(engineManifest.version);
      expect(engineHash).toBe(engineManifest.sha256);
      expect(process.env.OPENAI_API_KEY).toBeUndefined();
      const workspaceOwner = createProviderSessionWorkspace({
        prefix: `paginated-lineage-${runId}`,
        sourceCheckout: repositoryRoot,
      });
      const workspace = workspaceOwner.path;
      const gateStorageRoots = createGateStorageRoots(workspace, runId);

      const childEnv: NodeJS.ProcessEnv = { ...process.env };
      delete childEnv.OPENAI_API_KEY;
      Object.assign(childEnv, {
        CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID: "1",
        CODEX_SESSION_STATE_HOME: gateStorageRoots.sessionStateHome,
        CODEX_CHAT_TREE_CACHE_GATE_ROOT_SENTINEL: rootSentinel,
        CODEX_CHAT_TREE_CACHE_GATE_LEFT_SENTINEL: aSentinel,
        CODEX_CHAT_TREE_CACHE_GATE_RIGHT_SENTINEL: bSentinel,
        LOG_FORMAT: "json",
        RUST_LOG: "codex_chat_tree_cache_gate=info",
      });

      const evidence: GateEvidence = {
        runId,
        storageRoots: gateStorageRoots,
        outcome: "failed",
        failure: null,
        workspace,
        model,
        transport: expectedTransport,
        historyMode,
        seedMeasurements,
        harness: gitRepositoryState(),
        engine: {
          binaryPath,
          commit: engineManifest.commit,
          version: engineManifest.version,
          sha256: engineHash,
        },
        cleanup: {
          bbPersistenceTouched: false,
          claudeProjectDirectoryRemoved: false,
          codexDeleteAttemptCount: null,
          codexDeleteErrorCount: null,
          deleteMethod: "AgentRuntime thread/delete",
          matchingBbThreadCount: 0,
          matchingCodexSessionCount: null,
          remainingCodexArtifactPaths: null,
          scenarioDirectoryRemoved: false,
        },
      };
      let client: DirectAppServerClient | null = null;
      let testFailure: unknown;

      try {
        client = new DirectAppServerClient(
          binaryPath,
          gateStorageRoots.sqliteHome,
          childEnv,
        );
        await client.initialize();
        evidence.diagnosticModel = diagnosticModel;
        evidence.modelProfile = await client.modelProfile(model);
        const rootResult = await client.request("thread/start", {
          cwd: workspace,
          model,
          approvalPolicy: "never",
          sandbox: "read-only",
          historyMode,
          experimentalRawEvents: true,
          baseInstructions:
            "Return only the exact short marker requested by the user. Do not use tools.",
          developerInstructions:
            "Do not inspect files, call tools, ask questions, or add any other text.",
        });
        const root = parseThreadIdentity(rootResult, "root thread/start");
        expect(root.historyMode).toBe(historyMode);
        expect(root.sessionId).toBe(root.id);
        expect(root.forkedFromId).toBeNull();
        const rootRolloutPromise =
          root.path && existsSync(root.path)
            ? Promise.resolve(root.path)
            : waitForRolloutPath(gateStorageRoots.sessionStateHome, root.id);

        const r0 = await startGateTurn({
          client,
          label: "R0",
          marker: "R0_OK",
          threadId: root.id,
          rolloutPath: rootRolloutPromise,
          prompt: `${rootSentinel}\n${rootSeed}\nReply with exactly R0_OK.`,
        }).completed;
        const rootRollout = await rootRolloutPromise;
        expect(readSessionMeta(rootRollout)).toMatchObject({
          cwd: workspace,
          forkedFromId: null,
          historyBase: null,
          historyMode,
          id: root.id,
          sessionId: root.sessionId,
        });
        const r1 = await startGateTurn({
          client,
          label: "R1",
          marker: "R1_OK",
          threadId: root.id,
          rolloutPath: rootRollout,
          prompt: "Warm probe. Reply with exactly R1_OK.",
        }).completed;
        const cacheChecks: NonNullable<GateEvidence["cacheChecks"]> = [];
        const checkCache = (label: string, actual: number, minimum: number) => {
          cacheChecks.push({
            label,
            actual,
            minimum,
            passed: actual >= minimum,
          });
        };
        checkCache(
          "R1 warm root",
          r1.usage.cachedInputTokens,
          seedMeasurements[0]?.conservativeTokenEstimate ?? 0,
        );
        evidence.cacheChecks = cacheChecks;

        const [aResult, bResult] = await Promise.all([
          client.request("thread/fork", {
            threadId: root.id,
            lastTurnId: r1.turnId,
            cwd: workspace,
            model,
            approvalPolicy: "never",
            sandbox: "read-only",
          }),
          client.request("thread/fork", {
            threadId: root.id,
            lastTurnId: r1.turnId,
            cwd: workspace,
            model,
            approvalPolicy: "never",
            sandbox: "read-only",
          }),
        ]);
        const a = parseThreadIdentity(aResult, "A thread/fork");
        const b = parseThreadIdentity(bResult, "B thread/fork");
        expect(new Set([root.id, a.id, b.id]).size).toBe(3);
        expect(a.sessionId).toBe(root.sessionId);
        expect(b.sessionId).toBe(root.sessionId);
        expect(a.forkedFromId).toBe(root.id);
        expect(b.forkedFromId).toBe(root.id);
        const [aRollout, bRollout] = await Promise.all([
          a.path && existsSync(a.path)
            ? Promise.resolve(a.path)
            : waitForRolloutPath(gateStorageRoots.sessionStateHome, a.id),
          b.path && existsSync(b.path)
            ? Promise.resolve(b.path)
            : waitForRolloutPath(gateStorageRoots.sessionStateHome, b.id),
        ]);
        const rootMeta = readSessionMeta(rootRollout);
        const aMeta = readSessionMeta(aRollout);
        const bMeta = readSessionMeta(bRollout);
        const expectedR1Position = readExpectedTurnPosition(
          gateStorageRoots.sqliteHome,
          root.id,
          r1.turnId,
        );
        expect(rootMeta).toMatchObject({
          id: root.id,
          sessionId: root.id,
          forkedFromId: null,
          cwd: workspace,
          historyMode,
          historyBase: null,
        });
        expect(aMeta).toMatchObject({
          id: a.id,
          sessionId: root.id,
          forkedFromId: root.id,
          cwd: workspace,
          historyMode,
          historyBase: expectedR1Position,
        });
        expect(bMeta).toMatchObject({
          id: b.id,
          sessionId: root.id,
          forkedFromId: root.id,
          cwd: workspace,
          historyMode,
          historyBase: expectedR1Position,
        });
        const aLocalContentBeforeTurn = readFileSync(aRollout, "utf8");
        const bLocalContentBeforeTurn = readFileSync(bRollout, "utf8");
        expect(countOccurrences(aLocalContentBeforeTurn, rootSentinel)).toBe(0);
        expect(countOccurrences(bLocalContentBeforeTurn, rootSentinel)).toBe(0);
        expect(countOccurrences(aLocalContentBeforeTurn, "R0_OK")).toBe(0);
        expect(countOccurrences(bLocalContentBeforeTurn, "R1_OK")).toBe(0);

        const a1Handle = startGateTurn({
          client,
          label: "A1",
          marker: "A1_OK",
          threadId: a.id,
          rolloutPath: aRollout,
          prompt: `${aSentinel}\n${aSeed}\nReply with exactly A1_OK.`,
        });
        const b1Handle = startGateTurn({
          client,
          label: "B1",
          marker: "B1_OK",
          threadId: b.id,
          rolloutPath: bRollout,
          prompt: `${bSentinel}\n${bSeed}\nReply with exactly B1_OK.`,
        });
        const [a1, b1] = await Promise.all([
          a1Handle.completed,
          b1Handle.completed,
        ]);
        expect(
          Math.max(a1.timing.startedAtMs, b1.timing.startedAtMs),
        ).toBeLessThan(
          Math.min(a1.timing.completedAtMs, b1.timing.completedAtMs),
        );

        evidence.pacing = await separateCacheKeyRequestPhases(
          client,
          root.sessionId,
        );
        expect(evidence.pacing.firstPhaseRequestCount).toBeLessThan(15);

        const p1 = await startGateTurn({
          client,
          label: "P1",
          marker: "P1_OK",
          threadId: root.id,
          rolloutPath: rootRollout,
          prompt: `${pSentinel}\n${pSeed}\nReply with exactly P1_OK.`,
        }).completed;
        const aContribution = a1.usage.inputTokens - r1.usage.inputTokens;
        const bContribution = b1.usage.inputTokens - r1.usage.inputTokens;
        const pContribution = p1.usage.inputTokens - r1.usage.inputTokens;
        const aThreshold = deriveBranchThreshold(aContribution);
        const bThreshold = deriveBranchThreshold(bContribution);
        const pThreshold = deriveBranchThreshold(pContribution);
        const cR = r1.usage.cachedInputTokens;

        const a2 = await startGateTurn({
          client,
          label: "A2",
          marker: "A2_OK",
          threadId: a.id,
          rolloutPath: aRollout,
          prompt: "Probe branch A. Reply with exactly A2_OK.",
        }).completed;
        const b2 = await startGateTurn({
          client,
          label: "B2",
          marker: "B2_OK",
          threadId: b.id,
          rolloutPath: bRollout,
          prompt: "Probe branch B. Reply with exactly B2_OK.",
        }).completed;
        const p2 = await startGateTurn({
          client,
          label: "P2",
          marker: "P2_OK",
          threadId: root.id,
          rolloutPath: rootRollout,
          prompt: "Probe continued parent. Reply with exactly P2_OK.",
        }).completed;
        const turns = [r0, r1, a1, b1, p1, a2, b2, p2];
        expect(turns).toHaveLength(8);
        resolveProviderResponseIds(turns);
        const pSeedFingerprint = currentInputItemFingerprint(p1.request);
        const effectiveContexts = reconstructEffectiveRequestContexts(
          turns,
          pSeedFingerprint,
        );
        const effective = (label: GateTurnLabel): EffectiveRequestContext => {
          const context = effectiveContexts.get(label);
          if (!context)
            throw new Error(`Missing effective request context for ${label}`);
          return context;
        };
        evidence.identity = {
          executionThreadIds: { root: root.id, A: a.id, B: b.id },
          rootSessionId: root.sessionId,
          promptCacheKey: root.sessionId,
          rolloutPaths: { root: rootRollout, A: aRollout, B: bRollout },
          rolloutBytes: {
            root: statSync(rootRollout).size,
            A: statSync(aRollout).size,
            B: statSync(bRollout).size,
          },
          historyBase: {
            expectedR1: expectedR1Position,
            A: aMeta.historyBase ?? expectedR1Position,
            B: bMeta.historyBase ?? expectedR1Position,
          },
        };
        evidence.thresholds = {
          commonRootCachedTokens: cR,
          branchCachedDelta: { A: aThreshold, B: bThreshold, P: pThreshold },
        };
        evidence.turns = turns.map((turn) =>
          evidenceTurn(turn, effective(turn.label).sentinelCounts),
        );
        writeFileSync(
          evidencePath,
          `${JSON.stringify(evidence, null, 2)}\n`,
          "utf8",
        );
        assertFormalRequestProfile(turns);
        expect(fingerprintCount(p1.request, pSeedFingerprint)).toBe(1);

        checkCache(
          "A1 root reuse",
          a1.usage.cachedInputTokens,
          cR - commonPrefixToleranceTokens,
        );
        checkCache(
          "B1 root reuse",
          b1.usage.cachedInputTokens,
          cR - commonPrefixToleranceTokens,
        );
        checkCache(
          "A2 branch increment",
          a2.usage.cachedInputTokens - cR,
          aThreshold,
        );
        checkCache(
          "B2 branch increment",
          b2.usage.cachedInputTokens - cR,
          bThreshold,
        );
        checkCache(
          "P2 parent increment",
          p2.usage.cachedInputTokens - cR,
          pThreshold,
        );

        expect(a1.request.transport).toBe(expectedTransport);
        expect(b1.request.transport).toBe(expectedTransport);
        expect(
          turns.every((turn) => turn.request.promptCacheKey === root.sessionId),
        ).toBe(true);
        expect(turns.every((turn) => turn.request.model === model)).toBe(true);
        expect(a1.request.requestPropertiesFingerprint).toBe(
          b1.request.requestPropertiesFingerprint,
        );
        expect(a1.request.instructionsFingerprint).toBe(
          b1.request.instructionsFingerprint,
        );
        expect(a1.request.toolsFingerprint).toBe(b1.request.toolsFingerprint);
        expect(effective("A1").sentinelCounts).toEqual({
          root: 1,
          A: 1,
          B: 0,
          P: 0,
        });
        expect(effective("A2").sentinelCounts).toEqual({
          root: 1,
          A: 1,
          B: 0,
          P: 0,
        });
        expect(effective("B1").sentinelCounts).toEqual({
          root: 1,
          A: 0,
          B: 1,
          P: 0,
        });
        expect(effective("B2").sentinelCounts).toEqual({
          root: 1,
          A: 0,
          B: 1,
          P: 0,
        });
        expect(effective("P1").sentinelCounts).toEqual({
          root: 1,
          A: 0,
          B: 0,
          P: 1,
        });
        expect(effective("P2").sentinelCounts).toEqual({
          root: 1,
          A: 0,
          B: 0,
          P: 1,
        });
        const sharedParentByResponseId =
          a1.request.previousResponseId === r1.providerResponseId &&
          b1.request.previousResponseId === r1.providerResponseId;
        const sharedMaterializedPrefix =
          JSON.stringify(a1.request.inputItemFingerprints.slice(0, -1)) ===
          JSON.stringify(b1.request.inputItemFingerprints.slice(0, -1));
        expect(sharedParentByResponseId || sharedMaterializedPrefix).toBe(true);

        const sameKeyRequests = parseCacheRequestTelemetry(
          client.stderrLines,
        ).filter((request) => request.promptCacheKey === root.sessionId);
        expect(maxRequestsInRollingMinute(sameKeyRequests)).toBeLessThan(15);
        assertNoToolActivity(client);
        const failedCacheChecks = cacheChecks.filter((check) => !check.passed);
        if (failedCacheChecks.length)
          throw new Error(
            `Cache thresholds failed: ${JSON.stringify(failedCacheChecks)}`,
          );

        evidence.outcome = "passed";
      } catch (error) {
        testFailure = error;
        evidence.failure ??=
          error instanceof Error ? error.message : String(error);
      } finally {
        if (client) {
          evidence.wireRequests = parseCacheRequestTelemetry(
            client.stderrLines,
          );
          try {
            await client.close();
          } catch (error) {
            if (!testFailure) testFailure = error;
            evidence.failure ??=
              error instanceof Error ? error.message : String(error);
            evidence.outcome = "failed";
          }
        }
        const cleanupResult = await cleanupProviderSessionWorkspace({
          appServerPath: binaryPath,
          codexHome,
          codexSessionStateHome: gateStorageRoots.sessionStateHome,
          codexSqliteHome: gateStorageRoots.sqliteHome,
          repositoryRoot,
          workspace: workspaceOwner,
        });
        evidence.cleanup.errors = cleanupResult.cleanupErrors;
        evidence.cleanup.claudeProjectDirectoryRemoved =
          cleanupResult.claudeProjectDirectoryRemoved;
        evidence.cleanup.codexDeleteAttemptCount =
          cleanupResult.codexDeleteAttemptCount;
        evidence.cleanup.codexDeleteErrorCount =
          cleanupResult.codexDeleteErrorCount;
        evidence.cleanup.matchingCodexSessionCount =
          cleanupResult.matchingCodexSessionCount;
        evidence.cleanup.remainingCodexArtifactPaths =
          cleanupResult.remainingCodexArtifactPaths;
        evidence.cleanup.scenarioDirectoryRemoved =
          cleanupResult.scenarioDirectoryRemoved;
        try {
          assertProviderSessionCleanupSucceeded(cleanupResult);
        } catch (error) {
          if (!testFailure) testFailure = error;
          evidence.failure ??=
            error instanceof Error ? error.message : String(error);
          evidence.outcome = "failed";
        }
        mkdirSync(dirname(evidencePath), { recursive: true });
        writeFileSync(
          evidencePath,
          `${JSON.stringify(evidence, null, 2)}\n`,
          "utf8",
        );
      }

      expect(evidence.cleanup.claudeProjectDirectoryRemoved).toBe(true);
      expect(evidence.cleanup.codexDeleteErrorCount).toBe(0);
      expect(evidence.cleanup.matchingCodexSessionCount).toBe(0);
      expect(evidence.cleanup.remainingCodexArtifactPaths).toEqual([]);
      expect(evidence.cleanup.scenarioDirectoryRemoved).toBe(true);
      expect(evidence.cleanup.matchingBbThreadCount).toBe(0);
      if (testFailure) throw testFailure;
      expect(evidence.outcome).toBe("passed");
    },
    liveGateTimeoutMs,
  );

  it.runIf(runDeepLineageGate)(
    "preserves recursive paginated cutoffs while both source lineages continue",
    async () => {
      if (!appServerPath) {
        throw new Error("BB_CODEX_APP_SERVER_PATH is required");
      }
      const binaryPath = realpathSync(appServerPath);
      const engineManifest = loadEngineBuildManifest();

      const runId = randomUUID();
      const rootSentinel = `RBBT_DEEP_ROOT_${runId}`;
      const aAncestorSentinel = `RBBT_DEEP_A_ANCESTOR_${runId}`;
      const sourceLaterSentinel = `RBBT_DEEP_SOURCE_LATER_${runId}`;
      const evidencePath =
        process.env.BB_CODEX_DEEP_LINEAGE_GATE_EVIDENCE_PATH ??
        join("/tmp", `rbbt-deep-lineage-${runId}.json`);
      const codexHome = resolve(
        process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      );
      const engineHash = await sha256File(binaryPath);
      const versionResult = spawnSync(binaryPath, ["--version"], {
        encoding: "utf8",
      });
      expect(versionResult.status).toBe(0);
      expect(basename(binaryPath)).toBe(engineManifest.binary);
      expect(`${versionResult.stdout}${versionResult.stderr}`).toContain(
        engineManifest.version,
      );
      expect(engineHash).toBe(engineManifest.sha256);
      expect(process.env.OPENAI_API_KEY).toBeUndefined();

      const workspaceOwner = createProviderSessionWorkspace({
        prefix: `deep-lineage-${runId}`,
        sourceCheckout: repositoryRoot,
      });
      const workspace = workspaceOwner.path;
      const gateStorageRoots = createGateStorageRoots(workspace, runId);
      const childEnv: NodeJS.ProcessEnv = { ...process.env };
      delete childEnv.OPENAI_API_KEY;
      Object.assign(childEnv, {
        CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID: "1",
        CODEX_SESSION_STATE_HOME: gateStorageRoots.sessionStateHome,
        CODEX_CHAT_TREE_CACHE_GATE_ROOT_SENTINEL: rootSentinel,
        CODEX_CHAT_TREE_CACHE_GATE_LEFT_SENTINEL: aAncestorSentinel,
        CODEX_CHAT_TREE_CACHE_GATE_RIGHT_SENTINEL: sourceLaterSentinel,
        LOG_FORMAT: "json",
        RUST_LOG: "codex_chat_tree_cache_gate=info",
      });

      const evidence: DeepLineageEvidence = {
        cleanup: {
          bbPersistenceTouched: false,
          claudeProjectDirectoryRemoved: false,
          codexDeleteAttemptCount: null,
          codexDeleteErrorCount: null,
          deleteMethod: "AgentRuntime thread/delete",
          matchingBbThreadCount: 0,
          matchingCodexSessionCount: null,
          remainingCodexArtifactPaths: null,
          scenarioDirectoryRemoved: false,
        },
        engine: {
          binaryPath,
          commit: engineManifest.commit,
          sha256: engineHash,
          version: engineManifest.version,
        },
        failure: null,
        harness: gitRepositoryState(),
        historyMode,
        model,
        outcome: "failed",
        runId,
        storageRoots: gateStorageRoots,
        transport: expectedTransport,
        workspace,
      };
      let client: DirectAppServerClient | null = null;
      let testFailure: unknown;

      try {
        client = new DirectAppServerClient(
          binaryPath,
          gateStorageRoots.sqliteHome,
          childEnv,
        );
        await client.initialize();
        const rootResult = await client.request("thread/start", {
          approvalPolicy: "never",
          baseInstructions:
            "Return only the exact short marker requested by the user. Do not use tools.",
          cwd: workspace,
          developerInstructions:
            "Do not inspect files, call tools, ask questions, or add any other text.",
          experimentalRawEvents: true,
          historyMode,
          model,
          sandbox: "read-only",
        });
        const root = parseThreadIdentity(rootResult, "deep root thread/start");
        expect(root).toMatchObject({
          forkedFromId: null,
          historyMode,
          sessionId: root.id,
        });
        const rootRolloutPromise =
          root.path && existsSync(root.path)
            ? Promise.resolve(root.path)
            : waitForRolloutPath(gateStorageRoots.sessionStateHome, root.id);
        const r0 = await startGateTurn({
          client,
          label: "R0",
          marker: "DEEP_R0_OK",
          prompt: `${rootSentinel}\nReply with exactly DEEP_R0_OK.`,
          rolloutPath: rootRolloutPromise,
          threadId: root.id,
        }).completed;
        const rootRollout = await rootRolloutPromise;
        expect(readSessionMeta(rootRollout)).toMatchObject({
          cwd: workspace,
          forkedFromId: null,
          historyBase: null,
          historyMode,
          id: root.id,
          sessionId: root.sessionId,
        });
        const r1 = await startGateTurn({
          client,
          label: "R1",
          marker: "DEEP_R1_OK",
          prompt: "Historical anchor. Reply with exactly DEEP_R1_OK.",
          rolloutPath: rootRollout,
          threadId: root.id,
        }).completed;
        const expectedR1 = readExpectedTurnPosition(
          gateStorageRoots.sqliteHome,
          root.id,
          r1.turnId,
        );
        const r2 = await startGateTurn({
          client,
          label: "R2",
          marker: "DEEP_R2_OK",
          prompt: `${sourceLaterSentinel}\nRoot continued past R1. Reply with exactly DEEP_R2_OK.`,
          rolloutPath: rootRollout,
          threadId: root.id,
        }).completed;

        const aResult = await client.request("thread/fork", {
          approvalPolicy: "never",
          cwd: workspace,
          lastTurnId: r1.turnId,
          model,
          sandbox: "read-only",
          threadId: root.id,
        });
        const a = parseThreadIdentity(aResult, "deep A thread/fork");
        expect(a).toMatchObject({
          forkedFromId: root.id,
          historyMode,
          sessionId: root.sessionId,
        });
        const aRollout =
          a.path && existsSync(a.path)
            ? a.path
            : await waitForRolloutPath(gateStorageRoots.sessionStateHome, a.id);
        const aMetaAtFork = readSessionMeta(aRollout);
        expect(aMetaAtFork).toMatchObject({
          cwd: workspace,
          forkedFromId: root.id,
          historyBase: expectedR1,
          historyMode,
          id: a.id,
          sessionId: root.sessionId,
        });
        const aLocalBeforeTurn = readFileSync(aRollout, "utf8");
        expect(countOccurrences(aLocalBeforeTurn, rootSentinel)).toBe(0);
        expect(countOccurrences(aLocalBeforeTurn, sourceLaterSentinel)).toBe(0);
        expect(countOccurrences(aLocalBeforeTurn, "DEEP_R0_OK")).toBe(0);
        expect(countOccurrences(aLocalBeforeTurn, "DEEP_R1_OK")).toBe(0);

        const a1 = await startGateTurn({
          client,
          label: "A1",
          marker: "DEEP_A1_OK",
          prompt: `${aAncestorSentinel}\nReply with exactly DEEP_A1_OK.`,
          rolloutPath: aRollout,
          threadId: a.id,
        }).completed;
        const expectedA1 = readExpectedTurnPosition(
          gateStorageRoots.sqliteHome,
          a.id,
          a1.turnId,
        );

        const cResult = await client.request("thread/fork", {
          approvalPolicy: "never",
          cwd: workspace,
          lastTurnId: a1.turnId,
          model,
          sandbox: "read-only",
          threadId: a.id,
        });
        const c = parseThreadIdentity(cResult, "deep C thread/fork");
        expect(c).toMatchObject({
          forkedFromId: a.id,
          historyMode,
          sessionId: root.sessionId,
        });
        expect(new Set([root.id, a.id, c.id]).size).toBe(3);
        const cRollout =
          c.path && existsSync(c.path)
            ? c.path
            : await waitForRolloutPath(gateStorageRoots.sessionStateHome, c.id);
        const cMetaAtFork = readSessionMeta(cRollout);
        expect(cMetaAtFork).toMatchObject({
          cwd: workspace,
          forkedFromId: a.id,
          historyBase: expectedA1,
          historyMode,
          id: c.id,
          sessionId: root.sessionId,
        });
        const cLocalBeforeTurn = readFileSync(cRollout, "utf8");
        expect(countOccurrences(cLocalBeforeTurn, rootSentinel)).toBe(0);
        expect(countOccurrences(cLocalBeforeTurn, aAncestorSentinel)).toBe(0);
        expect(countOccurrences(cLocalBeforeTurn, sourceLaterSentinel)).toBe(0);
        expect(countOccurrences(cLocalBeforeTurn, "DEEP_R0_OK")).toBe(0);
        expect(countOccurrences(cLocalBeforeTurn, "DEEP_R1_OK")).toBe(0);
        expect(countOccurrences(cLocalBeforeTurn, "Historical anchor.")).toBe(
          0,
        );
        expect(countOccurrences(cLocalBeforeTurn, "DEEP_A1_OK")).toBe(0);

        const c1 = await startGateTurn({
          client,
          label: "C1",
          marker: "DEEP_C1_OK",
          prompt: "Recursive child probe. Reply with exactly DEEP_C1_OK.",
          rolloutPath: cRollout,
          threadId: c.id,
        }).completed;
        const r3 = await startGateTurn({
          client,
          label: "R3",
          marker: "DEEP_R3_OK",
          prompt: `${sourceLaterSentinel}\nRoot continued again. Reply with exactly DEEP_R3_OK.`,
          rolloutPath: rootRollout,
          threadId: root.id,
        }).completed;
        const a2 = await startGateTurn({
          client,
          label: "A2",
          marker: "DEEP_A2_OK",
          prompt: `${sourceLaterSentinel}\nA continued after C fork. Reply with exactly DEEP_A2_OK.`,
          rolloutPath: aRollout,
          threadId: a.id,
        }).completed;
        const c2 = await startGateTurn({
          client,
          label: "C2",
          marker: "DEEP_C2_OK",
          prompt:
            "Probe the frozen recursive lineage. Reply with exactly DEEP_C2_OK.",
          rolloutPath: cRollout,
          threadId: c.id,
        }).completed;
        const turns = [r0, r1, r2, a1, c1, r3, a2, c2];
        expect(turns).toHaveLength(8);
        resolveProviderResponseIds(turns);
        assertFormalRequestProfile(turns);
        expect(
          turns.every(
            (turn) =>
              turn.request.model === model &&
              turn.request.transport === expectedTransport &&
              turn.request.promptCacheKey === root.sessionId,
          ),
        ).toBe(true);
        const expectedSentinelCounts = new Map<
          GateTurnLabel,
          { AAncestor: number; root: number; sourceLater: number }
        >([
          ["R0", { AAncestor: 0, root: 1, sourceLater: 0 }],
          ["R1", { AAncestor: 0, root: 1, sourceLater: 0 }],
          ["R2", { AAncestor: 0, root: 1, sourceLater: 1 }],
          ["A1", { AAncestor: 1, root: 1, sourceLater: 0 }],
          ["C1", { AAncestor: 1, root: 1, sourceLater: 0 }],
          ["R3", { AAncestor: 0, root: 1, sourceLater: 2 }],
          ["A2", { AAncestor: 1, root: 1, sourceLater: 1 }],
          ["C2", { AAncestor: 1, root: 1, sourceLater: 0 }],
        ]);
        for (const turn of turns) {
          const expected = expectedSentinelCounts.get(turn.label);
          if (!expected) {
            throw new Error(`Missing sentinel expectation for ${turn.label}`);
          }
          expect({
            AAncestor: turn.request.leftSentinelCount,
            root: turn.request.rootSentinelCount,
            sourceLater: turn.request.rightSentinelCount,
          }).toEqual(expected);
        }
        expect(readSessionMeta(aRollout).historyBase).toEqual(expectedR1);
        expect(readSessionMeta(cRollout).historyBase).toEqual(expectedA1);
        expect(
          countOccurrences(
            readFileSync(rootRollout, "utf8"),
            aAncestorSentinel,
          ),
        ).toBe(0);
        expect(
          countOccurrences(readFileSync(rootRollout, "utf8"), "DEEP_A1_OK"),
        ).toBe(0);
        expect(
          countOccurrences(readFileSync(rootRollout, "utf8"), "DEEP_C1_OK"),
        ).toBe(0);
        const cLocalContent = readFileSync(cRollout, "utf8");
        expect(countOccurrences(cLocalContent, rootSentinel)).toBe(0);
        expect(countOccurrences(cLocalContent, aAncestorSentinel)).toBe(0);
        expect(countOccurrences(cLocalContent, sourceLaterSentinel)).toBe(0);
        expect(countOccurrences(cLocalContent, "DEEP_R0_OK")).toBe(0);
        expect(countOccurrences(cLocalContent, "DEEP_R1_OK")).toBe(0);
        expect(countOccurrences(cLocalContent, "DEEP_R2_OK")).toBe(0);
        expect(countOccurrences(cLocalContent, "DEEP_R3_OK")).toBe(0);
        expect(countOccurrences(cLocalContent, "DEEP_A1_OK")).toBe(0);
        expect(countOccurrences(cLocalContent, "DEEP_A2_OK")).toBe(0);
        assertNoToolActivity(client);
        expect(client.serverRequests).toEqual([]);

        const rolloutBytes = {
          A: statSync(aRollout).size,
          C: statSync(cRollout).size,
          root: statSync(rootRollout).size,
        };
        const localRolloutBytes =
          rolloutBytes.root + rolloutBytes.A + rolloutBytes.C;
        const referencedAncestorBytesEstimate =
          expectedR1.endByteOffset * 2 + expectedA1.endByteOffset;
        const materializedCopyEstimateBytes =
          localRolloutBytes + referencedAncestorBytesEstimate;
        expect(expectedR1.endByteOffset).toBeGreaterThan(0);
        expect(expectedA1.endByteOffset).toBeGreaterThan(0);
        evidence.identity = {
          executionThreadIds: { A: a.id, C: c.id, root: root.id },
          historyBase: {
            A: readSessionMeta(aRollout).historyBase ?? expectedR1,
            C: readSessionMeta(cRollout).historyBase ?? expectedA1,
            expectedA1,
            expectedR1,
          },
          promptCacheKey: root.sessionId,
          rolloutBytes,
          rolloutPaths: { A: aRollout, C: cRollout, root: rootRollout },
          rootSessionId: root.sessionId,
          storage: {
            referencedAncestorBytesEstimate,
            localRolloutBytes,
            materializedCopyEstimateBytes,
          },
        };
        evidence.turns = turns.map((turn) => ({
          inputItemFingerprints: turn.request.inputItemFingerprints,
          label: turn.label,
          previousResponseId: turn.request.previousResponseId,
          providerResponseId: turn.providerResponseId,
          requestBytes: turn.request.requestBytes,
          requestFingerprint: turn.request.inputFingerprint,
          sentinelCounts: {
            AAncestor: turn.request.leftSentinelCount,
            root: turn.request.rootSentinelCount,
            sourceLater: turn.request.rightSentinelCount,
          },
          threadId: turn.threadId,
          timing: turn.timing,
          turnId: turn.turnId,
          usage: turn.usage,
        }));
        evidence.outcome = "passed";
      } catch (error) {
        testFailure = error;
        evidence.failure ??=
          error instanceof Error ? error.message : String(error);
      } finally {
        if (client) {
          evidence.wireRequests = parseCacheRequestTelemetry(
            client.stderrLines,
          );
          try {
            await client.close();
          } catch (error) {
            if (!testFailure) testFailure = error;
            evidence.failure ??=
              error instanceof Error ? error.message : String(error);
            evidence.outcome = "failed";
          }
        }
        const cleanupResult = await cleanupProviderSessionWorkspace({
          appServerPath: binaryPath,
          codexHome,
          codexSessionStateHome: gateStorageRoots.sessionStateHome,
          codexSqliteHome: gateStorageRoots.sqliteHome,
          repositoryRoot,
          workspace: workspaceOwner,
        });
        evidence.cleanup.errors = cleanupResult.cleanupErrors;
        evidence.cleanup.claudeProjectDirectoryRemoved =
          cleanupResult.claudeProjectDirectoryRemoved;
        evidence.cleanup.codexDeleteAttemptCount =
          cleanupResult.codexDeleteAttemptCount;
        evidence.cleanup.codexDeleteErrorCount =
          cleanupResult.codexDeleteErrorCount;
        evidence.cleanup.matchingCodexSessionCount =
          cleanupResult.matchingCodexSessionCount;
        evidence.cleanup.remainingCodexArtifactPaths =
          cleanupResult.remainingCodexArtifactPaths;
        evidence.cleanup.scenarioDirectoryRemoved =
          cleanupResult.scenarioDirectoryRemoved;
        try {
          assertProviderSessionCleanupSucceeded(cleanupResult);
        } catch (error) {
          if (!testFailure) testFailure = error;
          evidence.failure ??=
            error instanceof Error ? error.message : String(error);
          evidence.outcome = "failed";
        }
        mkdirSync(dirname(evidencePath), { recursive: true });
        writeFileSync(
          evidencePath,
          `${JSON.stringify(evidence, null, 2)}\n`,
          "utf8",
        );
      }

      expect(evidence.cleanup.claudeProjectDirectoryRemoved).toBe(true);
      expect(evidence.cleanup.codexDeleteErrorCount).toBe(0);
      expect(evidence.cleanup.matchingCodexSessionCount).toBe(0);
      expect(evidence.cleanup.remainingCodexArtifactPaths).toEqual([]);
      expect(evidence.cleanup.scenarioDirectoryRemoved).toBe(true);
      expect(evidence.cleanup.matchingBbThreadCount).toBe(0);
      if (testFailure) throw testFailure;
      expect(evidence.outcome).toBe("passed");
    },
    deepLineageGateTimeoutMs,
  );

  it.runIf(runCompactionRestartGate)(
    "preserves pre/post-compaction forks across a standalone App Server restart",
    async () => {
      if (!appServerPath) {
        throw new Error("BB_CODEX_APP_SERVER_PATH is required");
      }
      const binaryPath = realpathSync(appServerPath);
      const engineManifest = loadEngineBuildManifest();
      const runId = randomUUID();
      const rootSentinel = `RBBT_COMPACT_ROOT_${runId}`;
      const aSentinel = `RBBT_COMPACT_A_${runId}`;
      const postCompactionSentinel = `RBBT_COMPACT_POST_${runId}`;
      const evidencePath =
        process.env.BB_CODEX_COMPACTION_RESTART_GATE_EVIDENCE_PATH ??
        join("/tmp", `rbbt-compaction-restart-${runId}.json`);
      const codexHome = resolve(
        process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      );
      const engineHash = await sha256File(binaryPath);
      const versionResult = spawnSync(binaryPath, ["--version"], {
        encoding: "utf8",
      });
      expect(versionResult.status).toBe(0);
      expect(basename(binaryPath)).toBe(engineManifest.binary);
      expect(`${versionResult.stdout}${versionResult.stderr}`).toContain(
        engineManifest.version,
      );
      expect(engineHash).toBe(engineManifest.sha256);
      expect(process.env.OPENAI_API_KEY).toBeUndefined();

      const workspaceOwner = createProviderSessionWorkspace({
        prefix: `compaction-restart-${runId}`,
        sourceCheckout: repositoryRoot,
      });
      const workspace = workspaceOwner.path;
      const gateStorageRoots = createGateStorageRoots(workspace, runId);
      const childEnv: NodeJS.ProcessEnv = { ...process.env };
      delete childEnv.OPENAI_API_KEY;
      Object.assign(childEnv, {
        CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID: "1",
        CODEX_SESSION_STATE_HOME: gateStorageRoots.sessionStateHome,
        CODEX_CHAT_TREE_CACHE_GATE_LEFT_SENTINEL: aSentinel,
        CODEX_CHAT_TREE_CACHE_GATE_RIGHT_SENTINEL: postCompactionSentinel,
        CODEX_CHAT_TREE_CACHE_GATE_ROOT_SENTINEL: rootSentinel,
        LOG_FORMAT: "json",
        RUST_LOG: "codex_chat_tree_cache_gate=info",
      });
      const evidence: CompactionRestartEvidence = {
        cleanup: {
          bbPersistenceTouched: false,
          claudeProjectDirectoryRemoved: false,
          codexDeleteAttemptCount: null,
          codexDeleteErrorCount: null,
          deleteMethod: "AgentRuntime thread/delete",
          matchingBbThreadCount: 0,
          matchingCodexSessionCount: null,
          remainingCodexArtifactPaths: null,
          scenarioDirectoryRemoved: false,
        },
        engine: {
          binaryPath,
          commit: engineManifest.commit,
          sha256: engineHash,
          version: engineManifest.version,
        },
        failure: null,
        harness: gitRepositoryState(),
        historyMode,
        model,
        outcome: "failed",
        runId,
        storageRoots: gateStorageRoots,
        transport: expectedTransport,
        workspace,
      };
      let client: DirectAppServerClient | null = null;
      const completedClientWireRequests: CacheRequestTelemetry[] = [];
      let testFailure: unknown;

      try {
        client = new DirectAppServerClient(
          binaryPath,
          gateStorageRoots.sqliteHome,
          childEnv,
        );
        await client.initialize();
        const rootResult = await client.request("thread/start", {
          approvalPolicy: "never",
          baseInstructions:
            "Return only the exact short marker requested by the user. Do not use tools.",
          cwd: workspace,
          developerInstructions:
            "Do not inspect files, call tools, ask questions, or add any other text.",
          experimentalRawEvents: true,
          historyMode,
          model,
          sandbox: "read-only",
        });
        const root = parseThreadIdentity(
          rootResult,
          "compact root thread/start",
        );
        expect(root).toMatchObject({
          forkedFromId: null,
          historyMode,
          sessionId: root.id,
        });
        const rootRolloutPromise =
          root.path && existsSync(root.path)
            ? Promise.resolve(root.path)
            : waitForRolloutPath(gateStorageRoots.sessionStateHome, root.id);
        const r0 = await startGateTurn({
          client,
          label: "R0",
          marker: "COMPACT_R0_OK",
          prompt: `${rootSentinel}\nReply with exactly COMPACT_R0_OK.`,
          rolloutPath: rootRolloutPromise,
          threadId: root.id,
        }).completed;
        const rootRollout = await rootRolloutPromise;
        const r1 = await startGateTurn({
          client,
          label: "R1",
          marker: "COMPACT_R1_OK",
          prompt: "Pre-compaction anchor. Reply with exactly COMPACT_R1_OK.",
          rolloutPath: rootRollout,
          threadId: root.id,
        }).completed;
        const expectedR1 = readExpectedTurnPosition(
          gateStorageRoots.sqliteHome,
          root.id,
          r1.turnId,
        );
        const aResult = await client.request("thread/fork", {
          approvalPolicy: "never",
          cwd: workspace,
          lastTurnId: r1.turnId,
          model,
          sandbox: "read-only",
          threadId: root.id,
        });
        const a = parseThreadIdentity(aResult, "pre-compaction A thread/fork");
        const aRollout =
          a.path && existsSync(a.path)
            ? a.path
            : await waitForRolloutPath(gateStorageRoots.sessionStateHome, a.id);
        expect(readSessionMeta(aRollout)).toMatchObject({
          cwd: workspace,
          forkedFromId: root.id,
          historyBase: expectedR1,
          historyMode,
          id: a.id,
          sessionId: root.sessionId,
        });
        const a1 = await startGateTurn({
          client,
          label: "A1",
          marker: "COMPACT_A1_OK",
          prompt: `${aSentinel}\nReply with exactly COMPACT_A1_OK.`,
          rolloutPath: aRollout,
          threadId: a.id,
        }).completed;

        evidence.compaction = await runManualCompaction({
          client,
          rolloutPath: rootRollout,
          threadId: root.id,
        });
        expect(readSessionMeta(aRollout).historyBase).toEqual(expectedR1);
        const r2 = await startGateTurn({
          client,
          label: "R2",
          marker: "COMPACT_R2_OK",
          prompt: `${postCompactionSentinel}\nReply with exactly COMPACT_R2_OK.`,
          rolloutPath: rootRollout,
          threadId: root.id,
        }).completed;
        const expectedR2 = readExpectedTurnPosition(
          gateStorageRoots.sqliteHome,
          root.id,
          r2.turnId,
        );
        const bResult = await client.request("thread/fork", {
          approvalPolicy: "never",
          cwd: workspace,
          lastTurnId: r2.turnId,
          model,
          sandbox: "read-only",
          threadId: root.id,
        });
        const b = parseThreadIdentity(bResult, "post-compaction B thread/fork");
        expect(new Set([root.id, a.id, b.id]).size).toBe(3);
        const bRollout =
          b.path && existsSync(b.path)
            ? b.path
            : await waitForRolloutPath(gateStorageRoots.sessionStateHome, b.id);
        expect(readSessionMeta(bRollout)).toMatchObject({
          cwd: workspace,
          forkedFromId: root.id,
          historyBase: expectedR2,
          historyMode,
          id: b.id,
          sessionId: root.sessionId,
        });
        const b1 = await startGateTurn({
          client,
          label: "B1",
          marker: "COMPACT_B1_OK",
          prompt: "Post-compaction branch. Reply with exactly COMPACT_B1_OK.",
          rolloutPath: bRollout,
          threadId: b.id,
        }).completed;
        const preRestartTurns = [r0, r1, a1, r2, b1];
        resolveProviderResponseIds(preRestartTurns);
        const preRestartContexts = reconstructEffectiveRequestContexts(
          preRestartTurns,
          "no-parent-seed-in-compaction-gate",
        );
        expect(preRestartContexts.get("R0")?.sentinelCounts).toMatchObject({
          A: 0,
          B: 0,
          root: 1,
        });
        expect(preRestartContexts.get("R1")?.sentinelCounts).toMatchObject({
          A: 0,
          B: 0,
          root: 1,
        });
        expect(preRestartContexts.get("A1")?.sentinelCounts).toMatchObject({
          A: 1,
          B: 0,
          root: 1,
        });
        expect(preRestartContexts.get("R2")?.sentinelCounts).toMatchObject({
          A: 0,
          B: 1,
          root: 1,
        });
        expect(preRestartContexts.get("B1")?.sentinelCounts).toMatchObject({
          A: 0,
          B: 1,
          root: 1,
        });
        assertNoToolActivity(client, ["contextCompaction"]);
        completedClientWireRequests.push(
          ...parseCacheRequestTelemetry(client.stderrLines),
        );
        await client.close();
        const firstClientClosedAtMs = Date.now();
        client = null;

        const secondClientStartedAtMs = Date.now();
        client = new DirectAppServerClient(
          binaryPath,
          gateStorageRoots.sqliteHome,
          childEnv,
        );
        await client.initialize();
        const secondClientInitializedAtMs = Date.now();
        const [rootResumeResult, aResumeResult, bResumeResult] =
          await Promise.all([
            client.request("thread/resume", { threadId: root.id }),
            client.request("thread/resume", { threadId: a.id }),
            client.request("thread/resume", { threadId: b.id }),
          ]);
        const resumedAtMs = Date.now();
        const resumedRoot = parseThreadIdentity(
          rootResumeResult,
          "restarted root thread/resume",
        );
        const resumedA = parseThreadIdentity(
          aResumeResult,
          "restarted A thread/resume",
        );
        const resumedB = parseThreadIdentity(
          bResumeResult,
          "restarted B thread/resume",
        );
        expect(resumedRoot).toMatchObject(root);
        expect(resumedA).toMatchObject(a);
        expect(resumedB).toMatchObject(b);
        for (const [label, result] of [
          ["root", rootResumeResult],
          ["A", aResumeResult],
          ["B", bResumeResult],
        ] as const) {
          const response = requiredObject(result, `${label} resume response`);
          expect(requiredString(response.model, `${label} resume model`)).toBe(
            model,
          );
          expect(requiredString(response.cwd, `${label} resume cwd`)).toBe(
            workspace,
          );
          expect(
            requiredString(
              response.modelProvider,
              `${label} resume model provider`,
            ).length,
          ).toBeGreaterThan(0);
        }
        expect(readSessionMeta(aRollout).historyBase).toEqual(expectedR1);
        expect(readSessionMeta(bRollout).historyBase).toEqual(expectedR2);

        const r3 = await startGateTurn({
          client,
          label: "P1",
          marker: "COMPACT_R3_OK",
          prompt: "Restarted parent probe. Reply with exactly COMPACT_R3_OK.",
          rolloutPath: rootRollout,
          threadId: root.id,
        }).completed;
        const a2 = await startGateTurn({
          client,
          label: "A2",
          marker: "COMPACT_A2_OK",
          prompt:
            "Restarted pre-compaction branch probe. Reply with exactly COMPACT_A2_OK.",
          rolloutPath: aRollout,
          threadId: a.id,
        }).completed;
        const b2 = await startGateTurn({
          client,
          label: "B2",
          marker: "COMPACT_B2_OK",
          prompt:
            "Restarted post-compaction branch probe. Reply with exactly COMPACT_B2_OK.",
          rolloutPath: bRollout,
          threadId: b.id,
        }).completed;
        const turns = [r0, r1, a1, r2, b1, r3, a2, b2];
        expect(turns).toHaveLength(8);
        resolveProviderResponseIds(turns);
        assertFormalRequestProfile(turns);
        expect(r3.request).toMatchObject({
          leftSentinelCount: 0,
          rightSentinelCount: 1,
          rootSentinelCount: r2.request.rootSentinelCount,
        });
        expect(a2.request).toMatchObject({
          leftSentinelCount: 1,
          rightSentinelCount: 0,
          rootSentinelCount: 1,
        });
        expect(b2.request).toMatchObject({
          leftSentinelCount: 0,
          rightSentinelCount: 1,
          rootSentinelCount: r2.request.rootSentinelCount,
        });

        // Comparing whole request snapshots would misclassify the parent's
        // completed response as branch-local: it is absent from the parent's
        // own request but correctly shared by both continuations. The final
        // input item is the current Turn's user input, so track that exact
        // fingerprint across restart instead.
        const a1InputFingerprint = currentInputItemFingerprint(a1.request);
        const b1InputFingerprint = currentInputItemFingerprint(b1.request);
        expect(a2.request.inputItemFingerprints).toContain(a1InputFingerprint);
        expect(r3.request.inputItemFingerprints).not.toContain(
          a1InputFingerprint,
        );
        expect(b2.request.inputItemFingerprints).not.toContain(
          a1InputFingerprint,
        );
        expect(b2.request.inputItemFingerprints).toContain(b1InputFingerprint);
        expect(r3.request.inputItemFingerprints).not.toContain(
          b1InputFingerprint,
        );
        expect(a2.request.inputItemFingerprints).not.toContain(
          b1InputFingerprint,
        );
        const rootLocal = readFileSync(rootRollout, "utf8");
        const aLocal = readFileSync(aRollout, "utf8");
        const bLocal = readFileSync(bRollout, "utf8");
        expect(countOccurrences(rootLocal, aSentinel)).toBe(0);
        expect(countOccurrences(rootLocal, "COMPACT_A1_OK")).toBe(0);
        expect(countOccurrences(rootLocal, "COMPACT_B1_OK")).toBe(0);
        expect(countOccurrences(aLocal, rootSentinel)).toBe(0);
        expect(countOccurrences(aLocal, postCompactionSentinel)).toBe(0);
        expect(countOccurrences(aLocal, "COMPACT_R2_OK")).toBe(0);
        expect(countOccurrences(aLocal, "COMPACT_B1_OK")).toBe(0);
        expect(countOccurrences(bLocal, rootSentinel)).toBe(0);
        expect(countOccurrences(bLocal, aSentinel)).toBe(0);
        expect(countOccurrences(bLocal, postCompactionSentinel)).toBe(0);
        expect(countOccurrences(bLocal, "COMPACT_A1_OK")).toBe(0);
        assertNoToolActivity(client);

        evidence.identity = {
          executionThreadIds: { A: a.id, B: b.id, root: root.id },
          historyBase: {
            A: readSessionMeta(aRollout).historyBase ?? expectedR1,
            B: readSessionMeta(bRollout).historyBase ?? expectedR2,
            expectedR1,
            expectedR2,
          },
          promptCacheKey: root.sessionId,
          rolloutBytes: {
            A: statSync(aRollout).size,
            B: statSync(bRollout).size,
            root: statSync(rootRollout).size,
          },
          rolloutPaths: { A: aRollout, B: bRollout, root: rootRollout },
          rootSessionId: root.sessionId,
        };
        evidence.restart = {
          firstClientClosedAtMs,
          resumedAtMs,
          secondClientInitializedAtMs,
          secondClientStartedAtMs,
        };
        evidence.turns = turns.map((turn) => ({
          inputItemFingerprints: turn.request.inputItemFingerprints,
          label: turn.label,
          previousResponseId: turn.request.previousResponseId,
          providerResponseId: turn.providerResponseId,
          requestBytes: turn.request.requestBytes,
          requestFingerprint: turn.request.inputFingerprint,
          sentinelCounts: {
            AAncestor: turn.request.leftSentinelCount,
            root: turn.request.rootSentinelCount,
            sourceLater: turn.request.rightSentinelCount,
          },
          threadId: turn.threadId,
          timing: turn.timing,
          turnId: turn.turnId,
          usage: turn.usage,
        }));
        evidence.outcome = "passed";
      } catch (error) {
        testFailure = error;
        evidence.failure ??=
          error instanceof Error ? error.message : String(error);
      } finally {
        if (client) {
          completedClientWireRequests.push(
            ...parseCacheRequestTelemetry(client.stderrLines),
          );
          try {
            await client.close();
          } catch (error) {
            if (!testFailure) testFailure = error;
            evidence.failure ??=
              error instanceof Error ? error.message : String(error);
            evidence.outcome = "failed";
          }
        }
        evidence.wireRequests = completedClientWireRequests;
        const cleanupResult = await cleanupProviderSessionWorkspace({
          appServerPath: binaryPath,
          codexHome,
          codexSessionStateHome: gateStorageRoots.sessionStateHome,
          codexSqliteHome: gateStorageRoots.sqliteHome,
          repositoryRoot,
          workspace: workspaceOwner,
        });
        evidence.cleanup.errors = cleanupResult.cleanupErrors;
        evidence.cleanup.claudeProjectDirectoryRemoved =
          cleanupResult.claudeProjectDirectoryRemoved;
        evidence.cleanup.codexDeleteAttemptCount =
          cleanupResult.codexDeleteAttemptCount;
        evidence.cleanup.codexDeleteErrorCount =
          cleanupResult.codexDeleteErrorCount;
        evidence.cleanup.matchingCodexSessionCount =
          cleanupResult.matchingCodexSessionCount;
        evidence.cleanup.remainingCodexArtifactPaths =
          cleanupResult.remainingCodexArtifactPaths;
        evidence.cleanup.scenarioDirectoryRemoved =
          cleanupResult.scenarioDirectoryRemoved;
        try {
          assertProviderSessionCleanupSucceeded(cleanupResult);
        } catch (error) {
          if (!testFailure) testFailure = error;
          evidence.failure ??=
            error instanceof Error ? error.message : String(error);
          evidence.outcome = "failed";
        }
        mkdirSync(dirname(evidencePath), { recursive: true });
        writeFileSync(
          evidencePath,
          `${JSON.stringify(evidence, null, 2)}\n`,
          "utf8",
        );
      }

      expect(evidence.cleanup.claudeProjectDirectoryRemoved).toBe(true);
      expect(evidence.cleanup.codexDeleteErrorCount).toBe(0);
      expect(evidence.cleanup.matchingCodexSessionCount).toBe(0);
      expect(evidence.cleanup.remainingCodexArtifactPaths).toEqual([]);
      expect(evidence.cleanup.scenarioDirectoryRemoved).toBe(true);
      expect(evidence.cleanup.matchingBbThreadCount).toBe(0);
      if (testFailure) throw testFailure;
      expect(evidence.outcome).toBe("passed");
    },
    compactionRestartGateTimeoutMs,
  );

  it.runIf(runPartialStreamRestartGate)(
    "interrupts one persisted paginated child stream across a SIGKILL and cold restart",
    async () => {
      if (!appServerPath) {
        throw new Error("BB_CODEX_APP_SERVER_PATH is required");
      }
      const binaryPath = realpathSync(appServerPath);
      const engineManifest = loadEngineBuildManifest();
      const runId = randomUUID();
      const rootSentinel = `RBBT_PARTIAL_ROOT_${runId}`;
      const partialSentinel = `RBBT_PARTIAL_CHILD_${runId}`;
      const evidencePath =
        process.env.BB_CODEX_PARTIAL_STREAM_RESTART_GATE_EVIDENCE_PATH ??
        join("/tmp", `rbbt-partial-stream-restart-${runId}.json`);
      const codexHome = resolve(
        process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      );
      const engineHash = await sha256File(binaryPath);
      const versionResult = spawnSync(binaryPath, ["--version"], {
        encoding: "utf8",
      });
      expect(versionResult.status).toBe(0);
      expect(basename(binaryPath)).toBe(engineManifest.binary);
      expect(`${versionResult.stdout}${versionResult.stderr}`).toContain(
        engineManifest.version,
      );
      expect(engineHash).toBe(engineManifest.sha256);
      expect(process.env.OPENAI_API_KEY).toBeUndefined();

      const workspaceOwner = createProviderSessionWorkspace({
        prefix: `partial-stream-restart-${runId}`,
        sourceCheckout: repositoryRoot,
      });
      const workspace = workspaceOwner.path;
      const gateStorageRoots = createGateStorageRoots(workspace, runId);
      const childEnv: NodeJS.ProcessEnv = { ...process.env };
      delete childEnv.OPENAI_API_KEY;
      Object.assign(childEnv, {
        CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID: "1",
        CODEX_SESSION_STATE_HOME: gateStorageRoots.sessionStateHome,
        CODEX_CHAT_TREE_CACHE_GATE_LEFT_SENTINEL: partialSentinel,
        CODEX_CHAT_TREE_CACHE_GATE_RIGHT_SENTINEL: "RBBT_PARTIAL_RIGHT_UNUSED",
        CODEX_CHAT_TREE_CACHE_GATE_ROOT_SENTINEL: rootSentinel,
        LOG_FORMAT: "json",
        RUST_LOG: "codex_chat_tree_cache_gate=info",
      });
      const evidence: PartialStreamRestartEvidence = {
        cleanup: {
          bbPersistenceTouched: false,
          claudeProjectDirectoryRemoved: false,
          codexDeleteAttemptCount: null,
          codexDeleteErrorCount: null,
          deleteMethod: "AgentRuntime thread/delete",
          matchingBbThreadCount: 0,
          matchingCodexSessionCount: null,
          remainingCodexArtifactPaths: null,
          scenarioDirectoryRemoved: false,
        },
        engine: {
          binaryPath,
          commit: engineManifest.commit,
          sha256: engineHash,
          version: engineManifest.version,
        },
        failure: null,
        harness: gitRepositoryState(),
        historyMode,
        model,
        outcome: "failed",
        runId,
        storageRoots: gateStorageRoots,
        transport: expectedTransport,
        workspace,
      };
      let client: DirectAppServerClient | null = null;
      const wireRequests: CacheRequestTelemetry[] = [];
      let testFailure: unknown;

      try {
        client = new DirectAppServerClient(
          binaryPath,
          gateStorageRoots.sqliteHome,
          childEnv,
        );
        await client.initialize();
        const rootResult = await client.request("thread/start", {
          approvalPolicy: "never",
          baseInstructions:
            "Return only the exact short marker requested by the user. Do not use tools.",
          cwd: workspace,
          developerInstructions:
            "Do not inspect files, call tools, ask questions, or add any other text.",
          experimentalRawEvents: true,
          historyMode,
          model,
          sandbox: "read-only",
        });
        const root = parseThreadIdentity(
          rootResult,
          "partial root thread/start",
        );
        expect(root).toMatchObject({
          forkedFromId: null,
          historyMode,
          sessionId: root.id,
        });
        const rootRolloutPromise =
          root.path && existsSync(root.path)
            ? Promise.resolve(root.path)
            : waitForRolloutPath(gateStorageRoots.sessionStateHome, root.id);
        const r0 = await startGateTurn({
          client,
          label: "R0",
          marker: "PARTIAL_R0_OK",
          prompt: `${rootSentinel}\nReply with exactly PARTIAL_R0_OK.`,
          rolloutPath: rootRolloutPromise,
          threadId: root.id,
        }).completed;
        const rootRollout = await rootRolloutPromise;
        const expectedR0 = readExpectedTurnPosition(
          gateStorageRoots.sqliteHome,
          root.id,
          r0.turnId,
        );
        const childResult = await client.request("thread/fork", {
          approvalPolicy: "never",
          cwd: workspace,
          lastTurnId: r0.turnId,
          model,
          sandbox: "read-only",
          threadId: root.id,
        });
        const child = parseThreadIdentity(
          childResult,
          "partial child thread/fork",
        );
        expect(child).toMatchObject({
          forkedFromId: root.id,
          historyMode,
          sessionId: root.sessionId,
        });
        const childRollout =
          child.path && existsSync(child.path)
            ? child.path
            : await waitForRolloutPath(
                gateStorageRoots.sessionStateHome,
                child.id,
              );
        expect(readSessionMeta(childRollout)).toMatchObject({
          cwd: workspace,
          forkedFromId: root.id,
          historyBase: expectedR0,
          historyMode,
          id: child.id,
          sessionId: root.sessionId,
        });

        const notificationIndex = client.notifications.length;
        const partialTurnResult = await client.request("turn/start", {
          approvalPolicy: "never",
          effort: "low",
          input: [
            {
              text: [
                partialSentinel,
                "Produce 800 newline-separated rows.",
                "Each row must be exactly PARTIAL_STREAM_ROW followed by one space and its zero-padded row number from 0001 through 0800.",
                "Do not use tools, Markdown, or any other text.",
              ].join("\n"),
              text_elements: [],
              type: "text",
            },
          ],
          model,
          sandboxPolicy: { type: "readOnly", networkAccess: false },
          threadId: child.id,
        });
        const partialTurnId = parseTurnId(
          partialTurnResult,
          "partial child turn/start",
        );
        const partialStarted = await client.waitForNotification(
          (notification) =>
            notification.method === "turn/started" &&
            notificationThreadId(notification) === child.id &&
            notificationTurnId(notification) === partialTurnId,
          "partial child turn/started",
          notificationIndex,
        );
        expect(partialStarted.atMs).toBeGreaterThan(0);
        const partialDelta = await client.waitForNotification(
          (notification) => {
            if (
              notification.method !== "item/agentMessage/delta" ||
              notificationThreadId(notification) !== child.id ||
              notificationTurnId(notification) !== partialTurnId ||
              !isJsonObject(notification.params)
            ) {
              return false;
            }
            const delta = optionalString(
              notification.params.delta,
              "partial item/agentMessage/delta.delta",
            );
            return delta !== null && delta.length > 0;
          },
          "non-empty partial child agentMessage delta",
          notificationIndex,
        );
        const partialDeltaParams = requiredObject(
          partialDelta.params,
          "partial item/agentMessage/delta params",
        );
        const partialDeltaText = requiredString(
          partialDeltaParams.delta,
          "partial item/agentMessage/delta.delta",
        );
        const lifecycleBeforeKill = await waitForPersistedUnfinishedTurn({
          rolloutPath: childRollout,
          turnId: partialTurnId,
        });
        expect(
          client.notifications
            .slice(notificationIndex)
            .filter(
              (notification) =>
                notification.method === "turn/completed" &&
                notificationThreadId(notification) === child.id &&
                notificationTurnId(notification) === partialTurnId,
            ),
        ).toHaveLength(0);
        const killRequestedAtMs = Date.now();
        await client.kill();
        const firstClientWireRequests = parseCacheRequestTelemetry(
          client.stderrLines,
        );
        expect(
          firstClientWireRequests.filter(
            (request) =>
              request.generate !== false && request.leftSentinelCount === 1,
          ),
        ).toHaveLength(1);
        wireRequests.push(...firstClientWireRequests);
        client = null;

        const secondClientStartedAtMs = Date.now();
        client = new DirectAppServerClient(
          binaryPath,
          gateStorageRoots.sqliteHome,
          childEnv,
        );
        await client.initialize();
        const secondClientInitializedAtMs = Date.now();
        const childResumeResult = await client.request("thread/resume", {
          threadId: child.id,
        });
        const resumedAtMs = Date.now();
        const resumedChild = parseThreadIdentity(
          childResumeResult,
          "SIGKILL-restarted child thread/resume",
        );
        expect(resumedChild).toMatchObject(child);
        expect(readSessionMeta(childRollout).historyBase).toEqual(expectedR0);
        const resumedTurns = threadTurns(
          childResumeResult,
          "SIGKILL-restarted child thread/resume",
        );
        const recoveredPartialTurns = resumedTurns.filter(
          (turn) => turn.id === partialTurnId,
        );
        expect(recoveredPartialTurns).toEqual([
          { id: partialTurnId, status: "interrupted" },
        ]);
        expect(
          parseCacheRequestTelemetry(client.stderrLines).filter(
            (request) =>
              request.generate !== false && request.leftSentinelCount > 0,
          ),
        ).toHaveLength(0);

        const c1 = await startGateTurn({
          client,
          label: "C1",
          marker: "PARTIAL_C1_OK",
          prompt:
            "Recovery probe. Reply with exactly PARTIAL_C1_OK and no other text.",
          rolloutPath: childRollout,
          threadId: child.id,
        }).completed;
        assertFormalRequestProfile([r0, c1]);
        expect(c1.request).toMatchObject({
          leftSentinelCount: 1,
          rightSentinelCount: 0,
          rootSentinelCount: 1,
        });
        const r0InputFingerprint = currentInputItemFingerprint(r0.request);
        expect(fingerprintCount(c1.request, r0InputFingerprint)).toBe(1);
        const postRecoveryRead = await client.request("thread/read", {
          includeTurns: true,
          threadId: child.id,
        });
        const postRecoveryTurns = threadTurns(
          postRecoveryRead,
          "post-recovery child thread/read",
        );
        expect(
          postRecoveryTurns.filter((turn) => turn.id === partialTurnId),
        ).toEqual([{ id: partialTurnId, status: "interrupted" }]);
        expect(
          postRecoveryTurns.filter((turn) => turn.id === c1.turnId),
        ).toEqual([{ id: c1.turnId, status: "completed" }]);
        const childLocal = readFileSync(childRollout, "utf8");
        expect(countOccurrences(childLocal, rootSentinel)).toBe(0);
        expect(countOccurrences(childLocal, "PARTIAL_R0_OK")).toBe(0);
        assertNoToolActivity(client);

        evidence.identity = {
          childHistoryBase:
            readSessionMeta(childRollout).historyBase ?? expectedR0,
          childId: child.id,
          childRolloutBytes: statSync(childRollout).size,
          childRolloutPath: childRollout,
          promptCacheKey: root.sessionId,
          rootId: root.id,
          rootRolloutBytes: statSync(rootRollout).size,
          rootRolloutPath: rootRollout,
          rootSessionId: root.sessionId,
        };
        evidence.partial = {
          deltaBytes: Buffer.byteLength(partialDeltaText, "utf8"),
          killRequestedAtMs,
          rawUsage: null,
          recoveredStatus: "interrupted",
          rolloutLifecycleBeforeKill: lifecycleBeforeKill,
          turnId: partialTurnId,
        };
        evidence.restart = {
          automaticRetryRequestsAfterResume: 0,
          resumedAtMs,
          secondClientInitializedAtMs,
          secondClientStartedAtMs,
        };
        evidence.turns = [r0, c1].map((turn) => ({
          inputItemFingerprints: turn.request.inputItemFingerprints,
          label: turn.label,
          leftSentinelCount: turn.request.leftSentinelCount,
          previousResponseId: turn.request.previousResponseId,
          providerResponseId: turn.providerResponseId,
          requestBytes: turn.request.requestBytes,
          requestFingerprint: turn.request.inputFingerprint,
          requestTimestampMs: turn.request.timestampMs,
          rootSentinelCount: turn.request.rootSentinelCount,
          threadId: turn.threadId,
          turnId: turn.turnId,
          usage: turn.usage,
        }));
        evidence.outcome = "passed";
      } catch (error) {
        testFailure = error;
        evidence.failure ??=
          error instanceof Error ? error.message : String(error);
      } finally {
        if (client) {
          wireRequests.push(...parseCacheRequestTelemetry(client.stderrLines));
          try {
            await client.close();
          } catch (error) {
            if (!testFailure) testFailure = error;
            evidence.failure ??=
              error instanceof Error ? error.message : String(error);
            evidence.outcome = "failed";
          }
        }
        const cleanupResult = await cleanupProviderSessionWorkspace({
          appServerPath: binaryPath,
          codexHome,
          codexSessionStateHome: gateStorageRoots.sessionStateHome,
          codexSqliteHome: gateStorageRoots.sqliteHome,
          repositoryRoot,
          workspace: workspaceOwner,
        });
        evidence.cleanup.errors = cleanupResult.cleanupErrors;
        evidence.cleanup.claudeProjectDirectoryRemoved =
          cleanupResult.claudeProjectDirectoryRemoved;
        evidence.cleanup.codexDeleteAttemptCount =
          cleanupResult.codexDeleteAttemptCount;
        evidence.cleanup.codexDeleteErrorCount =
          cleanupResult.codexDeleteErrorCount;
        evidence.cleanup.matchingCodexSessionCount =
          cleanupResult.matchingCodexSessionCount;
        evidence.cleanup.remainingCodexArtifactPaths =
          cleanupResult.remainingCodexArtifactPaths;
        evidence.cleanup.scenarioDirectoryRemoved =
          cleanupResult.scenarioDirectoryRemoved;
        try {
          assertProviderSessionCleanupSucceeded(cleanupResult);
        } catch (error) {
          if (!testFailure) testFailure = error;
          evidence.failure ??=
            error instanceof Error ? error.message : String(error);
          evidence.outcome = "failed";
        }
        mkdirSync(dirname(evidencePath), { recursive: true });
        writeFileSync(
          evidencePath,
          `${JSON.stringify({ ...evidence, wireRequestCount: wireRequests.length }, null, 2)}\n`,
          "utf8",
        );
      }

      expect(evidence.cleanup.claudeProjectDirectoryRemoved).toBe(true);
      expect(evidence.cleanup.codexDeleteErrorCount).toBe(0);
      expect(evidence.cleanup.matchingCodexSessionCount).toBe(0);
      expect(evidence.cleanup.remainingCodexArtifactPaths).toEqual([]);
      expect(evidence.cleanup.scenarioDirectoryRemoved).toBe(true);
      expect(evidence.cleanup.matchingBbThreadCount).toBe(0);
      if (testFailure) throw testFailure;
      expect(evidence.outcome).toBe("passed");
    },
    partialStreamRestartGateTimeoutMs,
  );
});
