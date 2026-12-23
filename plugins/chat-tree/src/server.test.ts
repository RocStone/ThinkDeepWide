import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import type { FakePluginHarness } from "@get-bb/plugin-sdk/testing";
import type { PluginHelperJobs } from "@get-bb/plugin-sdk";
import type { TreeNodeMetadata } from "./rpc.js";
import plugin from "./server.js";

interface AcceptedTurn {
  acceptedAt: number;
  acceptedSequence: number;
  completedAt: number | null;
  completedSequence: number | null;
  terminalStatus: "completed" | "failed" | "interrupted" | null;
  clientRequestId: string;
  executionThreadId: string;
  initiator: "agent" | "system" | "user";
  requestSequence: number;
  responseSourceSeqEnd: number | null;
  senderThreadId: string | null;
  turnId: string;
}

type TimelineSummaryRow = Record<string, unknown> & {
  createdAt: number;
  id: string;
  kind: string;
  sourceSeqEnd: number;
  sourceSeqStart: number;
  startedAt: number;
  threadId: string;
  turnId: string | null;
};

interface ConversationFixture {
  prompt: string;
  response: string;
  sourceSeqEnd: number;
  sourceSeqStart: number;
  threadId: string;
  turnId: string;
}

function conversationRow(input: {
  role: "assistant" | "user";
  sourceSeqEnd: number;
  sourceSeqStart: number;
  text: string;
  threadId: string;
  turnId: string;
}): TimelineSummaryRow {
  return {
    attachments: null,
    createdAt: input.sourceSeqStart,
    id: `${input.threadId}_${input.turnId}_${input.sourceSeqStart}`,
    kind: "conversation",
    role: input.role,
    sourceSeqEnd: input.sourceSeqEnd,
    sourceSeqStart: input.sourceSeqStart,
    startedAt: input.sourceSeqStart,
    text: input.text,
    threadId: input.threadId,
    turnId: input.turnId,
  };
}

function turnSummaryRow(input: {
  sourceSeqEnd: number;
  sourceSeqStart: number;
  threadId: string;
  turnId: string;
}): TimelineSummaryRow {
  return {
    children: null,
    completedAt: input.sourceSeqEnd,
    createdAt: input.sourceSeqStart,
    id: `${input.threadId}_${input.turnId}_summary`,
    kind: "turn",
    sourceSeqEnd: input.sourceSeqEnd,
    sourceSeqStart: input.sourceSeqStart,
    startedAt: input.sourceSeqStart,
    status: "completed",
    summaryCount: 1,
    threadId: input.threadId,
    turnId: input.turnId,
  };
}

function accepted(
  turnId: string,
  acceptedSequence: number,
  overrides: Partial<AcceptedTurn> = {},
): AcceptedTurn {
  const acceptedAt = 1_700_000_000_000 + acceptedSequence;
  const completedSequence =
    overrides.completedSequence === undefined
      ? acceptedSequence + 1
      : overrides.completedSequence;
  return {
    acceptedAt,
    acceptedSequence,
    completedAt:
      overrides.completedAt === undefined
        ? completedSequence === null
          ? null
          : acceptedAt + 1_000
        : overrides.completedAt,
    completedSequence,
    terminalStatus: "completed",
    clientRequestId: `request_${turnId}`,
    executionThreadId: "provider_root",
    initiator: "user",
    requestSequence: acceptedSequence - 1,
    responseSourceSeqEnd: acceptedSequence + 1,
    senderThreadId: null,
    turnId,
    ...overrides,
  };
}

