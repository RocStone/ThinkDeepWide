import {
  type ExperimentalProviderMcpListParams as ProviderMcpListParams,
  type ExperimentalProviderMcpListResult as ProviderMcpListResult,
  type ExperimentalProviderMcpLoginParams as ProviderMcpLoginParams,
  type ExperimentalProviderMcpLoginResult as ProviderMcpLoginResult,
  type ExperimentalProviderMcpOperation as ProviderMcpOperation,
  type ExperimentalProviderMcpOperationParams as ProviderMcpOperationParams,
  type ExperimentalProviderMcpOperationResult as ProviderMcpOperationResult,
  type ExperimentalProviderMcpReloadResult as ProviderMcpReloadResult,
  experimental_providerMcpListParamsSchema as providerMcpListParamsSchema,
  experimental_providerMcpLoginParamsSchema as providerMcpLoginParamsSchema,
  experimental_providerMcpOperationParamsSchema as providerMcpOperationParamsSchema,
  experimental_providerMcpTargetSchema as providerMcpTargetSchema,
} from "@get-bb/plugin-sdk/provider-bridge";
import { z } from "zod";

const MCP_REQUEST_TIMEOUT_MS = 60_000;
const COMPLETED_OPERATION_MAX_AGE_MS = 10 * 60_000;
const COMPLETED_OPERATION_LIMIT = 50;

const ignoredResultSchema = z.unknown();

const mcpServerStatusSchema = z
  .object({
    name: z.string().min(1),
    pluginId: z.string().nullable().optional(),
    runtimeStatus: z
      .enum([
        "notStarted",
        "starting",
        "connected",
        "authenticationRequired",
        "failed",
        "cancelled",
        "disabled",
      ])
      .nullable()
      .optional(),
    authStatus: z.enum([
      "unknown",
      "unsupported",
      "notLoggedIn",
      "bearerToken",
      "oAuth",
    ]),
    tools: z.record(z.string(), z.unknown()).default({}),
    resources: z.array(z.unknown()).default([]),
    resourceTemplates: z.array(z.unknown()).default([]),
  })
  .passthrough();

const mcpServerStatusListResponseSchema = z
  .object({
    data: z.array(mcpServerStatusSchema),
    nextCursor: z.string().nullable(),
  })
  .passthrough();

const mcpOauthLoginResponseSchema = z
  .object({
    authorizationUrl: z.string().url(),
    loginId: z.string().min(1),
  })
  .passthrough();

const mcpOauthCancelResponseSchema = z
  .object({
    status: z.enum(["cancelled", "completed", "notFound"]),
  })
  .passthrough();

const mcpOauthCompletionSchema = z
  .object({
    loginId: z.string().min(1).nullable().optional(),
    name: z.string().min(1),
    threadId: z.string().nullable().optional(),
    success: z.boolean(),
    error: z.string().nullable().optional(),
  })
  .passthrough();

const mcpOperationStateSchema = z.enum([
  "pending",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
]);

type MpcOperationState = z.infer<typeof mcpOperationStateSchema>;

export interface ProviderMcpConnection {
  request<TResult>(args: {
    method: string;
    params?: unknown;
    resultSchema: z.ZodType<TResult>;
    timeoutMs?: number;
  }): Promise<TResult>;
  kill(): Promise<void>;
  readonly exited: boolean;
}

export interface ProviderMcpSession {
  bbThreadId: string;
  providerThreadId: string | null;
  connection: ProviderMcpConnection | null;
  closing: boolean;
}

export interface ProviderMcpManagementConnectionCallbacks {
  onNotification(method: string, params: unknown): void;
  onExit(connection: ProviderMcpConnection): void;
}

export interface ProviderMcpManagerOptions {
  findSession(threadId: string): ProviderMcpSession | undefined;
  listSessions(): Iterable<ProviderMcpSession>;
  listMaintenanceConnections(): Iterable<ProviderMcpConnection>;
  createManagementConnection(
    callbacks: ProviderMcpManagementConnectionCallbacks,
  ): Promise<ProviderMcpConnection>;
  now?: () => number;
  requestTimeoutMs?: number;
}

