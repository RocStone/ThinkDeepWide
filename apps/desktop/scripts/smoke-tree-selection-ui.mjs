import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { freemem, loadavg, totalmem } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { observeSelection } from "./tree-selection-observer.mjs";

const SELECTION_BUDGET_MS = 160;
const REQUEST_IDS = ["creq_2222222222", "creq_2222222223", "creq_2222222224"];

function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

function tableColumns(db, table) {
  return new Set(
    db
      .prepare(`PRAGMA table_info(${quoteIdentifier(table)})`)
      .all()
      .map((row) => row.name),
  );
}

function insertRow(db, table, values) {
  const columns = tableColumns(db, table);
  assert(columns.size > 0, `Expected migrated table ${table}`);
  const entries = Object.entries(values).filter(
    ([column, value]) => columns.has(column) && value !== undefined,
  );
  assert(entries.length > 0, `No migrated columns available for ${table}`);
  const names = entries.map(([column]) => quoteIdentifier(column));
  const placeholders = entries.map(() => "?");
  db.prepare(
    `INSERT INTO ${quoteIdentifier(table)} (${names.join(", ")}) VALUES (${placeholders.join(", ")})`,
  ).run(...entries.map(([, value]) => value));
}

function hasTable(db, table) {
  return tableColumns(db, table).size > 0;
}

function resourceSnapshot() {
  return {
    at: Date.now(),
    loadavg: loadavg(),
    freeMem: freemem(),
    totalMem: totalmem(),
  };
}

function responseText(marker, branch) {
  return [
    marker,
    `This is the completed ${branch} response in the formal tree fixture.`,
    ...Array.from(
      { length: 36 },
      (_, index) =>
        `### ${branch} reading section ${index + 1}\n\nThe recorded answer is intentionally long enough to make the conversation timeline scroll. This paragraph exists only to verify selection, reading position, and retained layout.`,
    ),
  ].join("\n\n");
}

function requestData({ requestId, prompt, method }) {
  return {
    direction: "outbound",
    source: method === "thread/start" ? "spawn" : "tell",
    initiator: "user",
    senderThreadId: null,
    requestId,
    input: [{ type: "text", text: prompt, mentions: [] }],
    target:
      method === "thread/start"
        ? { kind: "thread-start" }
        : { kind: "new-turn" },
    request: { method, params: {} },
    execution: {
      model: "gpt-5",
      serviceTier: "default",
      reasoningLevel: "medium",
      permissionMode: "full",
      source: "client/turn/requested",
    },
  };
}

function seedThread(
  mainDb,
  { environmentId, threadId, turnId, requestId, prompt, response, branch },
) {
  const providerThreadId = `qa-tree-provider-${threadId}`;
  const base = Date.now() - 10_000;
  const eventRows = [
    {
      sequence: 1,
      type: "thread/identity",
      scopeKind: "thread",
      turnId: null,
      providerThreadId,
      itemId: null,
      itemKind: null,
      parentToolCallId: null,
      data: {},
    },
    {
      sequence: 2,
      type: "client/turn/requested",
      scopeKind: "thread",
      turnId: null,
      providerThreadId: null,
      itemId: null,
      itemKind: null,
      parentToolCallId: null,
      data: requestData({
        requestId,
        prompt,
        method: branch === "root" ? "thread/start" : "turn/start",
      }),
    },
    {
      sequence: 3,
      type: "turn/started",
      scopeKind: "turn",
      turnId,
      providerThreadId,
      itemId: null,
      itemKind: null,
      parentToolCallId: null,
      data: {},
    },
    {
      sequence: 4,
      type: "turn/input/accepted",
      scopeKind: "turn",
      turnId,
      providerThreadId,
      itemId: null,
      itemKind: null,
      parentToolCallId: null,
      data: { clientRequestId: requestId },
    },
    {
      sequence: 5,
      type: "item/completed",
      scopeKind: "turn",
      turnId,
      providerThreadId,
      itemId: `assistant-${threadId}`,
      itemKind: "agentMessage",
      parentToolCallId: null,
      data: {
        item: {
          type: "agentMessage",
          id: `assistant-${threadId}`,
          text: response,
        },
      },
    },
    {
      sequence: 6,
      type: "turn/completed",
      scopeKind: "turn",
      turnId,
      providerThreadId,
      itemId: null,
      itemKind: null,
      parentToolCallId: null,
      data: {
        status: "completed",
        providerThreadId,
        providerCheckpointId: `qa-tree-checkpoint-${threadId}`,
      },
    },
  ];
  for (const row of eventRows) {
    insertRow(mainDb, "events", {
      id: randomUUID(),
      thread_id: threadId,
      environment_id: environmentId,
      scope_kind: row.scopeKind,
      turn_id: row.turnId,
      provider_thread_id: row.providerThreadId,
      sequence: row.sequence,
      type: row.type,
      item_id: row.itemId,
      item_kind: row.itemKind,
      parent_tool_call_id: row.parentToolCallId,
      data: JSON.stringify(row.data),
      created_at: base + row.sequence * 100,
    });
  }
  return {
    acceptedAt: base + 400,
    completedAt: base + 600,
    completedEventSeq: 6,
    providerThreadId,
  };
}