function objectFrom(result: unknown, name: string): Record<string, unknown> {
  if (typeof result !== "object" || result === null) {
    throw new Error(`Expected ${name}`);
  }
  return result as Record<string, unknown>;
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function nodesFrom(result: unknown): TreeNodeMetadata[] {
  if (typeof result !== "object" || result === null) {
    throw new Error("Expected listNodes result");
  }
  const nodes = Reflect.get(result, "nodes");
  if (!Array.isArray(nodes)) throw new Error("Expected Tree Nodes");
  return nodes as TreeNodeMetadata[];
}

function viewportFrom(result: unknown): unknown {
  if (typeof result !== "object" || result === null) {
    throw new Error("Expected Tree result");
  }
  return Reflect.get(result, "viewport");
}

function deleteOperationIdFrom(result: unknown): string {
  if (typeof result !== "object" || result === null) {
    throw new Error("Expected delete result");
  }
  const operation = Reflect.get(result, "operation");
  if (typeof operation !== "object" || operation === null) {
    throw new Error("Expected delete operation");
  }
  const operationId = Reflect.get(operation, "operationId");
  if (typeof operationId !== "string") {
    throw new Error("Expected delete operation ID");
  }
  return operationId;
}

function textToolResult(
  value: Awaited<ReturnType<FakePluginHarness["callAgentTool"]>>,
): string {
  if (typeof value === "string") return value;
  throw new Error("Expected this native tool to return text.");
}

async function boot(
  initial: Record<string, AcceptedTurn[]> = {},
  helperJobs?: PluginHelperJobs,
  settings?: Record<string, boolean>,
  experimentalCallHostRpc?: (call: {
    hostId: string;
    input: unknown;
    method: string;
    signal?: AbortSignal;
  }) => unknown | Promise<unknown>,
) {
  const turns = new Map(
    Object.entries(initial).map(([threadId, items]) => [threadId, [...items]]),
  );
  const contextBoundaryByThread = new Map<string, number>();
  const acceptedTurns = vi.fn(
    async ({
      afterSequence,
      limit = "100",
      threadId,
    }: {
      afterSequence?: string;
      limit?: string;
      threadId: string;
    }) => {
      const eligible = (turns.get(threadId) ?? []).filter(
        (item) => item.acceptedSequence > Number(afterSequence ?? -1),
      );
      const items = eligible.slice(0, Number(limit));
      const hasMore = eligible.length > items.length;
      return {
        items,
        hasMore,
        nextAfterSequence: hasMore
          ? String(items.at(-1)?.acceptedSequence)
          : null,
      };
    },
  );
  const events = vi.fn(
    async ({
      afterSeq,
      limit = "100",
      threadId,
    }: {
      afterSeq?: string;
      limit?: string;
      threadId: string;
    }) => {
      const responseBoundaries = (turns.get(threadId) ?? [])
        .flatMap((turn) => {
          if (
            turn.completedSequence === null ||
            turn.terminalStatus !== "completed" ||
            turn.responseSourceSeqEnd === null
          ) {
            return [];
          }
          return [
            {
              createdAt: turn.acceptedAt,
              data: { item: { type: "agentMessage" } },
              id: `evt_${threadId}_${turn.responseSourceSeqEnd}`,
              scope: { kind: "turn" as const, turnId: turn.turnId },
              seq: turn.responseSourceSeqEnd,
              threadId,
              type: "item/completed" as const,
            },
          ];
        })
        .filter((event) => event.seq > Number(afterSeq ?? -1))
        .sort((left, right) => left.seq - right.seq);
      return responseBoundaries.slice(0, Number(limit));
    },
  );
  const fork = vi.fn(async (_input: unknown) =>
    makeThreadResponse({ id: "thr_child", projectId: "proj_tree" }),
  );
  const deleteThread = vi.fn(async (_input: unknown) => ({ ok: true }));
  const stop = vi.fn(async (_input: unknown) => ({ ok: true as const }));
  const clearContext = vi.fn(async ({ threadId }: { threadId: string }) => {
    const boundary = Math.max(
      0,
      ...(turns.get(threadId) ?? []).map(
        (turn) =>
          turn.completedSequence ??
          turn.responseSourceSeqEnd ??
          turn.acceptedSequence,
      ),
    );
    contextBoundaryByThread.set(threadId, boundary);
    return { ok: true as const };
  });
  const threadTitles = new Map<string, string>();
  const get = vi.fn(async ({ threadId }: { threadId: string }) => ({
    ...makeThreadResponse({ id: threadId, projectId: "proj_tree" }),
    title: threadTitles.get(threadId) ?? null,
    environment: {
      id: "env_tree",
      projectId: "proj_tree",
      managed: false,
    },
  }));
  const update = vi.fn(
    async ({
      threadId,
      title,
    }: {
      threadId: string;
      title?: string | null;
    }) => {
      if (typeof title !== "string") throw new Error("Expected a Tree title");
      threadTitles.set(threadId, title);
      return makeThreadResponse({
        id: threadId,
        projectId: "proj_tree",
        title,
      });
    },
  );
  const list = vi.fn(async (_input: unknown): Promise<unknown[]> => []);
  const projections = vi.fn(async (_input: unknown): Promise<unknown[]> => []);
  const turnProjections = vi.fn(
    async (_input: unknown): Promise<unknown[]> => [],
  );
  const timelineRows = new Map<string, TimelineSummaryRow[]>();
  const timeline = vi.fn(
    async ({
      threadId,
      throughSequence,
    }: {
      threadId: string;
      throughSequence?: string;
    }) => {
      const through =
        throughSequence === undefined
          ? Number.POSITIVE_INFINITY
          : Number(throughSequence);
      return {
        contextBoundarySeq: contextBoundaryByThread.get(threadId) ?? null,
        rows: (timelineRows.get(threadId) ?? []).filter(
          (row) => row.sourceSeqStart <= through,
        ),
      } as never;
    },
  );
  const timelineTurnSummaryDetails = vi.fn(
    async (_input: unknown): Promise<{ rows: TimelineSummaryRow[] }> => ({
      rows: [],
    }),
  );
  const mkdir = vi.fn(async () => ({ ok: true as const }));
  const write = vi.fn(async (_input: unknown) => ({
    outcome: "written" as const,
    sha256: "exported",
    sizeBytes: 1,
  }));
  const remove = vi.fn(async () => ({ ok: true as const }));
  const host = createFakePluginHost({
    pluginId: "chat-tree",
    sdk: {
      threads: {
        acceptedTurns,
        clearContext,
        delete: deleteThread,
        events: { list: events },
        fork,
        get,
        list,
        projections,
        timeline,
        timelineTurnSummaryDetails,
        turnProjections,
        stop,
        update,
      },
      files: { mkdir, remove, write },
    },
    experimental_callHostRpc: experimentalCallHostRpc,
    helperJobs,
    settings,
  });
  await plugin(host.bb);
  return {
    acceptedTurns,
    clearContext,
    contextBoundaryByThread,
    deleteThread,
    events,
    fork,
    get,
    host,
    list,
    mkdir,
    projections,
    remove,
    timeline,
    timelineRows,
    timelineTurnSummaryDetails,
    turnProjections,
    stop,
    turns,
    update,
    write,
  };
}

function installConversationFixtures(
  timelineRows: Map<string, TimelineSummaryRow[]>,
  timelineTurnSummaryDetails: ReturnType<typeof vi.fn>,
  fixtures: readonly ConversationFixture[],
): void {
  const byTurn = new Map(
    fixtures.map((fixture) => [
      `${fixture.threadId}:${fixture.turnId}`,
      fixture,
    ]),
  );
  const rowsByThread = new Map<string, TimelineSummaryRow[]>();
  for (const fixture of fixtures) {
    const rows = rowsByThread.get(fixture.threadId) ?? [];
    rows.push(
      turnSummaryRow({
        sourceSeqStart: fixture.sourceSeqStart,
        sourceSeqEnd: fixture.sourceSeqEnd,
        threadId: fixture.threadId,
        turnId: fixture.turnId,
      }),
    );
    rowsByThread.set(fixture.threadId, rows);
  }
  for (const [threadId, rows] of rowsByThread) {
    timelineRows.set(threadId, rows);
  }
  timelineTurnSummaryDetails.mockImplementation(
    async ({ threadId, turnId }: { threadId: string; turnId: string }) => {
      const fixture = byTurn.get(`${threadId}:${turnId}`);
      if (fixture === undefined) return { rows: [] };
      return {
        rows: conversationRowsForFixture(fixture),
      };
    },
  );
}

function conversationRowsForFixture(
  fixture: ConversationFixture,
): TimelineSummaryRow[] {
  return [
    conversationRow({
      role: "user",
      sourceSeqStart: fixture.sourceSeqStart,
      sourceSeqEnd: fixture.sourceSeqStart,
      text: fixture.prompt,
      threadId: fixture.threadId,
      turnId: fixture.turnId,
    }),
    conversationRow({
      role: "assistant",
      sourceSeqStart: fixture.sourceSeqStart + 1,
      sourceSeqEnd: fixture.sourceSeqEnd,
      text: fixture.response,
      threadId: fixture.threadId,
      turnId: fixture.turnId,
    }),
  ];
}

async function bootWithLegacyExecutionBranchSchema() {
  const host = createFakePluginHost({ pluginId: "chat-tree" });
  const db = host.bb.storage.database();
  db.exec(`CREATE TABLE logical_trees (
    root_thread_id TEXT PRIMARY KEY,
    tree_session_id TEXT NOT NULL UNIQUE,
    project_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE tree_execution_branches (
    thread_id TEXT PRIMARY KEY,
    tree_root_thread_id TEXT NOT NULL,
    branch_parent_node_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (tree_root_thread_id) REFERENCES logical_trees(root_thread_id)
  )`);
  db.exec(
    `CREATE TABLE tree_nodes (
       node_id TEXT PRIMARY KEY,
       node_kind TEXT NOT NULL,
       node_order INTEGER NOT NULL,
       tree_root_thread_id TEXT NOT NULL,
       parent_node_id TEXT,
       owning_thread_id TEXT NOT NULL,
       timeline_thread_id TEXT NOT NULL,
       copied_from_node_id TEXT,
       accepted_turn_id TEXT NOT NULL,
       accepted_event_seq INTEGER NOT NULL,
       completed_event_seq INTEGER,
       accepted_request_id TEXT NOT NULL,
       accepted_request_seq INTEGER NOT NULL,
       execution_thread_id TEXT NOT NULL,
       source_thread_id TEXT,
       source_seq_end INTEGER,
       label TEXT,
       conclusion TEXT,
       created_at INTEGER NOT NULL,
       updated_at INTEGER NOT NULL,
       FOREIGN KEY (tree_root_thread_id) REFERENCES logical_trees(root_thread_id)
     )`,
  );
  db.exec(`CREATE INDEX tree_turn_nodes_tree_root_idx
    ON tree_nodes(tree_root_thread_id, node_order, node_id)`);
  db.exec(`CREATE INDEX tree_turn_nodes_parent_idx
    ON tree_nodes(parent_node_id, node_order, node_id)`);
  db.exec(`CREATE INDEX tree_turn_nodes_owning_thread_idx
    ON tree_nodes(owning_thread_id, node_kind, accepted_event_seq)`);
  db.exec(`CREATE INDEX tree_turn_nodes_timeline_thread_idx
    ON tree_nodes(tree_root_thread_id, timeline_thread_id, completed_event_seq)`);
  db.exec(`CREATE UNIQUE INDEX tree_nodes_accepted_turn_unique
    ON tree_nodes(owning_thread_id, accepted_turn_id)
    WHERE node_kind = 'accepted'`);
  db.exec(`CREATE UNIQUE INDEX tree_nodes_accepted_event_unique
    ON tree_nodes(owning_thread_id, accepted_event_seq)
    WHERE node_kind = 'accepted'`);
  db.exec(`CREATE UNIQUE INDEX tree_nodes_copied_source_unique
    ON tree_nodes(tree_root_thread_id, copied_from_node_id)
    WHERE copied_from_node_id IS NOT NULL`);
  db.exec(`CREATE INDEX tree_execution_branches_tree_root_idx
    ON tree_execution_branches(tree_root_thread_id, created_at, thread_id)`);
  db.exec(`CREATE TABLE tree_response_fork_operations (
    operation_id TEXT PRIMARY KEY,
    source_root_thread_id TEXT NOT NULL,
    source_node_id TEXT NOT NULL,
    source_thread_id TEXT NOT NULL,
    source_seq_end INTEGER NOT NULL,
    child_root_thread_id TEXT,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  db.exec(
    "CREATE TABLE _bb_migrations (id INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const record = db.prepare(
    "INSERT INTO _bb_migrations (id, applied_at) VALUES (?, 0)",
  );
  db.transaction(() => {
    // The pre-provenance plugin release had applied all 31 migrations.
    for (let id = 0; id <= 30; id += 1) record.run(id);
  })();
  await plugin(host.bb);
  return db;
}

describe("chat-tree accepted-Turn lifecycle", () => {
  function firstSignalCount(host: { harness: FakePluginHarness }) {
    return host.harness.realtimeSignals.filter(
      (event) => event.channel === "first-user-turn-accepted",
    ).length;
  }

  function liveAccepted(
    thread: ReturnType<typeof makeThreadResponse>,
    turn = accepted("turn_first", 2),
  ) {
    return {
      thread,
      acceptedAt: turn.acceptedAt,
      acceptedSequence: turn.acceptedSequence,
      requestSequence: turn.requestSequence,
      clientRequestId: turn.clientRequestId,
      providerTurnId: turn.turnId,
      providerExecutionThreadId: turn.executionThreadId,
      initiator: turn.initiator,
      senderThreadId: turn.senderThreadId,
    };
  }

  it("publishes first accepted once per new root, including duplicate concurrent delivery and reload", async () => {
    const { host } = await boot();
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    expect(firstSignalCount(host)).toBe(0);
    await Promise.all(
      [0, 1].map(() =>
        host.harness.emitThreadEvent(
          "experimental_thread.turnAccepted",
          liveAccepted(thread),
        ),
      ),
    );
    expect(firstSignalCount(host)).toBe(1);
    const reloaded = await host.harness.lifecycle.reload(plugin);
    await reloaded.harness.emitThreadEvent("thread.created", { thread });
    await reloaded.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      liveAccepted(thread),
    );
    await reloaded.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      liveAccepted(thread, accepted("turn_second", 5)),
    );
    expect(firstSignalCount(reloaded)).toBe(0);
    const second = makeThreadResponse({
      id: "thr_second",
      projectId: "proj_tree",
    });
    await reloaded.harness.emitThreadEvent("thread.created", {
      thread: second,
    });
    await reloaded.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      liveAccepted(second),
    );
    expect(firstSignalCount(reloaded)).toBe(1);
  });

  it("does not auto-open for a history backfill or a later replay of its first accepted event", async () => {
    const { host } = await boot({ thr_root: [accepted("turn_first", 2)] });
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    await host.harness.callRpc("listNodes", { activeThreadId: thread.id });
    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      liveAccepted(thread),
    );
    expect(firstSignalCount(host)).toBe(0);
  });

  it("does not treat an old empty session as newly created or consume eligibility on agent turns", async () => {
    const { host } = await boot();
    const old = makeThreadResponse({ id: "thr_root", projectId: "proj_tree" });
    await host.harness.callRpc("listNodes", { activeThreadId: old.id });
    await host.harness.emitThreadEvent("thread.created", { thread: old });
    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      liveAccepted(old),
    );
    expect(firstSignalCount(host)).toBe(0);
    const thread = makeThreadResponse({
      id: "thr_new",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    for (const turn of [
      accepted("agent", 2, { initiator: "agent" }),
      accepted("system", 5, { initiator: "system" }),
      accepted("sender", 8, { senderThreadId: "thr_other" }),
    ]) {
      await host.harness.emitThreadEvent(
        "experimental_thread.turnAccepted",
        liveAccepted(thread, turn),
      );
    }
    expect(firstSignalCount(host)).toBe(0);
    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      liveAccepted(thread, accepted("user", 11)),
    );
    expect(firstSignalCount(host)).toBe(1);
  });

  it("does not auto-open again after root Rewind clears all nodes and a new prompt arrives", async () => {
    const { host, turns, timelineRows, timelineTurnSummaryDetails } =
      await boot();
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    turns.set(thread.id, [accepted("turn_first", 2)]);
    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      liveAccepted(thread),
    );
    const [node] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: thread.id }),
    );
    expect(firstSignalCount(host)).toBe(1);
    installConversationFixtures(timelineRows, timelineTurnSummaryDetails, [
      {
        prompt: "First prompt",
        response: "First response",
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: thread.id,
        turnId: "turn_first",
      },
    ]);
    await host.harness.callRpc("rewindNode", {
      rootThreadId: thread.id,
      nodeId: node!.nodeId,
      operationId: "rewind_first",
    });
    turns.set(thread.id, [accepted("turn_next", 20)]);
    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      liveAccepted(thread, accepted("turn_next", 20)),
    );
    expect(firstSignalCount(host)).toBe(1);
  });

  it("does not auto-open hidden branches, manager threads or deleted roots", async () => {
    const { host } = await boot();
    for (const overrides of [
      { visibility: "hidden" as const },
      { parentThreadId: "thr_parent" },
      { deletedAt: 10 },
    ]) {
      const thread = makeThreadResponse({
        id: `thr_excluded_${JSON.stringify(overrides)}`,
        projectId: "proj_tree",
        ...overrides,
      });
      await host.harness.emitThreadEvent("thread.created", { thread });
      if (thread.deletedAt === null)
        await host.harness.emitThreadEvent(
          "experimental_thread.turnAccepted",
          liveAccepted(thread),
        );
    }
    expect(firstSignalCount(host)).toBe(0);
  });

  it("persists a bounded viewport by Logical Tree and removes it with the root", async () => {
    const { host } = await boot();
    const initial = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(viewportFrom(initial)).toBeNull();

    const saved = await host.harness.callRpc("saveViewport", {
      activeThreadId: "thr_root",
      viewport: { panX: 48, panY: -36, zoom: 1.25 },
    });
    expect(viewportFrom(saved)).toEqual({ panX: 48, panY: -36, zoom: 1.25 });
    expect(
      viewportFrom(
        await host.harness.callRpc("listNodes", {
          activeThreadId: "thr_root",
        }),
      ),
    ).toEqual({ panX: 48, panY: -36, zoom: 1.25 });

    await host.harness.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
    });
    expect(
      host.bb.storage
        .database()
        .prepare("SELECT count(*) AS count FROM tree_viewports")
        .get(),
    ).toMatchObject({ count: 0 });
  });

  it("persists follow-selected-node through plugin settings", async () => {
    const { host } = await boot();
    expect(
      await host.harness.callRpc("saveFollowSelectedNode", { enabled: false }),
    ).toEqual({ enabled: false });
    expect(
      await host.harness.callRpc("saveFollowSelectedNode", { enabled: true }),
    ).toEqual({ enabled: true });
  });

  it("declares a default-hidden diagnostics preference only for dev settings surfaces", async () => {
    vi.stubEnv("BB_DEV_APP_PORT", "18634");
    const { host } = await boot();
    vi.unstubAllEnvs();

    expect(host.harness.registrations.settingsDescriptors).toMatchObject({
      followSelectedNode: {
        type: "boolean",
        label: "Follow selected node",
        experimental_labelByLocale: {
          en: "Follow selected node",
          "zh-Hans": "跟随选中节点",
        },
        default: false,
      },
      hideDiagnostics: {
        type: "boolean",
        label: "Hide diagnostics",
        experimental_labelByLocale: {
          en: "Hide diagnostics",
          "zh-Hans": "隐藏诊断信息",
        },
        description:
          "Hide selected Node context and diagnostics below the composer. Node-card metrics and data collection remain unchanged.",
        experimental_descriptionByLocale: {
          en: "Hide selected Node context and diagnostics below the composer. Node-card metrics and data collection remain unchanged.",
          "zh-Hans":
            "隐藏输入框下方的所选节点位置与诊断信息；节点卡片指标和数据采集保持不变。",
        },
        default: true,
      },
      automaticAiConsolidation: {
        type: "boolean",
        label: "Automatic AI consolidation",
        experimental_labelByLocale: {
          en: "Automatic AI consolidation",
          "zh-Hans": "自动 AI 汇总",
        },
        description:
          "Create quick summaries for accepted Nodes and final enrichments for completed Nodes. Turning this off leaves existing data and running jobs unchanged.",
        experimental_descriptionByLocale: {
          en: "Create quick summaries for accepted Nodes and final enrichments for completed Nodes. Turning this off leaves existing data and running jobs unchanged.",
          "zh-Hans":
            "为已接受的节点生成快速摘要，并为已完成的节点生成最终补充信息。关闭后，已有数据和正在运行的任务保持不变。",
        },
        default: true,
      },
      crossNodeLookup: {
        type: "boolean",
        label: "Cross-node lookup",
        experimental_labelByLocale: {
          en: "Cross-node lookup",
          "zh-Hans": "跨节点查找",
        },
        description:
          "Give agents a bounded Node directory and allow lookup tools across this Conversation Tree. Turning this off keeps existing Nodes and references unchanged.",
        experimental_descriptionByLocale: {
          en: "Give agents a bounded Node directory and allow lookup tools across this Conversation Tree. Turning this off keeps existing Nodes and references unchanged.",
          "zh-Hans":
            "向 Agent 提供受限的节点目录，并允许它在当前 Conversation Tree 中使用查找工具。关闭后，已有节点和引用保持不变。",
        },
        default: true,
      },
    });
  });

  it("honors disabled automatic consolidation and cross-node lookup from startup and settings changes", async () => {
    const helperJobs: PluginHelperJobs = {
      cancelForThread: vi.fn(() => 0),
      getFinalEnrichment: vi.fn(() => null),
      getQuickSummary: vi.fn(() => null),
      startFinalEnrichment: vi.fn(() => "skipped" as const),
      startQuickSummary: vi.fn(() => "skipped" as const),
    };
    const disabled = accepted("turn_disabled", 2, {
      clientRequestId: "request_disabled",
      completedSequence: 4,
    });
    const enabled = accepted("turn_enabled", 5, {
      clientRequestId: "request_enabled",
      completedSequence: 7,
    });
    const { host } = await boot({ thr_root: [disabled, enabled] }, helperJobs, {
      automaticAiConsolidation: false,
      crossNodeLookup: false,
    });
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      acceptedAt: disabled.acceptedAt,
      acceptedSequence: disabled.acceptedSequence,
      clientRequestId: disabled.clientRequestId,
      initiator: disabled.initiator,
      providerExecutionThreadId: disabled.executionThreadId,
      providerTurnId: disabled.turnId,
      requestSequence: disabled.requestSequence,
      senderThreadId: disabled.senderThreadId,
      thread,
    });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      completedAt: disabled.completedAt!,
      completedSequence: disabled.completedSequence!,
      status: "completed",
      thread,
      turnId: disabled.turnId,
    });
    expect(helperJobs.startQuickSummary).not.toHaveBeenCalled();
    expect(helperJobs.startFinalEnrichment).not.toHaveBeenCalled();
    expect(
      await host.harness.resolveAgentConfiguration(
        makePluginAgentConfigurationContext({ thread: { id: "thr_root" } }),
      ),
    ).toMatchObject({ tools: [] });
    expect(
      host.harness.registrations.instructionProvider?.({
        projectId: "proj_tree",
        threadId: "thr_root",
      }),
    ).toBeNull();
    for (const [name, input] of [
      ["search_node_memory_index", { terms: "saved" }],
      ["read_node_memory_detail", { nodeId: "node_disabled" }],
      ["search_node_response", { nodeId: "node_disabled", terms: "saved" }],
      ["read_node_response", { nodeId: "node_disabled" }],
    ] as const) {
      await expect(
        host.harness.callAgentTool(name, input, {
          experimental_turnId: disabled.turnId,
          threadId: "thr_root",
        }),
      ).rejects.toThrow("Cross-node lookup is disabled");
    }

    await host.harness.setSettings({
      automaticAiConsolidation: true,
      crossNodeLookup: true,
    });
    expect(
      await host.harness.resolveAgentConfiguration(
        makePluginAgentConfigurationContext({ thread: { id: "thr_root" } }),
      ),
    ).toMatchObject({
      tools: expect.arrayContaining([
        expect.objectContaining({ name: "search_node_memory_index" }),
        expect.objectContaining({ name: "read_node_memory_detail" }),
        expect.objectContaining({ name: "search_node_response" }),
        expect.objectContaining({ name: "read_node_response" }),
      ]),
    });
    expect(
      host.harness.registrations.instructionProvider?.({
        projectId: "proj_tree",
        threadId: "thr_root",
      }),
    ).toContain("search_node_memory_index");
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      acceptedAt: enabled.acceptedAt,
      acceptedSequence: enabled.acceptedSequence,
      clientRequestId: enabled.clientRequestId,
      initiator: enabled.initiator,
      providerExecutionThreadId: enabled.executionThreadId,
      providerTurnId: enabled.turnId,
      requestSequence: enabled.requestSequence,
      senderThreadId: enabled.senderThreadId,
      thread,
    });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      completedAt: enabled.completedAt!,
      completedSequence: enabled.completedSequence!,
      status: "completed",
      thread,
      turnId: enabled.turnId,
    });
    expect(helperJobs.startQuickSummary).toHaveBeenCalledWith(
      expect.objectContaining({ providerTurnId: enabled.turnId }),
    );
    expect(helperJobs.startFinalEnrichment).toHaveBeenCalledWith(
      expect.objectContaining({ providerTurnId: enabled.turnId }),
    );
  });

  it("upgrades an already-migrated execution branch with provenance columns", async () => {
    const db = await bootWithLegacyExecutionBranchSchema();
    const columns = db
      .prepare("PRAGMA table_info(tree_execution_branches)")
      .all()
      .flatMap((row) => {
        if (typeof row !== "object" || row === null) return [];
        const name = Reflect.get(row, "name");
        return typeof name === "string" ? [name] : [];
      });

    expect(columns).toEqual(
      expect.arrayContaining(["source_thread_id", "source_seq_end"]),
    );
    const responseForkColumns = db
      .prepare("PRAGMA table_info(tree_response_fork_operations)")
      .all()
      .flatMap((row) => {
        if (typeof row !== "object" || row === null) return [];
        const name = Reflect.get(row, "name");
        return typeof name === "string" ? [name] : [];
      });
    expect(responseForkColumns).toEqual(
      expect.arrayContaining(["source_turn_id"]),
    );
  });

  it("recovers a Context Reference index created by the pre-fix migration order", async () => {
    const { host } = await boot();
    const db = host.bb.storage.database();

    // The released database recorded the source lookup at migration 62. A
    // short-lived bad build created the consuming lookup before recording its
    // new migration ID. Reloading must accept the existing index and record the
    // corrected append-only migration instead of disabling the plugin.
    db.prepare("DELETE FROM _bb_migrations WHERE id = ?").run(63);

    const reloaded = await host.harness.reload(async (bb) => {
      await plugin(bb);
    });
    expect(
      reloaded.bb.storage
        .database()
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?",
        )
        .get("tree_context_references_consuming_idx"),
    ).toMatchObject({ name: "tree_context_references_consuming_idx" });
  });

  it("creates a Logical Tree container without inventing a Node for an empty Thread", async () => {
    const { host } = await boot();

    const first = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_empty",
    });
    const second = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_empty",
    });

    expect(nodesFrom(first)).toEqual([]);
    expect(nodesFrom(second)).toEqual([]);
    await expect(
      host.harness.callRpc("adoptRoot", { threadId: "thr_empty" }),
    ).resolves.toMatchObject({ nodes: [], logicalTreeId: expect.any(String) });
  });

  it("materializes two accepted direct Turns on one execution Thread as two stable Nodes", async () => {
    const { host } = await boot({
      thr_root: [accepted("turn_1", 2), accepted("turn_2", 5)],
    });

    const first = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );
    const replayed = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );

    expect(first).toHaveLength(2);
    expect(first[0]).toMatchObject({
      parentNodeId: null,
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_1",
      executionThreadId: "provider_root",
    });
    expect(first[1]).toMatchObject({
      parentNodeId: first[0]?.nodeId,
      owningThreadId: "thr_root",
      acceptedTurnId: "turn_2",
      executionThreadId: "provider_root",
    });
    expect(replayed.map((node) => node.nodeId)).toEqual(
      first.map((node) => node.nodeId),
    );
    await expect(
      host.harness.callRpc("selectNode", {
        activeThreadId: "thr_root",
        nodeId: first[0]!.nodeId,
      }),
    ).resolves.toEqual({
      selection: expect.objectContaining({
        activeThreadId: "thr_root",
        rootThreadId: "thr_root",
        selectedNodeId: first[0]!.nodeId,
        segments: [{ threadId: "thr_root", throughSequence: 3 }],
      }),
    });
    await expect(
      host.harness.callRpc("selectNode", {
        activeThreadId: "thr_root",
        nodeId: "missing_node",
      }),
    ).rejects.toThrow("unavailable in the active Logical Tree");
  });

  it("materializes the exact realtime accepted-Turn event once before any history refresh", async () => {
    const { host } = await boot();
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    const payload = {
      thread,
      acceptedAt: 1_700_000_000_002,
      acceptedSequence: 2,
      requestSequence: 1,
      clientRequestId: "request_live",
      providerTurnId: "turn_live",
      providerExecutionThreadId: "provider_root",
      initiator: "user" as const,
      senderThreadId: null,
    };

    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      payload,
    );
    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      payload,
    );

    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      acceptedTurnId: "turn_live",
      acceptedEventSeq: 2,
      completedEventSeq: null,
      acceptedRequestId: "request_live",
    });
  });

  it("projects one helper summary and its deterministic fallback without rewriting a user override", async () => {
    const helperJobs: PluginHelperJobs = {
      startQuickSummary: vi.fn(() => "running" as const),
      cancelForThread: vi.fn(() => 0),
      getQuickSummary: vi.fn(() => ({
        fallbackSummary: "Explain the helper boundary",
        model: "gpt-5.6-luna",
        state: "succeeded" as const,
        summary: "Explain helper boundary",
        usage: {
          cachedInputTokens: 3,
          inputTokens: 10,
          outputTokens: 4,
          totalTokens: 14,
        },
      })),
      startFinalEnrichment: vi.fn(() => "skipped" as const),
      getFinalEnrichment: vi.fn(() => null),
    };
    const { host } = await boot({}, helperJobs);
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    const acceptedPayload = {
      thread,
      acceptedAt: 1_700_000_000_002,
      acceptedSequence: 2,
      requestSequence: 1,
      clientRequestId: "request_live",
      providerTurnId: "turn_live",
      providerExecutionThreadId: "provider_root",
      initiator: "user" as const,
      senderThreadId: null,
    };
    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      acceptedPayload,
    );
    await host.harness.emitThreadEvent(
      "experimental_thread.turnAccepted",
      acceptedPayload,
    );

    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(helperJobs.startQuickSummary).toHaveBeenCalledTimes(2);
    expect(nodes[0]).toMatchObject({
      quickSummary: "Explain helper boundary",
      summaryFallback: "Explain the helper boundary",
      quickSummaryModel: "gpt-5.6-luna",
      quickSummaryState: "succeeded",
      quickSummaryUsage: { inputTokens: 10, cachedInputTokens: 3 },
    });

    const overridden = await host.harness.callRpc("saveNodeMetadata", {
      activeThreadId: "thr_root",
      nodeId: nodes[0]!.nodeId,
      label: null,
      conclusion: null,
      summaryOverride: "My saved summary",
    });
    expect(overridden).toMatchObject({
      node: {
        quickSummary: "Explain helper boundary",
        summaryOverride: "My saved summary",
      },
    });
    const restored = await host.harness.callRpc("saveNodeMetadata", {
      activeThreadId: "thr_root",
      nodeId: nodes[0]!.nodeId,
      label: null,
      conclusion: null,
      summaryOverride: null,
    });
    expect(restored).toMatchObject({
      node: {
        quickSummary: "Explain helper boundary",
        summaryOverride: null,
      },
    });
  });

  it("keeps final label candidates distinct until a user accepts each one", async () => {
    const helperJobs: PluginHelperJobs = {
      startQuickSummary: vi.fn(() => "running" as const),
      cancelForThread: vi.fn(() => 0),
      getQuickSummary: vi.fn(() => null),
      startFinalEnrichment: vi.fn(() => "running" as const),
      getFinalEnrichment: vi.fn(() => ({
        detail: "The branch attribution fix keeps sibling history intact.",
        labelCandidates: ["branching", "history"],
        model: "gpt-5.6-luna",
        state: "succeeded" as const,
        summary: "Fixed branch attribution without changing sibling history.",
        usage: {
          cachedInputTokens: 5,
          inputTokens: 14,
          outputTokens: 8,
          totalTokens: 22,
        },
      })),
    };
    const live = accepted("turn_live", 2, {
      clientRequestId: "request_live",
      completedSequence: 8,
    });
    const { host, turns } = await boot({ thr_root: [live] }, helperJobs);
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread,
      acceptedAt: live.acceptedAt,
      acceptedSequence: live.acceptedSequence,
      requestSequence: live.requestSequence,
      clientRequestId: live.clientRequestId,
      providerTurnId: live.turnId,
      providerExecutionThreadId: live.executionThreadId,
      initiator: live.initiator,
      senderThreadId: live.senderThreadId,
    });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread,
      turnId: live.turnId,
      completedAt: live.completedAt!,
      completedSequence: live.completedSequence!,
      status: "completed",
    });

    const [projected] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(helperJobs.startFinalEnrichment).toHaveBeenCalledWith({
      acceptedSendId: "request_live",
      completedSequence: 8,
      nodeId: projected!.nodeId,
      providerTurnId: "turn_live",
      threadId: "thr_root",
    });
    expect(projected).toMatchObject({
      finalSummary:
        "Fixed branch attribution without changing sibling history.",
      humanLabels: [],
      suggestedLabels: ["branching", "history"],
    });

    const acceptedLabel = await host.harness.callRpc("acceptSuggestedLabel", {
      activeThreadId: "thr_root",
      nodeId: projected!.nodeId,
      label: "branching",
    });
    expect(acceptedLabel).toMatchObject({
      node: {
        humanLabels: ["branching"],
        suggestedLabels: ["history"],
      },
    });
    const finalCandidate = await host.harness.callRpc("acceptSuggestedLabel", {
      activeThreadId: "thr_root",
      nodeId: projected!.nodeId,
      label: "history",
    });
    expect(finalCandidate).toMatchObject({
      node: {
        humanLabels: ["branching", "history"],
        suggestedLabels: [],
      },
    });
    const [reloaded] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(reloaded?.suggestedLabels).toEqual([]);

    const manual = await host.harness.callRpc("saveNodeMetadata", {
      activeThreadId: "thr_root",
      nodeId: projected!.nodeId,
      label: null,
      humanLabels: ["branching", "manual", "manual"],
      conclusion: null,
      summaryOverride: null,
    });
    expect(manual).toMatchObject({
      node: { humanLabels: ["branching", "manual"] },
    });
  });

  it("binds the first durable terminal event to its accepted Tree Node", async () => {
    const { host } = await boot({
      thr_root: [accepted("turn_live", 2, { completedSequence: null })],
    });
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });

    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread,
      turnId: "turn_live",
      completedAt: 1_700_000_008_000,
      completedSequence: 8,
      status: "completed",
    });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread,
      turnId: "turn_live",
      completedAt: 1_700_000_009_000,
      completedSequence: 9,
      status: "completed",
    });

    const [node] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(node?.completedEventSeq).toBe(8);
    expect(node).toMatchObject({
      completedAt: 1_700_000_008_000,
      terminalStatus: "completed",
      readAt: null,
    });

    await expect(
      host.harness.callRpc("markNodeRead", {
        activeThreadId: "thr_root",
        completedEventSeq: 9,
        nodeId: node!.nodeId,
      }),
    ).rejects.toThrow("no longer available");
    const read = await host.harness.callRpc("markNodeRead", {
      activeThreadId: "thr_root",
      completedEventSeq: 8,
      nodeId: node!.nodeId,
    });
    expect(read).toMatchObject({ node: { readAt: expect.any(Number) } });
  });

  it("recovers a terminal timestamp for an existing Node after plugin downtime", async () => {
    const pending = accepted("turn_recovered", 2, {
      completedAt: null,
      completedSequence: null,
      terminalStatus: null,
    });
    const { host, turns } = await boot({ thr_root: [pending] });
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });

    expect(
      nodesFrom(
        await host.harness.callRpc("listNodes", {
          activeThreadId: "thr_root",
        }),
      )[0],
    ).toMatchObject({ completedAt: null, completedEventSeq: null });

    turns.set("thr_root", [
      {
        ...pending,
        completedAt: 1_700_000_012_345,
        completedSequence: 8,
        terminalStatus: "interrupted",
      },
    ]);

    expect(
      nodesFrom(
        await host.harness.callRpc("listNodes", {
          activeThreadId: "thr_root",
        }),
      )[0],
    ).toMatchObject({
      acceptedAt: pending.acceptedAt,
      completedAt: 1_700_000_012_345,
      completedEventSeq: 8,
      terminalStatus: "interrupted",
    });
  });

  it("regenerates the interrupted Node when an edited Turn replaces it", async () => {
    const { host, turns } = await boot();
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    const stopped = accepted("turn_stopped", 2, {
      completedSequence: 8,
      terminalStatus: "interrupted",
    });
    turns.set("thr_root", [stopped]);
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread,
      acceptedAt: stopped.acceptedAt,
      acceptedSequence: stopped.acceptedSequence,
      requestSequence: stopped.requestSequence,
      clientRequestId: stopped.clientRequestId,
      providerTurnId: stopped.turnId,
      providerExecutionThreadId: stopped.executionThreadId,
      initiator: "user",
      senderThreadId: null,
    });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread,
      turnId: stopped.turnId,
      completedAt: stopped.completedAt ?? stopped.acceptedAt + 1_000,
      completedSequence: 8,
      status: "interrupted",
    });
    const before = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({
      acceptedTurnId: "turn_stopped",
      terminalStatus: "interrupted",
    });

    const replacement = accepted("turn_edited", 12, {
      completedAt: null,
      completedSequence: null,
      terminalStatus: null,
    });
    turns.set("thr_root", [replacement]);
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread,
      acceptedAt: replacement.acceptedAt,
      acceptedSequence: replacement.acceptedSequence,
      requestSequence: replacement.requestSequence,
      clientRequestId: replacement.clientRequestId,
      providerTurnId: replacement.turnId,
      providerExecutionThreadId: replacement.executionThreadId,
      initiator: "user",
      senderThreadId: null,
    });

    const after = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      acceptedTurnId: "turn_edited",
      parentNodeId: before[0]!.parentNodeId,
    });
    expect(after[0]!.nodeId).not.toBe(before[0]!.nodeId);
  });

  it("projects only the completed Turn's formal assistant response into bounded Node Memory blocks", async () => {
    const { host, timelineTurnSummaryDetails } = await boot();
    timelineTurnSummaryDetails.mockResolvedValue({
      rows: [
        {
          id: "row_user",
          kind: "conversation",
          role: "user",
          threadId: "thr_root",
          turnId: "turn_memory_response",
          sourceSeqStart: 2,
          sourceSeqEnd: 2,
          startedAt: 2,
          createdAt: 2,
          text: "Do not project this accepted prompt.",
          mentions: [],
          attachments: null,
          initiator: "user",
          senderThreadId: null,
          systemMessageKind: "unlabeled",
          systemMessageSubject: null,
          turnRequest: { kind: "message", status: "accepted" },
        },
        {
          id: "row_answer",
          kind: "conversation",
          role: "assistant",
          threadId: "thr_root",
          turnId: "turn_memory_response",
          sourceSeqStart: 3,
          sourceSeqEnd: 7,
          startedAt: 3,
          createdAt: 7,
          text: "# Formal answer\n\nThe persisted answer is searchable.",
          attachments: null,
          turnRequest: null,
        },
      ],
    });
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread,
      acceptedAt: 2,
      acceptedSequence: 2,
      requestSequence: 1,
      clientRequestId: "request_memory_response",
      providerTurnId: "turn_memory_response",
      providerExecutionThreadId: "provider_root",
      initiator: "user" as const,
      senderThreadId: null,
    });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread,
      turnId: "turn_memory_response",
      completedAt: 10_000,
      completedSequence: 8,
      status: "completed",
    });
    await vi.waitFor(() =>
      expect(timelineTurnSummaryDetails).toHaveBeenCalledWith({
        sourceSeqEnd: "8",
        sourceSeqStart: "2",
        threadId: "thr_root",
        turnId: "turn_memory_response",
      }),
    );
    const document = host.bb.storage
      .database()
      .prepare("SELECT markdown FROM tree_node_response_documents")
      .get();
    const blocks = host.bb.storage
      .database()
      .prepare(
        "SELECT kind, text, content_identity FROM tree_node_response_blocks ORDER BY ordinal",
      )
      .all();
    expect(document).toEqual({
      markdown: "# Formal answer\n\nThe persisted answer is searchable.",
    });
    expect(blocks).toEqual([
      {
        kind: "heading",
        text: "# Formal answer",
        content_identity: "thr_root:turn_memory_response:8:block:1",
      },
      {
        kind: "paragraph",
        text: "The persisted answer is searchable.",
        content_identity: "thr_root:turn_memory_response:8:block:2",
      },
    ]);
    expect(JSON.stringify({ document, blocks })).not.toContain(
      "accepted prompt",
    );
    host.bb.storage
      .database()
      .prepare("DELETE FROM tree_node_response_blocks")
      .run();
    host.bb.storage
      .database()
      .prepare("DELETE FROM tree_node_response_documents")
      .run();
    const recovery = host.harness.runService("node-memory-response-recovery");
    await recovery.done;
    expect(
      host.bb.storage
        .database()
        .prepare("SELECT count(*) AS count FROM tree_node_response_documents")
        .get(),
    ).toEqual({ count: 1 });
  });

  it("retains the first terminal failure identity for its accepted Node", async () => {
    const { host } = await boot({
      thr_root: [accepted("turn_failed", 2, { completedSequence: null })],
    });
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    await host.harness.emitThreadEvent("thread.created", { thread });
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread,
      turnId: "turn_failed",
      completedAt: 1_700_000_008_000,
      completedSequence: 8,
      status: "failed",
    });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread,
      turnId: "turn_failed",
      completedAt: 1_700_000_009_000,
      completedSequence: 9,
      status: "completed",
    });

    const [node] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(node).toMatchObject({
      completedAt: 1_700_000_008_000,
      completedEventSeq: 8,
      terminalStatus: "failed",
      readAt: null,
    });
  });

  it("resolves a response by its durable sequence without showing a later sibling", async () => {
    const { fork, host } = await boot({
      thr_root: [accepted("turn_1", 2), accepted("turn_2", 5)],
    });

    const result = await host.harness.callRpc("resolveResponseNode", {
      rootThreadId: "thr_root",
      sourceSeqEnd: 3,
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_1",
    });

    expect(result).toMatchObject({
      selection: {
        activeThreadId: "thr_root",
        rootThreadId: "thr_root",
        segments: [{ threadId: "thr_root", throughSequence: 3 }],
        experimental_branchOnSend: {
          pluginId: "chat-tree",
          method: "forkNode",
          sourceSeqEnd: 3,
        },
      },
    });
    expect(fork).not.toHaveBeenCalled();
  });

  it("maps each formal response to its accepted Turn instead of completion sequence order", async () => {
    const { host } = await boot({
      thr_root: [
        accepted("turn_first", 2, {
          completedSequence: 8,
          responseSourceSeqEnd: 3,
        }),
        accepted("turn_second", 9, {
          completedSequence: 14,
          responseSourceSeqEnd: 12,
        }),
      ],
    });
    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );

    const first = await host.harness.callRpc("resolveResponseNode", {
      rootThreadId: "thr_root",
      sourceSeqEnd: 3,
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_first",
    });
    const second = await host.harness.callRpc("resolveResponseNode", {
      rootThreadId: "thr_root",
      // A formal response can precede its Turn's completion event. Its exact
      // response boundary remains later than accepted input and earlier than
      // the completion event.
      sourceSeqEnd: 12,
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_second",
    });

    expect(first).toMatchObject({
      selection: {
        selectedNodeId: nodes[0]?.nodeId,
        segments: [{ threadId: "thr_root", throughSequence: 8 }],
      },
    });
    expect(second).toMatchObject({
      selection: {
        selectedNodeId: nodes[1]?.nodeId,
        segments: [{ threadId: "thr_root", throughSequence: 14 }],
      },
    });
  });

  it("backfills accepted Turns for response actions but rejects non-node sequences", async () => {
    const { host } = await boot({
      thr_root: [accepted("turn_1", 2)],
    });

    await expect(
      host.harness.callRpc("responseActionAvailability", {
        rootThreadId: "thr_root",
        sourceThreadId: "thr_root",
        sourceSeqEnd: 3,
        sourceTurnId: "turn_1",
      }),
    ).resolves.toEqual({ available: true });
    await expect(
      host.harness.callRpc("responseActionAvailability", {
        rootThreadId: "thr_root",
        sourceThreadId: "thr_root",
        sourceSeqEnd: 2,
        sourceTurnId: "turn_missing",
      }),
    ).resolves.toEqual({ available: false });
  });

  it("requires the exact formal-response sequence as part of response identity", async () => {
    const { fork, host } = await boot({
      thr_root: [
        accepted("turn_1", 2, {
          completedSequence: 8,
          responseSourceSeqEnd: 5,
        }),
      ],
    });
    const exact = {
      rootThreadId: "thr_root",
      sourceSeqEnd: 5,
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_1",
    };

    await expect(
      host.harness.callRpc("responseActionAvailability", {
        ...exact,
        sourceSeqEnd: 6,
      }),
    ).resolves.toEqual({ available: false });
    await expect(
      host.harness.callRpc("resolveResponseNode", {
        ...exact,
        sourceSeqEnd: 6,
      }),
    ).rejects.toThrow("does not end at a completed Conversation Tree Node");
    await expect(
      host.harness.callRpc("forkResponse", {
        ...exact,
        operationId: "op_wrong_response_sequence",
        sourceSeqEnd: 6,
      }),
    ).rejects.toThrow("does not map to a completed Conversation Tree Node");

    await host.harness.callRpc("forkResponse", {
      ...exact,
      operationId: "op_exact_response_sequence",
    });
    expect(fork).toHaveBeenCalledWith(
      expect.objectContaining({ sourceSeqEnd: 5, sourceThreadId: "thr_root" }),
    );
  });

  it("resolves a branch response as its root-to-node timeline prefix", async () => {
    const { host, turns } = await boot({
      thr_root: [accepted("turn_root", 2)],
    });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_resolve_branch",
      parentNodeId: root!.nodeId,
      prompt: "Explore this response.",
      sourceSeqEnd: 3,
      title: null,
    });
    turns.set("thr_child", [
      accepted("turn_child", 4, { executionThreadId: "provider_child" }),
    ]);

    const result = await host.harness.callRpc("resolveResponseNode", {
      rootThreadId: "thr_root",
      sourceSeqEnd: 5,
      sourceThreadId: "thr_child",
      sourceTurnId: "turn_child",
    });

    expect(result).toMatchObject({
      selection: {
        activeThreadId: "thr_child",
        rootThreadId: "thr_root",
        segments: [
          { threadId: "thr_root", throughSequence: 3 },
          { threadId: "thr_child", throughSequence: 5 },
        ],
      },
    });
  });

  it("forks a response into an idle visible root with copied provenance and no sequence collision", async () => {
    const { fork, host, turns } = await boot({
      thr_root: [accepted("turn_1", 2), accepted("turn_2", 5)],
    });
    const sourceNodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );

    const first = await host.harness.callRpc("forkResponse", {
      operationId: "op_response_fork",
      rootThreadId: "thr_root",
      sourceSeqEnd: 3,
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_1",
    });
    const reloaded = await host.harness.lifecycle.reload(plugin);
    const retry = await reloaded.harness.callRpc("forkResponse", {
      operationId: "op_response_fork",
      rootThreadId: "thr_root",
      sourceSeqEnd: 3,
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_1",
    });

    await expect(
      reloaded.harness.callRpc("forkResponse", {
        operationId: "op_response_fork",
        rootThreadId: "thr_root",
        sourceSeqEnd: 6,
        sourceThreadId: "thr_root",
        sourceTurnId: "turn_2",
      }),
    ).rejects.toThrow("already bound to different input");

    expect(
      reloaded.bb.storage
        .database()
        .prepare(
          `SELECT source_thread_id, source_turn_id, source_seq_end
           FROM tree_response_fork_operations WHERE operation_id = ?`,
        )
        .get("op_response_fork"),
    ).toEqual({
      source_seq_end: 3,
      source_thread_id: "thr_root",
      source_turn_id: "turn_1",
    });

    expect(fork).toHaveBeenCalledOnce();
    expect(fork).toHaveBeenCalledWith({
      origin: "plugin",
      originPluginId: "chat-tree",
      originPluginOperationId: "op_response_fork",
      sourceSeqEnd: 3,
      sourceThreadId: "thr_root",
      visibility: "visible",
    });
    expect(first).toEqual(retry);
    expect(first).toMatchObject({
      selection: {
        activeThreadId: "thr_child",
        rootThreadId: "thr_child",
        segments: [{ threadId: "thr_root", throughSequence: 3 }],
      },
    });

    const copied = nodesFrom(
      await reloaded.harness.callRpc("listNodes", {
        activeThreadId: "thr_child",
      }),
    );
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatchObject({
      copiedFromNodeId: sourceNodes[0]?.nodeId,
      nodeKind: "copied",
      owningThreadId: "thr_child",
      timelineThreadId: "thr_root",
    });

    turns.set("thr_child", [accepted("turn_new", 2)]);
    const withNewTurn = nodesFrom(
      await reloaded.harness.callRpc("listNodes", {
        activeThreadId: "thr_child",
      }),
    );
    expect(withNewTurn).toHaveLength(2);
    expect(withNewTurn[1]).toMatchObject({
      nodeKind: "accepted",
      owningThreadId: "thr_child",
      parentNodeId: copied[0]?.nodeId,
      acceptedEventSeq: 2,
    });
  });

  it("does not materialize manager, subagent, or system accepted inputs", async () => {
    const { host } = await boot({
      thr_root: [
        accepted("turn_user", 2),
        accepted("turn_agent", 5, {
          initiator: "agent",
          senderThreadId: "thr_manager",
        }),
        accepted("turn_system", 8, { initiator: "system" }),
      ],
    });

    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );
    expect(nodes.map((node) => node.acceptedTurnId)).toEqual(["turn_user"]);
  });

  it("continues compact historical backfill beyond one accepted-Turn page", async () => {
    const historical = Array.from({ length: 101 }, (_, index) =>
      accepted(`turn_${index + 1}`, index * 3 + 2),
    );
    const { acceptedTurns, host } = await boot({ thr_root: historical });

    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );
    expect(nodes).toHaveLength(101);
    expect(nodes.at(-1)).toMatchObject({ acceptedTurnId: "turn_101" });
    expect(acceptedTurns).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ afterSequence: "299", threadId: "thr_root" }),
    );
  });

  it("bounds large multi-branch recovery and checks eligible branches concurrently", async () => {
    const historical = Array.from({ length: 205 }, (_, index) =>
      accepted(`turn_root_${index + 1}`, index * 3 + 2),
    );
    const { acceptedTurns, host, turns } = await boot({ thr_root: historical });
    const initial = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(initial).toMatchObject({ truncated: true });
    const parentNodeId = nodesFrom(initial)[0]?.nodeId;
    expect(parentNodeId).toBeDefined();

    const db = host.bb.storage.database();
    const branchIds = Array.from(
      { length: 48 },
      (_, index) => `thr_recovery_${index + 1}`,
    );
    const insertBranch = db.prepare(
      `INSERT INTO tree_execution_branches(
         thread_id, tree_root_thread_id, branch_parent_node_id,
         source_thread_id, source_seq_end, created_at, updated_at
       ) VALUES (?, 'thr_root', ?, 'thr_root', 3, ?, ?)`,
    );
    branchIds.forEach((threadId, index) => {
      insertBranch.run(threadId, parentNodeId, index + 1, index + 1);
      turns.set(threadId, [
        accepted(`turn_recovery_${index + 1}`, 2, {
          executionThreadId: `provider_recovery_${index + 1}`,
        }),
      ]);
    });

    let concurrent = 0;
    let maxConcurrent = 0;
    acceptedTurns.mockImplementation(
      async ({ afterSequence, limit = "100", threadId }) => {
        const eligible = (turns.get(threadId) ?? []).filter(
          (item) => item.acceptedSequence > Number(afterSequence ?? -1),
        );
        const items = eligible.slice(0, Number(limit));
        const hasMore = eligible.length > items.length;
        if (threadId !== "thr_root") {
          concurrent += 1;
          maxConcurrent = Math.max(maxConcurrent, concurrent);
          await new Promise((resolve) => setTimeout(resolve, 5));
          concurrent -= 1;
        }
        return {
          items,
          hasMore,
          nextAfterSequence: hasMore
            ? String(items.at(-1)?.acceptedSequence)
            : null,
        };
      },
    );
    acceptedTurns.mockClear();

    const firstRecovery = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(firstRecovery).toMatchObject({ truncated: true });
    expect(acceptedTurns.mock.calls.length).toBeLessThanOrEqual(32);
    expect(acceptedTurns).toHaveBeenCalledWith(
      expect.objectContaining({
        afterSequence: "599",
        threadId: "thr_root",
      }),
    );
    expect(maxConcurrent).toBeGreaterThan(1);

    acceptedTurns.mockClear();
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });
    expect(acceptedTurns.mock.calls.length).toBeLessThanOrEqual(32);
    expect(
      db
        .prepare(
          `SELECT COUNT(*) AS count FROM tree_nodes
           WHERE tree_root_thread_id = 'thr_root'`,
        )
        .get(),
    ).toEqual({ count: 253 });

    const reloaded = await host.harness.lifecycle.reload(plugin);
    turns.get(branchIds[0]!)!.push(
      accepted("turn_recovered_after_restart", 5, {
        executionThreadId: "provider_recovery_1",
      }),
    );
    await reloaded.harness.callRpc("listNodes", {
      activeThreadId: branchIds[0]!,
    });
    expect(
      reloaded.bb.storage
        .database()
        .prepare(
          `SELECT COUNT(*) AS count FROM tree_nodes
           WHERE owning_thread_id = ?`,
        )
        .get(branchIds[0]),
    ).toEqual({ count: 2 });
  });

  it("saves metadata by product Node ID without overwriting a sibling Turn", async () => {
    const { host } = await boot({
      thr_root: [accepted("turn_1", 2), accepted("turn_2", 5)],
    });
    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );

    const saved = await host.harness.callRpc("saveNodeMetadata", {
      activeThreadId: "thr_root",
      nodeId: nodes[0]!.nodeId,
      label: "Decision",
      conclusion: "Keep the first conversation point.",
      summaryOverride: "Keep the first decision.",
    });
    expect(saved).toMatchObject({
      node: {
        nodeId: nodes[0]!.nodeId,
        label: "Decision",
        summaryOverride: "Keep the first decision.",
      },
    });
    const reloaded = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );
    expect(reloaded[1]).toMatchObject({
      nodeId: nodes[1]!.nodeId,
      label: null,
      conclusion: null,
    });
  });

  it("rejects a fork whose admitted source differs from the selected node", async () => {
    const { fork, host } = await boot({ thr_root: [accepted("turn_root", 2)] });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    await expect(
      host.harness.callRpc("forkNode", {
        activeThreadId: "thr_root",
        operationId: "op_wrong_source",
        parentNodeId: root!.nodeId,
        prompt: "Explore this branch.",
        sourceSeqEnd: 42,
        sourceThreadId: "thr_other",
        title: null,
      }),
    ).rejects.toThrow("source thread does not match");
    expect(fork).not.toHaveBeenCalled();
  });

  it("creates a hidden execution branch first and its Node only after accepted input", async () => {
    const { fork, host, turns } = await boot({
      thr_root: [accepted("turn_root", 2)],
    });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );

    const created = await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_branch",
      parentNodeId: root!.nodeId,
      prompt: "Explore the historical branch.",
      sourceSeqEnd: 42,
      title: "Alternative",
    });
    expect(created).toEqual({
      parentNodeId: root!.nodeId,
      threadId: "thr_child",
    });
    expect(fork).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceThreadId: "thr_root",
        sourceSeqEnd: 42,
        visibility: "hidden",
      }),
    );
    expect(
      nodesFrom(
        await host.harness.callRpc("listNodes", {
          activeThreadId: "thr_root",
        }),
      ),
    ).toHaveLength(1);

    turns.set("thr_child", [
      accepted("turn_child", 3, { executionThreadId: "provider_child" }),
    ]);
    const withChild = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );
    expect(withChild[1]).toMatchObject({
      parentNodeId: root!.nodeId,
      owningThreadId: "thr_child",
      acceptedTurnId: "turn_child",
      executionThreadId: "provider_child",
    });
  });

  it("carries explicit Node references through a historical fork and records them on its accepted child", async () => {
    const { fork, host, turns } = await boot({
      thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
    });
    const initial = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const a = initial.find((node) => node.acceptedTurnId === "turn_a");
    const b = initial.find((node) => node.acceptedTurnId === "turn_b");
    expect(a).toBeDefined();
    expect(b).toBeDefined();

    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_historical_reference",
      parentNodeId: a!.nodeId,
      prompt: "Compare the alternate conclusion.",
      mentions: [
        {
          end: 14,
          resource: {
            itemId: `tree-nodes:${b!.nodeId}`,
            kind: "plugin",
            label: "Referenced Node",
            pluginId: "chat-tree",
          },
          start: 0,
        },
      ],
      sourceSeqEnd: 3,
      title: null,
    });
    expect(fork).toHaveBeenCalledWith(
      expect.objectContaining({
        agentContextSeed: [
          expect.objectContaining({
            text: expect.stringContaining(`Node ${b!.nodeId}`),
            visibility: "agent-only",
          }),
        ],
        input: [
          expect.objectContaining({
            mentions: [],
            text: "Compare the alternate conclusion.",
          }),
        ],
      }),
    );

    const childTurn = accepted("turn_child", 3, {
      clientRequestId: "request_from_historical_fork",
      executionThreadId: "provider_child",
    });
    turns.set("thr_child", [childTurn]);
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread: makeThreadResponse({ id: "thr_child", projectId: "proj_tree" }),
      acceptedAt: childTurn.acceptedAt,
      acceptedSequence: childTurn.acceptedSequence,
      requestSequence: childTurn.requestSequence,
      clientRequestId: childTurn.clientRequestId,
      providerTurnId: childTurn.turnId,
      providerExecutionThreadId: childTurn.executionThreadId,
      initiator: childTurn.initiator,
      senderThreadId: childTurn.senderThreadId,
    });

    const child = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).find((node) => node.acceptedTurnId === "turn_child");
    expect(child).toBeDefined();
    expect(
      host.bb.storage
        .database()
        .prepare(
          `SELECT source_node_id, consuming_node_id, operation_id, origin, state
           FROM tree_context_references WHERE operation_id = ?`,
        )
        .get("op_historical_reference"),
    ).toEqual({
      consuming_node_id: child!.nodeId,
      operation_id: "op_historical_reference",
      origin: "explicit",
      source_node_id: b!.nodeId,
      state: "requested",
    });
  });

  it("removes invalid descendant execution branches during recovery and ignores their late accepted Turns", async () => {
    const { fork, host, turns } = await boot({
      thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
    });
    const initial = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const a = initial.find((node) => node.acceptedTurnId === "turn_a");
    const b = initial.find((node) => node.acceptedTurnId === "turn_b");
    expect(a).toBeDefined();
    expect(b).toBeDefined();

    fork.mockResolvedValueOnce(
      makeThreadResponse({ id: "thr_child", projectId: "proj_tree" }),
    );
    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_child",
      parentNodeId: b!.nodeId,
      prompt: "Explore the child branch.",
      sourceSeqEnd: 6,
      title: null,
    });
    turns.set("thr_child", [accepted("turn_child", 2)]);
    const child = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).find((node) => node.acceptedTurnId === "turn_child");
    expect(child).toBeDefined();

    fork.mockResolvedValueOnce(
      makeThreadResponse({ id: "thr_grandchild", projectId: "proj_tree" }),
    );
    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_child",
      operationId: "op_grandchild",
      parentNodeId: child!.nodeId,
      prompt: "Explore the grandchild branch.",
      sourceSeqEnd: 3,
      title: null,
    });
    turns.set("thr_grandchild", [accepted("turn_grandchild", 2)]);
    const materialized = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );
    expect(materialized.map((node) => node.acceptedTurnId).sort()).toEqual([
      "turn_a",
      "turn_b",
      "turn_child",
      "turn_grandchild",
    ]);
    const materializedChild = materialized.find(
      (node) => node.acceptedTurnId === "turn_child",
    );
    const materializedGrandchild = materialized.find(
      (node) => node.acceptedTurnId === "turn_grandchild",
    );
    expect(materializedChild?.parentNodeId).toBe(b!.nodeId);
    expect(materializedGrandchild?.parentNodeId).toBe(child!.nodeId);

    const replacement = accepted("turn_replacement", 5);
    turns.set("thr_root", [accepted("turn_a", 2), replacement]);
    const reloaded = await host.harness.lifecycle.reload(plugin);
    expect(
      nodesFrom(
        await reloaded.harness.callRpc("listNodes", {
          activeThreadId: "thr_root",
        }),
      ).map((node) => node.acceptedTurnId),
    ).toEqual(["turn_a", "turn_replacement"]);
    expect(
      reloaded.bb.storage
        .database()
        .prepare(
          "SELECT thread_id FROM tree_execution_branches ORDER BY thread_id",
        )
        .all(),
    ).toEqual([{ thread_id: "thr_root" }]);

    const lateChild = accepted("turn_late_child", 5);
    turns.set("thr_child", [lateChild]);
    await reloaded.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread: makeThreadResponse({ id: "thr_child", projectId: "proj_tree" }),
      acceptedAt: lateChild.acceptedAt,
      acceptedSequence: lateChild.acceptedSequence,
      requestSequence: lateChild.requestSequence,
      clientRequestId: lateChild.clientRequestId,
      providerTurnId: lateChild.turnId,
      providerExecutionThreadId: lateChild.executionThreadId,
      initiator: lateChild.initiator,
      senderThreadId: lateChild.senderThreadId,
    });
    expect(
      nodesFrom(
        await reloaded.harness.callRpc("listNodes", {
          activeThreadId: "thr_root",
        }),
      ).map((node) => node.acceptedTurnId),
    ).toEqual(["turn_a", "turn_replacement"]);
  });

  it("does not let a concurrent parent send consume a pending historical-fork reference", async () => {
    const { fork, host, turns } = await boot({
      thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
    });
    const initial = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const a = initial.find((node) => node.acceptedTurnId === "turn_a");
    const b = initial.find((node) => node.acceptedTurnId === "turn_b");
    expect(a).toBeDefined();
    expect(b).toBeDefined();

    let resolveFork:
      | ((thread: ReturnType<typeof makeThreadResponse>) => void)
      | null = null;
    const deferredFork = new Promise<ReturnType<typeof makeThreadResponse>>(
      (resolve) => {
        resolveFork = resolve;
      },
    );
    fork.mockImplementationOnce(async () => deferredFork);
    const mention = {
      end: 14,
      resource: {
        itemId: `tree-nodes:${b!.nodeId}`,
        kind: "plugin" as const,
        label: "Referenced Node",
        pluginId: "chat-tree",
      },
      start: 0,
    };
    const pendingFork = host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_deferred_fork",
      parentNodeId: a!.nodeId,
      prompt: "Explore the deferred branch.",
      mentions: [mention],
      sourceSeqEnd: 3,
      title: null,
    });
    await vi.waitFor(() => expect(fork).toHaveBeenCalledOnce());

    const parentTurn = accepted("turn_parent_send", 8);
    turns.set("thr_root", [
      accepted("turn_a", 2),
      accepted("turn_b", 5),
      parentTurn,
    ]);
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread: makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
      acceptedAt: parentTurn.acceptedAt,
      acceptedSequence: parentTurn.acceptedSequence,
      requestSequence: parentTurn.requestSequence,
      clientRequestId: parentTurn.clientRequestId,
      providerTurnId: parentTurn.turnId,
      providerExecutionThreadId: parentTurn.executionThreadId,
      initiator: parentTurn.initiator,
      senderThreadId: parentTurn.senderThreadId,
    });
    const db = host.bb.storage.database();
    expect(
      db
        .prepare(
          `SELECT count(*) AS count FROM tree_pending_context_references
           WHERE operation_id = 'op_deferred_fork'`,
        )
        .get(),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare(
          `SELECT count(*) AS count FROM tree_context_references
           WHERE operation_id = 'op_deferred_fork'`,
        )
        .get(),
    ).toEqual({ count: 0 });

    resolveFork!(
      makeThreadResponse({ id: "thr_deferred_child", projectId: "proj_tree" }),
    );
    await expect(pendingFork).resolves.toEqual({
      parentNodeId: a!.nodeId,
      threadId: "thr_deferred_child",
    });
    await expect(
      host.harness.callRpc("forkNode", {
        activeThreadId: "thr_root",
        operationId: "op_deferred_fork",
        parentNodeId: a!.nodeId,
        prompt: "Explore the deferred branch.",
        mentions: [mention],
        sourceSeqEnd: 3,
        title: null,
      }),
    ).resolves.toEqual({
      parentNodeId: a!.nodeId,
      threadId: "thr_deferred_child",
    });
    expect(fork).toHaveBeenCalledOnce();

    const childTurn = accepted("turn_deferred_child", 3, {
      clientRequestId: "request_deferred_child",
      executionThreadId: "provider_deferred_child",
    });
    turns.set("thr_deferred_child", [childTurn]);
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread: makeThreadResponse({
        id: "thr_deferred_child",
        projectId: "proj_tree",
      }),
      acceptedAt: childTurn.acceptedAt,
      acceptedSequence: childTurn.acceptedSequence,
      requestSequence: childTurn.requestSequence,
      clientRequestId: childTurn.clientRequestId,
      providerTurnId: childTurn.turnId,
      providerExecutionThreadId: childTurn.executionThreadId,
      initiator: childTurn.initiator,
      senderThreadId: childTurn.senderThreadId,
    });
    expect(
      db
        .prepare(
          `SELECT operation_id, consuming_thread_id
           FROM tree_context_references WHERE operation_id = 'op_deferred_fork'`,
        )
        .all(),
    ).toEqual([
      {
        consuming_thread_id: "thr_deferred_child",
        operation_id: "op_deferred_fork",
      },
    ]);
  });

  it("accepts repeated --reference Node IDs in the chat-tree fork CLI", async () => {
    const { fork, host } = await boot({
      thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
    });
    const [a] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(a).toBeDefined();

    const result = await host.harness.runCli(
      [
        "fork",
        "--operation-id",
        "op_cli_reference",
        "--prompt",
        "Continue from this point.",
        "--reference",
        a!.nodeId,
        "--reference",
        a!.nodeId,
      ],
      { threadId: "thr_root" },
    );

    expect(result.exitCode).toBe(0);
    expect(fork).toHaveBeenCalledWith(
      expect.objectContaining({
        agentContextSeed: [
          expect.objectContaining({
            text: expect.stringContaining("already represented"),
            visibility: "agent-only",
          }),
        ],
        input: [expect.objectContaining({ mentions: [] })],
      }),
    );
    expect(
      host.bb.storage
        .database()
        .prepare(
          `SELECT count(*) AS count FROM tree_pending_context_references
           WHERE operation_id = ? AND source_node_id = ?`,
        )
        .get("op_cli_reference", a!.nodeId),
    ).toEqual({ count: 1 });
  });

  it("edits Node metadata through the CLI without treating omitted fields as clears", async () => {
    const { host } = await boot({ thr_root: [accepted("turn_a", 2)] });
    const [node] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(node).toBeDefined();

    const initial = await host.harness.runCli(
      [
        "edit",
        "--node",
        node!.nodeId,
        "--label",
        "Initial label",
        "--human-label",
        "research",
        "--human-label",
        "evidence",
        "--conclusion",
        "Keep the evidence-backed path.",
        "--summary-override",
        "Human summary.",
      ],
      { threadId: "thr_root" },
    );
    expect(initial.exitCode).toBe(0);
    expect(JSON.parse(initial.stdout)).toMatchObject({
      node: {
        label: "Initial label",
        humanLabels: ["research", "evidence"],
        conclusion: "Keep the evidence-backed path.",
        summaryOverride: "Human summary.",
      },
    });

    const partial = await host.harness.runCli(
      ["edit", "--node", node!.nodeId, "--label", "Renamed label"],
      { threadId: "thr_root" },
    );
    expect(partial.exitCode).toBe(0);
    expect(JSON.parse(partial.stdout)).toMatchObject({
      node: {
        label: "Renamed label",
        humanLabels: ["research", "evidence"],
        conclusion: "Keep the evidence-backed path.",
        summaryOverride: "Human summary.",
      },
    });

    const cleared = await host.harness.runCli(
      [
        "edit",
        "--node",
        node!.nodeId,
        "--clear-label",
        "--clear-human-labels",
        "--clear-conclusion",
        "--clear-summary-override",
      ],
      { threadId: "thr_root" },
    );
    expect(cleared).toEqual({
      exitCode: 0,
      stderr: "",
      stdout: expect.any(String),
    });
    expect(JSON.parse(cleared.stdout)).toMatchObject({
      node: {
        label: null,
        humanLabels: [],
        conclusion: null,
        summaryOverride: null,
      },
    });
  });

  it("renames the visible Tree and a Node through durable RPC state", async () => {
    const { host, update } = await boot({ thr_root: [accepted("turn_a", 2)] });
    const [initialNode] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(initialNode).toBeDefined();

    await expect(
      host.harness.callRpc("renameTree", {
        activeThreadId: "thr_root",
        title: "Release investigation",
      }),
    ).resolves.toEqual({ treeTitle: "Release investigation" });
    expect(update).toHaveBeenCalledWith({
      threadId: "thr_root",
      title: "Release investigation",
    });

    await expect(
      host.harness.callRpc("renameNode", {
        activeThreadId: "thr_root",
        nodeId: initialNode!.nodeId,
        label: "Check the migration",
      }),
    ).resolves.toEqual({
      node: expect.objectContaining({ label: "Check the migration" }),
    });

    const reloaded = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(reloaded).toMatchObject({ treeTitle: "Release investigation" });
    expect(nodesFrom(reloaded)[0]).toMatchObject({
      label: "Check the migration",
    });
  });

  it("rejects empty Tree and Node names before mutation through the CLI", async () => {
    const { host, update } = await boot({ thr_root: [accepted("turn_a", 2)] });
    const [node] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(node).toBeDefined();

    await expect(
      host.harness.runCli(["rename-tree", "--title", "   "], {
        threadId: "thr_root",
      }),
    ).resolves.toMatchObject({ exitCode: 2 });
    await expect(
      host.harness.runCli(
        ["rename-node", "--node", node!.nodeId, "--label", "   "],
        { threadId: "thr_root" },
      ),
    ).resolves.toMatchObject({ exitCode: 2 });
    expect(update).not.toHaveBeenCalled();
  });

  it("renames the visible Tree and Node through the CLI", async () => {
    const { host } = await boot({ thr_root: [accepted("turn_a", 2)] });
    const [node] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(node).toBeDefined();

    await expect(
      host.harness.runCli(["rename-tree", "--title", "CLI Tree"], {
        threadId: "thr_root",
      }),
    ).resolves.toMatchObject({
      exitCode: 0,
      stdout: JSON.stringify({ treeTitle: "CLI Tree" }),
    });
    await expect(
      host.harness.runCli(
        ["rename-node", "--node", node!.nodeId, "--label", "CLI Node"],
        { threadId: "thr_root" },
      ),
    ).resolves.toMatchObject({ exitCode: 0 });

    const reloaded = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(reloaded).toMatchObject({ treeTitle: "CLI Tree" });
    expect(nodesFrom(reloaded)[0]).toMatchObject({ label: "CLI Node" });
  });

  it("accepts a suggested label through the CLI and rejects invalid CLI input before mutation", async () => {
    const { host } = await boot({ thr_root: [accepted("turn_a", 2)] });
    const [node] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(node).toBeDefined();
    host.bb.storage
      .database()
      .prepare(
        "UPDATE tree_nodes SET suggested_labels_json = ? WHERE node_id = ?",
      )
      .run(JSON.stringify(["evidence"]), node!.nodeId);

    const invalid = await host.harness.runCli(
      ["edit", "--node", node!.nodeId, "--label", ""],
      { threadId: "thr_root" },
    );
    expect(invalid.exitCode).toBe(2);
    expect(
      nodesFrom(
        await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
      )[0]?.label,
    ).toBeNull();

    const acceptedResult = await host.harness.runCli(
      ["accept-label", "--node", node!.nodeId, "--label", "evidence"],
      { threadId: "thr_root" },
    );
    expect(acceptedResult.exitCode).toBe(0);
    expect(JSON.parse(acceptedResult.stdout)).toMatchObject({
      node: { humanLabels: ["evidence"], suggestedLabels: [] },
    });
  });

  it("deletes and retries deletion cleanup through the CLI's existing RPC handlers", async () => {
    const { deleteThread, host, turns } = await boot({
      thr_root: [accepted("turn_a", 2)],
    });
    const [a] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(a).toBeDefined();
    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_cli_delete_branch",
      parentNodeId: a!.nodeId,
      prompt: "Create a removable branch.",
      sourceSeqEnd: 3,
      title: null,
    });
    turns.set("thr_child", [accepted("turn_c", 4)]);
    const c = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).find((candidate) => candidate.acceptedTurnId === "turn_c");
    expect(c).toBeDefined();

    deleteThread.mockRejectedValueOnce(new Error("response lost"));
    const deleted = await host.harness.runCli(["delete", "--node", c!.nodeId], {
      threadId: "thr_root",
    });
    expect(deleted.exitCode).toBe(0);
    const operationId = deleteOperationIdFrom(JSON.parse(deleted.stdout));
    expect(JSON.parse(deleted.stdout)).toMatchObject({
      operation: { state: "cleanup-failed", pendingThreadIds: ["thr_child"] },
    });

    const retried = await host.harness.runCli(
      ["retry-delete", "--operation-id", operationId],
      { threadId: "thr_root" },
    );
    expect(retried.exitCode).toBe(0);
    expect(JSON.parse(retried.stdout)).toMatchObject({
      operation: { state: "completed", pendingThreadIds: [] },
    });
    expect(deleteThread).toHaveBeenLastCalledWith({
      childThreadsConfirmed: true,
      threadId: "thr_child",
    });
  });

  it("rejects an unavailable explicit Node before creating a pending reference or fork", async () => {
    const { fork, host } = await boot({
      thr_root: [accepted("turn_root", 2)],
    });
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });
    const provider =
      host.harness.inspection.registrations.mentionProviders.find(
        (entry) => entry.id === "tree-nodes",
      );
    expect(provider?.experimentalLabelByLocale).toEqual({
      en: "Conversation Tree Nodes",
      "zh-Hans": "Conversation Tree 节点",
    });
    expect(provider?.experimentalResolveMany).toBeDefined();

    expect(() =>
      provider!.experimentalResolveMany!(["node_deleted"], {
        operationId: "op_deleted_reference",
        projectId: "proj_tree",
        threadId: "thr_root",
      }),
    ).toThrow("deleted or is unavailable");
    expect(fork).not.toHaveBeenCalled();
    expect(
      host.bb.storage
        .database()
        .prepare(
          "SELECT count(*) AS count FROM tree_pending_context_references WHERE operation_id = ?",
        )
        .get("op_deleted_reference"),
    ).toEqual({ count: 0 });
  });

  it("resolves explicit Node references from bounded metadata, subtracts inherited lineage, and records them on the accepted consuming Node", async () => {
    const { host, turns } = await boot({
      thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
    });
    const initial = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const a = initial.find((node) => node.acceptedTurnId === "turn_a");
    const b = initial.find((node) => node.acceptedTurnId === "turn_b");
    expect(a).toBeDefined();
    expect(b).toBeDefined();

    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_context_sibling",
      parentNodeId: a!.nodeId,
      prompt: "Build a sibling branch.",
      sourceSeqEnd: 3,
      title: null,
    });
    turns.set("thr_child", [accepted("turn_c", 3)]);
    const withSibling = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const c = withSibling.find((node) => node.acceptedTurnId === "turn_c");
    expect(c).toBeDefined();

    const provider =
      host.harness.inspection.registrations.mentionProviders.find(
        (entry) => entry.id === "tree-nodes",
      );
    expect(provider?.experimentalResolveMany).toBeDefined();
    const result = await provider!.experimentalResolveMany!(
      [a!.nodeId, c!.nodeId],
      {
        operationId: "request_context_refs",
        projectId: "proj_tree",
        threadId: "thr_root",
      },
    );
    expect(result.context).toContain(c!.nodeId);
    expect(result.context).not.toContain(`Node ${a!.nodeId}`);

    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    const next = accepted("turn_consuming", 8, {
      clientRequestId: "request_context_refs",
    });
    await host.harness.emitThreadEvent("experimental_thread.turnAccepted", {
      thread,
      acceptedAt: next.acceptedAt,
      acceptedSequence: next.acceptedSequence,
      requestSequence: next.requestSequence,
      clientRequestId: next.clientRequestId,
      providerTurnId: next.turnId,
      providerExecutionThreadId: next.executionThreadId,
      initiator: next.initiator,
      senderThreadId: next.senderThreadId,
    });

    const consuming = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).find((node) => node.acceptedTurnId === "turn_consuming");
    expect(consuming).toBeDefined();
    const references = host.bb.storage
      .database()
      .prepare(
        `SELECT source_node_id, consuming_node_id, origin, state, disclosure_level
         FROM tree_context_references
         WHERE operation_id = ? ORDER BY source_node_id`,
      )
      .all("request_context_refs");
    expect(references).toHaveLength(2);
    const sourceIds = references.map((reference) => {
      if (typeof reference !== "object" || reference === null) {
        throw new Error("Expected a persisted Context Reference row.");
      }
      const sourceNodeId = Reflect.get(reference, "source_node_id");
      if (typeof sourceNodeId !== "string") {
        throw new Error("Expected a persisted Context Reference source Node.");
      }
      return sourceNodeId;
    });
    expect(sourceIds).toEqual([a!.nodeId, c!.nodeId].sort());
    for (const reference of references) {
      expect(reference).toMatchObject({
        consuming_node_id: consuming!.nodeId,
        origin: "explicit",
        state: "requested",
        disclosure_level: "metadata",
      });
    }
    expect(
      host.bb.storage
        .database()
        .prepare(
          "SELECT count(*) AS count FROM tree_pending_context_references WHERE operation_id = ?",
        )
        .get("request_context_refs"),
    ).toEqual({ count: 0 });
  });

  it("projects a pending branch under its product parent before provider acceptance", async () => {
    const { fork, host, turns } = await boot({
      thr_root: [accepted("turn_root", 2)],
    });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    let finishFork!: (thread: ReturnType<typeof makeThreadResponse>) => void;
    fork.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFork = resolve;
        }),
    );
    const pending = host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_starting_branch",
      parentNodeId: root!.nodeId,
      prompt: "Starting branch prompt",
      sourceSeqEnd: 3,
      title: null,
    });
    await vi.waitFor(() => expect(fork).toHaveBeenCalledOnce());
    const waiting = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(waiting).toMatchObject({
      forkOperations: [
        {
          parentNodeId: root!.nodeId,
          state: "pending",
          prompt: "Starting branch prompt",
        },
      ],
    });
    expect(nodesFrom(waiting)).toHaveLength(1);
    finishFork(
      makeThreadResponse({ id: "thr_starting_branch", projectId: "proj_tree" }),
    );
    await pending;
    expect(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).toMatchObject({
      forkOperations: [{ parentNodeId: root!.nodeId, state: "starting" }],
    });
    turns.set("thr_starting_branch", [accepted("turn_child", 1)]);
    const started = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(started).toMatchObject({ forkOperations: [] });
    expect(nodesFrom(started)).toHaveLength(2);
  });

  it("keeps fork retries idempotent by operation ID", async () => {
    const { fork, host } = await boot({
      thr_root: [accepted("turn_root", 2)],
    });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", {
        activeThreadId: "thr_root",
      }),
    );
    const input = {
      activeThreadId: "thr_root",
      operationId: "op_retry",
      parentNodeId: root!.nodeId,
      prompt: "Create one branch.",
      sourceSeqEnd: 12,
      title: null,
    };

    const first = await host.harness.callRpc("forkNode", input);
    const retry = await host.harness.callRpc("forkNode", input);
    expect(retry).toEqual(first);
    expect(fork).toHaveBeenCalledOnce();
  });

  it("rejects Node mutations whose declared active Thread belongs to another Logical Tree", async () => {
    const { deleteThread, fork, host } = await boot({
      thr_a: [accepted("turn_a", 2)],
      thr_b: [accepted("turn_b", 2)],
    });
    const [nodeA] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_a" }),
    );
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_b" });

    const unavailable = "unavailable in the active Logical Tree";
    await expect(
      host.harness.callRpc("saveNodeMetadata", {
        activeThreadId: "thr_b",
        nodeId: nodeA!.nodeId,
        label: "Wrong tree",
        humanLabels: [],
        conclusion: null,
        summaryOverride: null,
      }),
    ).rejects.toThrow(unavailable);
    await expect(
      host.harness.callRpc("acceptSuggestedLabel", {
        activeThreadId: "thr_b",
        nodeId: nodeA!.nodeId,
        label: "wrong-tree-label",
      }),
    ).rejects.toThrow(unavailable);
    await expect(
      host.harness.callRpc("forkNode", {
        activeThreadId: "thr_b",
        operationId: "op_wrong_tree",
        parentNodeId: nodeA!.nodeId,
        prompt: "Do not fork this Node.",
        sourceSeqEnd: 3,
        title: null,
      }),
    ).rejects.toThrow(unavailable);
    await expect(
      host.harness.callRpc("deleteNode", {
        activeThreadId: "thr_b",
        nodeId: nodeA!.nodeId,
      }),
    ).rejects.toThrow(unavailable);
    await expect(
      host.harness.callRpc("markNodeRead", {
        activeThreadId: "thr_b",
        completedEventSeq: nodeA!.completedEventSeq,
        nodeId: nodeA!.nodeId,
      }),
    ).rejects.toThrow(unavailable);

    host.bb.storage
      .database()
      .prepare(
        `INSERT INTO tree_node_delete_operations(
           operation_id, tree_root_thread_id, retained_parent_node_id,
           pending_thread_ids_json, state, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'cleanup-failed', 1, 1)`,
      )
      .run(
        "delete_wrong_tree",
        "thr_a",
        nodeA!.nodeId,
        JSON.stringify(["thr_deleted"]),
      );
    await expect(
      host.harness.callRpc("retryDeleteNode", {
        activeThreadId: "thr_b",
        operationId: "delete_wrong_tree",
      }),
    ).rejects.toThrow(unavailable);

    expect(fork).not.toHaveBeenCalled();
    expect(deleteThread).not.toHaveBeenCalled();
    expect(nodeA!.label).not.toBe("Wrong tree");
  });

  it("deletes a shared-Thread suffix, seals its retained prefix, and keeps an earlier sibling branch after reload", async () => {
    const { fork, host, turns } = await boot({
      thr_root: [
        accepted("turn_a", 2),
        accepted("turn_b", 5),
        accepted("turn_d", 8),
      ],
    });
    const initial = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const [a, b, d] = initial;
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(d).toBeDefined();

    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_sibling_from_a",
      parentNodeId: a!.nodeId,
      prompt: "Keep this sibling branch.",
      sourceSeqEnd: 3,
      title: null,
    });
    turns.set("thr_child", [
      accepted("turn_c", 4, { executionThreadId: "provider_child" }),
    ]);
    const withSibling = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const c = withSibling.find((node) => node.acceptedTurnId === "turn_c");
    expect(c).toMatchObject({
      parentNodeId: a!.nodeId,
      owningThreadId: "thr_child",
    });

    const deleted = await host.harness.callRpc("deleteNode", {
      activeThreadId: "thr_root",
      nodeId: b!.nodeId,
    });
    expect(deleted).toMatchObject({
      deletedThreadIds: [],
      selection: {
        selectedNodeId: a!.nodeId,
        activeThreadId: "thr_root",
        segments: [{ threadId: "thr_root", throughSequence: 3 }],
        experimental_branchOnSend: {
          parentNodeId: a!.nodeId,
          sourceSeqEnd: 3,
        },
      },
    });

    const afterDelete = await host.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(nodesFrom(afterDelete).map((node) => node.acceptedTurnId)).toEqual([
      "turn_a",
      "turn_c",
    ]);
    expect(afterDelete).toMatchObject({ sealedThreadIds: ["thr_root"] });

    const reloaded = await host.harness.lifecycle.reload(plugin);
    const afterReload = await reloaded.harness.callRpc("listNodes", {
      activeThreadId: "thr_root",
    });
    expect(nodesFrom(afterReload).map((node) => node.acceptedTurnId)).toEqual([
      "turn_a",
      "turn_c",
    ]);
    expect(afterReload).toMatchObject({ sealedThreadIds: ["thr_root"] });

    fork.mockResolvedValueOnce(
      makeThreadResponse({ id: "thr_t2", projectId: "proj_tree" }),
    );
    await expect(
      reloaded.harness.callRpc("forkNode", {
        activeThreadId: "thr_root",
        operationId: "op_continue_sealed_a",
        parentNodeId: a!.nodeId,
        prompt: "Continue from A after deletion.",
        sourceSeqEnd: 3,
        title: null,
      }),
    ).resolves.toEqual({ parentNodeId: a!.nodeId, threadId: "thr_t2" });
    expect(fork).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sourceSeqEnd: 3,
        sourceThreadId: "thr_root",
        visibility: "hidden",
      }),
    );
  });

  it("deletes an independent branch's first Node and sends its execution Thread through the protected deletion lifecycle", async () => {
    const { deleteThread, fork, host, turns } = await boot({
      thr_root: [accepted("turn_a", 2)],
    });
    const [a] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(a).toBeDefined();
    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_branch_c",
      parentNodeId: a!.nodeId,
      prompt: "Create C.",
      sourceSeqEnd: 3,
      title: null,
    });
    turns.set("thr_child", [
      accepted("turn_c", 4, { executionThreadId: "provider_child" }),
      accepted("turn_c_later", 7, { executionThreadId: "provider_child" }),
    ]);
    const withBranch = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const c = withBranch.find((node) => node.acceptedTurnId === "turn_c");
    expect(c).toBeDefined();
    fork.mockResolvedValueOnce(
      makeThreadResponse({ id: "thr_c_descendant", projectId: "proj_tree" }),
    );
    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_branch_from_c",
      parentNodeId: c!.nodeId,
      prompt: "Create C's descendant branch.",
      sourceSeqEnd: 5,
      title: null,
    });
    turns.set("thr_c_descendant", [
      accepted("turn_c_descendant", 3, {
        executionThreadId: "provider_c_descendant",
      }),
    ]);
    expect(
      nodesFrom(
        await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
      ).map((node) => node.acceptedTurnId),
    ).toEqual(["turn_a", "turn_c_descendant", "turn_c", "turn_c_later"]);

    const deleted = await host.harness.callRpc("deleteNode", {
      activeThreadId: "thr_root",
      nodeId: c!.nodeId,
    });
    expect(deleted).toMatchObject({
      deletedThreadIds: expect.arrayContaining([
        "thr_child",
        "thr_c_descendant",
      ]),
      selection: {
        selectedNodeId: a!.nodeId,
        activeThreadId: "thr_root",
        segments: [{ threadId: "thr_root", throughSequence: 3 }],
      },
    });
    expect(deleteThread.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({
        childThreadsConfirmed: true,
        threadId: "thr_c_descendant",
      }),
      expect.objectContaining({
        childThreadsConfirmed: true,
        threadId: "thr_child",
      }),
    ]);

    const remaining = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(remaining.map((node) => node.acceptedTurnId)).toEqual(["turn_a"]);
  });

  it("persists a failed independent-branch cleanup for explicit retry", async () => {
    const { deleteThread, host, turns } = await boot({
      thr_root: [accepted("turn_a", 2)],
    });
    const [a] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_branch_for_cleanup_retry",
      parentNodeId: a!.nodeId,
      prompt: "Create a removable branch.",
      sourceSeqEnd: 3,
      title: null,
    });
    turns.set("thr_child", [
      accepted("turn_c", 4, { executionThreadId: "provider_child" }),
    ]);
    const c = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).find((node) => node.acceptedTurnId === "turn_c");
    expect(c).toBeDefined();

    deleteThread.mockRejectedValueOnce(new Error("response lost"));
    const deleted = await host.harness.callRpc("deleteNode", {
      activeThreadId: "thr_root",
      nodeId: c!.nodeId,
    });
    expect(deleted).toMatchObject({
      operation: {
        pendingThreadIds: ["thr_child"],
        retainedParentNodeId: a!.nodeId,
        state: "cleanup-failed",
      },
    });
    const operationId = deleteOperationIdFrom(deleted);
    expect(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).toMatchObject({
      deleteOperations: [
        expect.objectContaining({
          operationId,
          pendingThreadIds: ["thr_child"],
          state: "cleanup-failed",
        }),
      ],
    });

    await expect(
      host.harness.callRpc("retryDeleteNode", {
        activeThreadId: "thr_root",
        operationId,
      }),
    ).resolves.toMatchObject({
      operation: {
        pendingThreadIds: [],
        state: "completed",
      },
    });
    expect(deleteThread).toHaveBeenLastCalledWith({
      childThreadsConfirmed: true,
      threadId: "thr_child",
    });
  });

  it("deletes the complete product Tree when its visible root Thread is deleted", async () => {
    const cancelForThread = vi.fn(() => 1);
    const { get, host } = await boot(
      { thr_root: [accepted("turn_root", 2)] },
      {
        startQuickSummary: vi.fn(() => "skipped" as const),
        cancelForThread,
        getQuickSummary: vi.fn(() => null),
        startFinalEnrichment: vi.fn(() => "skipped" as const),
        getFinalEnrichment: vi.fn(() => null),
      },
    );
    const [rootNode] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    host.bb.storage
      .database()
      .prepare(
        `INSERT INTO tree_node_response_documents(
           node_id, source_thread_id, source_turn_id, source_completed_seq,
           content_identity, markdown, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rootNode!.nodeId,
        "thr_root",
        "turn_root",
        3,
        "response:root",
        "Answer",
        1,
        1,
      );
    host.bb.storage
      .database()
      .prepare(
        `INSERT INTO tree_node_response_blocks(
           block_id, node_id, ordinal, kind, text, content_identity
         ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run("block_root", rootNode!.nodeId, 1, "paragraph", "Answer", "block:1");
    host.bb.storage
      .database()
      .prepare(
        `INSERT INTO tree_node_memory_read_state(
           consuming_thread_id, consuming_turn_id, source_node_id,
           disclosure_level, content_identity, availability, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'known', ?)`,
      )
      .run("thr_root", "turn_root", rootNode!.nodeId, "detail", "node:root", 1);
    await host.harness.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_root" }),
    });
    expect(cancelForThread).toHaveBeenCalledWith({ threadId: "thr_root" });
    expect(
      host.bb.storage
        .database()
        .prepare(
          `SELECT
             (SELECT count(*) FROM tree_node_response_documents) AS documents,
             (SELECT count(*) FROM tree_node_response_blocks) AS blocks,
             (SELECT count(*) FROM tree_node_memory_read_state) AS read_state`,
        )
        .get(),
    ).toEqual({ documents: 0, blocks: 0, read_state: 0 });
    get.mockRejectedValueOnce(new Error("Thread not found"));
    await expect(
      host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).rejects.toThrow("Thread not found");
  });

  it("returns the same safe per-Node diagnostics through tdw chat-tree show", async () => {
    const { host, projections, turnProjections } = await boot({
      thr_root: [accepted("turn_root", 2)],
    });
    projections.mockResolvedValue([
      {
        thread: {
          id: "thr_root",
          projectId: "proj_tree",
          providerId: "codex",
          title: "Prompt text must not be exposed",
          titleFallback: null,
          hasPendingInteraction: false,
          status: "idle",
          runtime: { displayStatus: "idle" },
        },
        providerThreadId: "provider_root",
        backendSession: { state: "established", value: "session_1" },
        tokenUsage: {
          state: "available",
          completedTurnCount: 1,
          cachedInputTokens: 1200,
          uncachedInputTokens: 30,
          inputTokens: 1230,
          outputTokens: 12,
          totalTokens: 1242,
          turnId: "turn_root",
          model: "gpt-5.6",
        },
      },
    ]);
    turnProjections.mockResolvedValue([
      {
        threadId: "thr_root",
        turnId: "turn_root",
        tokenUsage: {
          state: "available",
          completedTurnCount: 1,
          cachedInputTokens: 1200,
          uncachedInputTokens: 30,
          inputTokens: 1230,
          outputTokens: 12,
          totalTokens: 1242,
          turnId: "turn_root",
          model: "gpt-5.6",
        },
      },
    ]);

    const result = await host.harness.runCli(["show"], {
      threadId: "thr_root",
    });
    const output = JSON.parse(result.stdout) as {
      diagnostics: Array<Record<string, unknown>>;
      contextReferences: Array<Record<string, unknown>>;
    };

    expect(result.exitCode).toBe(0);
    expect(output.diagnostics).toEqual([
      expect.objectContaining({
        bbThreadId: "thr_root",
        executionThreadId: "provider_root",
        acceptedTurnId: "turn_root",
        backendSession: { state: "established", value: "session_1" },
        mainTurnUsage: expect.objectContaining({
          cachedInputTokens: 1200,
          uncachedInputTokens: 30,
        }),
        promptCache: {
          group: { state: "unavailable" },
          key: { state: "unavailable" },
        },
      }),
    ]);
    expect(result.stdout).not.toContain("Prompt text must not be exposed");
    expect(output.contextReferences).toEqual([]);
  });

  it("offers Node Memory tools for an initial eligible root before its branch is persisted", async () => {
    const { host } = await boot();
    const root = await host.harness.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "thr_new_root", parentThreadId: null },
        origin: { kind: null },
      }),
    );
    expect(root.tools.map((tool) => tool.name)).toEqual([
      "search_node_memory_index",
      "read_node_memory_detail",
      "search_node_response",
      "read_node_response",
    ]);

    await expect(
      host.harness.resolveAgentConfiguration(
        makePluginAgentConfigurationContext({
          thread: { id: "thr_child", parentThreadId: "thr_new_root" },
          origin: { kind: null },
        }),
      ),
    ).resolves.toMatchObject({ tools: [] });
    await expect(
      host.harness.resolveAgentConfiguration(
        makePluginAgentConfigurationContext({
          thread: { id: "thr_side", parentThreadId: null },
          origin: { kind: "fork", pluginId: "side-chat" },
        }),
      ),
    ).resolves.toMatchObject({ tools: [] });
    await expect(
      host.harness.resolveAgentConfiguration(
        makePluginAgentConfigurationContext({
          thread: { id: "thr_plugin_root", parentThreadId: null },
          origin: { kind: null, pluginId: "provider-codex" },
        }),
      ),
    ).resolves.toMatchObject({ tools: [] });
  });

  it("registers bounded Node Memory tools, injects a Directory, and records only detail or response reads", async () => {
    const { host } = await boot({ thr_root: [accepted("turn_memory", 2)] });
    const [memoryNode] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(memoryNode).toBeDefined();
    const nodeId = memoryNode!.nodeId;
    const db = host.bb.storage.database();
    db.prepare(
      `UPDATE tree_nodes
       SET final_summary = ?, final_detail = ?, human_labels_json = ?, updated_at = ?
       WHERE node_id = ?`,
    ).run(
      "A bounded cache lineage summary.",
      "The exact persisted detail is available to the agent on demand.",
      JSON.stringify(["cache", "lineage"]),
      9,
      nodeId,
    );
    db.prepare(
      `INSERT INTO tree_node_response_documents(
         node_id, source_thread_id, source_turn_id, source_completed_seq,
         content_identity, markdown, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(nodeId, "thr_root", "turn_memory", 3, "response:3", "# Answer", 1, 1);
    db.prepare(
      `INSERT INTO tree_node_response_blocks(
         block_id, node_id, ordinal, kind, text, content_identity
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      "block_memory_1",
      nodeId,
      1,
      "paragraph",
      "The formal answer keeps cache lineage isolated.",
      "response:3:block:1",
    );

    expect(
      host.harness.registrations.agentTools.map((tool) => tool.name),
    ).toEqual([
      "search_node_memory_index",
      "read_node_memory_detail",
      "search_node_response",
      "read_node_response",
    ]);
    const directoryInstructions =
      host.harness.registrations.instructionProvider?.({
        projectId: "proj_tree",
        threadId: "thr_root",
      });
    expect(directoryInstructions).toContain("Node Memory Directory");
    expect(directoryInstructions).toContain("search_node_memory_index");
    expect(directoryInstructions).toContain("read_node_memory_detail");
    expect(directoryInstructions).toContain("search_node_response");
    expect(directoryInstructions).toContain("read_node_response");
    expect(directoryInstructions).toContain(
      "Do not use shell, AGENTS.md, repository files, or tdw chat-tree",
    );
    expect(
      host.harness.registrations.agentTools.find(
        (tool) => tool.name === "search_node_memory_index",
      )?.instructions,
    ).toContain("Do not cat files or run tdw chat-tree");

    const context = {
      experimental_toolCallId: "call_memory_detail",
      experimental_turnId: "turn_memory",
      threadId: "thr_root",
    };
    const index = JSON.parse(
      textToolResult(
        await host.harness.callAgentTool(
          "search_node_memory_index",
          { terms: "cache" },
          context,
        ),
      ),
    ) as { method: string; results: Array<{ nodeId: string }> };
    expect(index).toMatchObject({
      method: "lexical",
      results: [expect.objectContaining({ nodeId })],
    });
    const insertIndexedNode = db.prepare(
      `INSERT INTO tree_nodes(
         node_id, node_kind, node_order, tree_root_thread_id, parent_node_id,
         owning_thread_id, timeline_thread_id, copied_from_node_id,
         accepted_turn_id, accepted_event_seq, completed_event_seq,
         accepted_request_id, accepted_request_seq, execution_thread_id,
         source_thread_id, source_seq_end, label, conclusion, final_summary,
         human_labels_json, created_at, updated_at
       ) VALUES (?, 'accepted', ?, 'thr_root', ?, 'thr_root', 'thr_root', NULL,
         ?, ?, NULL, ?, ?, 'provider_root', NULL, NULL, NULL, NULL, ?, '[]', ?, ?)`,
    );
    for (let index = 1; index <= 18; index += 1) {
      insertIndexedNode.run(
        `node_indexed_${index}`,
        index + 1,
        nodeId,
        `turn_indexed_${index}`,
        index + 20,
        `request_indexed_${index}`,
        index + 20,
        `omitted_needle_${index} ${"context ".repeat(55)}`,
        index + 20,
        index + 20,
      );
    }
    const omittedIndex = JSON.parse(
      textToolResult(
        await host.harness.callAgentTool(
          "search_node_memory_index",
          { terms: "omitted_needle_18" },
          context,
        ),
      ),
    ) as { results: Array<{ nodeId: string }> };
    expect(omittedIndex.results).toEqual([
      expect.objectContaining({ nodeId: "node_indexed_18" }),
    ]);
    await host.harness.callAgentTool(
      "search_node_response",
      { nodeId, terms: "formal" },
      context,
    );
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_context_references").get(),
    ).toMatchObject({ count: 0 });

    const detail = JSON.parse(
      textToolResult(
        await host.harness.callAgentTool(
          "read_node_memory_detail",
          { nodeId },
          context,
        ),
      ),
    ) as { detail: string };
    expect(detail.detail).toContain("exact persisted detail");
    const response = JSON.parse(
      textToolResult(
        await host.harness.callAgentTool(
          "read_node_response",
          { nodeId },
          {
            ...context,
            experimental_toolCallId: "call_memory_response",
          },
        ),
      ),
    ) as { blocks: Array<{ text: string }> };
    expect(response.blocks).toEqual([
      expect.objectContaining({
        text: expect.stringContaining("formal answer"),
      }),
    ]);
    await host.harness.callAgentTool(
      "read_node_memory_detail",
      { nodeId },
      {
        ...context,
        experimental_toolCallId: "call_memory_response",
      },
    );
    expect(
      db
        .prepare(
          `SELECT origin, state, disclosure_level, source_content_identity
           FROM tree_context_references ORDER BY disclosure_level`,
        )
        .all(),
    ).toEqual([
      {
        origin: "automatic",
        state: "supplied",
        disclosure_level: "detail",
        source_content_identity: `node:${nodeId}:metadata:9`,
      },
      {
        origin: "automatic",
        state: "supplied",
        disclosure_level: "response",
        source_content_identity: "response:3:block:1",
      },
    ]);
    await expect(
      host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).resolves.toEqual(
      expect.objectContaining({
        nodeMemoryActivities: expect.arrayContaining([
          expect.objectContaining({
            consumingTurnId: "turn_memory",
            disclosureLevel: null,
            operation: "search",
            sourceNodeId: null,
            state: "in-progress",
          }),
          expect.objectContaining({
            consumingTurnId: "turn_memory",
            disclosureLevel: "detail",
            operation: "read",
            sourceNodeId: nodeId,
            state: "in-progress",
          }),
          expect.objectContaining({
            consumingTurnId: "turn_memory",
            disclosureLevel: "response",
            operation: "read",
            sourceNodeId: nodeId,
            state: "in-progress",
          }),
        ]),
      }),
    );
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread: makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
      turnId: "turn_memory",
      completedAt: 3_000,
      completedSequence: 3,
      status: "completed",
    });
    await expect(
      host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).resolves.toEqual(expect.objectContaining({ nodeMemoryActivities: [] }));
    await expect(
      host.harness.callAgentTool(
        "read_node_memory_detail",
        { nodeId: "node_deleted" },
        {
          ...context,
          experimental_toolCallId: "call_memory_missing",
        },
      ),
    ).rejects.toThrow(/unavailable in this Logical Tree/);
    await expect(
      host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).resolves.toEqual(
      expect.objectContaining({
        nodeMemoryActivities: [
          expect.objectContaining({
            errorCode: "unavailable",
            errorMessage: "The requested Node Memory source is unavailable.",
            operation: "read",
            sourceNodeId: "node_deleted",
            state: "error",
          }),
        ],
      }),
    );
    const recoveredInstructions =
      host.harness.registrations.instructionProvider?.({
        projectId: "proj_tree",
        threadId: "thr_root",
      });
    expect(recoveredInstructions).toContain("Node Memory Read State");
    expect(recoveredInstructions).toContain("previously consulted");
    expect(recoveredInstructions).toContain("availability uncertain");
    expect(
      db
        .prepare(
          "SELECT DISTINCT availability FROM tree_node_memory_read_state",
        )
        .all(),
    ).toEqual([{ availability: "uncertain" }]);
    await expect(
      host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).resolves.toEqual(
      expect.objectContaining({
        contextReferences: expect.arrayContaining([
          expect.objectContaining({
            origin: "automatic",
            sourceNodeId: nodeId,
            state: "supplied",
          }),
        ]),
      }),
    );
    const cliResult = await host.harness.runCli(["show"], {
      threadId: "thr_root",
    });
    expect(cliResult.exitCode).toBe(0);
    expect(JSON.parse(cliResult.stdout)).toEqual(
      expect.objectContaining({
        contextReferences: expect.arrayContaining([
          expect.objectContaining({
            origin: "automatic",
            sourceNodeId: nodeId,
            state: "supplied",
          }),
        ]),
      }),
    );
    expect(cliResult.stdout).not.toContain("formal answer keeps cache lineage");

    const recovered = await host.harness.reload(async (bb) => {
      await plugin(bb);
    });
    await expect(
      recovered.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).resolves.toEqual(expect.objectContaining({ nodeMemoryActivities: [] }));
  });

  it("treats empty Node Memory search terms as no matches instead of a failed tool call", async () => {
    const { host } = await boot({ thr_root: [accepted("turn_memory", 2)] });
    const [memoryNode] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(memoryNode).toBeDefined();
    const context = {
      experimental_toolCallId: "call_empty_terms",
      experimental_turnId: "turn_memory",
      threadId: "thr_root",
    };
    const index = JSON.parse(
      textToolResult(
        await host.harness.callAgentTool(
          "search_node_memory_index",
          { terms: "" },
          context,
        ),
      ),
    ) as { results: unknown[] };
    expect(index.results).toEqual([]);
    const whitespace = JSON.parse(
      textToolResult(
        await host.harness.callAgentTool(
          "search_node_memory_index",
          { terms: "   " },
          context,
        ),
      ),
    ) as { results: unknown[] };
    expect(whitespace.results).toEqual([]);
    const response = JSON.parse(
      textToolResult(
        await host.harness.callAgentTool(
          "search_node_response",
          { nodeId: memoryNode!.nodeId, terms: "" },
          context,
        ),
      ),
    ) as { results: unknown[] };
    expect(response.results).toEqual([]);
  });

  it("clears Node Memory activity when its Turn is interrupted or its owning Thread is deleted", async () => {
    const { host } = await boot({ thr_root: [accepted("turn_memory", 2)] });
    const [node] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(node).toBeDefined();
    const context = {
      experimental_toolCallId: "call_memory_cancel",
      experimental_turnId: "turn_memory",
      threadId: "thr_root",
    };

    await host.harness.callAgentTool(
      "read_node_memory_detail",
      { nodeId: node!.nodeId },
      context,
    );
    await expect(
      host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).resolves.toEqual(
      expect.objectContaining({
        nodeMemoryActivities: [
          expect.objectContaining({ state: "in-progress" }),
        ],
      }),
    );

    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      thread: makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
      turnId: "turn_memory",
      completedAt: 3_000,
      completedSequence: 3,
      status: "interrupted",
    });
    await expect(
      host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    ).resolves.toEqual(expect.objectContaining({ nodeMemoryActivities: [] }));

    await host.harness.callAgentTool(
      "read_node_memory_detail",
      { nodeId: node!.nodeId },
      context,
    );
    await host.harness.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
    });
    expect(
      host.bb.storage
        .database()
        .prepare("SELECT count(*) AS count FROM tree_node_memory_activities")
        .get(),
    ).toMatchObject({ count: 0 });
  });

  it("exports only root-to-historical-node prompts and formal responses from exact timeline ranges", async () => {
    const { host, timeline, timelineRows, timelineTurnSummaryDetails, turns } =
      await boot({
        thr_root: [
          accepted("turn_root", 2),
          accepted("turn_historical", 5),
          accepted("turn_later", 8),
        ],
      });
    const initial = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const historical = initial.find(
      (node) => node.acceptedTurnId === "turn_historical",
    );
    expect(historical).toBeDefined();

    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_export_sibling",
      parentNodeId: historical!.nodeId,
      prompt: "Sibling branch prompt",
      sourceSeqEnd: 6,
      title: null,
    });
    turns.set("thr_child", [accepted("turn_sibling", 2)]);
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });

    timelineRows.set("thr_root", [
      turnSummaryRow({
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_root",
      }),
      turnSummaryRow({
        sourceSeqStart: 4,
        sourceSeqEnd: 6,
        threadId: "thr_root",
        turnId: "turn_historical",
      }),
      turnSummaryRow({
        sourceSeqStart: 7,
        sourceSeqEnd: 9,
        threadId: "thr_root",
        turnId: "turn_later",
      }),
    ]);
    timelineTurnSummaryDetails.mockImplementation(async (input: unknown) => {
      const turnId =
        typeof input === "object" &&
        input !== null &&
        typeof Reflect.get(input, "turnId") === "string"
          ? (Reflect.get(input, "turnId") as string)
          : "";
      if (turnId === "turn_root") {
        return {
          rows: [
            conversationRow({
              role: "user",
              sourceSeqStart: 1,
              sourceSeqEnd: 1,
              text: "Root prompt",
              threadId: "thr_root",
              turnId,
            }),
            conversationRow({
              role: "assistant",
              sourceSeqStart: 2,
              sourceSeqEnd: 3,
              text: "Root formal response",
              threadId: "thr_root",
              turnId,
            }),
          ],
        };
      }
      if (turnId === "turn_historical") {
        return {
          rows: [
            conversationRow({
              role: "user",
              sourceSeqStart: 4,
              sourceSeqEnd: 4,
              text: "Historical prompt",
              threadId: "thr_root",
              turnId,
            }),
            conversationRow({
              role: "assistant",
              sourceSeqStart: 5,
              sourceSeqEnd: 6,
              text: "Historical formal response",
              threadId: "thr_root",
              turnId,
            }),
            {
              createdAt: 5,
              id: "system_notice",
              kind: "system",
              sourceSeqEnd: 5,
              sourceSeqStart: 5,
              startedAt: 5,
              text: "System text must not be exported",
              threadId: "thr_root",
              turnId,
            },
            {
              createdAt: 5,
              id: "work_progress",
              kind: "work",
              sourceSeqEnd: 5,
              sourceSeqStart: 5,
              startedAt: 5,
              text: "Working text must not be exported",
              threadId: "thr_root",
              turnId,
            },
            conversationRow({
              role: "assistant",
              sourceSeqStart: 5,
              sourceSeqEnd: 6,
              text: "Wrong Turn response must not be exported",
              threadId: "thr_root",
              turnId: "turn_other",
            }),
          ],
        };
      }
      return { rows: [] };
    });

    const result = (await host.harness.callRpc("conversationMarkdown", {
      activeThreadId: "thr_root",
      mode: "path",
      nodeId: historical!.nodeId,
    })) as {
      files: Array<{ content: string; path: string }>;
      nodeCount: number;
    };
    const markdown = result.files[0]?.content ?? "";

    expect(result).toMatchObject({
      nodeCount: 2,
      files: [{ path: "conversation.md" }],
    });
    expect(markdown).toContain("Root prompt");
    expect(markdown).toContain("Root formal response");
    expect(markdown).toContain("Historical prompt");
    expect(markdown).toContain("Historical formal response");
    expect(markdown).not.toContain("turn_later");
    expect(markdown).not.toContain("Sibling branch prompt");
    expect(markdown).not.toContain("System text");
    expect(markdown).not.toContain("Working text");
    expect(markdown).not.toContain("Wrong Turn response");
    expect(timeline).toHaveBeenCalledWith({
      includeNestedRows: "false",
      segmentLimit: "1",
      threadId: "thr_root",
      throughSequence: "6",
    });
    expect(timelineTurnSummaryDetails).toHaveBeenCalledWith({
      sourceSeqEnd: "6",
      sourceSeqStart: "4",
      threadId: "thr_root",
      turnId: "turn_historical",
    });
  });

  it("exports a copied Node through its retained source timeline and rejects Nodes outside the active tree", async () => {
    const { fork, host, timeline, timelineRows, timelineTurnSummaryDetails } =
      await boot({ thr_root: [accepted("turn_root", 2)] });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(root).toBeDefined();
    timelineRows.set("thr_root", [
      turnSummaryRow({
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_root",
      }),
    ]);
    timelineTurnSummaryDetails.mockResolvedValue({
      rows: [
        conversationRow({
          role: "user",
          sourceSeqStart: 1,
          sourceSeqEnd: 1,
          text: "Copied source prompt",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
        conversationRow({
          role: "assistant",
          sourceSeqStart: 2,
          sourceSeqEnd: 3,
          text: "Copied source formal response",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
      ],
    });

    await host.harness.callRpc("forkResponse", {
      operationId: "op_copy_for_export",
      rootThreadId: "thr_root",
      sourceSeqEnd: 3,
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_root",
    });
    expect(fork).toHaveBeenCalledOnce();
    const [copied] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_child" }),
    );
    expect(copied).toMatchObject({
      nodeKind: "copied",
      owningThreadId: "thr_child",
      timelineThreadId: "thr_root",
    });
    timeline.mockClear();

    const result = (await host.harness.callRpc("conversationMarkdown", {
      activeThreadId: "thr_child",
      mode: "path",
      nodeId: copied!.nodeId,
    })) as { files: Array<{ content: string }> };
    expect(result.files[0]?.content).toContain("Copied source formal response");
    expect(timeline).toHaveBeenCalledWith({
      includeNestedRows: "false",
      segmentLimit: "1",
      threadId: "thr_root",
      throughSequence: "3",
    });
    await expect(
      host.harness.callRpc("conversationMarkdown", {
        activeThreadId: "thr_root",
        mode: "path",
        nodeId: copied!.nodeId,
      }),
    ).rejects.toThrow("unavailable in the active Logical Tree");
  });

  it("writes Markdown into a new Host-local child directory and removes only partial exports", async () => {
    const {
      host,
      mkdir,
      remove,
      timelineRows,
      timelineTurnSummaryDetails,
      write,
    } = await boot({ thr_root: [accepted("turn_root", 2)] });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(root).toBeDefined();
    timelineRows.set("thr_root", [
      turnSummaryRow({
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_root",
      }),
    ]);
    timelineTurnSummaryDetails.mockResolvedValue({
      rows: [
        conversationRow({
          role: "user",
          sourceSeqStart: 1,
          sourceSeqEnd: 1,
          text: "Export prompt",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
        conversationRow({
          role: "assistant",
          sourceSeqStart: 2,
          sourceSeqEnd: 3,
          text: "Export response",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
      ],
    });
    const input = {
      activeThreadId: "thr_root",
      directoryPath: "/Users/me/exports",
      hostId: "host_remote",
      mode: "tree" as const,
      nodeId: root!.nodeId,
    };

    const completed = (await host.harness.callRpc(
      "writeMarkdownExport",
      input,
    )) as { directoryPath: string; fileCount: number };
    expect(completed).toMatchObject({
      directoryPath: expect.stringMatching(
        /^\/Users\/me\/exports\/thinkdeepwide-/,
      ),
      fileCount: 2,
    });
    expect(mkdir).toHaveBeenCalledWith({
      hostId: "host_remote",
      path: completed.directoryPath,
      recursive: false,
      rootPath: "/Users/me/exports",
    });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        contentEncoding: "utf8",
        expectedSha256: null,
        hostId: "host_remote",
        path: `${completed.directoryPath}/README.md`,
        rootPath: completed.directoryPath,
      }),
    );
    await expect(
      host.harness.callRpc("writeMarkdownExport", {
        ...input,
        directoryPath: "relative-export",
      }),
    ).rejects.toThrow("Select an absolute local directory");
    expect(mkdir).toHaveBeenCalledTimes(1);

    write.mockRejectedValueOnce(new Error("write failed"));
    await expect(
      host.harness.callRpc("writeMarkdownExport", input),
    ).rejects.toThrow("write failed");
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: "host_remote",
        path: expect.stringMatching(/^\/Users\/me\/exports\/thinkdeepwide-/),
        recursive: true,
        rootPath: "/Users/me/exports",
      }),
    );

    mkdir.mockRejectedValueOnce(new Error("mkdir failed"));
    await expect(
      host.harness.callRpc("writeMarkdownExport", input),
    ).rejects.toThrow("mkdir failed");
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it.each(["", "18634"])(
    "exposes diagnostics only in dev and reports the visible root provider: %s",
    async (port) => {
      vi.stubEnv("BB_DEV_APP_PORT", port);
      try {
        const { host, get } = await boot({ thr_root: [accepted("turn_a", 2)] });
        const originalGet = get.getMockImplementation()!;
        get.mockImplementation(async (input: { threadId: string }) => ({
          ...(await originalGet(input)),
          providerId: "grok",
        }));
        const result = await host.harness.callRpc("listNodes", {
          activeThreadId: "thr_root",
        });
        expect(
          Boolean(
            host.harness.registrations.settingsDescriptors.hideDiagnostics,
          ),
        ).toBe(port !== "");
        expect(result).toMatchObject({
          diagnosticsAvailable: port !== "",
          nativeExportProvider: "grok",
        });
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("exports the exact root-to-historical path through the selected Host native-export RPC", async () => {
    const nativeHostRpc = vi.fn(async () => ({
      directoryPath: "/Users/me/exports/native-session",
      providerId: "codex",
      sessionId: "native-session",
    }));
    const {
      get,
      host,
      timeline,
      timelineRows,
      timelineTurnSummaryDetails,
      turns,
    } = await boot(
      {
        thr_root: [
          accepted("turn_root", 2),
          accepted("turn_historical", 5),
          accepted("turn_later", 8),
        ],
      },
      undefined,
      undefined,
      nativeHostRpc,
    );
    get.mockResolvedValue({
      ...makeThreadResponse({
        id: "thr_root",
        projectId: "proj_tree",
        providerId: "codex",
        title: "Native export title",
      }),
      environment: { id: "env_tree", managed: false, projectId: "proj_tree" },
    });
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });
    const thread = makeThreadResponse({
      id: "thr_root",
      projectId: "proj_tree",
    });
    for (const turn of ["turn_root", "turn_historical"]) {
      await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
        completedAt:
          turn === "turn_root" ? 1_700_000_001_002 : 1_700_000_001_005,
        completedSequence: turn === "turn_root" ? 3 : 6,
        status: "completed",
        thread,
        turnId: turn,
      });
    }
    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const historical = nodes.find(
      (node) => node.acceptedTurnId === "turn_historical",
    );
    expect(historical).toBeDefined();

    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_native_export_sibling",
      parentNodeId: historical!.nodeId,
      prompt: "Sibling branch prompt",
      sourceSeqEnd: 6,
      title: null,
    });
    turns.set("thr_child", [accepted("turn_sibling", 2)]);
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });

    timelineRows.set("thr_root", [
      turnSummaryRow({
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_root",
      }),
      turnSummaryRow({
        sourceSeqStart: 4,
        sourceSeqEnd: 6,
        threadId: "thr_root",
        turnId: "turn_historical",
      }),
      turnSummaryRow({
        sourceSeqStart: 7,
        sourceSeqEnd: 9,
        threadId: "thr_root",
        turnId: "turn_later",
      }),
    ]);
    timelineTurnSummaryDetails.mockImplementation(async (input: unknown) => {
      const turnId =
        typeof input === "object" &&
        input !== null &&
        typeof Reflect.get(input, "turnId") === "string"
          ? (Reflect.get(input, "turnId") as string)
          : "";
      if (turnId === "turn_root") {
        return {
          rows: [
            conversationRow({
              role: "user",
              sourceSeqStart: 1,
              sourceSeqEnd: 1,
              text: "Root prompt",
              threadId: "thr_root",
              turnId,
            }),
            conversationRow({
              role: "assistant",
              sourceSeqStart: 2,
              sourceSeqEnd: 3,
              text: "Root formal response",
              threadId: "thr_root",
              turnId,
            }),
          ],
        };
      }
      if (turnId === "turn_historical") {
        return {
          rows: [
            conversationRow({
              role: "user",
              sourceSeqStart: 4,
              sourceSeqEnd: 4,
              text: "Historical prompt",
              threadId: "thr_root",
              turnId,
            }),
            conversationRow({
              role: "assistant",
              sourceSeqStart: 5,
              sourceSeqEnd: 6,
              text: "Historical formal response",
              threadId: "thr_root",
              turnId,
            }),
            {
              createdAt: 5,
              id: "native_export_tool",
              kind: "tool",
              sourceSeqEnd: 5,
              sourceSeqStart: 5,
              startedAt: 5,
              text: "Tool output must not be exported",
              threadId: "thr_root",
              turnId,
            },
            {
              createdAt: 5,
              id: "native_export_reasoning",
              kind: "reasoning",
              sourceSeqEnd: 5,
              sourceSeqStart: 5,
              startedAt: 5,
              text: "Reasoning must not be exported",
              threadId: "thr_root",
              turnId,
            },
            conversationRow({
              role: "assistant",
              sourceSeqStart: 5,
              sourceSeqEnd: 6,
              text: "Sibling response must not be exported",
              threadId: "thr_child",
              turnId: "turn_sibling",
            }),
          ],
        };
      }
      return { rows: [] };
    });

    await expect(
      host.harness.callRpc("exportNativeConversation", {
        activeThreadId: "thr_root",
        directoryPath: "/Users/me/exports",
        hostId: "host_local",
        nodeId: historical!.nodeId,
      }),
    ).resolves.toEqual({
      directoryPath: "/Users/me/exports/native-session",
      providerId: "codex",
      sessionId: "native-session",
    });

    expect(nativeHostRpc).toHaveBeenCalledOnce();
    const nativeCall = host.harness.experimental_hostRpcCalls[0];
    expect(nativeCall).toMatchObject({
      hostId: "host_local",
      method: "exportConversation",
      input: {
        directoryPath: "/Users/me/exports",
        providerId: "codex",
        title: "Native export title",
        turns: [
          { prompt: "Root prompt", response: "Root formal response" },
          {
            prompt: "Historical prompt",
            response: "Historical formal response",
          },
        ],
      },
    });
  });

  it("rejects invalid native exports before any Host mutation", async () => {
    const cases: Array<{
      error: string;
      initial: AcceptedTurn;
      name: string;
      providerId?: string;
      relativePath?: boolean;
      missingFormal?: boolean;
    }> = [
      {
        error: "Native export requires a completed path",
        initial: accepted("turn_running", 2, {
          completedAt: null,
          completedSequence: null,
          terminalStatus: null,
        }),
        name: "running node",
      },
      {
        error: "Native export requires a completed path",
        initial: accepted("turn_failed", 2, { terminalStatus: "failed" }),
        name: "failed node",
      },
      {
        error: "Native export requires a completed path",
        initial: accepted("turn_missing_formal", 2),
        missingFormal: true,
        name: "missing formal response",
      },
      {
        error: "Native conversation export supports Codex and Grok",
        initial: accepted("turn_unsupported", 2),
        name: "unsupported provider",
        providerId: "cursor",
      },
      {
        error: "Select an absolute local directory",
        initial: accepted("turn_relative_path", 2),
        name: "relative directory",
        relativePath: true,
      },
    ];

    for (const testCase of cases) {
      const nativeHostRpc = vi.fn(async () => ({
        directoryPath: "/Users/me/exports/native-session",
        providerId: "codex",
        sessionId: "native-session",
      }));
      const { get, host, timelineRows, timelineTurnSummaryDetails } =
        await boot(
          { thr_root: [testCase.initial] },
          undefined,
          undefined,
          nativeHostRpc,
        );
      get.mockResolvedValue({
        ...makeThreadResponse({
          id: "thr_root",
          projectId: "proj_tree",
          providerId: testCase.providerId ?? "codex",
        }),
        environment: {
          id: "env_tree",
          managed: false,
          projectId: "proj_tree",
        },
      });
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });
      if (testCase.initial.terminalStatus !== null) {
        await host.harness.emitThreadEvent(
          "experimental_thread.turnCompleted",
          {
            completedAt: testCase.initial.completedAt!,
            completedSequence: testCase.initial.completedSequence!,
            status: testCase.initial.terminalStatus,
            thread: makeThreadResponse({
              id: "thr_root",
              projectId: "proj_tree",
            }),
            turnId: testCase.initial.turnId,
          },
        );
      }
      const [root] = nodesFrom(
        await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
      );
      expect(root, testCase.name).toBeDefined();
      if (testCase.missingFormal) {
        timelineRows.set("thr_root", [
          turnSummaryRow({
            sourceSeqStart: 1,
            sourceSeqEnd: 3,
            threadId: "thr_root",
            turnId: testCase.initial.turnId,
          }),
        ]);
        timelineTurnSummaryDetails.mockResolvedValue({
          rows: [
            conversationRow({
              role: "user",
              sourceSeqStart: 1,
              sourceSeqEnd: 1,
              text: "Prompt without a formal response",
              threadId: "thr_root",
              turnId: testCase.initial.turnId,
            }),
          ],
        });
      }

      await expect(
        host.harness.callRpc("exportNativeConversation", {
          activeThreadId: "thr_root",
          directoryPath: testCase.relativePath
            ? "relative-export"
            : "/Users/me/exports",
          hostId: "host_local",
          nodeId: root!.nodeId,
        }),
      ).rejects.toThrow(testCase.error);
      expect(nativeHostRpc, testCase.name).not.toHaveBeenCalled();
      expect(host.harness.experimental_hostRpcCalls, testCase.name).toEqual([]);
    }
  });

  it("routes tdw chat-tree export --native to the Host and rejects incompatible export flags", async () => {
    const nativeHostRpc = vi.fn(async () => ({
      directoryPath: "/Users/me/exports/native-session",
      providerId: "grok",
      sessionId: "native-session",
    }));
    const { get, host, timelineRows, timelineTurnSummaryDetails } = await boot(
      { thr_root: [accepted("turn_root", 2)] },
      undefined,
      undefined,
      nativeHostRpc,
    );
    get.mockResolvedValue({
      ...makeThreadResponse({
        id: "thr_root",
        projectId: "proj_tree",
        providerId: "grok",
        title: "CLI native export",
      }),
      environment: { id: "env_tree", managed: false, projectId: "proj_tree" },
    });
    await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" });
    await host.harness.emitThreadEvent("experimental_thread.turnCompleted", {
      completedAt: 1_700_000_001_002,
      completedSequence: 3,
      status: "completed",
      thread: makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
      turnId: "turn_root",
    });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    timelineRows.set("thr_root", [
      turnSummaryRow({
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_root",
      }),
    ]);
    timelineTurnSummaryDetails.mockResolvedValue({
      rows: [
        conversationRow({
          role: "user",
          sourceSeqStart: 1,
          sourceSeqEnd: 1,
          text: "CLI prompt",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
        conversationRow({
          role: "assistant",
          sourceSeqStart: 2,
          sourceSeqEnd: 3,
          text: "CLI formal response",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
      ],
    });

    const nativeCliResult = await host.harness.runCli(
      [
        "export",
        "--node",
        root!.nodeId,
        "--host",
        "host_local",
        "--directory",
        "/Users/me/exports",
        "--native",
      ],
      { threadId: "thr_root" },
    );
    expect(nativeCliResult).toMatchObject({
      exitCode: 0,
      stderr: "",
    });
    expect(JSON.parse(nativeCliResult.stdout)).toEqual({
      directoryPath: "/Users/me/exports/native-session",
      providerId: "grok",
      sessionId: "native-session",
    });
    expect(host.harness.experimental_hostRpcCalls).toHaveLength(1);

    await expect(
      host.harness.runCli(
        [
          "export",
          "--node",
          root!.nodeId,
          "--host",
          "host_local",
          "--directory",
          "/Users/me/exports",
          "--native",
          "--whole-tree",
        ],
        { threadId: "thr_root" },
      ),
    ).resolves.toMatchObject({
      exitCode: 2,
      stderr: expect.stringContaining("cannot be combined with --whole-tree"),
    });
    await expect(
      host.harness.runCli(["copy", "--node", root!.nodeId, "--native"], {
        threadId: "thr_root",
      }),
    ).resolves.toMatchObject({
      exitCode: 2,
      stderr: expect.stringContaining("copy accepts only --node"),
    });
    expect(host.harness.experimental_hostRpcCalls).toHaveLength(1);
  });

  it("deletes a Node closure and its indexes while every retained branch remains exportable", async () => {
    const nativeHostRpc = vi.fn(async () => ({
      directoryPath: "/Users/me/exports/native-delete-check",
      providerId: "codex" as const,
      sessionId: "native-delete-check",
    }));
    const { fork, get, host, timelineRows, timelineTurnSummaryDetails, turns } =
      await boot(
        {
          thr_root: [
            accepted("turn_a", 2),
            accepted("turn_b", 5),
            accepted("turn_d", 8),
          ],
        },
        undefined,
        undefined,
        nativeHostRpc,
      );
    get.mockResolvedValue({
      ...makeThreadResponse({
        id: "thr_root",
        projectId: "proj_tree",
        providerId: "codex",
        title: "Deletion export check",
      }),
      environment: { id: "env_tree", managed: false, projectId: "proj_tree" },
    });
    const initial = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const a = initial.find((node) => node.acceptedTurnId === "turn_a");
    const b = initial.find((node) => node.acceptedTurnId === "turn_b");
    const d = initial.find((node) => node.acceptedTurnId === "turn_d");
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(d).toBeDefined();

    await host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_delete_export_sibling",
      parentNodeId: a!.nodeId,
      prompt: "Keep the sibling branch.",
      sourceSeqEnd: 3,
      title: null,
    });
    turns.set("thr_child", [
      accepted("turn_c", 4, { executionThreadId: "provider_child" }),
    ]);
    const withSibling = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const c = withSibling.find((node) => node.acceptedTurnId === "turn_c");
    expect(c).toMatchObject({
      parentNodeId: a!.nodeId,
      owningThreadId: "thr_child",
    });

    const fixtures: ConversationFixture[] = [
      {
        prompt: "Prompt A",
        response: "Response A",
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_a",
      },
      {
        prompt: "Prompt B",
        response: "Response B must disappear",
        sourceSeqStart: 4,
        sourceSeqEnd: 6,
        threadId: "thr_root",
        turnId: "turn_b",
      },
      {
        prompt: "Prompt D",
        response: "Response D must disappear",
        sourceSeqStart: 7,
        sourceSeqEnd: 9,
        threadId: "thr_root",
        turnId: "turn_d",
      },
      {
        prompt: "Prompt C",
        response: "Response C survives on the sibling",
        sourceSeqStart: 3,
        sourceSeqEnd: 5,
        threadId: "thr_child",
        turnId: "turn_c",
      },
    ];
    installConversationFixtures(
      timelineRows,
      timelineTurnSummaryDetails,
      fixtures,
    );

    const db = host.bb.storage.database();
    db.prepare(
      "UPDATE tree_nodes SET label = ?, updated_at = updated_at + 1 WHERE node_id = ?",
    ).run("Keep A", a!.nodeId);
    db.prepare(
      "UPDATE tree_nodes SET label = ?, updated_at = updated_at + 1 WHERE node_id = ?",
    ).run("Delete B", b!.nodeId);
    db.prepare(
      "UPDATE tree_nodes SET label = ?, updated_at = updated_at + 1 WHERE node_id = ?",
    ).run("Delete D", d!.nodeId);
    db.prepare(
      "UPDATE tree_nodes SET label = ?, updated_at = updated_at + 1 WHERE node_id = ?",
    ).run("Keep C", c!.nodeId);
    db.prepare(
      "UPDATE tree_nodes SET terminal_status = 'completed' WHERE node_id IN (?, ?, ?, ?)",
    ).run(a!.nodeId, b!.nodeId, c!.nodeId, d!.nodeId);

    const insertDocument = db.prepare(
      `INSERT INTO tree_node_response_documents(
         node_id, source_thread_id, source_turn_id, source_completed_seq,
         content_identity, markdown, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertDocument.run(a!.nodeId, "thr_root", "turn_a", 3, "doc:a", "A", 1, 1);
    insertDocument.run(b!.nodeId, "thr_root", "turn_b", 6, "doc:b", "B", 1, 1);
    insertDocument.run(d!.nodeId, "thr_root", "turn_d", 9, "doc:d", "D", 1, 1);
    insertDocument.run(c!.nodeId, "thr_child", "turn_c", 5, "doc:c", "C", 1, 1);
    const insertBlock = db.prepare(
      `INSERT INTO tree_node_response_blocks(
         block_id, node_id, ordinal, kind, text, content_identity
       ) VALUES (?, ?, ?, 'paragraph', ?, ?)`,
    );
    insertBlock.run("block:a", a!.nodeId, 1, "A", "block:a");
    insertBlock.run("block:b", b!.nodeId, 1, "B", "block:b");
    insertBlock.run("block:d", d!.nodeId, 1, "D", "block:d");
    insertBlock.run("block:c", c!.nodeId, 1, "C", "block:c");
    db.prepare(
      `INSERT INTO tree_context_references(
         reference_id, source_node_id, consuming_node_id, consuming_thread_id,
         consuming_turn_id, origin, state, disclosure_level,
         source_content_identity, operation_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'explicit', 'supplied', 'response', ?, ?, ?, ?)`,
    ).run(
      "reference:b",
      b!.nodeId,
      c!.nodeId,
      "thr_child",
      "turn_c",
      "content:b",
      "op:reference:b",
      1,
      1,
    );
    db.prepare(
      `INSERT INTO tree_context_references(
         reference_id, source_node_id, consuming_node_id, consuming_thread_id,
         consuming_turn_id, origin, state, disclosure_level,
         source_content_identity, operation_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'automatic', 'supplied', 'detail', ?, ?, ?, ?)`,
    ).run(
      "reference:c",
      c!.nodeId,
      a!.nodeId,
      "thr_root",
      "turn_a",
      "content:c",
      "op:reference:c",
      1,
      1,
    );
    db.prepare(
      `INSERT INTO tree_pending_context_references(
         operation_id, source_node_id, target_parent_node_id, target_thread_id,
         tree_root_thread_id, source_content_identity, created_at, operation_kind
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'direct')`,
    ).run(
      "pending:b",
      b!.nodeId,
      a!.nodeId,
      "thr_root",
      "thr_root",
      "content:b",
      1,
    );
    const insertReadState = db.prepare(
      `INSERT INTO tree_node_memory_read_state(
         consuming_thread_id, consuming_turn_id, source_node_id,
         disclosure_level, content_identity, availability, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'known', ?)`,
    );
    insertReadState.run(
      "thr_child",
      "turn_c",
      b!.nodeId,
      "response",
      "read:b",
      1,
    );
    insertReadState.run("thr_root", "turn_a", c!.nodeId, "detail", "read:c", 1);
    const insertActivity = db.prepare(
      `INSERT INTO tree_node_memory_activities(
         operation_id, tree_root_thread_id, consuming_thread_id,
         consuming_turn_id, source_node_id, operation, disclosure_level,
         state, error_code, error_message, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'read', 'response', 'in-progress', NULL, NULL, ?, ?)`,
    );
    insertActivity.run(
      "activity:b",
      "thr_root",
      "thr_child",
      "turn_c",
      b!.nodeId,
      1,
      1,
    );
    insertActivity.run(
      "activity:c",
      "thr_root",
      "thr_root",
      "turn_a",
      c!.nodeId,
      1,
      1,
    );

    const deleted = objectFrom(
      await host.harness.callRpc("deleteNode", {
        activeThreadId: "thr_root",
        nodeId: b!.nodeId,
      }),
      "delete result",
    );
    expect(deleted).toMatchObject({
      deletedNodeIds: expect.arrayContaining([b!.nodeId, d!.nodeId]),
      selection: { selectedNodeId: a!.nodeId },
    });
    expect(Reflect.get(deleted, "deletedNodeIds")).not.toContain(c!.nodeId);

    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_nodes WHERE node_id IN (?, ?)",
        )
        .get(b!.nodeId, d!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_nodes WHERE node_id IN (?, ?)",
        )
        .get(a!.nodeId, c!.nodeId),
    ).toEqual({ count: 2 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_response_documents WHERE node_id IN (?, ?)",
        )
        .get(b!.nodeId, d!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_response_documents WHERE node_id IN (?, ?)",
        )
        .get(a!.nodeId, c!.nodeId),
    ).toEqual({ count: 2 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_response_blocks WHERE node_id IN (?, ?)",
        )
        .get(b!.nodeId, d!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_response_blocks WHERE node_id = ?",
        )
        .get(c!.nodeId),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_context_references WHERE source_node_id = ?",
        )
        .get(b!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_context_references WHERE source_node_id = ?",
        )
        .get(c!.nodeId),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_pending_context_references WHERE source_node_id = ?",
        )
        .get(b!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_memory_read_state WHERE source_node_id = ?",
        )
        .get(b!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_memory_read_state WHERE source_node_id = ?",
        )
        .get(c!.nodeId),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_memory_activities WHERE source_node_id = ?",
        )
        .get(b!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_memory_activities WHERE source_node_id = ?",
        )
        .get(c!.nodeId),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_memory_index_fts WHERE node_id IN (?, ?)",
        )
        .get(b!.nodeId, d!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_memory_index_fts WHERE node_id IN (?, ?)",
        )
        .get(a!.nodeId, c!.nodeId),
    ).toEqual({ count: 2 });

    const pathExport = (await host.harness.callRpc("conversationMarkdown", {
      activeThreadId: "thr_root",
      mode: "path",
      nodeId: c!.nodeId,
    })) as { files: Array<{ content: string }>; nodeCount: number };
    expect(pathExport.nodeCount).toBe(2);
    expect(pathExport.files[0]?.content).toContain("Response A");
    expect(pathExport.files[0]?.content).toContain("Response C survives");
    expect(pathExport.files[0]?.content).not.toContain("must disappear");

    const treeExport = (await host.harness.callRpc("conversationMarkdown", {
      activeThreadId: "thr_root",
      mode: "tree",
      nodeId: c!.nodeId,
    })) as { files: Array<{ content: string }>; nodeCount: number };
    expect(treeExport.nodeCount).toBe(2);
    expect(treeExport.files.map((file) => file.content).join("\n")).toContain(
      "Response C survives",
    );
    expect(
      treeExport.files.map((file) => file.content).join("\n"),
    ).not.toContain("must disappear");
    await expect(
      host.harness.callRpc("exportNativeConversation", {
        activeThreadId: "thr_root",
        directoryPath: "/Users/me/exports",
        hostId: "host_local",
        nodeId: c!.nodeId,
      }),
    ).resolves.toMatchObject({ sessionId: "native-delete-check" });
    const nativeCall = host.harness.experimental_hostRpcCalls.at(-1);
    const nativeInput = objectFrom(nativeCall?.input, "native export input");
    expect(Reflect.get(nativeInput, "turns")).toEqual([
      { prompt: "Prompt A", response: "Response A" },
      {
        prompt: "Prompt C",
        response: "Response C survives on the sibling",
      },
    ]);
  });

  it("holds the tree export lock across delayed reads and writes before deleting a Node", async () => {
    const { host, timelineRows, timelineTurnSummaryDetails, write } =
      await boot({
        thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
      });
    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const a = nodes.find((node) => node.acceptedTurnId === "turn_a");
    const b = nodes.find((node) => node.acceptedTurnId === "turn_b");
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    const fixtures: ConversationFixture[] = [
      {
        prompt: "Prompt A",
        response: "Response A",
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_a",
      },
      {
        prompt: "Prompt B",
        response: "Response B captured before delete",
        sourceSeqStart: 4,
        sourceSeqEnd: 6,
        threadId: "thr_root",
        turnId: "turn_b",
      },
    ];
    installConversationFixtures(
      timelineRows,
      timelineTurnSummaryDetails,
      fixtures,
    );
    const detailReady = deferred<{ rows: TimelineSummaryRow[] }>();
    const fixtureByTurn = new Map(
      fixtures.map((fixture) => [fixture.turnId, fixture]),
    );
    timelineTurnSummaryDetails.mockImplementation(async (input: unknown) => {
      const turnId =
        typeof input === "object" &&
        input !== null &&
        typeof Reflect.get(input, "turnId") === "string"
          ? (Reflect.get(input, "turnId") as string)
          : null;
      if (turnId === "turn_b") return detailReady.promise;
      const fixture = turnId === null ? undefined : fixtureByTurn.get(turnId);
      return fixture === undefined
        ? { rows: [] }
        : { rows: conversationRowsForFixture(fixture) };
    });
    const writeReady = deferred<{
      outcome: "written";
      sha256: string;
      sizeBytes: number;
    }>();
    write.mockImplementation(async () => writeReady.promise);

    const exportPromise = host.harness.callRpc("writeMarkdownExport", {
      activeThreadId: "thr_root",
      directoryPath: "/Users/me/exports",
      hostId: "host_local",
      mode: "tree",
      nodeId: b!.nodeId,
    });
    await vi.waitFor(() =>
      expect(
        timelineTurnSummaryDetails.mock.calls.some(
          ([input]) =>
            typeof input === "object" &&
            input !== null &&
            Reflect.get(input, "turnId") === "turn_b",
        ),
      ).toBe(true),
    );

    let deleteSettled = false;
    const deletePromise = host.harness
      .callRpc("deleteNode", {
        activeThreadId: "thr_root",
        nodeId: b!.nodeId,
      })
      .then((value) => {
        deleteSettled = true;
        return value;
      });
    await Promise.resolve();
    expect(deleteSettled).toBe(false);
    expect(write).not.toHaveBeenCalled();

    detailReady.resolve({ rows: conversationRowsForFixture(fixtures[1]!) });
    await vi.waitFor(() => expect(write).toHaveBeenCalled());
    expect(deleteSettled).toBe(false);

    writeReady.resolve({
      outcome: "written",
      sha256: "exported",
      sizeBytes: 1,
    });
    await Promise.all([exportPromise, deletePromise]);
    const writtenContents = write.mock.calls.map(([input]) =>
      typeof input === "object" && input !== null
        ? String(Reflect.get(input, "content"))
        : "",
    );
    expect(writtenContents.join("\n")).toContain(
      "Response B captured before delete",
    );

    const afterDelete = (await host.harness.callRpc("conversationMarkdown", {
      activeThreadId: "thr_root",
      mode: "tree",
      nodeId: a!.nodeId,
    })) as { files: Array<{ content: string }>; nodeCount: number };
    expect(afterDelete.nodeCount).toBe(1);
    expect(
      afterDelete.files.map((file) => file.content).join("\n"),
    ).not.toContain("Response B captured before delete");
  });

  it("serializes external root deletion behind delayed Markdown output and removes plugin records", async () => {
    const { host, timelineRows, timelineTurnSummaryDetails, write } =
      await boot({
        thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
      });
    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const b = nodes.find((node) => node.acceptedTurnId === "turn_b");
    expect(b).toBeDefined();
    installConversationFixtures(timelineRows, timelineTurnSummaryDetails, [
      {
        prompt: "Prompt A before external deletion",
        response: "Response A before external deletion",
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_a",
      },
      {
        prompt: "Prompt B captured before external deletion",
        response: "Response B captured before external deletion",
        sourceSeqStart: 4,
        sourceSeqEnd: 6,
        threadId: "thr_root",
        turnId: "turn_b",
      },
    ]);
    const writeReady = deferred<{
      outcome: "written";
      sha256: string;
      sizeBytes: number;
    }>();
    write.mockImplementation(async (_input: unknown) => writeReady.promise);

    const exportPromise = host.harness.callRpc("writeMarkdownExport", {
      activeThreadId: "thr_root",
      directoryPath: "/Users/me/exports",
      hostId: "host_local",
      mode: "tree",
      nodeId: b!.nodeId,
    });
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());

    const db = host.bb.storage.database();
    let eventSettled = false;
    const eventPromise = host.harness
      .emitThreadEvent("thread.deleted", {
        thread: makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
      })
      .then((value) => {
        eventSettled = true;
        return value;
      });
    await Promise.resolve();
    expect(eventSettled).toBe(false);
    expect(
      db.prepare("SELECT count(*) AS count FROM logical_trees").get(),
    ).toEqual({ count: 1 });
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_nodes").get(),
    ).toEqual({ count: 2 });

    writeReady.resolve({
      outcome: "written",
      sha256: "exported",
      sizeBytes: 1,
    });
    await exportPromise;
    await expect(eventPromise).resolves.toEqual({ errors: [] });
    const writtenContents = write.mock.calls.map(([input]) =>
      typeof input === "object" && input !== null
        ? String(Reflect.get(input, "content"))
        : "",
    );
    expect(writtenContents.join("\n")).toContain(
      "Response B captured before external deletion",
    );
    expect(
      db.prepare("SELECT count(*) AS count FROM logical_trees").get(),
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_nodes").get(),
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_execution_branches").get(),
    ).toEqual({ count: 0 });
  });

  it("waits for an in-flight fork before deleting its newly-created branch", async () => {
    const { deleteThread, fork, host } = await boot({
      thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
    });
    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const a = nodes.find((node) => node.acceptedTurnId === "turn_a");
    const b = nodes.find((node) => node.acceptedTurnId === "turn_b");
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    const forkReady = deferred<ReturnType<typeof makeThreadResponse>>();
    fork.mockImplementation(async () => forkReady.promise);
    const forkPromise = host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_fork_during_delete",
      parentNodeId: b!.nodeId,
      prompt: "A branch that must be cleaned up.",
      sourceSeqEnd: 6,
      title: null,
    });
    await vi.waitFor(() => expect(fork).toHaveBeenCalled());

    let deleteSettled = false;
    const deletePromise = host.harness
      .callRpc("deleteNode", {
        activeThreadId: "thr_root",
        nodeId: b!.nodeId,
      })
      .then((value) => {
        deleteSettled = true;
        return value;
      });
    await Promise.resolve();
    expect(deleteSettled).toBe(false);
    expect(deleteThread).not.toHaveBeenCalled();

    forkReady.resolve(
      makeThreadResponse({
        id: "thr_fork_during_delete",
        projectId: "proj_tree",
      }),
    );
    await expect(forkPromise).resolves.toEqual({
      parentNodeId: b!.nodeId,
      threadId: "thr_fork_during_delete",
    });
    const deleted = objectFrom(await deletePromise, "delete result");
    expect(deleted).toMatchObject({
      deletedNodeIds: expect.arrayContaining([b!.nodeId]),
    });
    expect(deleteThread).toHaveBeenCalledWith({
      childThreadsConfirmed: true,
      threadId: "thr_fork_during_delete",
    });

    await host.harness.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_fork_during_delete" }),
    });
    const db = host.bb.storage.database();
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_fork_operations").get(),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_execution_branches WHERE thread_id = ?",
        )
        .get("thr_fork_during_delete"),
    ).toEqual({ count: 0 });
    expect(
      nodesFrom(
        await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
      ).map((node) => node.acceptedTurnId),
    ).toEqual(["turn_a"]);
    expect(a!.acceptedTurnId).toBe("turn_a");
  });

  it("serializes external root deletion behind a delayed fork and deletes the hidden child", async () => {
    const { deleteThread, fork, host } = await boot({
      thr_root: [accepted("turn_a", 2)],
    });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(root).toBeDefined();
    const forkReady = deferred<ReturnType<typeof makeThreadResponse>>();
    fork.mockImplementation(async (_input: unknown) => forkReady.promise);
    const forkPromise = host.harness.callRpc("forkNode", {
      activeThreadId: "thr_root",
      operationId: "op_external_delete_delayed_fork",
      parentNodeId: root!.nodeId,
      prompt: "A hidden branch that must be removed with its deleted root.",
      sourceSeqEnd: 3,
      title: null,
    });
    await vi.waitFor(() => expect(fork).toHaveBeenCalledOnce());

    let eventSettled = false;
    const eventPromise = host.harness
      .emitThreadEvent("thread.deleted", {
        thread: makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
      })
      .then((value) => {
        eventSettled = true;
        return value;
      });
    await Promise.resolve();
    expect(eventSettled).toBe(false);
    const db = host.bb.storage.database();
    expect(
      db
        .prepare(
          `SELECT state, child_thread_id
           FROM tree_fork_operations
           WHERE operation_id = ?`,
        )
        .get("op_external_delete_delayed_fork"),
    ).toEqual({ state: "pending", child_thread_id: null });
    expect(deleteThread).not.toHaveBeenCalled();

    forkReady.resolve(
      makeThreadResponse({
        id: "thr_external_hidden_child",
        projectId: "proj_tree",
        visibility: "hidden",
      }),
    );
    await expect(forkPromise).resolves.toEqual({
      parentNodeId: root!.nodeId,
      threadId: "thr_external_hidden_child",
    });
    await expect(eventPromise).resolves.toEqual({ errors: [] });
    expect(deleteThread).toHaveBeenCalledWith({
      childThreadsConfirmed: true,
      threadId: "thr_external_hidden_child",
    });
    expect(
      db.prepare("SELECT count(*) AS count FROM logical_trees").get(),
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_nodes").get(),
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_execution_branches").get(),
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_fork_operations").get(),
    ).toEqual({ count: 0 });
  });

  it("keeps prepareRewind read-only and reuses the deletion closure for a non-root Rewind", async () => {
    const {
      clearContext,
      host,
      stop,
      timelineRows,
      timelineTurnSummaryDetails,
    } = await boot({
      thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
    });
    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const a = nodes.find((node) => node.acceptedTurnId === "turn_a");
    const b = nodes.find((node) => node.acceptedTurnId === "turn_b");
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    installConversationFixtures(timelineRows, timelineTurnSummaryDetails, [
      {
        prompt: "  rewind prompt  ",
        response: "Response B",
        sourceSeqStart: 4,
        sourceSeqEnd: 6,
        threadId: "thr_root",
        turnId: "turn_b",
      },
      {
        prompt: "Prompt A",
        response: "Response A",
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_a",
      },
    ]);
    const db = host.bb.storage.database();
    db.prepare("UPDATE tree_nodes SET label = ? WHERE node_id = ?").run(
      "Historical B",
      b!.nodeId,
    );

    const prepared = await host.harness.callRpc("prepareRewind", {
      rootThreadId: "thr_root",
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_b",
      sourceSeqEnd: 6,
    });
    expect(prepared).toEqual({
      nodeId: b!.nodeId,
      prompt: "  rewind prompt  ",
      deletedNodeCount: 1,
      targetLabel: "Historical B",
    });
    expect(clearContext).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_node_delete_operations")
        .get(),
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_rewind_operations").get(),
    ).toEqual({ count: 0 });

    const rewound = await host.harness.callRpc("rewindNode", {
      rootThreadId: "thr_root",
      nodeId: b!.nodeId,
      operationId: "rewind_nonroot",
    });
    expect(rewound).toMatchObject({
      prompt: "  rewind prompt  ",
      operationId: "rewind_nonroot",
      deletedNodeIds: [b!.nodeId],
      selection: {
        rootThreadId: "thr_root",
        activeThreadId: "thr_root",
        selectedNodeId: a!.nodeId,
        segments: [{ threadId: "thr_root", throughSequence: 3 }],
      },
    });
    expect(clearContext).not.toHaveBeenCalled();
    const retry = await host.harness.callRpc("rewindNode", {
      rootThreadId: "thr_root",
      nodeId: b!.nodeId,
      operationId: "rewind_nonroot",
    });
    expect(retry).toEqual(rewound);
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_nodes WHERE node_id = ?")
        .get(b!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_node_delete_operations")
        .get(),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare(
          "SELECT result_json IS NOT NULL AS completed FROM tree_rewind_operations WHERE operation_id = ?",
        )
        .get("rewind_nonroot"),
    ).toEqual({ completed: 1 });
  });

  it("resets a root context once, keeps the Logical Tree, and ignores pre-reset accepted Turns", async () => {
    const {
      clearContext,
      contextBoundaryByThread,
      host,
      turns,
      timelineRows,
      timelineTurnSummaryDetails,
    } = await boot({ thr_root: [accepted("turn_old", 2)] });
    const [oldNode] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(oldNode).toBeDefined();
    installConversationFixtures(timelineRows, timelineTurnSummaryDetails, [
      {
        prompt: "Root prompt before reset",
        response: "Old response",
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_old",
      },
    ]);
    const before = objectFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
      "tree before root rewind",
    );
    const logicalTreeId = Reflect.get(before, "logicalTreeId");

    const rewound = objectFrom(
      await host.harness.callRpc("rewindNode", {
        rootThreadId: "thr_root",
        nodeId: oldNode!.nodeId,
        operationId: "rewind_root_context",
      }),
      "root rewind result",
    );
    expect(clearContext).toHaveBeenCalledTimes(1);
    expect(rewound).toMatchObject({
      operationId: "rewind_root_context",
      prompt: "Root prompt before reset",
      selection: {
        rootThreadId: "thr_root",
        activeThreadId: "thr_root",
        selectedNodeId: null,
        segments: [{ threadId: "thr_root", throughSequence: null }],
      },
    });
    expect(contextBoundaryByThread.get("thr_root")).toBe(3);
    expect(
      host.bb.storage
        .database()
        .prepare(
          "SELECT minimum_accepted_seq FROM tree_execution_branches WHERE thread_id = ?",
        )
        .get("thr_root"),
    ).toEqual({ minimum_accepted_seq: 3 });
    expect(
      nodesFrom(
        await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
      ),
    ).toEqual([]);

    turns.set("thr_root", [
      accepted("turn_old", 2),
      accepted("turn_after_reset", 5, {
        completedSequence: 6,
        responseSourceSeqEnd: 6,
      }),
    ]);
    const after = objectFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
      "tree after root rewind",
    );
    expect(Reflect.get(after, "logicalTreeId")).toBe(logicalTreeId);
    const newNodes = nodesFrom(after);
    expect(newNodes).toHaveLength(1);
    expect(newNodes[0]).toMatchObject({
      acceptedTurnId: "turn_after_reset",
      parentNodeId: null,
    });
    expect(newNodes.map((node) => node.acceptedTurnId)).not.toContain(
      "turn_old",
    );
  });

  it("rejects deletion and Rewind with queued messages before any database mutation", async () => {
    const { clearContext, deleteThread, fork, get, host, stop } = await boot({
      thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
    });
    const before = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const b = before.find((node) => node.acceptedTurnId === "turn_b");
    expect(b).toBeDefined();
    get.mockResolvedValue({
      ...makeThreadResponse({ id: "thr_root", projectId: "proj_tree" }),
      queuedMessageCount: 1,
      environment: { id: "env_tree", managed: false, projectId: "proj_tree" },
    });
    const db = host.bb.storage.database();
    const insertForkOperation = db.prepare(
      `INSERT INTO tree_fork_operations(
         operation_id, parent_thread_id, child_thread_id, source_seq_end,
         prompt, title, mentions_json, state, created_at, updated_at,
         parent_node_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertForkOperation.run(
      "queued_pending_fork",
      "thr_root",
      null,
      6,
      "Pending fork must remain untouched.",
      null,
      null,
      "pending",
      1,
      1,
      b!.nodeId,
    );
    insertForkOperation.run(
      "queued_uncertain_fork",
      "thr_root",
      "thr_uncertain_child",
      6,
      "Uncertain fork must remain untouched.",
      null,
      null,
      "uncertain",
      2,
      2,
      b!.nodeId,
    );
    const forkOperationsBefore = db
      .prepare(
        `SELECT operation_id, parent_thread_id, parent_node_id,
                child_thread_id, source_seq_end, prompt, title,
                mentions_json, state, created_at, updated_at
         FROM tree_fork_operations
         WHERE parent_node_id = ? ORDER BY operation_id`,
      )
      .all(b!.nodeId);
    await expect(
      host.harness.callRpc("deleteNode", {
        activeThreadId: "thr_root",
        nodeId: b!.nodeId,
      }),
    ).rejects.toThrow("Remove queued messages before deleting or rewinding");
    await expect(
      host.harness.callRpc("rewindNode", {
        rootThreadId: "thr_root",
        nodeId: b!.nodeId,
        operationId: "rewind_queued_rejected",
      }),
    ).rejects.toThrow("Remove queued messages before deleting or rewinding");
    expect(
      db
        .prepare(
          `SELECT operation_id, parent_thread_id, parent_node_id,
                  child_thread_id, source_seq_end, prompt, title,
                  mentions_json, state, created_at, updated_at
           FROM tree_fork_operations
           WHERE parent_node_id = ? ORDER BY operation_id`,
        )
        .all(b!.nodeId),
    ).toEqual(forkOperationsBefore);
    expect(fork).not.toHaveBeenCalled();
    expect(deleteThread).not.toHaveBeenCalled();
    expect(
      nodesFrom(
        await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
      ).map((node) => node.nodeId),
    ).toEqual(before.map((node) => node.nodeId));
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_node_delete_operations")
        .get(),
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT count(*) AS count FROM tree_rewind_operations").get(),
    ).toEqual({ count: 0 });
    expect(clearContext).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(
      db
        .prepare(
          `SELECT operation_id, parent_thread_id, parent_node_id,
                  child_thread_id, source_seq_end, prompt, title,
                  mentions_json, state, created_at, updated_at
           FROM tree_fork_operations
           WHERE parent_node_id = ? ORDER BY operation_id`,
        )
        .all(b!.nodeId),
    ).toEqual(forkOperationsBefore);
  });

  it("keeps a durable root Rewind pending after clearContext failure and retries it safely", async () => {
    const { clearContext, host, timelineRows, timelineTurnSummaryDetails } =
      await boot({
        thr_root: [accepted("turn_root", 2)],
      });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(root).toBeDefined();
    installConversationFixtures(timelineRows, timelineTurnSummaryDetails, [
      {
        prompt: "Retry this root Rewind",
        response: "The old response",
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_root",
      },
    ]);
    const db = host.bb.storage.database();
    clearContext.mockRejectedValueOnce(new Error("context clear failed"));
    await expect(
      host.harness.callRpc("rewindNode", {
        rootThreadId: "thr_root",
        nodeId: root!.nodeId,
        operationId: "rewind_root_retry",
      }),
    ).rejects.toThrow("context clear failed");
    expect(clearContext).toHaveBeenCalledTimes(1);
    expect(
      db
        .prepare(
          "SELECT result_json FROM tree_rewind_operations WHERE operation_id = ?",
        )
        .get("rewind_root_retry"),
    ).toEqual({ result_json: null });
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_node_delete_operations")
        .get(),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_nodes WHERE node_id = ?")
        .get(root!.nodeId),
    ).toEqual({ count: 1 });

    const retry = objectFrom(
      await host.harness.callRpc("rewindNode", {
        rootThreadId: "thr_root",
        nodeId: root!.nodeId,
        operationId: "rewind_root_retry",
      }),
      "retried root rewind",
    );
    expect(clearContext).toHaveBeenCalledTimes(2);
    expect(retry).toMatchObject({
      operationId: "rewind_root_retry",
      selection: { selectedNodeId: null },
    });
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_nodes WHERE node_id = ?")
        .get(root!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT result_json IS NOT NULL AS completed FROM tree_rewind_operations WHERE operation_id = ?",
        )
        .get("rewind_root_retry"),
    ).toEqual({ completed: 1 });
  });

  it("deletes copied Nodes in their target tree while retaining the source tree and backing history", async () => {
    const { fork, host, timelineRows, timelineTurnSummaryDetails } = await boot(
      {
        thr_root: [accepted("turn_a", 2), accepted("turn_b", 5)],
      },
    );
    const sourceNodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const sourceA = sourceNodes.find(
      (node) => node.acceptedTurnId === "turn_a",
    );
    const sourceB = sourceNodes.find(
      (node) => node.acceptedTurnId === "turn_b",
    );
    expect(sourceA).toBeDefined();
    expect(sourceB).toBeDefined();
    installConversationFixtures(timelineRows, timelineTurnSummaryDetails, [
      {
        prompt: "Source A prompt",
        response: "Source A response",
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_a",
      },
      {
        prompt: "Source B prompt",
        response: "Source B response remains in source history",
        sourceSeqStart: 4,
        sourceSeqEnd: 6,
        threadId: "thr_root",
        turnId: "turn_b",
      },
    ]);
    await host.harness.callRpc("forkResponse", {
      operationId: "op_copy_for_target_delete",
      rootThreadId: "thr_root",
      sourceSeqEnd: 6,
      sourceThreadId: "thr_root",
      sourceTurnId: "turn_b",
    });
    const copiedNodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_child" }),
    );
    const copiedA = copiedNodes.find(
      (node) => node.copiedFromNodeId === sourceA!.nodeId,
    );
    const copiedB = copiedNodes.find(
      (node) => node.copiedFromNodeId === sourceB!.nodeId,
    );
    expect(copiedA).toMatchObject({
      nodeKind: "copied",
      timelineThreadId: "thr_root",
    });
    expect(copiedB).toMatchObject({
      nodeKind: "copied",
      timelineThreadId: "thr_root",
    });

    const db = host.bb.storage.database();
    const insertDocument = db.prepare(
      `INSERT INTO tree_node_response_documents(
         node_id, source_thread_id, source_turn_id, source_completed_seq,
         content_identity, markdown, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertDocument.run(
      sourceA!.nodeId,
      "thr_root",
      "turn_a",
      3,
      "doc:source-a",
      "A",
      1,
      1,
    );
    insertDocument.run(
      sourceB!.nodeId,
      "thr_root",
      "turn_b",
      6,
      "doc:source-b",
      "B",
      1,
      1,
    );
    insertDocument.run(
      copiedB!.nodeId,
      "thr_root",
      "turn_b",
      6,
      "doc:copied-b",
      "B copy",
      1,
      1,
    );

    const copiedExport = (await host.harness.callRpc("conversationMarkdown", {
      activeThreadId: "thr_child",
      mode: "path",
      nodeId: copiedB!.nodeId,
    })) as { files: Array<{ content: string }>; nodeCount: number };
    expect(copiedExport.nodeCount).toBe(2);
    expect(copiedExport.files[0]?.content).toContain(
      "Source B response remains in source history",
    );

    const deleted = objectFrom(
      await host.harness.callRpc("deleteNode", {
        activeThreadId: "thr_child",
        nodeId: copiedB!.nodeId,
      }),
      "copied delete result",
    );
    expect(deleted).toMatchObject({
      deletedNodeIds: [copiedB!.nodeId],
      selection: { selectedNodeId: copiedA!.nodeId },
    });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_nodes WHERE node_id IN (?, ?)",
        )
        .get(sourceA!.nodeId, sourceB!.nodeId),
    ).toEqual({ count: 2 });
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_nodes WHERE node_id = ?")
        .get(copiedA!.nodeId),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare("SELECT count(*) AS count FROM tree_nodes WHERE node_id = ?")
        .get(copiedB!.nodeId),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_response_documents WHERE node_id = ?",
        )
        .get(sourceB!.nodeId),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_node_response_documents WHERE node_id = ?",
        )
        .get(copiedB!.nodeId),
    ).toEqual({ count: 0 });

    await host.harness.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_child" }),
    });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_nodes WHERE tree_root_thread_id = ?",
        )
        .get("thr_root"),
    ).toEqual({ count: 2 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM tree_nodes WHERE tree_root_thread_id = ?",
        )
        .get("thr_child"),
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM logical_trees WHERE root_thread_id = ?",
        )
        .get("thr_root"),
    ).toEqual({ count: 1 });
    expect(
      db
        .prepare(
          "SELECT count(*) AS count FROM logical_trees WHERE root_thread_id = ?",
        )
        .get("thr_child"),
    ).toEqual({ count: 0 });
  });
});