interface MpcOperationRecord {
  operation: ProviderMcpOperation;
  name: string;
  providerThreadId: string | null;
  connection: ProviderMcpConnection;
  cancelRequested: boolean;
  cancelStatus: "cancelled" | "completed" | null;
  pendingCompletion: MpcCompletion | null;
  resolveTerminal(operation: ProviderMcpOperation): void;
  terminalPromise: Promise<ProviderMcpOperation>;
}

interface MpcCompletion {
  loginId: string;
  name: string;
  threadId: string | null;
  success: boolean;
  error?: string;
}

interface EarlyMpcCompletion {
  completion: MpcCompletion;
  storedAt: number;
}

export class ProviderMcpManager {
  private readonly operations = new Map<string, MpcOperationRecord>();

  private readonly inFlightLogins = new Set<string>();

  private readonly earlyCompletions = new Map<string, EarlyMpcCompletion>();

  private readonly findSession: ProviderMcpManagerOptions["findSession"];

  private readonly listSessions: ProviderMcpManagerOptions["listSessions"];

  private readonly listMaintenanceConnections: ProviderMcpManagerOptions["listMaintenanceConnections"];

  private readonly createManagementConnection: ProviderMcpManagerOptions["createManagementConnection"];

  private readonly now: () => number;

  private readonly requestTimeoutMs: number;

  private managementConnection: ProviderMcpConnection | null = null;

  private managementConnectionPromise: Promise<ProviderMcpConnection> | null =
    null;

  constructor(options: ProviderMcpManagerOptions) {
    this.findSession = options.findSession;
    this.listSessions = options.listSessions;
    this.listMaintenanceConnections = options.listMaintenanceConnections;
    this.createManagementConnection = options.createManagementConnection;
    this.now = options.now ?? Date.now;
    this.requestTimeoutMs = options.requestTimeoutMs ?? MCP_REQUEST_TIMEOUT_MS;
  }

  async list(params: ProviderMcpListParams): Promise<ProviderMcpListResult> {
    const target = await this.resolveTarget(params.threadId);
    const raw = await target.connection.request({
      method: "mcpServerStatus/list",
      params: {
        ...(params.cursor === undefined ? {} : { cursor: params.cursor }),
        ...(params.limit === undefined ? {} : { limit: params.limit }),
        detail: "full",
        ...(target.providerThreadId === null
          ? {}
          : { threadId: target.providerThreadId }),
      },
      resultSchema: mcpServerStatusListResponseSchema,
      timeoutMs: this.requestTimeoutMs,
    });
    this.prune();
    return {
      supported: true,
      servers: raw.data.map((server) => ({
        name: server.name,
        pluginId: server.pluginId ?? null,
        runtimeStatus: server.runtimeStatus ?? null,
        authStatus: server.authStatus,
        toolNames: Object.keys(server.tools),
        resourceCount: server.resources.length,
        resourceTemplateCount: server.resourceTemplates.length,
      })),
      nextCursor: raw.nextCursor,
      operations: this.operationsForScope(params.threadId ?? null),
    };
  }

  async login(params: ProviderMcpLoginParams): Promise<ProviderMcpLoginResult> {
    this.prune();
    const threadId = params.threadId ?? null;
    const loginKey = JSON.stringify([threadId, params.name]);
    if (
      this.inFlightLogins.has(loginKey) ||
      this.hasPendingOperation(threadId, params.name)
    ) {
      throw new Error(
        `MCP OAuth login is already in progress for "${params.name}" in this scope`,
      );
    }
    this.inFlightLogins.add(loginKey);
    try {
      const target = await this.resolveTarget(params.threadId);
      const raw = await target.connection.request({
        method: "mcpServer/oauth/login",
        params: {
          name: params.name,
          ...(target.providerThreadId === null
            ? {}
            : { threadId: target.providerThreadId }),
        },
        resultSchema: mcpOauthLoginResponseSchema,
        timeoutMs: this.requestTimeoutMs,
      });
      const operation = this.createOperation({
        id: raw.loginId,
        name: params.name,
        threadId,
        providerThreadId: target.providerThreadId,
        connection: target.connection,
      });
      const earlyCompletion = this.earlyCompletions.get(raw.loginId);
      if (earlyCompletion !== undefined) {
        this.earlyCompletions.delete(raw.loginId);
        this.completeOperation(earlyCompletion.completion);
      }
      return {
        supported: true,
        authorizationUrl: raw.authorizationUrl,
        operation: operation.operation,
      };
    } finally {
      this.inFlightLogins.delete(loginKey);
    }
  }