function seedTree(
  mainDb,
  pluginDb,
  { projectId, environmentId, rootThreadId, nodes, treeSessionId },
) {
  const now = Date.now();
  insertRow(pluginDb, "logical_trees", {
    root_thread_id: rootThreadId,
    tree_session_id: treeSessionId,
    project_id: projectId,
    environment_id: environmentId,
    created_at: now,
    updated_at: now,
  });
  for (const node of nodes) {
    insertRow(pluginDb, "tree_execution_branches", {
      thread_id: node.threadId,
      tree_root_thread_id: rootThreadId,
      branch_parent_node_id: node.parentNodeId,
      source_thread_id: node.sourceThreadId,
      source_seq_end: node.sourceSeqEnd,
      sealed_through_node_id: null,
      sealed_source_seq_end: null,
      sealed_at: null,
      last_backfilled_at: now,
      minimum_accepted_seq: 0,
      created_at: now,
      updated_at: now,
    });
  }
  for (const node of nodes) {
    const summary = `${node.branch} completed summary`;
    insertRow(pluginDb, "tree_nodes", {
      node_id: node.nodeId,
      node_kind: "accepted",
      node_order: node.order,
      tree_root_thread_id: rootThreadId,
      parent_node_id: node.parentNodeId,
      owning_thread_id: node.threadId,
      timeline_thread_id: node.threadId,
      copied_from_node_id: null,
      accepted_turn_id: node.turnId,
      accepted_event_seq: 4,
      completed_event_seq: 6,
      accepted_request_id: node.requestId,
      accepted_request_seq: 2,
      execution_thread_id: node.threadId,
      source_thread_id: node.sourceThreadId,
      source_seq_end: node.sourceSeqEnd,
      label: `${node.branch} branch`,
      conclusion: `${node.branch} conclusion`,
      quick_summary: summary,
      summary_override: null,
      summary_fallback: summary,
      quick_summary_state: "succeeded",
      quick_summary_model: "gpt-5",
      quick_summary_usage_json: JSON.stringify({
        inputTokens: 12,
        cachedInputTokens: 8,
        outputTokens: 4,
        totalTokens: 16,
      }),
      final_summary: summary,
      final_detail: `${summary}. This field is seeded so the formal card has complete metadata.`,
      suggested_labels_json: "[]",
      final_enrichment_state: "succeeded",
      final_enrichment_model: "gpt-5",
      final_enrichment_usage_json: JSON.stringify({
        inputTokens: 8,
        cachedInputTokens: 4,
        outputTokens: 3,
        totalTokens: 11,
      }),
      human_labels_json: "[]",
      terminal_status: "completed",
      read_at: now,
      accepted_at: node.acceptedAt,
      completed_at: node.completedAt,
      created_at: node.acceptedAt,
      updated_at: now,
    });
    insertRow(pluginDb, "tree_node_response_documents", {
      node_id: node.nodeId,
      source_thread_id: node.threadId,
      source_turn_id: node.turnId,
      source_completed_seq: 6,
      content_identity: `${node.threadId}:${node.turnId}:6`,
      markdown: node.response,
      created_at: node.acceptedAt,
      updated_at: now,
    });
    insertRow(pluginDb, "tree_node_response_blocks", {
      block_id: randomUUID(),
      node_id: node.nodeId,
      ordinal: 0,
      kind: "paragraph",
      text: node.response,
      content_identity: `${node.threadId}:${node.turnId}:6:block:0`,
    });
  }
  insertRow(pluginDb, "tree_first_accepted", {
    root_thread_id: rootThreadId,
    eligible: 0,
    first_turn_id: null,
    handled_at: null,
  });
  insertRow(pluginDb, "tree_context_references", {
    reference_id: randomUUID(),
    source_node_id: nodes[1].nodeId,
    consuming_node_id: nodes[2].nodeId,
    consuming_thread_id: nodes[2].threadId,
    consuming_turn_id: nodes[2].turnId,
    origin: "explicit",
    state: "supplied",
    disclosure_level: "response",
    source_content_identity: `${nodes[1].threadId}:${nodes[1].turnId}:6`,
    operation_id: `qa-tree-reference-${randomUUID()}`,
    created_at: now,
    updated_at: now,
  });
}

function deleteWhere(db, table, column, values) {
  if (!hasTable(db, table) || values.length === 0) return;
  const placeholders = values.map(() => "?").join(", ");
  db.prepare(
    `DELETE FROM ${quoteIdentifier(table)} WHERE ${quoteIdentifier(column)} IN (${placeholders})`,
  ).run(...values);
}