describe("unpublished chat-tree playback", () => {
  const previousPlayback = process.env.BB_CHAT_TREE_PLAYBACK;
  const previousPort = process.env.BB_DEV_APP_PORT;

  afterEach(() => {
    if (previousPlayback === undefined) {
      delete process.env.BB_CHAT_TREE_PLAYBACK;
    } else {
      process.env.BB_CHAT_TREE_PLAYBACK = previousPlayback;
    }
    if (previousPort === undefined) {
      delete process.env.BB_DEV_APP_PORT;
    } else {
      process.env.BB_DEV_APP_PORT = previousPort;
    }
  });

  it("keeps playback off without a dev override", async () => {
    process.env.BB_CHAT_TREE_PLAYBACK = "0";
    const { host } = await boot({ thr_root: [accepted("turn_root", 2)] });
    await expect(
      host.harness.callRpc("playbackAvailability", {
        activeThreadId: "thr_root",
      }),
    ).resolves.toEqual({ available: false });
    await expect(
      host.harness.runCli(["playback", "--elapsed", "0"], {
        threadId: "thr_root",
      }),
    ).resolves.toMatchObject({
      exitCode: 2,
      stderr: expect.not.stringMatching(/playback/),
    });
  });

  it("replays retained Unicode text, cache, and CLI speed without sending", async () => {
    process.env.BB_CHAT_TREE_PLAYBACK = "1";
    const { host, timelineRows, timelineTurnSummaryDetails, turnProjections } =
      await boot({
        thr_root: [
          accepted("turn_root", 2, {
            acceptedAt: 1_000,
            completedAt: 1_400,
          }),
          accepted("turn_child", 5, {
            acceptedAt: 2_000,
            completedAt: 2_400,
          }),
        ],
      });
    const nodes = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    const root = nodes.find((node) => node.acceptedTurnId === "turn_root");
    const child = nodes.find((node) => node.acceptedTurnId === "turn_child");
    expect(root).toBeDefined();
    expect(child).toBeDefined();

    timelineRows.set("thr_root", [
      turnSummaryRow({
        sourceSeqStart: 1,
        sourceSeqEnd: 3,
        threadId: "thr_root",
        turnId: "turn_root",
      }),
      turnSummaryRow({
        sourceSeqStart: 4,
        sourceSeqEnd: 6,
        threadId: "thr_root",
        turnId: "turn_child",
      }),
    ]);
    timelineTurnSummaryDetails.mockImplementation(async (input: unknown) => {
      const turnId =
        typeof input === "object" &&
        input !== null &&
        typeof Reflect.get(input, "turnId") === "string"
          ? (Reflect.get(input, "turnId") as string)
          : "";
      if (turnId === "turn_root") {
        return {
          rows: [
            conversationRow({
              role: "user",
              sourceSeqStart: 1,
              sourceSeqEnd: 1,
              text: "问根",
              threadId: "thr_root",
              turnId,
            }),
            conversationRow({
              role: "assistant",
              sourceSeqStart: 2,
              sourceSeqEnd: 3,
              text: "你好ab",
              threadId: "thr_root",
              turnId,
            }),
          ],
        };
      }
      return {
        rows: [
          conversationRow({
            role: "user",
            sourceSeqStart: 4,
            sourceSeqEnd: 4,
            text: "问分支",
            threadId: "thr_root",
            turnId,
          }),
          conversationRow({
            role: "assistant",
            sourceSeqStart: 5,
            sourceSeqEnd: 6,
            text: "LEFT",
            threadId: "thr_root",
            turnId,
          }),
        ],
      };
    });
    turnProjections.mockResolvedValue([
      {
        threadId: "thr_root",
        turnId: "turn_root",
        tokenUsage: {
          state: "measured",
          cachedInputTokens: 99,
          uncachedInputTokens: 3,
          inputTokens: 102,
          outputTokens: 4,
          totalTokens: 106,
          latestCompletedTurnId: "turn_root",
          model: "gpt-6-astra",
        },
      },
      {
        threadId: "thr_root",
        turnId: "turn_child",
        tokenUsage: {
          state: "measured",
          cachedInputTokens: 12,
          uncachedInputTokens: 4,
          inputTokens: 16,
          outputTokens: 2,
          totalTokens: 18,
          latestCompletedTurnId: "turn_child",
          model: "gpt-6-astra",
        },
      },
    ]);

    await expect(
      host.harness.callRpc("playbackAvailability", {
        activeThreadId: "thr_root",
      }),
    ).resolves.toEqual({ available: true });

    const tape = objectFrom(
      await host.harness.callRpc("playbackTape", {
        activeThreadId: "thr_root",
      }),
      "playbackTape",
    );
    expect(tape.available).toBe(true);
    expect(tape.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: root!.nodeId,
          assistantText: "你好ab",
          userPrompt: "问根",
          cachedInputTokens: 99,
          uncachedInputTokens: 3,
        }),
        expect.objectContaining({ nodeId: child!.nodeId }),
      ]),
    );

    const early = objectFrom(
      await host.harness.callRpc("playbackSnapshot", {
        activeThreadId: "thr_root",
        elapsedMs: 0,
      }),
      "early snapshot",
    );
    expect(early.visibleNodeIds).toEqual([]);
    expect(early.phase).toBe("idle");
    expect(early.composerText).toBe("");

    const sent = objectFrom(
      await host.harness.callRpc("playbackSnapshot", {
        activeThreadId: "thr_root",
        elapsedMs: 3_400,
      }),
      "sent snapshot",
    );
    expect(sent.visibleNodeIds).toEqual([root!.nodeId]);
    expect(sent.generatingNodeId).toBe(root!.nodeId);
    expect(sent.composerText).toBe("");

    const later = objectFrom(
      await host.harness.callRpc("playbackSnapshot", {
        activeThreadId: "thr_root",
        elapsedMs: Number(early.durationMs),
      }),
      "later snapshot",
    );
    expect(later.visibleNodeIds).toEqual([root!.nodeId, child!.nodeId]);
    expect(
      objectFrom(later.streamedTextByNodeId, "later streamed text")[
        root!.nodeId
      ],
    ).toBe("你好ab");

    const cliTape = await host.harness.runCli(["playback", "--tape"], {
      threadId: "thr_root",
    });
    expect(cliTape.exitCode).toBe(0);
    expect(JSON.parse(cliTape.stdout).nodes).toHaveLength(2);

    const cliSpeed = await host.harness.runCli(
      ["playback", "--elapsed", "850", "--speed", "4"],
      { threadId: "thr_root" },
    );
    expect(cliSpeed.exitCode).toBe(0);
    expect(JSON.parse(cliSpeed.stdout).elapsedMs).toBe(3_400);
    expect(JSON.parse(cliSpeed.stdout).visibleNodeIds).toEqual([root!.nodeId]);
  });

  it("merges timeline and turn-detail conversation rows in source order without duplicates", async () => {
    process.env.BB_CHAT_TREE_PLAYBACK = "1";
    const { host, timelineRows, timelineTurnSummaryDetails } = await boot({
      thr_root: [
        accepted("turn_root", 2, {
          completedSequence: 4,
          responseSourceSeqEnd: 4,
        }),
      ],
    });
    const [root] = nodesFrom(
      await host.harness.callRpc("listNodes", { activeThreadId: "thr_root" }),
    );
    expect(root).toBeDefined();
    timelineRows.set("thr_root", [
      turnSummaryRow({
        sourceSeqStart: 1,
        sourceSeqEnd: 4,
        threadId: "thr_root",
        turnId: "turn_root",
      }),
      conversationRow({
        role: "assistant",
        sourceSeqStart: 4,
        sourceSeqEnd: 4,
        text: "第二段回答",
        threadId: "thr_root",
        turnId: "turn_root",
      }),
    ]);
    timelineTurnSummaryDetails.mockResolvedValue({
      rows: [
        conversationRow({
          role: "user",
          sourceSeqStart: 1,
          sourceSeqEnd: 1,
          text: "完整问题",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
        conversationRow({
          role: "assistant",
          sourceSeqStart: 2,
          sourceSeqEnd: 3,
          text: "第一段回答",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
        conversationRow({
          role: "assistant",
          sourceSeqStart: 4,
          sourceSeqEnd: 4,
          text: "第二段回答",
          threadId: "thr_root",
          turnId: "turn_root",
        }),
      ],
    });

    const tape = objectFrom(
      await host.harness.callRpc("playbackTape", {
        activeThreadId: "thr_root",
      }),
      "playbackTape",
    );
    if (!Array.isArray(tape.nodes)) throw new Error("Expected replay nodes");
    const replayNode = tape.nodes.find(
      (item: unknown) =>
        objectFrom(item, "replay node").nodeId === root!.nodeId,
    );
    expect(replayNode).toMatchObject({
      userPrompt: "完整问题",
      assistantText: "第一段回答\n\n第二段回答",
    });
  });
});