  async cancel(
    params: ProviderMcpOperationParams,
  ): Promise<ProviderMcpOperationResult> {
    const operation = this.requireOperation(params.operationId);
    this.assertOperationScope(params, operation);
    if (operation.operation.state === "pending") {
      if (operation.connection.exited) {
        this.interruptOperation(
          operation,
          "Codex app-server connection exited",
        );
      } else if (!operation.cancelRequested) {
        operation.cancelRequested = true;
        try {
          const response = await operation.connection.request({
            method: "mcpServer/oauth/cancel",
            params: { loginId: operation.operation.id },
            resultSchema: mcpOauthCancelResponseSchema,
            timeoutMs: this.requestTimeoutMs,
          });
          if (operation.operation.state === "pending") {
            if (response.status === "cancelled") {
              operation.cancelStatus = "cancelled";
              this.applyPendingCompletion(operation);
            } else if (response.status === "completed") {
              operation.cancelStatus = "completed";
              this.applyPendingCompletion(operation);
            } else {
              const completion = operation.pendingCompletion;
              if (completion === null) {
                this.interruptOperation(
                  operation,
                  "Codex app-server no longer tracks this OAuth operation",
                );
              } else {
                operation.pendingCompletion = null;
                this.applyCompletion(operation, completion);
              }
            }
          }
        } catch (error) {
          operation.cancelRequested = false;
          operation.cancelStatus = null;
          this.applyPendingCompletion(operation);
          if (operation.operation.state !== "pending") {
            return { supported: true, operation: operation.operation };
          }
          throw error;
        }
      }
      if (operation.operation.state === "pending") {
        await operation.terminalPromise;
      }
    }
    return { supported: true, operation: operation.operation };
  }

  async wait(
    params: ProviderMcpOperationParams,
  ): Promise<ProviderMcpOperationResult> {
    const operation = this.requireOperation(params.operationId);
    this.assertOperationScope(params, operation);
    if (
      operation.operation.state === "pending" &&
      operation.connection.exited
    ) {
      this.interruptOperation(operation, "Codex app-server connection exited");
    }
    if (operation.operation.state === "pending") {
      await operation.terminalPromise;
    }
    return { supported: true, operation: operation.operation };
  }

  async reload(params: {
    providerId: string;
    threadId?: string;
  }): Promise<ProviderMcpReloadResult> {
    if (params.threadId !== undefined) {
      const target = await this.resolveTarget(params.threadId);
      await target.connection.request({
        method: "config/mcpServer/reload",
        resultSchema: ignoredResultSchema,
        timeoutMs: this.requestTimeoutMs,
      });
      return { supported: true, reloadedThreadCount: 1 };
    }

    const connections = new Set<ProviderMcpConnection>();
    const sessionConnections = new Map<ProviderMcpConnection, string>();
    for (const session of this.listSessions()) {
      if (
        session.closing ||
        session.connection === null ||
        session.connection.exited
      ) {
        continue;
      }
      connections.add(session.connection);
      sessionConnections.set(session.connection, session.bbThreadId);
    }
    for (const connection of this.listMaintenanceConnections()) {
      if (!connection.exited) {
        connections.add(connection);
      }
    }

    const results = await Promise.allSettled(
      [...connections].map((connection) =>
        connection.request({
          method: "config/mcpServer/reload",
          resultSchema: ignoredResultSchema,
          timeoutMs: this.requestTimeoutMs,
        }),
      ),
    );
    const rejected = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (rejected !== undefined) {
      throw rejected.reason instanceof Error
        ? rejected.reason
        : new Error(String(rejected.reason));
    }
    return {
      supported: true,
      reloadedThreadCount: sessionConnections.size,
    };
  }

  handleNotification(method: string, params: unknown): void {
    if (method !== "mcpServer/oauthLogin/completed") {
      return;
    }
    const parsed = mcpOauthCompletionSchema.safeParse(params);
    if (!parsed.success) {
      return;
    }
    const completion: MpcCompletion = {
      loginId: parsed.data.loginId ?? "",
      name: parsed.data.name,
      threadId: parsed.data.threadId ?? null,
      success: parsed.data.success,
      ...(parsed.data.error == null ? {} : { error: parsed.data.error }),
    };
    const operation = this.findOperationForCompletion(completion);
    if (operation === undefined) {
      if (completion.loginId !== "") {
        this.earlyCompletions.set(completion.loginId, {
          completion,
          storedAt: this.now(),
        });
        while (this.earlyCompletions.size > COMPLETED_OPERATION_LIMIT) {
          const oldest = this.earlyCompletions.keys().next().value;
          if (typeof oldest !== "string") {
            break;
          }
          this.earlyCompletions.delete(oldest);
        }
        this.prune();
      }
      return;
    }
    this.completeOperation(completion);
  }