function cleanupFixtureDatabases({ mainPath, pluginPath, fixture }) {
  const cleanupErrors = [];
  try {
    const pluginDb = new DatabaseSync(pluginPath);
    pluginDb.exec("PRAGMA busy_timeout = 5000");
    try {
      const nodeIds = fixture.nodes.map((node) => node.nodeId);
      const threadIds = fixture.nodes.map((node) => node.threadId);
      for (const [table, column] of [
        ["tree_context_references", "source_node_id"],
        ["tree_context_references", "consuming_node_id"],
        ["tree_node_response_blocks", "node_id"],
        ["tree_node_response_documents", "node_id"],
        ["tree_node_memory_read_state", "source_node_id"],
        ["tree_node_memory_activities", "consuming_thread_id"],
        ["tree_pending_context_references", "source_node_id"],
        ["tree_pending_context_references", "target_thread_id"],
        ["tree_node_delete_operations", "tree_root_thread_id"],
        ["tree_rewind_operations", "tree_root_thread_id"],
        ["tree_fork_operations", "parent_thread_id"],
        ["tree_response_fork_operations", "source_thread_id"],
      ]) {
        deleteWhere(
          pluginDb,
          table,
          column,
          column.includes("node")
            ? nodeIds
            : column.includes("thread")
              ? threadIds
              : [fixture.rootThreadId],
        );
      }
      deleteWhere(pluginDb, "tree_nodes", "node_id", nodeIds);
      deleteWhere(pluginDb, "tree_execution_branches", "thread_id", threadIds);
      deleteWhere(pluginDb, "tree_viewports", "tree_root_thread_id", [
        fixture.rootThreadId,
      ]);
      deleteWhere(pluginDb, "tree_first_accepted", "root_thread_id", [
        fixture.rootThreadId,
      ]);
      deleteWhere(pluginDb, "logical_trees", "root_thread_id", [
        fixture.rootThreadId,
      ]);
    } finally {
      pluginDb.close();
    }
  } catch (error) {
    cleanupErrors.push(error);
  }
  try {
    const mainDb = new DatabaseSync(mainPath);
    mainDb.exec("PRAGMA busy_timeout = 5000");
    try {
      const threadIds = fixture.nodes.map((node) => node.threadId);
      deleteWhere(mainDb, "events", "thread_id", threadIds);
      deleteWhere(mainDb, "prompt_history_entries", "thread_id", threadIds);
      deleteWhere(
        mainDb,
        "thread_conversation_outlines",
        "thread_id",
        threadIds,
      );
      deleteWhere(
        mainDb,
        "thread_dynamic_context_file_states",
        "thread_id",
        threadIds,
      );
      deleteWhere(mainDb, "threads", "id", threadIds);
      deleteWhere(mainDb, "project_sources", "project_id", [fixture.projectId]);
      deleteWhere(mainDb, "environments", "id", [fixture.environmentId]);
      deleteWhere(mainDb, "projects", "id", [fixture.projectId]);
    } finally {
      mainDb.close();
    }
  } catch (error) {
    cleanupErrors.push(error);
  }
  return cleanupErrors;
}