  interruptForThread(
    threadId: string,
    message = "Codex thread connection exited",
  ): void {
    for (const operation of this.operations.values()) {
      if (
        operation.operation.threadId === threadId &&
        operation.operation.state === "pending"
      ) {
        this.interruptOperation(operation, message);
      }
    }
    this.prune();
  }

  connectionExited(
    connection: ProviderMcpConnection,
    message = "Codex app-server connection exited",
  ): void {
    for (const operation of this.operations.values()) {
      if (
        operation.connection === connection &&
        operation.operation.state === "pending"
      ) {
        this.interruptOperation(operation, message);
      }
    }
    if (this.managementConnection === connection) {
      this.managementConnection = null;
    }
    this.prune();
  }

  shutdown(message = "Codex provider bridge closed"): void {
    for (const operation of this.operations.values()) {
      if (operation.operation.state === "pending") {
        this.interruptOperation(operation, message);
      }
    }
    this.managementConnection = null;
    this.managementConnectionPromise = null;
    this.prune();
  }

  private async resolveTarget(threadId: string | undefined): Promise<{
    connection: ProviderMcpConnection;
    providerThreadId: string | null;
  }> {
    if (threadId !== undefined) {
      const session = this.findSession(threadId);
      if (
        !session ||
        session.closing ||
        session.connection === null ||
        session.connection.exited ||
        session.providerThreadId === null
      ) {
        throw new Error(
          `MCP management is unavailable: no active Codex session for thread "${threadId}"`,
        );
      }
      return {
        connection: session.connection,
        providerThreadId: session.providerThreadId,
      };
    }
    return {
      connection: await this.getManagementConnection(),
      providerThreadId: null,
    };
  }

  private async getManagementConnection(): Promise<ProviderMcpConnection> {
    if (
      this.managementConnection !== null &&
      !this.managementConnection.exited
    ) {
      return this.managementConnection;
    }
    if (
      this.managementConnection !== null &&
      this.managementConnection.exited
    ) {
      this.connectionExited(this.managementConnection);
    }
    if (this.managementConnectionPromise !== null) {
      return this.managementConnectionPromise;
    }
    const connectionPromise = this.createManagementConnection({
      onNotification: (method, params) => {
        this.handleNotification(method, params);
      },
      onExit: (connection) => {
        this.connectionExited(connection);
      },
    });
    this.managementConnectionPromise = connectionPromise;
    try {
      const connection = await connectionPromise;
      this.managementConnection = connection;
      return connection;
    } finally {
      if (this.managementConnectionPromise === connectionPromise) {
        this.managementConnectionPromise = null;
      }
    }
  }

  private createOperation(args: {
    id: string;
    name: string;
    threadId: string | null;
    providerThreadId: string | null;
    connection: ProviderMcpConnection;
  }): MpcOperationRecord {
    let resolveTerminal!: (operation: ProviderMcpOperation) => void;
    const terminalPromise = new Promise<ProviderMcpOperation>((resolve) => {
      resolveTerminal = resolve;
    });
    const operation: ProviderMcpOperation = {
      id: args.id,
      serverName: args.name,
      threadId: args.threadId,
      state: "pending",
      error: null,
      startedAt: this.now(),
      completedAt: null,
    };
    const record: MpcOperationRecord = {
      operation,
      name: args.name,
      providerThreadId: args.providerThreadId,
      connection: args.connection,
      cancelRequested: false,
      cancelStatus: null,
      pendingCompletion: null,
      resolveTerminal,
      terminalPromise,
    };
    this.operations.set(args.id, record);
    this.prune();
    return record;
  }