export async function treeSelectionUi({ owner, root, serverUrl, checks }) {
  const evidence = join(root, "evidence");
  const mainPath = join(root, "data", "bb.db");
  const pluginPath = join(root, "data", "plugins", "chat-tree", "data.db");
  const fixturePath = join(root, "tree-selection-formal-project");
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const page = (expression) => owner.page(expression);

  async function eventually(fn, label, timeout = 30_000) {
    const deadline = Date.now() + timeout;
    let lastError;
    while (Date.now() < deadline) {
      try {
        if (await fn()) return;
      } catch (error) {
        lastError = error;
      }
      await pause(50);
    }
    throw Error(`${label}: ${lastError?.message ?? "timed out"}`);
  }

  async function api(path, body, method = body === undefined ? "GET" : "POST") {
    const response = await fetch(`${serverUrl}/api/v1${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    assert(
      response.ok,
      `${method} ${path}: ${response.status} ${text.slice(0, 800)}`,
    );
    return text.length === 0 ? null : JSON.parse(text);
  }

  async function click(selector) {
    const rect = await page(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    );
    assert(rect, `Missing ${selector}`);
    await owner.pageCommand("Input.dispatchMouseEvent", {
      type: "mousePressed",
      button: "left",
      clickCount: 1,
      ...rect,
    });
    await owner.pageCommand("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      button: "left",
      clickCount: 1,
      ...rect,
    });
  }

  async function key(key, code = key, modifiers = 0) {
    await owner.pageCommand("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code,
      modifiers,
    });
    await owner.pageCommand("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      modifiers,
    });
  }

  const fixture = {
    projectId: randomUUID(),
    sourceId: randomUUID(),
    environmentId: randomUUID(),
    rootThreadId: randomUUID(),
    treeSessionId: randomUUID(),
    nodes: [],
  };
  const branches = [
    {
      branch: "Root",
      prompt: "QA_TREE_PROMPT_ROOT_UNIQUE",
      parentNodeId: null,
    },
    { branch: "A", prompt: "QA_TREE_PROMPT_A_UNIQUE", parentNodeId: "root" },
    { branch: "B", prompt: "QA_TREE_PROMPT_B_UNIQUE", parentNodeId: "root" },
  ];
  for (const [index, branch] of branches.entries()) {
    const threadId = index === 0 ? fixture.rootThreadId : randomUUID();
    fixture.nodes.push({
      ...branch,
      threadId,
      originKind: index === 0 ? null : "fork",
      originPluginId: index === 0 ? null : "chat-tree",
      originPluginOperationId:
        index === 0 ? null : `qa-tree-fork-${branch.branch}-${randomUUID()}`,
      sourceThreadId: index === 0 ? null : fixture.rootThreadId,
      sourceSeqEnd: index === 0 ? null : 6,
      visibility: index === 0 ? "visible" : "hidden",
      turnId: `qa-tree-turn-${index + 1}`,
      requestId: REQUEST_IDS[index],
      nodeId: `qa-tree-node-${branch.branch.toLowerCase()}-${randomUUID()}`,
      order: index + 1,
      responseMarker: `QA_TREE_RESPONSE_${branch.branch.toUpperCase()}_UNIQUE`,
      response: responseText(
        `QA_TREE_RESPONSE_${branch.branch.toUpperCase()}_UNIQUE`,
        branch.branch,
      ),
    });
  }
  const rootNode = fixture.nodes[0];
  const nodeA = fixture.nodes[1];
  const nodeB = fixture.nodes[2];
  nodeA.parentNodeId = rootNode.nodeId;
  nodeB.parentNodeId = rootNode.nodeId;

  let runError = null;
  let cleanupErrors = [];
  const report = {
    status: "running",
    appVariant: "production-v1",
    projectId: fixture.projectId,
    rootThreadId: fixture.rootThreadId,
    treeSessionId: fixture.treeSessionId,
    nodeIds: fixture.nodes.map((node) => node.nodeId),
    protocol: {
      requestedAcceptedPairs: fixture.nodes.map((node) => ({
        requestId: node.requestId,
        acceptedClientRequestId: node.requestId,
      })),
      automaticAiConsolidation: false,
    },
    selectionBudgetMs: SELECTION_BUDGET_MS,
    selectionTimings: [],
    network: [],
    containerTrace: null,
    settings: null,
    resourceSnapshots: [],
    externalNetworkOriginsBlocked: null,
  };

  try {
    await mkdir(fixturePath, { recursive: true });
    const config = await api("/system/config");
    const hostId = config.primaryHostId;
    assert(
      typeof hostId === "string" && hostId.length > 0,
      "System config has no primary hostId",
    );
    report.hostId = hostId;
    await eventually(
      async () => (await api(`/hosts/${hostId}`)).status === "connected",
      "local fixture host connects",
    );
    await api(
      "/plugins/chat-tree/settings",
      { values: { automaticAiConsolidation: false } },
      "PUT",
    );

    const mainDb = new DatabaseSync(mainPath);
    const pluginDb = new DatabaseSync(pluginPath);
    mainDb.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
    pluginDb.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
    try {
      const now = Date.now();
      insertRow(mainDb, "projects", {
        id: fixture.projectId,
        kind: "standard",
        name: "Formal tree selection UI",
        git_remote_url: null,
        sort_key: `qa-tree-${now}`,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
      insertRow(mainDb, "project_sources", {
        id: fixture.sourceId,
        project_id: fixture.projectId,
        type: "local_path",
        host_id: hostId,
        path: fixturePath,
        is_default: 1,
        created_at: now,
        updated_at: now,
      });
      insertRow(mainDb, "environments", {
        id: fixture.environmentId,
        name: "Formal tree selection environment",
        project_id: fixture.projectId,
        host_id: hostId,
        path: fixturePath,
        managed: 0,
        is_git_repo: 0,
        is_worktree: 0,
        branch_name: null,
        base_branch: null,
        default_branch: null,
        merge_base_branch: null,
        workspace_provision_type: "unmanaged",
        status: "ready",
        created_at: now,
        updated_at: now,
      });
      for (const node of fixture.nodes) {
        insertRow(mainDb, "threads", {
          id: node.threadId,
          project_id: fixture.projectId,
          environment_id: fixture.environmentId,
          provider_id: process.env.BB_SMOKE_PROVIDER_ID ?? "default",
          model_override: "gpt-5",
          reasoning_level_override: "medium",
          title: `Formal QA ${node.branch} thread`,
          title_fallback: `Formal QA ${node.branch} thread`,
          section_id: null,
          status: "idle",
          pending_start_context: null,
          parent_thread_id: null,
          source_thread_id: node.sourceThreadId,
          origin_kind: node.originKind,
          origin_plugin_id: node.originPluginId,
          origin_plugin_operation_id: node.originPluginOperationId,
          visibility: node.visibility,
          archived_at: null,
          pinned_at: null,
          pin_sort_key: null,
          deleted_at: null,
          last_read_at: now,
          latest_attention_at: now,
          created_at: now,
          updated_at: now,
        });
        seedThread(mainDb, {
          environmentId: fixture.environmentId,
          threadId: node.threadId,
          turnId: node.turnId,
          requestId: node.requestId,
          prompt: node.prompt,
          response: node.response,
          branch: node.branch.toLowerCase(),
        });
        node.acceptedAt = now;
        node.completedAt = now + 600;
      }
      seedTree(mainDb, pluginDb, {
        projectId: fixture.projectId,
        environmentId: fixture.environmentId,
        rootThreadId: fixture.rootThreadId,
        nodes: fixture.nodes,
        treeSessionId: fixture.treeSessionId,
      });
    } finally {
      mainDb.close();
      pluginDb.close();
    }

    await page(
      `location.href=${JSON.stringify(`${serverUrl}/projects/${fixture.projectId}/threads/${fixture.rootThreadId}`)};true`,
    );
    await eventually(
      () => page("!!document.querySelector('[data-tree-canvas-header]')"),
      "tree canvas header renders",
    );
    await page(
      "[...document.querySelectorAll('[role=dialog] button')].find(b=>/^(Skip|跳过)$/.test(b.textContent.trim()))?.click();true",
    );
    if (
      await page(
        "!!document.querySelector('button[aria-label^=\"Show right panel\"]')",
      )
    ) {
      await click('button[aria-label^="Show right panel"]');
    }
    await eventually(
      () =>
        page(
          "(()=>{const e=document.querySelector('[data-tree-canvas-viewport]');if(!e)return false;const r=e.getBoundingClientRect();return r.width>100&&r.height>100&&r.right<=innerWidth+1})()",
        ),
      "tree canvas is visible",
    );
    await eventually(
      () =>
        page(
          "document.querySelectorAll('[data-tree-canvas-card]').length === 3",
        ),
      "three formal tree cards render",
    );

    const traceInstall = await page(`(()=>{
      window.__qaTreeContainerTrace=[];
      window.__qaTreeContainerSample=()=>{
        const viewport=document.querySelector('[data-tree-canvas-viewport]');
        window.__qaTreeContainerTrace.push({at:performance.now(),present:!!viewport,cards:document.querySelectorAll('[data-tree-canvas-card]').length,blank:!viewport||document.querySelectorAll('[data-tree-canvas-card]').length===0});
      };
      window.__qaTreeContainerTimer=setInterval(window.__qaTreeContainerSample,10);
      window.__qaTreeContainerSample();
      return {installed:true};
    })()`);
    assert(traceInstall?.installed, "tree QA trace installation");

    async function networkSnapshot() {
      const requests = owner.networkRequests();
      const historyReads = requests.filter(({ method, url }) => {
        if (method !== "GET") return false;
        const parsed = new URL(url);
        return (
          (/\/threads\/[^/]+\/timeline$/.test(parsed.pathname) &&
            parsed.searchParams.has("throughSequence")) ||
          (/\/threads\/[^/]+$/.test(parsed.pathname) &&
            parsed.searchParams.get("include") === "environment,host")
        );
      });
      return {
        requests: requests.length,
        historyReads: historyReads.length,
        lastReads: historyReads.slice(-8),
      };
    }

    async function selectedNodeId() {
      return page(
        "document.querySelector('[data-tree-canvas-card] [role=treeitem][aria-selected=true]')?.closest('[data-tree-canvas-card]')?.getAttribute('data-tree-canvas-card') ?? null",
      );
    }

    async function timelineContains(marker) {
      return page(
        `[...document.querySelectorAll('[data-timeline-row-list]')].some(element => element.innerText.includes(${JSON.stringify(marker)}))`,
      );
    }

    async function selectNode(node, { cached, assertReuse = false }) {
      const beforeNetwork = await networkSnapshot();
      await page(
        `(${observeSelection.toString()})(${JSON.stringify({ nodeId: node.nodeId, marker: node.responseMarker })})`,
      );
      await click(`[data-tree-canvas-card="${node.nodeId}"] [role=treeitem]`);
      await eventually(
        () =>
          page(
            "globalThis.__qaSelectionObservation?.observation.feedbackMs !== null && globalThis.__qaSelectionObservation?.observation.contentMs !== null",
          ),
        `${node.branch} selection and timeline render`,
      );
      const observed = await page(
        "globalThis.__qaSelectionObservation.observation",
      );
      assert.equal(
        observed.hidden,
        false,
        "Hidden page cannot produce performance evidence",
      );
      assert.equal(
        observed.unmounted,
        false,
        "Switch unmounted the shared workspace or tree",
      );
      assert.equal(
        observed.blankFrames,
        0,
        "Switch rendered a blank timeline or tree",
      );
      const afterNetwork = await networkSnapshot();
      const timing = {
        branch: node.branch,
        nodeId: node.nodeId,
        revisit: cached,
        assertedCacheReuse: assertReuse,
        ...observed,
        feedbackWithinBudget: observed.feedbackMs <= SELECTION_BUDGET_MS,
        cacheReadDelta: afterNetwork.historyReads - beforeNetwork.historyReads,
        resources: resourceSnapshot(),
      };
      report.selectionTimings.push(timing);
      report.network.push({
        branch: node.branch,
        before: beforeNetwork,
        after: afterNetwork,
      });
      report.resourceSnapshots.push(timing.resources);
      if (assertReuse)
        assert.equal(
          timing.cacheReadDelta,
          0,
          "Fresh revisit reread bootstrap or cutoff snapshot",
        );
      return timing;
    }

    const initialRoot = await selectedNodeId();
    assert(
      initialRoot === rootNode.nodeId || initialRoot === null,
      `unexpected initial selection ${initialRoot}`,
    );
    await selectNode(nodeA, { cached: false });
    assert.equal(
      await timelineContains(nodeA.responseMarker),
      true,
      "A response is visible after selecting A",
    );
    assert.equal(
      await timelineContains(nodeB.responseMarker),
      false,
      "B response is isolated from A",
    );
    await selectNode(nodeB, { cached: false });
    assert.equal(
      await timelineContains(nodeB.responseMarker),
      true,
      "B response is visible after selecting B",
    );
    assert.equal(
      await timelineContains(nodeA.responseMarker),
      false,
      "A response is isolated from B",
    );
    await selectNode(nodeA, { cached: true, assertReuse: true });
    assert.equal(
      await timelineContains(nodeA.responseMarker),
      true,
      "A response returns on cached revisit",
    );
    assert.equal(
      await timelineContains(nodeB.responseMarker),
      false,
      "B response remains isolated on cached A revisit",
    );
    checks.push(
      "formal production tree selection switches A/B/A with isolated timelines",
    );

    const editorSelector =
      '[data-promptbox-editor-content] [contenteditable="true"]';
    await click(editorSelector);
    await owner.pageCommand("Input.insertText", {
      text: "QA_TREE_DRAFT_A_UNIQUE",
    });
    await eventually(
      () =>
        page(
          `${JSON.stringify(editorSelector)} && document.querySelector(${JSON.stringify(editorSelector)})?.innerText.includes('QA_TREE_DRAFT_A_UNIQUE')`,
        ),
      "A draft appears",
    );
    await pause(350);
    await selectNode(nodeB, { cached: true });
    await eventually(
      () =>
        page(
          `!document.querySelector(${JSON.stringify(editorSelector)})?.innerText.includes('QA_TREE_DRAFT_A_UNIQUE')`,
        ),
      "B draft is independent from A",
    );
    await click(editorSelector);
    await owner.pageCommand("Input.insertText", {
      text: "QA_TREE_DRAFT_B_UNIQUE",
    });
    await eventually(
      () =>
        page(
          `document.querySelector(${JSON.stringify(editorSelector)})?.innerText.includes('QA_TREE_DRAFT_B_UNIQUE')`,
        ),
      "B draft appears",
    );
    await pause(350);
    await selectNode(nodeA, { cached: true });
    await eventually(
      () =>
        page(
          `document.querySelector(${JSON.stringify(editorSelector)})?.innerText.includes('QA_TREE_DRAFT_A_UNIQUE')`,
        ),
      "A draft returns with A",
    );
    assert.equal(
      await page(
        `!document.querySelector(${JSON.stringify(editorSelector)})?.innerText.includes('QA_TREE_DRAFT_B_UNIQUE')`,
      ),
      true,
      "A draft does not contain B text",
    );
    report.drafts = {
      independent: true,
      a: "QA_TREE_DRAFT_A_UNIQUE",
      b: "QA_TREE_DRAFT_B_UNIQUE",
    };
    checks.push("per-node drafts stay separate while switching branches");

    const referenceButton = "[data-tree-canvas-header] button[aria-pressed]";
    await eventually(
      () =>
        page(
          `document.querySelector(${JSON.stringify(referenceButton)})?.getAttribute('aria-pressed') === 'true'`,
        ),
      "reference line toggle renders",
    );
    await click(referenceButton);
    await eventually(
      () =>
        page(
          `document.querySelector(${JSON.stringify(referenceButton)})?.getAttribute('aria-pressed') === 'false' && !document.querySelector('[data-tree-canvas-reference-overlay]')`,
        ),
      "reference lines hide",
    );
    for (const node of [nodeB, nodeA]) {
      await selectNode(node, { cached: true });
      assert.equal(
        await page(
          `document.querySelector(${JSON.stringify(referenceButton)})?.getAttribute('aria-pressed') === 'false' && !document.querySelector('[data-tree-canvas-reference-overlay]')`,
        ),
        true,
        `reference lines stay hidden after selecting ${node.branch}`,
      );
    }
    report.referenceLines = {
      hiddenBeforeSelection: true,
      remainedHiddenAfterSelection: true,
    };
    checks.push("hidden reference lines remain hidden through node selection");

    await selectNode(nodeA, { cached: true });
    await click(editorSelector);
    await eventually(
      () =>
        page(
          `document.querySelector(${JSON.stringify(editorSelector)})?.innerText.includes('QA_TREE_DRAFT_A_UNIQUE')`,
        ),
      "A draft restored before settings round trip",
    );
    await page("document.fonts.ready.then(() => true)");
    await pause(500);
    const scrollTarget = await page(`(()=>{
      const scroll=[...document.querySelectorAll('.thread-scrollbar')].find(e=>e.scrollHeight>e.clientHeight+10&&e.querySelector('[data-timeline-row-list="top-level"]'));
      if(!scroll)return null;
      const rect=scroll.getBoundingClientRect();
      return {x:rect.x+rect.width/2,y:rect.y+rect.height/2,delta:-1200};
    })()`);
    assert(scrollTarget, "formal timeline is scrollable");
    await owner.pageCommand("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: scrollTarget.x,
      y: scrollTarget.y,
    });
    await owner.pageCommand("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: scrollTarget.x,
      y: scrollTarget.y,
      deltaX: 0,
      deltaY: scrollTarget.delta,
    });
    await pause(600);
    const beforeSettings = await page(`(()=>{
      const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {x:Number(r.x.toFixed(2)),y:Number(r.y.toFixed(2)),width:Number(r.width.toFixed(2)),height:Number(r.height.toFixed(2))};};
      const viewport=document.querySelector('[data-tree-canvas-viewport]');
      const world=document.querySelector('[data-tree-canvas-world]');
      const selected=document.querySelector('[data-tree-canvas-card] [role=treeitem][aria-selected=true]')?.closest('[data-tree-canvas-card]');
      const scroll=[...document.querySelectorAll('.thread-scrollbar')].find(e=>e.scrollHeight>e.clientHeight+10&&e.querySelector('[data-timeline-row-list="top-level"]')) ?? null;
      const editor=document.querySelector('[data-promptbox-editor-content] [contenteditable="true"]');
      return {selectedId:selected?.getAttribute('data-tree-canvas-card')??null,cards:document.querySelectorAll('[data-tree-canvas-card]').length,worldTransform:world?.style.transform??null,viewport:rect(viewport),selected:rect(selected),scroll:scroll?{top:scroll.scrollTop,height:scroll.scrollHeight,clientHeight:scroll.clientHeight}:null,draft:editor?.innerText??null};
    })()`);
    assert.equal(
      beforeSettings.selectedId,
      nodeA.nodeId,
      "A remains selected before settings",
    );
    assert.equal(
      beforeSettings.draft.includes("QA_TREE_DRAFT_A_UNIQUE"),
      true,
      "A draft is present before settings",
    );
    assert(
      beforeSettings.scroll,
      "timeline scroll snapshot exists before settings",
    );
    assert(
      beforeSettings.scroll.top > 200 &&
        beforeSettings.scroll.height -
          beforeSettings.scroll.clientHeight -
          beforeSettings.scroll.top >
          200,
      "Reading-position precondition: trusted wheel must leave the bottom before settings",
    );

    await key(",", "Comma", 4);
    await eventually(
      () => page("location.pathname.startsWith('/settings')"),
      "Cmd+, opens settings",
    );
    await pause(250);
    const settingsState = await page(
      "({pathname:location.pathname,workspacePresent:!!document.querySelector('[data-testid=workspace-layer]'),workspaceHidden:document.querySelector('[data-testid=workspace-layer]')?.getAttribute('aria-hidden')==='true'})",
    );
    await key(",", "Comma", 4);
    await eventually(
      () =>
        page(
          `location.pathname === ${JSON.stringify(`/projects/${fixture.projectId}/threads/${fixture.rootThreadId}`)}`,
        ),
      "Cmd+, returns to tree",
    );
    await pause(250);
    const afterSettings = await page(`(()=>{
      const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {x:Number(r.x.toFixed(2)),y:Number(r.y.toFixed(2)),width:Number(r.width.toFixed(2)),height:Number(r.height.toFixed(2))};};
      const viewport=document.querySelector('[data-tree-canvas-viewport]');
      const world=document.querySelector('[data-tree-canvas-world]');
      const selected=document.querySelector('[data-tree-canvas-card] [role=treeitem][aria-selected=true]')?.closest('[data-tree-canvas-card]');
      const scroll=[...document.querySelectorAll('.thread-scrollbar')].find(e=>e.scrollHeight>e.clientHeight+10&&e.querySelector('[data-timeline-row-list="top-level"]')) ?? null;
      const editor=document.querySelector('[data-promptbox-editor-content] [contenteditable="true"]');
      return {selectedId:selected?.getAttribute('data-tree-canvas-card')??null,cards:document.querySelectorAll('[data-tree-canvas-card]').length,worldTransform:world?.style.transform??null,viewport:rect(viewport),selected:rect(selected),scroll:scroll?{top:scroll.scrollTop,height:scroll.scrollHeight,clientHeight:scroll.clientHeight}:null,draft:editor?.innerText??null};
    })()`);
    report.settings = {
      opened: settingsState,
      before: beforeSettings,
      after: afterSettings,
      roundTripPreserved: false,
    };
    assert.equal(
      afterSettings.selectedId,
      beforeSettings.selectedId,
      "settings changed selected node",
    );
    assert.equal(
      afterSettings.cards,
      beforeSettings.cards,
      "settings changed tree card count",
    );
    assert.equal(
      afterSettings.worldTransform,
      beforeSettings.worldTransform,
      "settings changed tree layout transform",
    );
    assert.deepEqual(
      afterSettings.viewport,
      beforeSettings.viewport,
      "settings changed tree viewport geometry",
    );
    assert.deepEqual(
      afterSettings.selected,
      beforeSettings.selected,
      "settings changed selected card geometry",
    );
    assert.equal(
      afterSettings.draft,
      beforeSettings.draft,
      "settings changed retained draft",
    );
    assert(
      afterSettings.scroll,
      "timeline scroll snapshot exists after settings",
    );
    assert.equal(
      afterSettings.scroll.top,
      beforeSettings.scroll.top,
      "settings changed timeline scroll position",
    );
    report.settings = {
      opened: settingsState,
      before: beforeSettings,
      after: afterSettings,
      roundTripPreserved: true,
    };
    checks.push(
      "settings round trip preserves selection, draft, tree layout and timeline scroll",
    );

    report.containerTrace = await page(
      `(()=>{clearInterval(globalThis.__qaTreeContainerTimer);return {samples:globalThis.__qaTreeContainerTrace??[],blankSamples:(globalThis.__qaTreeContainerTrace??[]).filter(item=>item.blank).length};})()`,
    );
    assert.equal(
      report.containerTrace.blankSamples,
      0,
      "tree container was unmounted or blank during tracked switches",
    );
    checks.push(
      "tree canvas stayed mounted with cards during tracked selection switches",
    );
    report.externalNetworkOriginsBlocked = await owner.eval(
      "globalThis.__qaBlockedNetworkOrigins ?? []",
    );
    await owner.snapshot("tree-selection-formal-final.png");
    await writeFile(
      join(evidence, "tree-selection-dom.txt"),
      (await page("document.body.innerText")) ?? "",
    );
    report.rendererMutationRequests = owner
      .networkRequests()
      .filter(
        ({ method, url }) =>
          method !== "GET" &&
          /\/threads(?:\/[^/?]+)?(?:\/send|\/fork)?(?:\?|$)/.test(
            new URL(url).pathname,
          ),
      );
    assert.equal(
      report.rendererMutationRequests.length,
      0,
      "Read-only tree QA attempted a thread create/send/fork",
    );
    report.functionalPassed = true;
    report.performancePassed = report.selectionTimings.every(
      (timing) => timing.feedbackWithinBudget,
    );
    assert.equal(
      report.performancePassed,
      true,
      "Tree selection feedback exceeded 160ms; inspect recorded samples",
    );
    report.status = "passed";
  } catch (error) {
    runError = error;
    report.status = "failed";
    report.error = String(error);
    try {
      await owner.snapshot("tree-selection-formal-failure.png");
    } catch {}
    try {
      report.externalNetworkOriginsBlocked = await owner.eval(
        "globalThis.__qaBlockedNetworkOrigins ?? []",
      );
    } catch {}
  } finally {
    cleanupErrors.push(
      ...cleanupFixtureDatabases({ mainPath, pluginPath, fixture }),
    );
    try {
      await rm(fixturePath, { recursive: true, force: true });
    } catch (error) {
      cleanupErrors.push(error);
    }
    report.cleanup = {
      errors: cleanupErrors.map(String),
      complete: cleanupErrors.length === 0,
    };
    try {
      await writeFile(
        join(evidence, "tree-selection-ui.json"),
        JSON.stringify(report, null, 2) + "\n",
      );
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  if (runError) throw runError;
  if (cleanupErrors.length > 0)
    throw new AggregateError(cleanupErrors, "tree selection QA cleanup failed");
}