  private findOperationForCompletion(
    completion: MpcCompletion,
  ): MpcOperationRecord | undefined {
    if (completion.loginId !== "") {
      const operation = this.operations.get(completion.loginId);
      if (operation !== undefined && operation.operation.state === "pending") {
        return operation;
      }
      return undefined;
    }
    const candidates = [...this.operations.values()].filter(
      (operation) =>
        operation.operation.state === "pending" &&
        operation.name === completion.name &&
        operation.providerThreadId === completion.threadId,
    );
    return candidates.length === 1 ? candidates[0] : undefined;
  }

  private completeOperation(completion: MpcCompletion): void {
    const operation = this.findOperationForCompletion(completion);
    if (operation === undefined) {
      return;
    }
    if (
      !completion.success &&
      operation.cancelRequested &&
      operation.cancelStatus === null
    ) {
      operation.pendingCompletion = completion;
      return;
    }
    this.applyCompletion(operation, completion);
  }

  private applyPendingCompletion(record: MpcOperationRecord): void {
    const completion = record.pendingCompletion;
    if (completion === null) {
      return;
    }
    record.pendingCompletion = null;
    this.applyCompletion(record, completion);
  }

  private applyCompletion(
    operation: MpcOperationRecord,
    completion: MpcCompletion,
  ): void {
    if (operation.operation.state !== "pending") {
      return;
    }
    const state: MpcOperationState = completion.success
      ? "succeeded"
      : operation.cancelStatus === "cancelled"
        ? "cancelled"
        : "failed";
    operation.operation = {
      ...operation.operation,
      state,
      error: completion.success
        ? null
        : (completion.error ?? "MCP OAuth login failed"),
      completedAt: this.now(),
    };
    operation.resolveTerminal(operation.operation);
    this.prune();
  }

  private interruptOperation(record: MpcOperationRecord, error: string): void {
    if (record.operation.state !== "pending") {
      return;
    }
    record.operation = {
      ...record.operation,
      state: "interrupted",
      error,
      completedAt: this.now(),
    };
    record.pendingCompletion = null;
    record.resolveTerminal(record.operation);
  }

  private assertOperationScope(
    params: ProviderMcpOperationParams,
    operation: MpcOperationRecord,
  ): void {
    const requestedThreadId = params.threadId ?? null;
    if (requestedThreadId === operation.operation.threadId) {
      return;
    }
    const scopeLabel = requestedThreadId ?? "global";
    throw new Error(
      `MCP OAuth operation "${params.operationId}" does not belong to thread scope "${scopeLabel}"`,
    );
  }

  private requireOperation(operationId: string): MpcOperationRecord {
    this.prune();
    const operation = this.operations.get(operationId);
    if (operation === undefined) {
      throw new Error(`Unknown MCP OAuth operation "${operationId}"`);
    }
    return operation;
  }

  private hasPendingOperation(threadId: string | null, name: string): boolean {
    return [...this.operations.values()].some(
      (operation) =>
        operation.operation.state === "pending" &&
        operation.operation.threadId === threadId &&
        operation.name === name,
    );
  }

  private operationsForScope(threadId: string | null): ProviderMcpOperation[] {
    return [...this.operations.values()]
      .filter((operation) => operation.operation.threadId === threadId)
      .sort(
        (left, right) => left.operation.startedAt - right.operation.startedAt,
      )
      .map((operation) => operation.operation);
  }

  private prune(): void {
    const cutoff = this.now() - COMPLETED_OPERATION_MAX_AGE_MS;
    for (const [id, operation] of this.operations) {
      if (
        operation.operation.state !== "pending" &&
        operation.operation.completedAt !== null &&
        operation.operation.completedAt < cutoff
      ) {
        this.operations.delete(id);
      }
    }
    const completed = [...this.operations.entries()]
      .filter(([, operation]) => operation.operation.state !== "pending")
      .sort(
        ([, left], [, right]) =>
          (left.operation.completedAt ?? 0) -
          (right.operation.completedAt ?? 0),
      );
    while (completed.length > COMPLETED_OPERATION_LIMIT) {
      const entry = completed.shift();
      if (entry !== undefined) {
        this.operations.delete(entry[0]);
      }
    }
    for (const [id, completion] of this.earlyCompletions) {
      if (this.now() - completion.storedAt > COMPLETED_OPERATION_MAX_AGE_MS) {
        this.earlyCompletions.delete(id);
      }
    }
  }
}

export function createProviderMcpManager(
  options: ProviderMcpManagerOptions,
): ProviderMcpManager {
  return new ProviderMcpManager(options);
}
