import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import { parseArgs } from "node:util";
import type Database from "better-sqlite3";
import { promptTextMentionSchema } from "@bb/domain";
import type { PromptInput, PromptTextMention } from "@bb/domain";
import type {
  BbPluginApi,
  PluginCliResult,
  PluginRpcHandlers,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  CHAT_TREE_PLUGIN_ID,
  chatTreeRpcContract,
  treeRewindOperationSchema,
  type TreeConversationSelection,
  type TreeContextReference,
  type TreeForkOperation,
  type TreeNodeMemoryActivity,
  type TreeNodeMetadata,
  type TreeThreadProjection,
  type TreeTurnUsageProjection,
  type TreeViewport,
} from "./rpc.js";
import { buildTreeNodeDiagnostics } from "./tree-diagnostics.js";
import {
  isNativeExportProvider,
  nativeExportContract,
} from "./native-export-contract.js";
import {
  exportConversationTreeMarkdown,
  formatConversationPathMarkdown,
  type ConversationExportNode,
} from "./conversation-export.js";
import {
  boundNodeMemoryText,
  buildNodeMemoryDirectory,
  lexicalTerms,
  nodeMemoryDetail,
  nodeMemoryIndexText,
  NODE_MEMORY_DETAIL_MAX_CHARS,
  NODE_MEMORY_INDEX_RESULT_LIMIT,
  NODE_MEMORY_RESPONSE_PAGE_BLOCK_LIMIT,
  NODE_MEMORY_RESPONSE_PAGE_MAX_CHARS,
  NODE_MEMORY_RESPONSE_RESULT_MAX_CHARS,
  searchNodeMemoryLexically,
  splitNodeMemoryResponse,
} from "./node-memory.js";
import {
  chatTreePlaybackAvailable,
  effectivePlaybackElapsedMs,
  emptyPlaybackSnapshot,
  snapshotPlayback,
  type PlaybackNodeInput,
} from "./playback.js";

import {
  FIRST_ACCEPTED_CHANNEL,
  handleTreeFirstAccepted,
  registerTreeFirstAccepted,
} from "./first-accepted.js";

const migrations = [
  `CREATE TABLE IF NOT EXISTS logical_trees (
     root_thread_id TEXT PRIMARY KEY,
     tree_session_id TEXT NOT NULL UNIQUE,
     project_id TEXT NOT NULL,
     environment_id TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS tree_nodes (
     thread_id TEXT PRIMARY KEY,
     tree_root_thread_id TEXT NOT NULL,
     parent_node_thread_id TEXT,
     source_thread_id TEXT,
     source_seq_end INTEGER,
     label TEXT,
     conclusion TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     FOREIGN KEY (tree_root_thread_id) REFERENCES logical_trees(root_thread_id)
   )`,
  `CREATE INDEX IF NOT EXISTS tree_nodes_tree_root_idx
     ON tree_nodes(tree_root_thread_id, created_at, thread_id)`,
  `CREATE INDEX IF NOT EXISTS tree_nodes_parent_idx
     ON tree_nodes(parent_node_thread_id, created_at, thread_id)`,
  `CREATE TABLE IF NOT EXISTS tree_fork_operations (
     operation_id TEXT PRIMARY KEY,
     parent_thread_id TEXT NOT NULL,
     child_thread_id TEXT,
     source_seq_end INTEGER,
     state TEXT NOT NULL CHECK(state IN ('pending', 'created', 'uncertain')),
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `ALTER TABLE tree_fork_operations ADD COLUMN prompt TEXT`,
  `ALTER TABLE tree_fork_operations ADD COLUMN title TEXT`,
  `ALTER TABLE tree_nodes RENAME TO legacy_tree_thread_nodes`,
  `CREATE TABLE tree_nodes (
     node_id TEXT PRIMARY KEY,
     tree_root_thread_id TEXT NOT NULL,
     parent_node_id TEXT,
     owning_thread_id TEXT NOT NULL,
     accepted_turn_id TEXT NOT NULL,
     accepted_event_seq INTEGER NOT NULL,
     accepted_request_id TEXT NOT NULL,
     accepted_request_seq INTEGER NOT NULL,
     execution_thread_id TEXT NOT NULL,
     source_thread_id TEXT,
     source_seq_end INTEGER,
     label TEXT,
     conclusion TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     FOREIGN KEY (tree_root_thread_id) REFERENCES logical_trees(root_thread_id),
     UNIQUE (owning_thread_id, accepted_turn_id),
     UNIQUE (owning_thread_id, accepted_event_seq)
   )`,
  `CREATE INDEX tree_turn_nodes_tree_root_idx
     ON tree_nodes(tree_root_thread_id, accepted_event_seq, node_id)`,
  `CREATE INDEX tree_turn_nodes_parent_idx
     ON tree_nodes(parent_node_id, created_at, node_id)`,
  `CREATE INDEX tree_turn_nodes_owning_thread_idx
     ON tree_nodes(owning_thread_id, accepted_event_seq)`,
  `CREATE TABLE tree_execution_branches (
     thread_id TEXT PRIMARY KEY,
     tree_root_thread_id TEXT NOT NULL,
     branch_parent_node_id TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     FOREIGN KEY (tree_root_thread_id) REFERENCES logical_trees(root_thread_id)
   )`,
  `CREATE INDEX tree_execution_branches_tree_root_idx
     ON tree_execution_branches(tree_root_thread_id, created_at, thread_id)`,
  `ALTER TABLE tree_fork_operations ADD COLUMN parent_node_id TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN completed_event_seq INTEGER`,
  `ALTER TABLE tree_nodes RENAME TO tree_nodes_before_response_fork`,
  `DROP INDEX tree_turn_nodes_tree_root_idx`,
  `DROP INDEX tree_turn_nodes_parent_idx`,
  `DROP INDEX tree_turn_nodes_owning_thread_idx`,
  `CREATE TABLE tree_nodes (
     node_id TEXT PRIMARY KEY,
     node_kind TEXT NOT NULL CHECK(node_kind IN ('accepted', 'copied')),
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
  `INSERT INTO tree_nodes(
     node_id, node_kind, node_order, tree_root_thread_id, parent_node_id,
     owning_thread_id, timeline_thread_id, copied_from_node_id,
     accepted_turn_id, accepted_event_seq, completed_event_seq,
     accepted_request_id, accepted_request_seq, execution_thread_id,
     source_thread_id, source_seq_end, label, conclusion, created_at, updated_at
   ) SELECT
     node_id, 'accepted', accepted_event_seq, tree_root_thread_id, parent_node_id,
     owning_thread_id, owning_thread_id, NULL,
     accepted_turn_id, accepted_event_seq, completed_event_seq,
     accepted_request_id, accepted_request_seq, execution_thread_id,
     source_thread_id, source_seq_end, label, conclusion, created_at, updated_at
   FROM tree_nodes_before_response_fork`,
  `DROP TABLE tree_nodes_before_response_fork`,
  `CREATE INDEX tree_turn_nodes_tree_root_idx
     ON tree_nodes(tree_root_thread_id, node_order, node_id)`,
  `CREATE INDEX tree_turn_nodes_parent_idx
     ON tree_nodes(parent_node_id, node_order, node_id)`,
  `CREATE INDEX tree_turn_nodes_owning_thread_idx
     ON tree_nodes(owning_thread_id, node_kind, accepted_event_seq)`,
  `CREATE INDEX tree_turn_nodes_timeline_thread_idx
     ON tree_nodes(tree_root_thread_id, timeline_thread_id, completed_event_seq)`,
  `CREATE UNIQUE INDEX tree_nodes_accepted_turn_unique
     ON tree_nodes(owning_thread_id, accepted_turn_id)
     WHERE node_kind = 'accepted'`,
  `CREATE UNIQUE INDEX tree_nodes_accepted_event_unique
     ON tree_nodes(owning_thread_id, accepted_event_seq)
     WHERE node_kind = 'accepted'`,
  `CREATE UNIQUE INDEX tree_nodes_copied_source_unique
     ON tree_nodes(tree_root_thread_id, copied_from_node_id)
     WHERE copied_from_node_id IS NOT NULL`,
  `CREATE TABLE tree_response_fork_operations (
     operation_id TEXT PRIMARY KEY,
     source_root_thread_id TEXT NOT NULL,
     source_node_id TEXT NOT NULL,
     source_thread_id TEXT NOT NULL,
     source_seq_end INTEGER NOT NULL,
     child_root_thread_id TEXT,
     state TEXT NOT NULL CHECK(state IN ('pending', 'created', 'uncertain')),
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `ALTER TABLE tree_execution_branches ADD COLUMN source_thread_id TEXT`,
  `ALTER TABLE tree_execution_branches ADD COLUMN source_seq_end INTEGER`,
  `ALTER TABLE tree_nodes ADD COLUMN quick_summary TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN summary_override TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN summary_fallback TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN quick_summary_state TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN quick_summary_model TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN quick_summary_usage_json TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN final_summary TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN final_detail TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN suggested_labels_json TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN final_enrichment_state TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN final_enrichment_model TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN final_enrichment_usage_json TEXT`,
  `ALTER TABLE tree_nodes ADD COLUMN human_labels_json TEXT`,
  `ALTER TABLE tree_execution_branches ADD COLUMN sealed_through_node_id TEXT`,
  `ALTER TABLE tree_execution_branches ADD COLUMN sealed_source_seq_end INTEGER`,
  `ALTER TABLE tree_execution_branches ADD COLUMN sealed_at INTEGER`,
  `CREATE TABLE tree_node_delete_operations (
     operation_id TEXT PRIMARY KEY,
     tree_root_thread_id TEXT NOT NULL,
     retained_parent_node_id TEXT NOT NULL,
     pending_thread_ids_json TEXT NOT NULL,
     state TEXT NOT NULL CHECK(state IN ('pending', 'cleanup-failed', 'completed')),
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     FOREIGN KEY (tree_root_thread_id) REFERENCES logical_trees(root_thread_id)
   )`,
  `CREATE INDEX tree_node_delete_operations_tree_root_idx
     ON tree_node_delete_operations(tree_root_thread_id, state, updated_at)`,
  `ALTER TABLE tree_nodes ADD COLUMN terminal_status TEXT
     CHECK(terminal_status IN ('completed', 'failed', 'interrupted'))`,
  `ALTER TABLE tree_nodes ADD COLUMN read_at INTEGER`,
  `UPDATE tree_nodes
     SET terminal_status = 'completed', read_at = 0
     WHERE completed_event_seq IS NOT NULL`,
  `CREATE TABLE tree_viewports (
     tree_root_thread_id TEXT PRIMARY KEY,
     pan_x REAL NOT NULL,
     pan_y REAL NOT NULL,
     zoom REAL NOT NULL CHECK(zoom >= 0.01 AND zoom <= 20),
     updated_at INTEGER NOT NULL,
     FOREIGN KEY (tree_root_thread_id) REFERENCES logical_trees(root_thread_id)
   )`,
  `ALTER TABLE tree_response_fork_operations ADD COLUMN source_turn_id TEXT`,
  `CREATE TABLE IF NOT EXISTS tree_fork_operations (
     operation_id TEXT PRIMARY KEY,
     parent_thread_id TEXT NOT NULL,
     child_thread_id TEXT,
     source_seq_end INTEGER,
     prompt TEXT,
     title TEXT,
     state TEXT NOT NULL CHECK(state IN ('pending', 'created', 'uncertain')),
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     parent_node_id TEXT
   )`,
  `ALTER TABLE tree_fork_operations ADD COLUMN mentions_json TEXT`,
  `CREATE TABLE tree_pending_context_references (
     operation_id TEXT NOT NULL,
     source_node_id TEXT NOT NULL,
     target_parent_node_id TEXT NOT NULL,
     target_thread_id TEXT NOT NULL,
     tree_root_thread_id TEXT NOT NULL,
     source_content_identity TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (operation_id, source_node_id)
   )`,
  `CREATE INDEX tree_pending_context_references_target_idx
     ON tree_pending_context_references(target_thread_id, operation_id)`,
  `ALTER TABLE tree_pending_context_references
     ADD COLUMN operation_kind TEXT NOT NULL DEFAULT 'direct'
     CHECK(operation_kind IN ('direct', 'fork'))`,
  `CREATE TABLE tree_context_references (
     reference_id TEXT PRIMARY KEY,
     source_node_id TEXT NOT NULL,
     consuming_node_id TEXT NOT NULL,
     consuming_thread_id TEXT NOT NULL,
     consuming_turn_id TEXT NOT NULL,
     origin TEXT NOT NULL CHECK(origin IN ('explicit', 'automatic')),
     state TEXT NOT NULL CHECK(state IN ('requested', 'supplied')),
     disclosure_level TEXT NOT NULL CHECK(disclosure_level IN ('metadata', 'detail', 'response')),
     source_content_identity TEXT NOT NULL,
     operation_id TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     UNIQUE (operation_id, source_node_id)
   )`,
  `CREATE INDEX tree_context_references_source_idx
     ON tree_context_references(source_node_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS tree_context_references_consuming_idx
     ON tree_context_references(consuming_node_id, created_at)`,
  `CREATE TABLE tree_node_response_documents (
     node_id TEXT PRIMARY KEY,
     source_thread_id TEXT NOT NULL,
     source_turn_id TEXT NOT NULL,
     source_completed_seq INTEGER NOT NULL,
     content_identity TEXT NOT NULL,
     markdown TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     FOREIGN KEY (node_id) REFERENCES tree_nodes(node_id)
   )`,
  `CREATE TABLE tree_node_response_blocks (
     block_id TEXT PRIMARY KEY,
     node_id TEXT NOT NULL,
     ordinal INTEGER NOT NULL,
     kind TEXT NOT NULL CHECK(kind IN ('code', 'heading', 'list', 'math', 'paragraph', 'table')),
     text TEXT NOT NULL,
     content_identity TEXT NOT NULL,
     FOREIGN KEY (node_id) REFERENCES tree_nodes(node_id),
     UNIQUE (node_id, ordinal)
   )`,
  `CREATE INDEX tree_node_response_blocks_node_idx
     ON tree_node_response_blocks(node_id, ordinal)`,
  `CREATE TABLE tree_node_memory_read_state (
     consuming_thread_id TEXT NOT NULL,
     consuming_turn_id TEXT NOT NULL,
     source_node_id TEXT NOT NULL,
     disclosure_level TEXT NOT NULL CHECK(disclosure_level IN ('detail', 'response')),
     content_identity TEXT NOT NULL,
     availability TEXT NOT NULL CHECK(availability IN ('known', 'uncertain')),
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (consuming_thread_id, consuming_turn_id, source_node_id, disclosure_level, content_identity)
   )`,
  `CREATE INDEX tree_node_memory_read_state_thread_idx
     ON tree_node_memory_read_state(consuming_thread_id, updated_at)`,
  `CREATE VIRTUAL TABLE tree_node_memory_index_fts USING fts5(
     node_id UNINDEXED,
     tree_root_thread_id UNINDEXED,
     index_text,
     tokenize = 'unicode61'
   )`,
  `CREATE TRIGGER tree_node_memory_index_fts_insert
     AFTER INSERT ON tree_nodes BEGIN
       INSERT INTO tree_node_memory_index_fts(node_id, tree_root_thread_id, index_text)
       VALUES (
         new.node_id, new.tree_root_thread_id,
         COALESCE(new.summary_override, new.final_summary, new.quick_summary, new.summary_fallback, new.label, '') || char(10) ||
         COALESCE(new.conclusion, '') || char(10) || COALESCE(new.human_labels_json, '')
       );
     END`,
  `CREATE TRIGGER tree_node_memory_index_fts_update
     AFTER UPDATE OF label, conclusion, quick_summary, summary_fallback,
       summary_override, final_summary, human_labels_json, tree_root_thread_id ON tree_nodes BEGIN
       DELETE FROM tree_node_memory_index_fts WHERE node_id = old.node_id;
       INSERT INTO tree_node_memory_index_fts(node_id, tree_root_thread_id, index_text)
       VALUES (
         new.node_id, new.tree_root_thread_id,
         COALESCE(new.summary_override, new.final_summary, new.quick_summary, new.summary_fallback, new.label, '') || char(10) ||
         COALESCE(new.conclusion, '') || char(10) || COALESCE(new.human_labels_json, '')
       );
     END`,
  `CREATE TRIGGER tree_node_memory_index_fts_delete
     AFTER DELETE ON tree_nodes BEGIN
       DELETE FROM tree_node_memory_index_fts WHERE node_id = old.node_id;
     END`,
  `CREATE TABLE tree_node_memory_activities (
     operation_id TEXT PRIMARY KEY,
     tree_root_thread_id TEXT NOT NULL,
     consuming_thread_id TEXT NOT NULL,
     consuming_turn_id TEXT NOT NULL,
     source_node_id TEXT,
     operation TEXT NOT NULL CHECK(operation IN ('search', 'read')),
     disclosure_level TEXT CHECK(disclosure_level IN ('detail', 'response')),
     state TEXT NOT NULL CHECK(state IN ('in-progress', 'error')),
     error_code TEXT CHECK(error_code IN ('cancelled', 'failed', 'unavailable')),
     error_message TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     CHECK(
       (operation = 'search' AND disclosure_level IS NULL) OR
       (operation = 'read' AND disclosure_level IS NOT NULL)
     )
   )`,
  `CREATE INDEX tree_node_memory_activities_tree_turn_idx
     ON tree_node_memory_activities(tree_root_thread_id, consuming_thread_id, consuming_turn_id, updated_at)`,
  `ALTER TABLE tree_execution_branches ADD COLUMN last_backfilled_at INTEGER`,
  `ALTER TABLE tree_nodes ADD COLUMN accepted_at INTEGER`,
  `UPDATE tree_nodes SET accepted_at = created_at WHERE node_kind = 'accepted'`,
  `UPDATE tree_nodes
     SET accepted_at = (
       SELECT source.accepted_at FROM tree_nodes source
       WHERE source.node_id = tree_nodes.copied_from_node_id
     )
     WHERE node_kind = 'copied'`,
  `ALTER TABLE tree_nodes ADD COLUMN completed_at INTEGER`,
  `ALTER TABLE tree_execution_branches ADD COLUMN minimum_accepted_seq INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE tree_node_delete_operations RENAME TO tree_node_delete_operations_before_rewind`,
  `CREATE TABLE tree_node_delete_operations (
     operation_id TEXT PRIMARY KEY,
     tree_root_thread_id TEXT NOT NULL,
     retained_parent_node_id TEXT,
     pending_thread_ids_json TEXT NOT NULL,
     state TEXT NOT NULL CHECK(state IN ('pending', 'cleanup-failed', 'completed')),
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `INSERT INTO tree_node_delete_operations SELECT * FROM tree_node_delete_operations_before_rewind`,
  `DROP TABLE tree_node_delete_operations_before_rewind`,
  `CREATE TABLE tree_rewind_operations (
     operation_id TEXT PRIMARY KEY,
     tree_root_thread_id TEXT NOT NULL,
     node_id TEXT NOT NULL,
     prompt TEXT NOT NULL,
     target_label TEXT NOT NULL,
     deleted_node_ids_json TEXT NOT NULL,
     context_baseline_seq INTEGER,
     is_root INTEGER NOT NULL,
     result_json TEXT,
     acknowledged_at INTEGER,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX tree_rewind_operations_root_idx ON tree_rewind_operations(tree_root_thread_id, acknowledged_at)`,
  `CREATE TABLE tree_retained_execution_history (thread_id TEXT PRIMARY KEY)`,
  `ALTER TABLE tree_node_delete_operations RENAME TO tree_node_delete_operations_without_root_fk`,
  `CREATE TABLE tree_node_delete_operations (
     operation_id TEXT PRIMARY KEY,
     tree_root_thread_id TEXT NOT NULL,
     retained_parent_node_id TEXT,
     pending_thread_ids_json TEXT NOT NULL,
     state TEXT NOT NULL CHECK(state IN ('pending', 'cleanup-failed', 'completed')),
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     FOREIGN KEY (tree_root_thread_id) REFERENCES logical_trees(root_thread_id)
   )`,
  `INSERT INTO tree_node_delete_operations SELECT * FROM tree_node_delete_operations_without_root_fk`,
  `DROP TABLE tree_node_delete_operations_without_root_fk`,
  `CREATE INDEX tree_node_delete_operations_tree_root_idx
     ON tree_node_delete_operations(tree_root_thread_id, state, updated_at)`,
  `CREATE TABLE tree_first_accepted (
     root_thread_id TEXT PRIMARY KEY,
     eligible INTEGER NOT NULL,
     first_turn_id TEXT,
     handled_at INTEGER
   )`,
  `INSERT INTO tree_first_accepted(root_thread_id, eligible)
     SELECT root_thread_id, 0 FROM logical_trees`,
];

const NODE_MEMORY_TOOL_NAMES = [
  "search_node_memory_index",
  "read_node_memory_detail",
  "search_node_response",
  "read_node_response",
] as const;

const TREE_NODE_PROJECTION_LIMIT = 200;
const TREE_BRANCH_BACKFILL_LIMIT = 32;
const TREE_BRANCH_BACKFILL_PAGE_LIMIT = 2;
const TREE_NODE_MENTION_PROVIDER_ID = "tree-nodes";
const TREE_NODE_MENTION_RESULT_LIMIT = 24;
const EXPLICIT_REFERENCE_SOURCE_LIMIT = 12;
const EXPLICIT_REFERENCE_CONTEXT_LIMIT = 12_000;
const NODE_MEMORY_TOOL_RESULT_MAX_CHARS = 8_000;

interface TreeNodeRow {
  node_id: string;
  node_kind: "accepted" | "copied";
  node_order: number;
  tree_session_id: string;
  tree_root_thread_id: string;
  parent_node_id: string | null;
  owning_thread_id: string;
  timeline_thread_id: string;
  copied_from_node_id: string | null;
  accepted_turn_id: string;
  accepted_event_seq: number;
  completed_event_seq: number | null;
  accepted_at: number | null;
  completed_at: number | null;
  terminal_status: "completed" | "failed" | "interrupted" | null;
  read_at: number | null;
  accepted_request_id: string;
  accepted_request_seq: number;
  execution_thread_id: string;
  source_thread_id: string | null;
  source_seq_end: number | null;
  label: string | null;
  conclusion: string | null;
  quick_summary: string | null;
  summary_fallback: string | null;
  summary_override: string | null;
  quick_summary_state: string | null;
  quick_summary_model: string | null;
  quick_summary_usage_json: string | null;
  final_summary: string | null;
  final_detail: string | null;
  suggested_labels_json: string | null;
  final_enrichment_state: string | null;
  final_enrichment_model: string | null;
  final_enrichment_usage_json: string | null;
  human_labels_json: string | null;
  created_at: number;
  updated_at: number;
}

interface LogicalTreeRow {
  root_thread_id: string;
  tree_session_id: string;
  project_id: string;
  environment_id: string;
  created_at: number;
  updated_at: number;
}

interface TreeViewportRow {
  pan_x: number;
  pan_y: number;
  tree_root_thread_id: string;
  updated_at: number;
  zoom: number;
}

interface TreeRootIdentity {
  environmentId: string;
  projectId: string;
  rootThreadId: string;
  treeSessionId: string;
}

interface ForkOperationRow {
  operation_id: string;
  parent_thread_id: string;
  parent_node_id: string | null;
  child_thread_id: string | null;
  source_seq_end: number | null;
  prompt: string | null;
  mentions: PromptTextMention[];
  title: string | null;
  state: "pending" | "created" | "uncertain";
}

interface ResponseForkOperationRow {
  child_root_thread_id: string | null;
  operation_id: string;
  source_node_id: string;
  source_root_thread_id: string;
  source_seq_end: number;
  source_thread_id: string;
  source_turn_id: string | null;
  state: "pending" | "created" | "uncertain";
}

interface ForkNodeInput {
  activeThreadId: string;
  operationId: string;
  parentNodeId: string;
  prompt: string;
  mentions: PromptTextMention[];
  sourceSeqEnd: number | null;
  sourceThreadId?: string;
  title: string | null;
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function textAt(value: object, key: string): string | null {
  const candidate = Reflect.get(value, key);
  return typeof candidate === "string" ? candidate : null;
}

function parseStringArray(value: string | null): string[] {
  if (value === null) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parsePromptTextMentions(value: string | null): PromptTextMention[] {
  if (value === null) return [];
  try {
    const parsed = JSON.parse(value);
    const result = promptTextMentionSchema.array().safeParse(parsed);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

function nullableIntegerAt(value: object, key: string): number | null {
  const candidate = Reflect.get(value, key);
  return typeof candidate === "number" && Number.isInteger(candidate)
    ? candidate
    : null;
}

function booleanAt(value: object, key: string): boolean {
  return Reflect.get(value, key) === true;
}

function parseTreeUsageProjection(value: object) {
  const rawState = textAt(value, "state");
  const state =
    rawState === "measured"
      ? "available"
      : rawState === "unavailable" ||
          rawState === "running" ||
          rawState === "not-eligible"
        ? rawState
        : "unavailable";
  return {
    state,
    completedTurnCount: nullableIntegerAt(value, "completedTurnCount") ?? 0,
    cachedInputTokens: nullableIntegerAt(value, "cachedInputTokens"),
    uncachedInputTokens: nullableIntegerAt(value, "uncachedInputTokens"),
    inputTokens: nullableIntegerAt(value, "inputTokens"),
    outputTokens: nullableIntegerAt(value, "outputTokens"),
    totalTokens: nullableIntegerAt(value, "totalTokens"),
    turnId: textAt(value, "latestCompletedTurnId"),
    model: textAt(value, "model"),
  } as const;
}

function integerAt(value: object, key: string): number | null {
  return nullableIntegerAt(value, key);
}

function finiteNumberAt(value: object, key: string): number | null {
  const candidate = Reflect.get(value, key);
  return typeof candidate === "number" && Number.isFinite(candidate)
    ? candidate
    : null;
}

function parseQuickSummaryState(
  value: string | null,
): TreeNodeMetadata["quickSummaryState"] {
  switch (value) {
    case "pending":
    case "running":
    case "succeeded":
    case "failed":
    case "timed-out":
    case "skipped":
    case "cancelled":
      return value;
    default:
      return null;
  }
}

function parseQuickSummaryUsage(
  value: string | null,
): TreeNodeMetadata["quickSummaryUsage"] {
  const unavailable = {
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
    totalTokens: null,
  };
  if (value === null) return unavailable;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isObject(parsed)) return unavailable;
    const count = (key: string): number | null => {
      const candidate = Reflect.get(parsed, key);
      return typeof candidate === "number" &&
        Number.isInteger(candidate) &&
        candidate >= 0
        ? candidate
        : null;
    };
    return {
      inputTokens: count("inputTokens"),
      cachedInputTokens: count("cachedInputTokens"),
      outputTokens: count("outputTokens"),
      totalTokens: count("totalTokens"),
    };
  } catch {
    return unavailable;
  }
}

function parseTreeNodeRow(value: unknown): TreeNodeMetadata | null {
  if (!isObject(value)) return null;
  const nodeId = textAt(value, "node_id");
  const nodeKind = textAt(value, "node_kind");
  const localNodeOrder = integerAt(value, "node_order");
  const treeSessionId = textAt(value, "tree_session_id");
  const treeRootThreadId = textAt(value, "tree_root_thread_id");
  const owningThreadId = textAt(value, "owning_thread_id");
  const timelineThreadId = textAt(value, "timeline_thread_id");
  const acceptedTurnId = textAt(value, "accepted_turn_id");
  const acceptedEventSeq = integerAt(value, "accepted_event_seq");
  const acceptedRequestId = textAt(value, "accepted_request_id");
  const acceptedRequestSeq = integerAt(value, "accepted_request_seq");
  const executionThreadId = textAt(value, "execution_thread_id");
  const createdAt = integerAt(value, "created_at");
  const updatedAt = integerAt(value, "updated_at");
  if (
    !nodeId ||
    (nodeKind !== "accepted" && nodeKind !== "copied") ||
    localNodeOrder === null ||
    !treeSessionId ||
    !treeRootThreadId ||
    !owningThreadId ||
    !timelineThreadId ||
    !acceptedTurnId ||
    acceptedEventSeq === null ||
    !acceptedRequestId ||
    acceptedRequestSeq === null ||
    !executionThreadId ||
    createdAt === null ||
    updatedAt === null
  ) {
    return null;
  }
  return {
    nodeId,
    nodeKind,
    localNodeOrder,
    logicalTreeId: treeSessionId,
    treeRootThreadId,
    parentNodeId: textAt(value, "parent_node_id"),
    owningThreadId,
    timelineThreadId,
    copiedFromNodeId: textAt(value, "copied_from_node_id"),
    acceptedTurnId,
    acceptedEventSeq,
    acceptedAt: nullableIntegerAt(value, "accepted_at"),
    completedAt: nullableIntegerAt(value, "completed_at"),
    completedEventSeq: nullableIntegerAt(value, "completed_event_seq"),
    terminalStatus: parseTerminalStatus(textAt(value, "terminal_status")),
    readAt: nullableIntegerAt(value, "read_at"),
    acceptedRequestId,
    acceptedRequestSeq,
    executionThreadId,
    sourceThreadId: textAt(value, "source_thread_id"),
    sourceSeqEnd: nullableIntegerAt(value, "source_seq_end"),
    label: textAt(value, "label"),
    conclusion: textAt(value, "conclusion"),
    quickSummary: textAt(value, "quick_summary"),
    summaryFallback: textAt(value, "summary_fallback"),
    summaryOverride: textAt(value, "summary_override"),
    quickSummaryState: parseQuickSummaryState(
      textAt(value, "quick_summary_state"),
    ),
    quickSummaryModel: textAt(value, "quick_summary_model"),
    quickSummaryUsage: parseQuickSummaryUsage(
      textAt(value, "quick_summary_usage_json"),
    ),
    finalSummary: textAt(value, "final_summary"),
    finalDetail: textAt(value, "final_detail"),
    suggestedLabels: parseStringArray(textAt(value, "suggested_labels_json")),
    humanLabels: parseStringArray(textAt(value, "human_labels_json")),
    finalEnrichmentState: parseQuickSummaryState(
      textAt(value, "final_enrichment_state"),
    ),
    finalEnrichmentModel: textAt(value, "final_enrichment_model"),
    finalEnrichmentUsage: parseQuickSummaryUsage(
      textAt(value, "final_enrichment_usage_json"),
    ),
    createdAt,
    updatedAt,
  };
}

function parseTerminalStatus(
  value: string | null,
): TreeNodeMetadata["terminalStatus"] {
  return value === "completed" || value === "failed" || value === "interrupted"
    ? value
    : null;
}

function parseLogicalTreeRow(value: unknown): LogicalTreeRow | null {
  if (!isObject(value)) return null;
  const rootThreadId = textAt(value, "root_thread_id");
  const treeSessionId = textAt(value, "tree_session_id");
  const projectId = textAt(value, "project_id");
  const environmentId = textAt(value, "environment_id");
  const createdAt = integerAt(value, "created_at");
  const updatedAt = integerAt(value, "updated_at");
  if (
    !rootThreadId ||
    !treeSessionId ||
    !projectId ||
    !environmentId ||
    createdAt === null ||
    updatedAt === null
  ) {
    return null;
  }
  return {
    root_thread_id: rootThreadId,
    tree_session_id: treeSessionId,
    project_id: projectId,
    environment_id: environmentId,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

function parseForkOperationRow(value: unknown): ForkOperationRow | null {
  if (!isObject(value)) return null;
  const operationId = textAt(value, "operation_id");
  const parentThreadId = textAt(value, "parent_thread_id");
  const state = textAt(value, "state");
  if (
    !operationId ||
    !parentThreadId ||
    (state !== "pending" && state !== "created" && state !== "uncertain")
  ) {
    return null;
  }
  return {
    operation_id: operationId,
    parent_thread_id: parentThreadId,
    parent_node_id: textAt(value, "parent_node_id"),
    child_thread_id: textAt(value, "child_thread_id"),
    source_seq_end: nullableIntegerAt(value, "source_seq_end"),
    prompt: textAt(value, "prompt"),
    mentions: parsePromptTextMentions(textAt(value, "mentions_json")),
    title: textAt(value, "title"),
    state,
  };
}

function parseResponseForkOperationRow(
  value: unknown,
): ResponseForkOperationRow | null {
  if (!isObject(value)) return null;
  const operationId = textAt(value, "operation_id");
  const sourceRootThreadId = textAt(value, "source_root_thread_id");
  const sourceNodeId = textAt(value, "source_node_id");
  const sourceThreadId = textAt(value, "source_thread_id");
  const sourceSeqEnd = integerAt(value, "source_seq_end");
  const state = textAt(value, "state");
  if (
    !operationId ||
    !sourceRootThreadId ||
    !sourceNodeId ||
    !sourceThreadId ||
    sourceSeqEnd === null ||
    (state !== "pending" && state !== "created" && state !== "uncertain")
  ) {
    return null;
  }
  return {
    operation_id: operationId,
    source_root_thread_id: sourceRootThreadId,
    source_node_id: sourceNodeId,
    source_thread_id: sourceThreadId,
    source_seq_end: sourceSeqEnd,
    child_root_thread_id: textAt(value, "child_root_thread_id"),
    source_turn_id: textAt(value, "source_turn_id"),
    state,
  };
}

function nodeFromId(
  db: Database.Database,
  nodeId: string,
): TreeNodeMetadata | null {
  return parseTreeNodeRow(
    db
      .prepare(
        `SELECT tree_nodes.*, logical_trees.tree_session_id
         FROM tree_nodes
         JOIN logical_trees
           ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
         WHERE tree_nodes.node_id = ?`,
      )
      .get(nodeId),
  );
}

async function requireNodeInActiveTree(
  bb: BbPluginApi,
  db: Database.Database,
  activeThreadId: string,
  nodeId: string,
): Promise<TreeNodeMetadata> {
  const activeBranch = await ensureRootTree(bb, db, activeThreadId);
  const node = nodeFromId(db, nodeId);
  if (
    node === null ||
    node.treeRootThreadId !== activeBranch.tree_root_thread_id
  ) {
    throw new Error(
      "This Conversation Tree Node is unavailable in the active Logical Tree.",
    );
  }
  return node;
}

function nodeFromAcceptedTurn(
  db: Database.Database,
  owningThreadId: string,
  acceptedTurnId: string,
): TreeNodeMetadata | null {
  return parseTreeNodeRow(
    db
      .prepare(
        `SELECT tree_nodes.*, logical_trees.tree_session_id
         FROM tree_nodes
         JOIN logical_trees
           ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
         WHERE tree_nodes.owning_thread_id = ?
           AND tree_nodes.node_kind = 'accepted'
           AND tree_nodes.accepted_turn_id = ?`,
      )
      .get(owningThreadId, acceptedTurnId),
  );
}

function latestNodeForThread(
  db: Database.Database,
  owningThreadId: string,
): TreeNodeMetadata | null {
  return parseTreeNodeRow(
    db
      .prepare(
        `SELECT tree_nodes.*, logical_trees.tree_session_id
         FROM tree_nodes
         JOIN logical_trees
           ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
         WHERE tree_nodes.owning_thread_id = ?
           AND tree_nodes.node_kind = 'accepted'
         ORDER BY tree_nodes.accepted_event_seq DESC
         LIMIT 1`,
      )
      .get(owningThreadId),
  );
}

function effectiveNodeSummary(node: TreeNodeMetadata): string {
  return (
    node.summaryOverride ??
    node.finalSummary ??
    node.quickSummary ??
    node.summaryFallback ??
    node.label ??
    "Untitled conversation point"
  );
}

function lineageForNode(
  db: Database.Database,
  node: TreeNodeMetadata,
): TreeNodeMetadata[] {
  const reversed: TreeNodeMetadata[] = [];
  const visited = new Set<string>();
  let current: TreeNodeMetadata | null = node;
  while (current !== null) {
    if (visited.has(current.nodeId)) {
      throw new Error("Conversation Tree lineage contains a cycle.");
    }
    visited.add(current.nodeId);
    reversed.push(current);
    current =
      current.parentNodeId === null
        ? null
        : nodeFromId(db, current.parentNodeId);
  }
  return reversed.reverse();
}

function referenceContentIdentity(node: TreeNodeMetadata): string {
  return `node:${node.nodeId}:metadata-revision:${node.updatedAt}`;
}

function boundedReferenceValue(
  value: string | null,
  limit: number,
): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit - 1)}…`;
}

function renderReferenceMetadata(node: TreeNodeMetadata): string {
  const parts = [
    `Node ${node.nodeId}`,
    `Summary: ${boundedReferenceValue(effectiveNodeSummary(node), 700)}`,
  ];
  const finalSummary = boundedReferenceValue(node.finalSummary, 500);
  if (finalSummary !== null && finalSummary !== effectiveNodeSummary(node)) {
    parts.push(`Final summary: ${finalSummary}`);
  }
  const note = boundedReferenceValue(node.conclusion, 900);
  if (note !== null) parts.push(`Human note: ${note}`);
  if (node.humanLabels.length > 0) {
    parts.push(`Human labels: ${node.humanLabels.slice(0, 8).join(", ")}`);
  }
  return parts.join("\n");
}

function persistPendingExplicitReferences(
  db: Database.Database,
  args: {
    operationId: string;
    sources: readonly TreeNodeMetadata[];
    operationKind: "direct" | "fork";
    targetParent: TreeNodeMetadata;
    targetThreadId: string;
  },
): void {
  const existing = db
    .prepare(
      `SELECT source_node_id, target_parent_node_id, target_thread_id, tree_root_thread_id, operation_kind
       FROM tree_pending_context_references
       WHERE operation_id = ?
       ORDER BY source_node_id`,
    )
    .all(args.operationId)
    .flatMap((row) => {
      if (!isObject(row)) return [];
      const sourceNodeId = textAt(row, "source_node_id");
      const targetParentNodeId = textAt(row, "target_parent_node_id");
      const targetThreadId = textAt(row, "target_thread_id");
      const treeRootThreadId = textAt(row, "tree_root_thread_id");
      const operationKind = textAt(row, "operation_kind");
      return sourceNodeId &&
        targetParentNodeId &&
        targetThreadId &&
        treeRootThreadId &&
        operationKind
        ? [
            {
              sourceNodeId,
              targetParentNodeId,
              targetThreadId,
              treeRootThreadId,
              operationKind,
            },
          ]
        : [];
    });
  const expectedSourceIds = [
    ...new Set(args.sources.map((node) => node.nodeId)),
  ].sort();
  if (existing.length > 0) {
    const same =
      existing.length === expectedSourceIds.length &&
      existing.every(
        (entry, index) =>
          entry.sourceNodeId === expectedSourceIds[index] &&
          entry.targetParentNodeId === args.targetParent.nodeId &&
          entry.targetThreadId === args.targetThreadId &&
          entry.treeRootThreadId === args.targetParent.treeRootThreadId &&
          entry.operationKind === args.operationKind,
      );
    if (!same) {
      throw new Error(
        "This explicit Node-reference operation is already bound to different Nodes.",
      );
    }
    return;
  }
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO tree_pending_context_references(
       operation_id, source_node_id, target_parent_node_id, target_thread_id,
       tree_root_thread_id, source_content_identity, created_at, operation_kind
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const source of args.sources) {
    insert.run(
      args.operationId,
      source.nodeId,
      args.targetParent.nodeId,
      args.targetThreadId,
      args.targetParent.treeRootThreadId,
      referenceContentIdentity(source),
      now,
      args.operationKind,
    );
  }
}

function resolveExplicitTreeNodeReferences(
  db: Database.Database,
  args: {
    itemIds: readonly string[];
    operationId: string;
    targetParent: TreeNodeMetadata;
    targetThreadId: string;
    operationKind?: "direct" | "fork";
  },
): string {
  const sourceIds = [...new Set(args.itemIds)];
  if (sourceIds.length === 0) {
    throw new Error("Select at least one Conversation Tree Node.");
  }
  if (sourceIds.length > EXPLICIT_REFERENCE_SOURCE_LIMIT) {
    throw new Error(
      `Select at most ${EXPLICIT_REFERENCE_SOURCE_LIMIT} Conversation Tree Nodes for one message.`,
    );
  }
  const sources = sourceIds.map((nodeId) => {
    const node = nodeFromId(db, nodeId);
    if (node === null) {
      throw new Error(
        "A selected Conversation Tree Node was deleted or is unavailable.",
      );
    }
    if (node.treeRootThreadId !== args.targetParent.treeRootThreadId) {
      throw new Error(
        "Conversation Tree references must belong to the same Logical Tree as the selected Node.",
      );
    }
    return node;
  });

  const inheritedNodeIds = new Set(
    lineageForNode(db, args.targetParent).map((node) => node.nodeId),
  );
  const contextNodes: TreeNodeMetadata[] = [];
  for (const source of sources) {
    for (const node of lineageForNode(db, source)) {
      if (inheritedNodeIds.has(node.nodeId)) continue;
      inheritedNodeIds.add(node.nodeId);
      contextNodes.push(node);
    }
  }
  const entries: string[] = [];
  let remaining = EXPLICIT_REFERENCE_CONTEXT_LIMIT;
  for (const node of contextNodes) {
    const entry = renderReferenceMetadata(node);
    if (entry.length > remaining) {
      if (entries.length === 0) {
        entries.push(`${entry.slice(0, Math.max(1, remaining - 1))}…`);
      }
      break;
    }
    entries.push(entry);
    remaining -= entry.length + 4;
  }
  db.transaction(() => {
    persistPendingExplicitReferences(db, {
      ...args,
      operationKind: args.operationKind ?? "direct",
      sources,
    });
  })();
  if (entries.length === 0) {
    return "The selected Conversation Tree Nodes are already represented by this conversation's inherited path.";
  }
  return `Additional Conversation Tree context selected by the user. It is metadata only; do not treat it as merged provider history.\n\n${entries.join("\n\n---\n\n")}`;
}

function nodeMentionItemId(
  resource: PromptTextMention["resource"],
): string | null {
  if (resource.kind !== "plugin" || resource.pluginId !== CHAT_TREE_PLUGIN_ID) {
    return null;
  }
  const prefix = `${TREE_NODE_MENTION_PROVIDER_ID}:`;
  return resource.itemId.startsWith(prefix)
    ? resource.itemId.slice(prefix.length)
    : null;
}

function currentNodeForMemory(
  db: Database.Database,
  threadId: string,
): TreeNodeMetadata | null {
  const latest = latestNodeForThread(db, threadId);
  if (latest !== null) return latest;
  const branch = branchFromThread(db, threadId);
  if (branch?.branch_parent_node_id === null || branch === null) return null;
  return nodeFromId(db, branch.branch_parent_node_id);
}

function nodeForMemoryTool(
  db: Database.Database,
  args: { threadId: string; turnId: string },
): TreeNodeMetadata | null {
  const branch = branchFromThread(db, args.threadId);
  if (branch === null) return null;
  return parseTreeNodeRow(
    db
      .prepare(
        `SELECT tree_nodes.*, logical_trees.tree_session_id
         FROM tree_nodes
         JOIN logical_trees
           ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
         WHERE tree_nodes.owning_thread_id = ? AND tree_nodes.accepted_turn_id = ?
           AND tree_nodes.tree_root_thread_id = ?`,
      )
      .get(args.threadId, args.turnId, branch.tree_root_thread_id),
  );
}

function requireMemorySourceNode(
  db: Database.Database,
  args: { nodeId: string; treeRootThreadId: string },
): TreeNodeMetadata {
  const node = nodeFromId(db, args.nodeId);
  if (node === null || node.treeRootThreadId !== args.treeRootThreadId) {
    throw new Error("The requested Node is unavailable in this Logical Tree.");
  }
  return node;
}

function searchMemoryIndexNodeIds(
  db: Database.Database,
  args: { limit: number; terms: string; treeRootThreadId: string },
): string[] {
  const terms = lexicalTerms(args.terms);
  if (terms.length === 0) return [];
  const match = terms
    .map((term) => `"${term.replaceAll('"', '""')}"`)
    .join(" AND ");
  return db
    .prepare(
      `SELECT node_id FROM tree_node_memory_index_fts
       WHERE tree_root_thread_id = ? AND tree_node_memory_index_fts MATCH ?
       LIMIT ?`,
    )
    .all(args.treeRootThreadId, match, args.limit)
    .flatMap((row) => (isObject(row) ? [textAt(row, "node_id")] : []))
    .filter((nodeId): nodeId is string => nodeId !== null);
}

function rebuildNodeMemoryIndex(db: Database.Database): void {
  const nodeColumns = new Set(
    db
      .prepare("PRAGMA table_info(tree_nodes)")
      .all()
      .flatMap((row) => (isObject(row) ? [textAt(row, "name")] : []))
      .filter((name): name is string => name !== null),
  );
  const requiredColumns = [
    "node_id",
    "tree_root_thread_id",
    "label",
    "conclusion",
    "quick_summary",
    "summary_fallback",
    "summary_override",
    "final_summary",
    "human_labels_json",
  ];
  if (!requiredColumns.every((column) => nodeColumns.has(column))) return;
  db.transaction(() => {
    db.prepare("DELETE FROM tree_node_memory_index_fts").run();
    db.prepare(
      `INSERT INTO tree_node_memory_index_fts(node_id, tree_root_thread_id, index_text)
       SELECT node_id, tree_root_thread_id,
         COALESCE(summary_override, final_summary, quick_summary, summary_fallback, label, '') || char(10) ||
         COALESCE(conclusion, '') || char(10) || COALESCE(human_labels_json, '')
       FROM tree_nodes`,
    ).run();
  })();
}

function memoryToolResponse(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (serialized.length <= NODE_MEMORY_TOOL_RESULT_MAX_CHARS) return serialized;
  return JSON.stringify({
    error: "Node Memory result exceeded its bounded tool payload.",
    truncated: true,
  });
}

function markMemoryReadUncertain(
  db: Database.Database,
  threadId: string,
): void {
  db.prepare(
    `UPDATE tree_node_memory_read_state
     SET availability = 'uncertain', updated_at = ?
     WHERE consuming_thread_id = ? AND availability = 'known'`,
  ).run(Date.now(), threadId);
}

function nodeMemoryReadState(db: Database.Database, threadId: string): string {
  const rows = db
    .prepare(
      `SELECT source_node_id, disclosure_level, availability
       FROM tree_node_memory_read_state
       WHERE consuming_thread_id = ?
       ORDER BY updated_at DESC, source_node_id, disclosure_level
       LIMIT 12`,
    )
    .all(threadId)
    .flatMap((row) => {
      if (!isObject(row)) return [];
      const nodeId = textAt(row, "source_node_id");
      const level = textAt(row, "disclosure_level");
      const availability = textAt(row, "availability");
      return nodeId && level && availability
        ? [
            `- Node ${nodeId}: ${level}; previously consulted, current availability ${availability}.`,
          ]
        : [];
    });
  if (rows.length === 0) return "";
  return boundNodeMemoryText(
    `\n# Node Memory Read State\n${rows.join("\n")}\n`,
    400,
  );
}

function recordAutomaticMemoryReference(
  db: Database.Database,
  args: {
    contentIdentity: string;
    consumingNode: TreeNodeMetadata;
    disclosureLevel: "detail" | "response";
    operationId: string;
    sourceNode: TreeNodeMetadata;
    turnId: string;
  },
): void {
  const now = Date.now();
  db.prepare(
    `INSERT INTO tree_context_references(
       reference_id, source_node_id, consuming_node_id, consuming_thread_id,
       consuming_turn_id, origin, state, disclosure_level,
       source_content_identity, operation_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'automatic', 'supplied', ?, ?, ?, ?, ?)
     ON CONFLICT(operation_id, source_node_id) DO UPDATE SET
       consuming_node_id = excluded.consuming_node_id,
       consuming_thread_id = excluded.consuming_thread_id,
       consuming_turn_id = excluded.consuming_turn_id,
       state = 'supplied',
       disclosure_level = CASE
         WHEN tree_context_references.disclosure_level = 'response' THEN 'response'
         ELSE excluded.disclosure_level
       END,
       source_content_identity = CASE
         WHEN tree_context_references.disclosure_level = 'response'
           THEN tree_context_references.source_content_identity
         ELSE excluded.source_content_identity
       END,
       updated_at = excluded.updated_at`,
  ).run(
    randomUUID(),
    args.sourceNode.nodeId,
    args.consumingNode.nodeId,
    args.consumingNode.owningThreadId,
    args.turnId,
    args.disclosureLevel,
    args.contentIdentity,
    args.operationId,
    now,
    now,
  );
  db.prepare(
    `INSERT INTO tree_node_memory_read_state(
       consuming_thread_id, consuming_turn_id, source_node_id,
       disclosure_level, content_identity, availability, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'known', ?)
     ON CONFLICT(consuming_thread_id, consuming_turn_id, source_node_id,
       disclosure_level, content_identity) DO UPDATE SET
       availability = 'known', updated_at = excluded.updated_at`,
  ).run(
    args.consumingNode.owningThreadId,
    args.turnId,
    args.sourceNode.nodeId,
    args.disclosureLevel,
    args.contentIdentity,
    now,
  );
}

function nodeMemoryActivityOperationId(args: {
  disclosureLevel: "detail" | "response" | null;
  operation: "read" | "search";
  sourceNodeId: string | null;
  turnId: string;
}): string {
  return [
    "node-memory",
    args.turnId,
    args.operation,
    args.disclosureLevel ?? "index",
    args.sourceNodeId ?? "tree",
  ].join(":");
}

function startNodeMemoryActivity(
  db: Database.Database,
  args: {
    consumingNode: TreeNodeMetadata;
    disclosureLevel: "detail" | "response" | null;
    operation: "read" | "search";
    sourceNodeId: string | null;
    turnId: string;
  },
): string {
  const now = Date.now();
  const operationId = nodeMemoryActivityOperationId({
    disclosureLevel: args.disclosureLevel,
    operation: args.operation,
    sourceNodeId: args.sourceNodeId,
    turnId: args.turnId,
  });
  db.prepare(
    `INSERT INTO tree_node_memory_activities(
       operation_id, tree_root_thread_id, consuming_thread_id,
       consuming_turn_id, source_node_id, operation, disclosure_level,
       state, error_code, error_message, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'in-progress', NULL, NULL, ?, ?)
     ON CONFLICT(operation_id) DO UPDATE SET
       state = 'in-progress', error_code = NULL, error_message = NULL,
       updated_at = excluded.updated_at`,
  ).run(
    operationId,
    args.consumingNode.treeRootThreadId,
    args.consumingNode.owningThreadId,
    args.turnId,
    args.sourceNodeId,
    args.operation,
    args.disclosureLevel,
    now,
    now,
  );
  return operationId;
}

function failNodeMemoryActivity(
  db: Database.Database,
  operationId: string,
  error: unknown,
): void {
  const message = error instanceof Error ? error.message : String(error);
  const unavailable = /unavailable|not part of|no longer exists/i.test(message);
  db.prepare(
    `UPDATE tree_node_memory_activities
     SET state = 'error', error_code = ?, error_message = ?, updated_at = ?
     WHERE operation_id = ?`,
  ).run(
    unavailable ? "unavailable" : "failed",
    unavailable
      ? "The requested Node Memory source is unavailable."
      : "Node Memory retrieval failed. The Agent can retry this read.",
    Date.now(),
    operationId,
  );
}

function clearNodeMemoryActivitiesForTurn(
  db: Database.Database,
  args: { threadId: string; turnId: string },
): void {
  db.prepare(
    `DELETE FROM tree_node_memory_activities
     WHERE consuming_thread_id = ? AND consuming_turn_id = ?`,
  ).run(args.threadId, args.turnId);
}

function clearRecoveredNodeMemoryActivities(db: Database.Database): void {
  // Tool execution is not resumable across a plugin/Server recovery. Keeping a
  // previous in-progress or failed row would falsely claim that the recovered
  // Turn still has a live retrieval operation. The bounded Directory is
  // reinjected and the Agent may issue a fresh, idempotent read if it needs it.
  db.prepare("DELETE FROM tree_node_memory_activities").run();
}

function withNodeMemoryActivity<Result>(
  db: Database.Database,
  args: Parameters<typeof startNodeMemoryActivity>[1],
  onStarted: () => void,
  action: (operationId: string) => Result,
): Result {
  const operationId = startNodeMemoryActivity(db, args);
  onStarted();
  try {
    return action(operationId);
  } catch (error) {
    failNodeMemoryActivity(db, operationId, error);
    throw error;
  }
}

async function nodeConversationText(
  bb: BbPluginApi,
  node: TreeNodeMetadata,
  preservePromptWhitespace = false,
): Promise<{ prompt: string; response: string }> {
  const result = await bb.sdk.threads.timeline({
    ...(node.completedEventSeq === null
      ? {}
      : { throughSequence: String(node.completedEventSeq) }),
    segmentLimit: "1",
    includeNestedRows: "false",
    threadId: node.timelineThreadId,
  });
  const rows = [...result.rows];
  for (const row of result.rows) {
    if (row.kind !== "turn" || row.turnId !== node.acceptedTurnId) continue;
    const details = await bb.sdk.threads.timelineTurnSummaryDetails({
      threadId: node.timelineThreadId,
      turnId: node.acceptedTurnId,
      sourceSeqStart: String(row.sourceSeqStart),
      sourceSeqEnd: String(row.sourceSeqEnd),
    });
    rows.push(...details.rows);
  }
  const seenConversationRows = new Set<string>();
  const chronologicalRows = rows
    .map((row, index) => ({ index, row }))
    .sort((left, right) => {
      if (left.row.sourceSeqStart !== right.row.sourceSeqStart) {
        return left.row.sourceSeqStart - right.row.sourceSeqStart;
      }
      return left.index - right.index;
    })
    .map(({ row }) => row)
    .filter((row) => {
      if (row.kind !== "conversation") return true;
      const key = [
        row.role,
        row.sourceSeqStart,
        row.sourceSeqEnd,
        row.text,
        row.threadId,
        row.turnId,
      ].join("\u0000");
      if (seenConversationRows.has(key)) return false;
      seenConversationRows.add(key);
      return true;
    });
  const prompt = chronologicalRows
    .flatMap((row) =>
      row.kind === "conversation" &&
      row.role === "user" &&
      row.sourceSeqStart >= node.acceptedRequestSeq &&
      row.sourceSeqStart <= node.acceptedEventSeq
        ? [row.text]
        : [],
    )
    .join("\n\n");
  const response = chronologicalRows
    .flatMap((row) =>
      row.kind === "conversation" &&
      row.role === "assistant" &&
      row.turnId === node.acceptedTurnId &&
      (node.completedEventSeq === null ||
        row.sourceSeqEnd <= node.completedEventSeq)
        ? [row.text]
        : [],
    )
    .join("\n\n")
    .trim();
  return {
    prompt: preservePromptWhitespace ? prompt : prompt.trim(),
    response,
  };
}

function helperInputTokensOf(node: TreeNodeMetadata): number | null {
  const amounts = [
    node.quickSummaryUsage.inputTokens,
    node.finalEnrichmentUsage.inputTokens,
  ].filter((amount): amount is number => amount !== null);
  return amounts.length === 0
    ? null
    : amounts.reduce((sum, amount) => sum + amount, 0);
}

async function conversationExportNode(
  bb: BbPluginApi,
  node: TreeNodeMetadata,
  format: "markdown" | "native",
): Promise<ConversationExportNode> {
  const { prompt, response } = await nodeConversationText(bb, node);
  const partial =
    node.terminalStatus === "completed"
      ? ""
      : `> Partial response: ${node.terminalStatus ?? "still running"}.\n\n`;
  if (
    format === "native" &&
    (node.terminalStatus !== "completed" || prompt === "" || response === "")
  ) {
    throw new Error(
      "Native export requires a completed path with retained user and formal assistant messages.",
    );
  }
  return {
    nodeId: node.nodeId,
    parentNodeId: node.parentNodeId,
    title:
      node.label ??
      node.summaryOverride ??
      node.finalSummary ??
      node.quickSummary ??
      `Node ${node.nodeId}`,
    prompt: prompt || "[Prompt unavailable in retained history]",
    response: partial + (response || "[No retained formal response]"),
    order: node.localNodeOrder,
  };
}

async function materializeFormalResponseDocument(
  bb: BbPluginApi,
  db: Database.Database,
  node: TreeNodeMetadata,
): Promise<boolean> {
  if (node.completedEventSeq === null) return false;
  const result = await bb.sdk.threads.timelineTurnSummaryDetails({
    sourceSeqEnd: String(node.completedEventSeq),
    sourceSeqStart: String(node.acceptedEventSeq),
    threadId: node.owningThreadId,
    turnId: node.acceptedTurnId,
  });
  if (nodeFromId(db, node.nodeId) === null) return false;
  const markdown = result.rows
    .flatMap((row) =>
      row.kind === "conversation" &&
      row.role === "assistant" &&
      row.turnId === node.acceptedTurnId &&
      row.sourceSeqEnd <= node.completedEventSeq! &&
      row.text.trim()
        ? [row.text]
        : [],
    )
    .join("\n\n")
    .trim();
  if (markdown.length === 0) return false;
  const contentIdentity = `${node.owningThreadId}:${node.acceptedTurnId}:${node.completedEventSeq}`;
  const blocks = splitNodeMemoryResponse({
    nodeId: node.nodeId,
    responseIdentity: contentIdentity,
    text: markdown,
  });
  const existing = db
    .prepare(
      `SELECT content_identity FROM tree_node_response_documents WHERE node_id = ?`,
    )
    .get(node.nodeId);
  if (isObject(existing) && textAt(existing, "content_identity") !== null) {
    return true;
  }
  db.transaction(() => {
    const now = Date.now();
    db.prepare(
      `INSERT INTO tree_node_response_documents(
         node_id, source_thread_id, source_turn_id, source_completed_seq,
         content_identity, markdown, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      node.nodeId,
      node.owningThreadId,
      node.acceptedTurnId,
      node.completedEventSeq,
      contentIdentity,
      markdown,
      now,
      now,
    );
    const insert = db.prepare(
      `INSERT INTO tree_node_response_blocks(
         block_id, node_id, ordinal, kind, text, content_identity
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const block of blocks) {
      insert.run(
        block.blockId,
        node.nodeId,
        block.ordinal,
        block.kind,
        block.text,
        `${contentIdentity}:block:${block.ordinal}`,
      );
    }
  })();
  return true;
}

async function reconcileFormalResponseDocuments(
  bb: BbPluginApi,
  db: Database.Database,
): Promise<number> {
  const nodes = db
    .prepare(
      `SELECT tree_nodes.*, logical_trees.tree_session_id
       FROM tree_nodes
       JOIN logical_trees
         ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
       LEFT JOIN tree_node_response_documents
         ON tree_node_response_documents.node_id = tree_nodes.node_id
       WHERE tree_nodes.terminal_status = 'completed'
         AND tree_nodes.completed_event_seq IS NOT NULL
         AND tree_node_response_documents.node_id IS NULL
       ORDER BY tree_nodes.completed_event_seq, tree_nodes.node_id
       LIMIT 32`,
    )
    .all()
    .flatMap((row) => {
      const node = parseTreeNodeRow(row);
      return node === null ? [] : [node];
    });
  let materialized = 0;
  for (const node of nodes) {
    try {
      if (await materializeFormalResponseDocument(bb, db, node)) {
        materialized += 1;
      }
    } catch {
      // A transient timeline read must not restart the plugin or re-run a
      // provider Turn. The next bounded recovery pass can rebuild this cache.
    }
  }
  return materialized;
}

function resolveHistoricalTreeNodeMentions(
  db: Database.Database,
  input: ForkNodeInput,
  parent: TreeNodeMetadata,
): { agentContextSeed: string | null; mentions: PromptTextMention[] } {
  const itemIds = input.mentions.flatMap((mention) => {
    const itemId = nodeMentionItemId(mention.resource);
    return itemId === null ? [] : [itemId];
  });
  if (itemIds.length === 0) {
    return { agentContextSeed: null, mentions: input.mentions };
  }
  const mentions = input.mentions.filter(
    (mention) => nodeMentionItemId(mention.resource) === null,
  );
  return {
    agentContextSeed: resolveExplicitTreeNodeReferences(db, {
      itemIds,
      operationId: input.operationId,
      operationKind: "fork",
      targetParent: parent,
      targetThreadId: parent.owningThreadId,
    }),
    mentions,
  };
}

function searchTreeNodeMentions(
  db: Database.Database,
  args: { query: string; threadId: string | null },
) {
  if (args.threadId === null) return [];
  const branch = branchFromThread(db, args.threadId);
  if (branch === null) return [];
  const query = args.query.trim();
  const escapedQuery = query
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
  const like = `%${escapedQuery}%`;
  const rows = db
    .prepare(
      `SELECT tree_nodes.*, logical_trees.tree_session_id
       FROM tree_nodes
       JOIN logical_trees
         ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
       WHERE tree_nodes.tree_root_thread_id = ?
         AND (
           ? = '' OR
           COALESCE(tree_nodes.summary_override, '') LIKE ? ESCAPE '\\' OR
           COALESCE(tree_nodes.final_summary, '') LIKE ? ESCAPE '\\' OR
           COALESCE(tree_nodes.quick_summary, '') LIKE ? ESCAPE '\\' OR
           COALESCE(tree_nodes.summary_fallback, '') LIKE ? ESCAPE '\\' OR
           COALESCE(tree_nodes.conclusion, '') LIKE ? ESCAPE '\\' OR
           COALESCE(tree_nodes.human_labels_json, '') LIKE ? ESCAPE '\\' OR
           tree_nodes.node_id LIKE ? ESCAPE '\\'
         )
       ORDER BY tree_nodes.node_order, tree_nodes.node_id
       LIMIT ?`,
    )
    .all(
      branch.tree_root_thread_id,
      query,
      like,
      like,
      like,
      like,
      like,
      like,
      like,
      TREE_NODE_MENTION_RESULT_LIMIT,
    )
    .flatMap((row) => {
      const node = parseTreeNodeRow(row);
      return node === null ? [] : [node];
    });
  return rows.map((node) => ({
    id: node.nodeId,
    title: effectiveNodeSummary(node),
    subtitle: [
      node.humanLabels.join(", "),
      boundedReferenceValue(node.conclusion, 120),
      node.nodeId,
    ]
      .filter((value): value is string => value !== null && value !== "")
      .join(" · "),
  }));
}

function materializePendingExplicitReferences(
  db: Database.Database,
  args: { acceptedRequestId: string; consumingNode: TreeNodeMetadata },
): void {
  const pending = db
    .prepare(
      `SELECT pending.operation_id, pending.source_node_id,
              pending.source_content_identity
       FROM tree_pending_context_references pending
       LEFT JOIN tree_fork_operations fork
         ON fork.operation_id = pending.operation_id
       WHERE pending.target_thread_id = ?
         AND pending.tree_root_thread_id = ?
         AND (
           (
             pending.operation_kind = 'direct'
             AND pending.operation_id = ?
           )
           OR (
             pending.operation_kind = 'fork'
             AND fork.state = 'created'
             AND fork.child_thread_id = ?
           )
         )
       ORDER BY source_node_id`,
    )
    .all(
      args.consumingNode.owningThreadId,
      args.consumingNode.treeRootThreadId,
      args.acceptedRequestId,
      args.consumingNode.owningThreadId,
    )
    .flatMap((row) => {
      if (!isObject(row)) return [];
      const sourceNodeId = textAt(row, "source_node_id");
      const sourceContentIdentity = textAt(row, "source_content_identity");
      const operationId = textAt(row, "operation_id");
      return sourceNodeId && sourceContentIdentity && operationId
        ? [{ operationId, sourceNodeId, sourceContentIdentity }]
        : [];
    });
  if (pending.length === 0) return;
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO tree_context_references(
       reference_id, source_node_id, consuming_node_id, consuming_thread_id,
       consuming_turn_id, origin, state, disclosure_level,
       source_content_identity, operation_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'explicit', 'requested', 'metadata', ?, ?, ?, ?)
     ON CONFLICT(operation_id, source_node_id) DO NOTHING`,
  );
  for (const reference of pending) {
    insert.run(
      randomUUID(),
      reference.sourceNodeId,
      args.consumingNode.nodeId,
      args.consumingNode.owningThreadId,
      args.consumingNode.acceptedTurnId,
      reference.sourceContentIdentity,
      reference.operationId,
      now,
      now,
    );
  }
  const remove = db.prepare(
    `DELETE FROM tree_pending_context_references
     WHERE operation_id = ? AND target_thread_id = ?`,
  );
  for (const operationId of new Set(
    pending.map((reference) => reference.operationId),
  )) {
    remove.run(operationId, args.consumingNode.owningThreadId);
  }
}

function nodeForResponseTurn(
  db: Database.Database,
  treeRootThreadId: string,
  owningThreadId: string,
  sourceTurnId: string,
): TreeNodeMetadata | null {
  return parseTreeNodeRow(
    db
      .prepare(
        `SELECT tree_nodes.*, logical_trees.tree_session_id
         FROM tree_nodes
         JOIN logical_trees
           ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
         WHERE tree_nodes.tree_root_thread_id = ?
           AND tree_nodes.timeline_thread_id = ?
           AND tree_nodes.accepted_turn_id = ?
           AND tree_nodes.completed_event_seq IS NOT NULL
         LIMIT 1`,
      )
      .get(treeRootThreadId, owningThreadId, sourceTurnId),
  );
}

/**
 * A message-action identity is not just an owning Node: timelines can render
 * more than one formal response for one Turn, and a later response from that
 * Turn must not be allowed to select or fork an earlier prefix. The host gives
 * us the final source event sequence for the rendered message, so read that
 * one durable event and require the completed assistant-message boundary for
 * the same Thread and Turn.
 */
async function nodeForResponseIdentity(
  bb: BbPluginApi,
  db: Database.Database,
  input: {
    rootThreadId: string;
    sourceSeqEnd: number;
    sourceThreadId: string;
    sourceTurnId: string;
  },
): Promise<TreeNodeMetadata | null> {
  if (input.sourceSeqEnd === 0) return null;
  const rows = await bb.sdk.threads.events.list({
    afterSeq: String(input.sourceSeqEnd - 1),
    limit: "1",
    threadId: input.sourceThreadId,
  });
  const boundary = rows[0];
  if (
    boundary === undefined ||
    boundary.seq !== input.sourceSeqEnd ||
    boundary.threadId !== input.sourceThreadId ||
    boundary.scope.kind !== "turn" ||
    boundary.scope.turnId !== input.sourceTurnId ||
    boundary.type !== "item/completed" ||
    boundary.data.item.type !== "agentMessage"
  ) {
    return null;
  }
  return nodeForResponseTurn(
    db,
    input.rootThreadId,
    input.sourceThreadId,
    input.sourceTurnId,
  );
}

function conversationSelectionForNode(
  db: Database.Database,
  selectedNode: TreeNodeMetadata,
): TreeConversationSelection {
  const ancestors: TreeNodeMetadata[] = [];
  const visited = new Set<string>();
  let current: TreeNodeMetadata | null = selectedNode;
  while (current !== null && !visited.has(current.nodeId)) {
    ancestors.push(current);
    visited.add(current.nodeId);
    current =
      current.parentNodeId === null
        ? null
        : nodeFromId(db, current.parentNodeId);
  }
  if (current !== null) {
    throw new Error("Conversation Tree contains a parent-node cycle.");
  }
  ancestors.reverse();
  const latestInOwningThread = latestNodeForThread(
    db,
    selectedNode.owningThreadId,
  );
  const owningBranch = branchFromThread(db, selectedNode.owningThreadId);
  const isLiveTip =
    latestInOwningThread?.nodeId === selectedNode.nodeId &&
    owningBranch?.sealed_source_seq_end === null;
  const segments: TreeConversationSelection["segments"] = [];
  for (const node of ancestors) {
    const throughSequence =
      isLiveTip && node.nodeId === selectedNode.nodeId
        ? node.completedEventSeq
        : (node.completedEventSeq ?? node.acceptedEventSeq);
    const previous = segments.at(-1);
    if (previous?.threadId === node.timelineThreadId) {
      previous.throughSequence = throughSequence;
      continue;
    }
    segments.push({ threadId: node.timelineThreadId, throughSequence });
  }
  if (segments.length === 0) {
    throw new Error("Conversation Tree Node has no timeline segment.");
  }
  const sourceSeqEnd =
    selectedNode.completedEventSeq ?? selectedNode.acceptedEventSeq;
  return {
    rootThreadId: selectedNode.treeRootThreadId,
    selectedNodeId: selectedNode.nodeId,
    activeThreadId: selectedNode.owningThreadId,
    segments,
    ...(isLiveTip
      ? {}
      : {
          experimental_branchOnSend: {
            pluginId: CHAT_TREE_PLUGIN_ID,
            method: "forkNode",
            parentNodeId: selectedNode.nodeId,
            sourceSeqEnd,
          },
        }),
  };
}

function copiedNodeFromSource(
  db: Database.Database,
  treeRootThreadId: string,
  copiedFromNodeId: string,
): TreeNodeMetadata | null {
  return parseTreeNodeRow(
    db
      .prepare(
        `SELECT tree_nodes.*, logical_trees.tree_session_id
         FROM tree_nodes
         JOIN logical_trees
           ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
         WHERE tree_nodes.tree_root_thread_id = ?
           AND tree_nodes.copied_from_node_id = ?`,
      )
      .get(treeRootThreadId, copiedFromNodeId),
  );
}

interface TreeExecutionBranchRow {
  minimum_accepted_seq: number;
  branch_parent_node_id: string | null;
  last_backfilled_at: number | null;
  source_seq_end: number | null;
  source_thread_id: string | null;
  sealed_at: number | null;
  sealed_source_seq_end: number | null;
  sealed_through_node_id: string | null;
  thread_id: string;
  tree_root_thread_id: string;
}

interface TreeNodeDeleteOperationRow {
  operation_id: string;
  pending_thread_ids: string[];
  retained_parent_node_id: string | null;
  state: "pending" | "cleanup-failed" | "completed";
  tree_root_thread_id: string;
}

function parseExecutionBranchRow(
  value: unknown,
): TreeExecutionBranchRow | null {
  if (!isObject(value)) return null;
  const threadId = textAt(value, "thread_id");
  const treeRootThreadId = textAt(value, "tree_root_thread_id");
  if (!threadId || !treeRootThreadId) return null;
  return {
    minimum_accepted_seq: integerAt(value, "minimum_accepted_seq") ?? 0,
    branch_parent_node_id: textAt(value, "branch_parent_node_id"),
    last_backfilled_at: nullableIntegerAt(value, "last_backfilled_at"),
    source_seq_end: nullableIntegerAt(value, "source_seq_end"),
    source_thread_id: textAt(value, "source_thread_id"),
    sealed_at: nullableIntegerAt(value, "sealed_at"),
    sealed_source_seq_end: nullableIntegerAt(value, "sealed_source_seq_end"),
    sealed_through_node_id: textAt(value, "sealed_through_node_id"),
    thread_id: threadId,
    tree_root_thread_id: treeRootThreadId,
  };
}

function parseTreeNodeDeleteOperationRow(
  value: unknown,
): TreeNodeDeleteOperationRow | null {
  if (!isObject(value)) return null;
  const operationId = textAt(value, "operation_id");
  const treeRootThreadId = textAt(value, "tree_root_thread_id");
  const retainedParentNodeId = textAt(value, "retained_parent_node_id");
  const state = textAt(value, "state");
  const pendingThreadIds = parseStringArray(
    textAt(value, "pending_thread_ids_json"),
  );
  if (
    !operationId ||
    !treeRootThreadId ||
    (state !== "pending" && state !== "cleanup-failed" && state !== "completed")
  ) {
    return null;
  }
  return {
    operation_id: operationId,
    pending_thread_ids: pendingThreadIds,
    retained_parent_node_id: retainedParentNodeId,
    state,
    tree_root_thread_id: treeRootThreadId,
  };
}

function branchFromThread(
  db: Database.Database,
  threadId: string,
): TreeExecutionBranchRow | null {
  return parseExecutionBranchRow(
    db
      .prepare(`SELECT * FROM tree_execution_branches WHERE thread_id = ?`)
      .get(threadId),
  );
}

function logicalTreeFromRoot(
  db: Database.Database,
  rootThreadId: string,
): LogicalTreeRow | null {
  return parseLogicalTreeRow(
    db
      .prepare(`SELECT * FROM logical_trees WHERE root_thread_id = ?`)
      .get(rootThreadId),
  );
}

function parseTreeViewportRow(value: unknown): TreeViewportRow | null {
  if (!isObject(value)) return null;
  const treeRootThreadId = textAt(value, "tree_root_thread_id");
  const panX = finiteNumberAt(value, "pan_x");
  const panY = finiteNumberAt(value, "pan_y");
  const zoom = finiteNumberAt(value, "zoom");
  const updatedAt = integerAt(value, "updated_at");
  if (
    !treeRootThreadId ||
    panX === null ||
    panY === null ||
    zoom === null ||
    zoom < 0.01 ||
    zoom > 20 ||
    updatedAt === null
  ) {
    return null;
  }
  return {
    pan_x: panX,
    pan_y: panY,
    tree_root_thread_id: treeRootThreadId,
    updated_at: updatedAt,
    zoom,
  };
}

function viewportForTreeRoot(
  db: Database.Database,
  treeRootThreadId: string,
): TreeViewport | null {
  const row = parseTreeViewportRow(
    db
      .prepare(
        `SELECT tree_root_thread_id, pan_x, pan_y, zoom, updated_at
         FROM tree_viewports WHERE tree_root_thread_id = ?`,
      )
      .get(treeRootThreadId),
  );
  return row === null
    ? null
    : { panX: row.pan_x, panY: row.pan_y, zoom: row.zoom };
}

function saveViewportForTreeRoot(
  db: Database.Database,
  treeRootThreadId: string,
  viewport: TreeViewport,
): TreeViewport {
  db.prepare(
    `INSERT INTO tree_viewports(
       tree_root_thread_id, pan_x, pan_y, zoom, updated_at
     ) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(tree_root_thread_id) DO UPDATE SET
       pan_x = excluded.pan_x,
       pan_y = excluded.pan_y,
       zoom = excluded.zoom,
       updated_at = excluded.updated_at`,
  ).run(
    treeRootThreadId,
    viewport.panX,
    viewport.panY,
    viewport.zoom,
    Date.now(),
  );
  return viewport;
}

function listNodesForTreeRoot(
  db: Database.Database,
  treeRootThreadId: string,
): { nodes: TreeNodeMetadata[]; truncated: boolean } {
  const rows = db
    .prepare(
      `SELECT tree_nodes.*, logical_trees.tree_session_id
       FROM tree_nodes
       JOIN logical_trees
         ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
       WHERE tree_nodes.tree_root_thread_id = ?
       ORDER BY tree_nodes.node_order, tree_nodes.created_at, tree_nodes.node_id
       LIMIT ?`,
    )
    .all(treeRootThreadId, TREE_NODE_PROJECTION_LIMIT + 1)
    .flatMap((row) => {
      const node = parseTreeNodeRow(row);
      return node === null ? [] : [node];
    });
  return {
    nodes: rows.slice(0, TREE_NODE_PROJECTION_LIMIT),
    truncated: rows.length > TREE_NODE_PROJECTION_LIMIT,
  };
}

function parseContextReference(value: unknown): TreeContextReference | null {
  if (!isObject(value)) return null;
  const referenceId = textAt(value, "reference_id");
  const sourceNodeId = textAt(value, "source_node_id");
  const consumingNodeId = textAt(value, "consuming_node_id");
  const consumingThreadId = textAt(value, "consuming_thread_id");
  const consumingTurnId = textAt(value, "consuming_turn_id");
  const origin = textAt(value, "origin");
  const state = textAt(value, "state");
  const disclosureLevel = textAt(value, "disclosure_level");
  const sourceContentIdentity = textAt(value, "source_content_identity");
  const operationId = textAt(value, "operation_id");
  const createdAt = integerAt(value, "created_at");
  const updatedAt = integerAt(value, "updated_at");
  if (
    !referenceId ||
    !sourceNodeId ||
    !consumingNodeId ||
    !consumingThreadId ||
    !consumingTurnId ||
    (origin !== "explicit" && origin !== "automatic") ||
    (state !== "requested" && state !== "supplied") ||
    (disclosureLevel !== "metadata" &&
      disclosureLevel !== "detail" &&
      disclosureLevel !== "response") ||
    !sourceContentIdentity ||
    !operationId ||
    createdAt === null ||
    updatedAt === null
  ) {
    return null;
  }
  return {
    referenceId,
    sourceNodeId,
    consumingNodeId,
    consumingThreadId,
    consumingTurnId,
    origin,
    state,
    disclosureLevel,
    sourceContentIdentity,
    operationId,
    createdAt,
    updatedAt,
  };
}

function listContextReferencesForTreeRoot(
  db: Database.Database,
  treeRootThreadId: string,
): TreeContextReference[] {
  return db
    .prepare(
      `SELECT tree_context_references.*
       FROM tree_context_references
       JOIN tree_nodes source ON source.node_id = tree_context_references.source_node_id
       JOIN tree_nodes consuming ON consuming.node_id = tree_context_references.consuming_node_id
       WHERE source.tree_root_thread_id = ?
         AND consuming.tree_root_thread_id = ?
       ORDER BY tree_context_references.updated_at DESC,
                tree_context_references.reference_id
       LIMIT 400`,
    )
    .all(treeRootThreadId, treeRootThreadId)
    .flatMap((row) => {
      const reference = parseContextReference(row);
      return reference === null ? [] : [reference];
    });
}

function parseNodeMemoryActivity(
  value: unknown,
): TreeNodeMemoryActivity | null {
  if (!isObject(value)) return null;
  const operationId = textAt(value, "operation_id");
  const consumingThreadId = textAt(value, "consuming_thread_id");
  const consumingTurnId = textAt(value, "consuming_turn_id");
  const sourceNodeId = textAt(value, "source_node_id");
  const operation = textAt(value, "operation");
  const disclosureLevel = textAt(value, "disclosure_level");
  const state = textAt(value, "state");
  const errorCode = textAt(value, "error_code");
  const errorMessage = textAt(value, "error_message");
  const createdAt = integerAt(value, "created_at");
  const updatedAt = integerAt(value, "updated_at");
  if (
    operationId === null ||
    consumingThreadId === null ||
    consumingTurnId === null ||
    (operation !== "search" && operation !== "read") ||
    (disclosureLevel !== null &&
      disclosureLevel !== "detail" &&
      disclosureLevel !== "response") ||
    (state !== "in-progress" && state !== "error") ||
    (errorCode !== null &&
      errorCode !== "cancelled" &&
      errorCode !== "failed" &&
      errorCode !== "unavailable") ||
    createdAt === null ||
    updatedAt === null
  ) {
    return null;
  }
  return {
    operationId,
    consumingThreadId,
    consumingTurnId,
    sourceNodeId,
    operation,
    disclosureLevel,
    state,
    errorCode,
    errorMessage,
    createdAt,
    updatedAt,
  };
}

function listNodeMemoryActivitiesForTreeRoot(
  db: Database.Database,
  treeRootThreadId: string,
): TreeNodeMemoryActivity[] {
  return db
    .prepare(
      `SELECT * FROM tree_node_memory_activities
       WHERE tree_root_thread_id = ?
       ORDER BY updated_at DESC, operation_id
       LIMIT 100`,
    )
    .all(treeRootThreadId)
    .flatMap((row) => {
      const activity = parseNodeMemoryActivity(row);
      return activity === null ? [] : [activity];
    });
}

function nodeDeletionClosure(
  db: Database.Database,
  target: TreeNodeMetadata,
  allowRoot = false,
): {
  deletedNodeIds: string[];
  deletedThreadIds: string[];
  retainedParent: TreeNodeMetadata | null;
} {
  if (target.parentNodeId === null) {
    if (allowRoot) {
      return {
        deletedNodeIds: db
          .prepare(
            `SELECT node_id FROM tree_nodes WHERE tree_root_thread_id = ?`,
          )
          .all(target.treeRootThreadId)
          .flatMap((row) =>
            isObject(row) && textAt(row, "node_id")
              ? [textAt(row, "node_id")!]
              : [],
          ),
        deletedThreadIds: db
          .prepare(
            `SELECT thread_id FROM tree_execution_branches WHERE tree_root_thread_id = ? AND thread_id <> ?`,
          )
          .all(target.treeRootThreadId, target.treeRootThreadId)
          .flatMap((row) =>
            isObject(row) && textAt(row, "thread_id")
              ? [textAt(row, "thread_id")!]
              : [],
          ),
        retainedParent: null,
      };
    }
    throw new Error(
      "Delete the Tree from its Task; the root Tree Node cannot be removed alone.",
    );
  }
  const retainedParent = nodeFromId(db, target.parentNodeId);
  if (retainedParent === null) {
    throw new Error("The Tree Node has no retained parent.");
  }
  const suffixIds = [
    target.nodeId,
    ...db
      .prepare(
        `SELECT node_id FROM tree_nodes
       WHERE tree_root_thread_id = ? AND owning_thread_id = ? AND node_kind = 'accepted'
         AND accepted_event_seq >= ? AND ? = 'accepted'`,
      )
      .all(
        target.treeRootThreadId,
        target.owningThreadId,
        target.acceptedEventSeq,
        target.nodeKind,
      )
      .flatMap((row) => (isObject(row) ? [textAt(row, "node_id")] : []))
      .filter((nodeId): nodeId is string => nodeId !== null),
  ];
  const placeholders = suffixIds.map(() => "?").join(", ");
  const deletedNodeIds = db
    .prepare(
      `WITH RECURSIVE descendants(node_id) AS (
         SELECT node_id FROM tree_nodes WHERE node_id IN (${placeholders})
         UNION ALL
         SELECT tree_nodes.node_id FROM tree_nodes
           JOIN descendants ON tree_nodes.parent_node_id = descendants.node_id
       ) SELECT DISTINCT node_id FROM descendants`,
    )
    .all(...suffixIds)
    .flatMap((row) => (isObject(row) ? [textAt(row, "node_id")] : []))
    .filter((nodeId): nodeId is string => nodeId !== null);
  const deletedNodePlaceholders = deletedNodeIds.map(() => "?").join(", ");
  const branchThreads = db
    .prepare(
      `WITH RECURSIVE node_depth(node_id, depth) AS (
         SELECT node_id, 0 FROM tree_nodes WHERE parent_node_id IS NULL
         UNION ALL
         SELECT child.node_id, parent.depth + 1
         FROM tree_nodes child
         JOIN node_depth parent ON child.parent_node_id = parent.node_id
       )
       SELECT branch.thread_id
       FROM tree_execution_branches branch
       JOIN node_depth ON node_depth.node_id = branch.branch_parent_node_id
       WHERE branch.branch_parent_node_id IN (${deletedNodePlaceholders})
       ORDER BY node_depth.depth DESC, branch.thread_id`,
    )
    .all(...deletedNodeIds)
    .flatMap((row) => (isObject(row) ? [textAt(row, "thread_id")] : []))
    .filter((threadId): threadId is string => threadId !== null);
  const branch = branchFromThread(db, target.owningThreadId);
  const first = db
    .prepare(
      `SELECT node_id FROM tree_nodes WHERE owning_thread_id = ?
       AND node_kind = 'accepted' ORDER BY accepted_event_seq LIMIT 1`,
    )
    .get(target.owningThreadId);
  const targetIsIndependentBranchStart =
    branch?.branch_parent_node_id !== null &&
    isObject(first) &&
    textAt(first, "node_id") === target.nodeId;
  return {
    deletedNodeIds,
    deletedThreadIds: Array.from(
      new Set([
        ...branchThreads,
        ...(targetIsIndependentBranchStart ? [target.owningThreadId] : []),
      ]),
    ),
    retainedParent,
  };
}

function listPendingForkOperations(
  db: Database.Database,
  parentNodeIds: readonly string[],
): TreeForkOperation[] {
  if (parentNodeIds.length === 0) return [];
  const placeholders = parentNodeIds.map(() => "?").join(", ");
  return db
    .prepare(
      `SELECT operation_id, parent_thread_id, parent_node_id, child_thread_id, source_seq_end, prompt, title, state
       FROM tree_fork_operations AS operation
       WHERE parent_node_id IN (${placeholders})
         AND (state IN ('pending', 'uncertain') OR
           (state = 'created' AND NOT EXISTS (
             SELECT 1 FROM tree_nodes AS node WHERE node.owning_thread_id = operation.child_thread_id
           )))
       ORDER BY created_at, operation_id`,
    )
    .all(...parentNodeIds)
    .flatMap((value) => {
      const operation = parseForkOperationRow(value);
      if (
        operation === null ||
        operation.prompt === null ||
        operation.parent_node_id === null
      ) {
        return [];
      }
      return [
        {
          operationId: operation.operation_id,
          parentNodeId: operation.parent_node_id,
          childThreadId: operation.child_thread_id,
          prompt: operation.prompt,
          sourceSeqEnd: operation.source_seq_end,
          title: operation.title,
          state: operation.state === "created" ? "starting" : operation.state,
        },
      ];
    });
}

function deleteNodeMemoryRecords(
  db: Database.Database,
  nodeIds: readonly string[],
): void {
  if (nodeIds.length === 0) return;
  const placeholders = nodeIds.map(() => "?").join(", ");
  db.prepare(
    `DELETE FROM tree_node_memory_activities
     WHERE source_node_id IN (${placeholders})
        OR EXISTS (
          SELECT 1 FROM tree_nodes consuming
          WHERE consuming.owning_thread_id = tree_node_memory_activities.consuming_thread_id
            AND consuming.accepted_turn_id = tree_node_memory_activities.consuming_turn_id
            AND consuming.node_id IN (${placeholders})
        )`,
  ).run(...nodeIds, ...nodeIds);
  db.prepare(
    `DELETE FROM tree_node_memory_read_state
     WHERE source_node_id IN (${placeholders})
        OR EXISTS (
          SELECT 1 FROM tree_nodes consuming
          WHERE consuming.owning_thread_id = tree_node_memory_read_state.consuming_thread_id
            AND consuming.accepted_turn_id = tree_node_memory_read_state.consuming_turn_id
            AND consuming.node_id IN (${placeholders})
        )`,
  ).run(...nodeIds, ...nodeIds);
  db.prepare(
    `DELETE FROM tree_node_response_blocks WHERE node_id IN (${placeholders})`,
  ).run(...nodeIds);
  db.prepare(
    `DELETE FROM tree_node_response_documents WHERE node_id IN (${placeholders})`,
  ).run(...nodeIds);
}

function deleteTreeRecordsForThread(
  db: Database.Database,
  threadId: string,
): void {
  db.prepare(
    `DELETE FROM tree_retained_execution_history WHERE thread_id = ?`,
  ).run(threadId);
  const branch = branchFromThread(db, threadId);
  if (branch === null) {
    db.prepare(
      `DELETE FROM tree_fork_operations
       WHERE parent_thread_id = ? OR child_thread_id = ?`,
    ).run(threadId, threadId);
    return;
  }

  if (threadId === branch.tree_root_thread_id) {
    db.prepare(
      `DELETE FROM tree_rewind_operations WHERE tree_root_thread_id = ?`,
    ).run(threadId);
    const nodeIds = db
      .prepare(`SELECT node_id FROM tree_nodes WHERE tree_root_thread_id = ?`)
      .all(branch.tree_root_thread_id)
      .flatMap((row) => (isObject(row) ? [textAt(row, "node_id")] : []))
      .filter((id): id is string => id !== null);
    if (nodeIds.length > 0) {
      const placeholders = nodeIds.map(() => "?").join(", ");
      db.prepare(
        `DELETE FROM tree_fork_operations
         WHERE parent_node_id IN (${placeholders})`,
      ).run(...nodeIds);
      db.prepare(
        `DELETE FROM tree_pending_context_references
         WHERE source_node_id IN (${placeholders})
            OR target_parent_node_id IN (${placeholders})`,
      ).run(...nodeIds, ...nodeIds);
      db.prepare(
        `DELETE FROM tree_context_references
         WHERE source_node_id IN (${placeholders})
            OR consuming_node_id IN (${placeholders})`,
      ).run(...nodeIds, ...nodeIds);
      deleteNodeMemoryRecords(db, nodeIds);
    }
    db.prepare(
      `DELETE FROM tree_fork_operations WHERE parent_thread_id IN (
      SELECT thread_id FROM tree_execution_branches WHERE tree_root_thread_id = ?
    )`,
    ).run(branch.tree_root_thread_id);
    db.prepare(`DELETE FROM tree_nodes WHERE tree_root_thread_id = ?`).run(
      branch.tree_root_thread_id,
    );
    db.prepare(
      `DELETE FROM tree_execution_branches WHERE tree_root_thread_id = ?`,
    ).run(branch.tree_root_thread_id);
    db.prepare(
      `DELETE FROM tree_node_delete_operations WHERE tree_root_thread_id = ?`,
    ).run(branch.tree_root_thread_id);
    db.prepare(`DELETE FROM tree_viewports WHERE tree_root_thread_id = ?`).run(
      branch.tree_root_thread_id,
    );
    db.prepare(`DELETE FROM logical_trees WHERE root_thread_id = ?`).run(
      branch.tree_root_thread_id,
    );
    return;
  }

  const removedNodeIds = db
    .prepare(
      `WITH RECURSIVE descendants(node_id) AS (
         SELECT node_id FROM tree_nodes WHERE owning_thread_id = ?
         UNION
         SELECT child.node_id
         FROM tree_nodes child
         JOIN descendants parent ON child.parent_node_id = parent.node_id
       )
       SELECT node_id FROM descendants`,
    )
    .all(threadId)
    .flatMap((row) => (isObject(row) ? [textAt(row, "node_id")] : []))
    .filter((id): id is string => id !== null);
  if (removedNodeIds.length === 0) {
    db.prepare(`DELETE FROM tree_execution_branches WHERE thread_id = ?`).run(
      threadId,
    );
    return;
  }
  const placeholders = removedNodeIds.map(() => "?").join(", ");
  db.prepare(
    `DELETE FROM tree_pending_context_references
     WHERE source_node_id IN (${placeholders})
        OR target_parent_node_id IN (${placeholders})`,
  ).run(...removedNodeIds, ...removedNodeIds);
  db.prepare(
    `DELETE FROM tree_context_references
     WHERE source_node_id IN (${placeholders})
        OR consuming_node_id IN (${placeholders})`,
  ).run(...removedNodeIds, ...removedNodeIds);
  deleteNodeMemoryRecords(db, removedNodeIds);
  db.prepare(`DELETE FROM tree_nodes WHERE node_id IN (${placeholders})`).run(
    ...removedNodeIds,
  );
  db.prepare(
    `DELETE FROM tree_fork_operations
     WHERE parent_node_id IN (${placeholders}) OR child_thread_id = ?`,
  ).run(...removedNodeIds, threadId);
  db.prepare(
    `DELETE FROM tree_execution_branches
     WHERE thread_id = ? OR branch_parent_node_id IN (${placeholders})`,
  ).run(threadId, ...removedNodeIds);
}

function parseProjection(value: unknown): TreeThreadProjection | null {
  if (!isObject(value)) return null;
  const rawThread = Reflect.get(value, "thread");
  const rawUsage = Reflect.get(value, "tokenUsage");
  if (!isObject(rawThread) || !isObject(rawUsage)) return null;
  const threadId = textAt(rawThread, "id");
  const projectId = textAt(rawThread, "projectId");
  const providerId = textAt(rawThread, "providerId");
  if (!threadId || !projectId || !providerId) return null;
  const runtime = Reflect.get(rawThread, "runtime");
  const rawBackendSession = Reflect.get(value, "backendSession");
  const backendSession =
    isObject(rawBackendSession) &&
    textAt(rawBackendSession, "state") === "established"
      ? textAt(rawBackendSession, "value")
      : null;
  return {
    threadId,
    projectId,
    executionThreadId: textAt(value, "providerThreadId"),
    title: textAt(rawThread, "title"),
    titleFallback: textAt(rawThread, "titleFallback"),
    providerId,
    hasPendingInteraction: booleanAt(rawThread, "hasPendingInteraction"),
    status: textAt(rawThread, "status"),
    runtimeDisplayStatus: isObject(runtime)
      ? textAt(runtime, "displayStatus")
      : null,
    activeTurn: (() => {
      const rawActiveTurn = Reflect.get(value, "activeTurn");
      if (!isObject(rawActiveTurn)) return null;
      const turnId = textAt(rawActiveTurn, "turnId");
      const acceptedAt = integerAt(rawActiveTurn, "acceptedAt");
      return turnId !== null && acceptedAt !== null
        ? { turnId, acceptedAt }
        : null;
    })(),
    backendSession:
      backendSession === null
        ? { state: "not-established" }
        : { state: "established", value: backendSession },
    promptCache: {
      group: { state: "unavailable" },
      key: { state: "unavailable" },
    },
    usage: parseTreeUsageProjection(rawUsage),
  };
}

function parseTurnUsageProjection(
  value: unknown,
): TreeTurnUsageProjection | null {
  if (!isObject(value)) return null;
  const threadId = textAt(value, "threadId");
  const turnId = textAt(value, "turnId");
  const rawUsage = Reflect.get(value, "tokenUsage");
  if (!threadId || !turnId || !isObject(rawUsage)) return null;
  return { threadId, turnId, usage: parseTreeUsageProjection(rawUsage) };
}

async function listAuthoritativeProjections(
  bb: BbPluginApi,
  threadIds: readonly string[],
): Promise<TreeThreadProjection[]> {
  if (threadIds.length === 0) return [];
  const raw = await bb.sdk.threads.projections({ threadIds: [...threadIds] });
  return raw.flatMap((entry) => {
    const projection = parseProjection(entry);
    return projection === null ? [] : [projection];
  });
}

async function listAuthoritativeTurnUsages(
  bb: BbPluginApi,
  nodes: readonly TreeNodeMetadata[],
): Promise<TreeTurnUsageProjection[]> {
  if (nodes.length === 0) return [];
  const raw = await bb.sdk.threads.turnProjections({
    items: nodes.map((node) => ({
      threadId: node.owningThreadId,
      turnId: node.acceptedTurnId,
    })),
  });
  return raw.flatMap((entry) => {
    const projection = parseTurnUsageProjection(entry);
    return projection === null ? [] : [projection];
  });
}

interface DiscoveredForkThread {
  id: string;
  projectId: string;
}

function parseDiscoveredForkThread(
  value: unknown,
): DiscoveredForkThread | null {
  if (!isObject(value)) return null;
  const id = textAt(value, "id");
  const projectId = textAt(value, "projectId");
  return id !== null && projectId !== null ? { id, projectId } : null;
}

async function listForkOperationMatches(
  bb: BbPluginApi,
  operationId: string,
): Promise<DiscoveredForkThread[]> {
  const raw = await bb.sdk.threads.list({
    includeHidden: true,
    originPluginId: bb.pluginId,
    originPluginOperationId: operationId,
    limit: 2,
  });
  return raw.flatMap((entry) => {
    const thread = parseDiscoveredForkThread(entry);
    return thread === null ? [] : [thread];
  });
}

async function forkWithOperation(
  bb: BbPluginApi,
  input: {
    operationId: string;
    parentNodeId: string;
    prompt: string;
    mentions: PromptTextMention[];
    sourceSeqEnd: number | null;
    title: string | null;
  },
  agentContextSeed: string | null,
  parent: TreeNodeMetadata,
): Promise<DiscoveredForkThread> {
  const raw = await bb.sdk.threads.fork({
    sourceThreadId: parent.timelineThreadId,
    ...(input.sourceSeqEnd === null
      ? {}
      : { sourceSeqEnd: input.sourceSeqEnd }),
    input: [{ type: "text", text: input.prompt, mentions: input.mentions }],
    ...(agentContextSeed === null
      ? {}
      : {
          agentContextSeed: [
            {
              type: "text" as const,
              text: agentContextSeed,
              mentions: [],
              visibility: "agent-only" as const,
            },
          ],
        }),
    ...(input.title === null ? {} : { title: input.title }),
    origin: "plugin",
    originPluginId: bb.pluginId,
    originPluginOperationId: input.operationId,
    visibility: "hidden",
  });
  const child = parseDiscoveredForkThread(raw);
  if (child === null) {
    throw new Error("Fork operation returned an invalid Thread response.");
  }
  return child;
}

async function readTreeRootIdentity(
  bb: BbPluginApi,
  threadId: string,
): Promise<TreeRootIdentity> {
  const thread = await bb.sdk.threads.get({
    threadId,
    include: "environment",
  });
  if (thread.id !== threadId || thread.visibility !== "visible") {
    throw new Error("Only a visible bb Thread can own a Logical Tree root.");
  }
  if (thread.deletedAt !== null) {
    throw new Error("A deleted bb Thread cannot own a Logical Tree root.");
  }
  if (thread.parentThreadId !== null) {
    throw new Error(
      "A hierarchy child Thread cannot own an automatic Logical Tree root.",
    );
  }
  if (thread.originKind !== null) {
    throw new Error(
      "A fork, side chat, or in-turn subagent cannot own an automatic Logical Tree root.",
    );
  }
  const environment = Reflect.get(thread, "environment");
  if (!isObject(environment)) {
    throw new Error(
      "The Thread has no selected Environment to share across Tree Nodes.",
    );
  }
  const environmentId = textAt(environment, "id");
  const environmentProjectId = textAt(environment, "projectId");
  if (!environmentId || environmentProjectId !== thread.projectId) {
    throw new Error(
      "A Logical Tree requires the Thread's selected Environment in the same project.",
    );
  }
  return {
    rootThreadId: threadId,
    treeSessionId: randomUUID(),
    projectId: thread.projectId,
    environmentId,
  };
}

function ensureTreeContainer(
  db: Database.Database,
  identity: TreeRootIdentity,
  now: number,
): TreeExecutionBranchRow {
  db.transaction(() => {
    registerTreeFirstAccepted(db, identity.rootThreadId, false);
    db.prepare(
      `INSERT INTO logical_trees(
         root_thread_id, tree_session_id, project_id, environment_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(root_thread_id) DO NOTHING`,
    ).run(
      identity.rootThreadId,
      identity.treeSessionId,
      identity.projectId,
      identity.environmentId,
      now,
      now,
    );
    db.prepare(
      `INSERT INTO tree_execution_branches(
         thread_id, tree_root_thread_id, branch_parent_node_id,
         source_thread_id, source_seq_end, created_at, updated_at
       ) VALUES (?, ?, NULL, NULL, NULL, ?, ?)
       ON CONFLICT(thread_id) DO NOTHING`,
    ).run(identity.rootThreadId, identity.rootThreadId, now, now);
  })();
  const created = branchFromThread(db, identity.rootThreadId);
  if (created === null) throw new Error("Failed to create the Logical Tree");
  return created;
}

interface AcceptedTurnProjection {
  acceptedAt: number;
  acceptedSequence: number;
  completedAt?: number | null;
  completedSequence?: number | null;
  terminalStatus?: "completed" | "failed" | "interrupted" | null;
  clientRequestId: string;
  executionThreadId: string;
  initiator: "agent" | "system" | "user";
  requestSequence: number;
  senderThreadId: string | null;
  turnId: string;
}

function materializeAcceptedTurn(
  db: Database.Database,
  branch: TreeExecutionBranchRow,
  accepted: AcceptedTurnProjection,
): TreeNodeMetadata | null {
  if (accepted.initiator !== "user" || accepted.senderThreadId !== null) {
    return null;
  }
  if (accepted.acceptedSequence <= branch.minimum_accepted_seq) return null;
  if (
    db
      .prepare(
        `SELECT 1 FROM tree_rewind_operations WHERE tree_root_thread_id = ?
     AND is_root = 1 AND result_json IS NULL LIMIT 1`,
      )
      .get(branch.tree_root_thread_id)
  )
    return null;
  if (
    branch.sealed_source_seq_end !== null &&
    accepted.acceptedSequence > branch.sealed_source_seq_end
  ) {
    return null;
  }
  const existing = nodeFromAcceptedTurn(db, branch.thread_id, accepted.turnId);
  const completedSequence = accepted.completedSequence ?? null;
  const completedAt = accepted.completedAt ?? null;
  if (existing !== null) {
    db.prepare(
      `UPDATE tree_nodes SET accepted_at = COALESCE(accepted_at, ?)
       WHERE node_id = ?`,
    ).run(accepted.acceptedAt, existing.nodeId);
    return completedSequence === null
      ? nodeFromAcceptedTurn(db, branch.thread_id, accepted.turnId)
      : bindCompletedTurn(db, {
          completedAt,
          completedEventSeq: completedSequence,
          owningThreadId: branch.thread_id,
          status: accepted.terminalStatus ?? "completed",
          turnId: accepted.turnId,
        });
  }
  const previous = latestNodeForThread(db, branch.thread_id);
  const parentNodeId = previous?.nodeId ?? branch.branch_parent_node_id;
  const now = Date.now();
  db.prepare(
    `INSERT INTO tree_nodes(
       node_id, node_kind, node_order, tree_root_thread_id, parent_node_id,
       owning_thread_id, timeline_thread_id, copied_from_node_id,
       accepted_turn_id, accepted_event_seq, accepted_request_id,
       accepted_request_seq, execution_thread_id, source_thread_id,
       source_seq_end, accepted_at, completed_at, completed_event_seq,
       label, conclusion, created_at, updated_at
     ) VALUES (?, 'accepted', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
     ON CONFLICT DO NOTHING`,
  ).run(
    randomUUID(),
    accepted.acceptedSequence,
    branch.tree_root_thread_id,
    parentNodeId,
    branch.thread_id,
    branch.thread_id,
    accepted.turnId,
    accepted.acceptedSequence,
    accepted.clientRequestId,
    accepted.requestSequence,
    accepted.executionThreadId,
    branch.source_thread_id,
    branch.source_seq_end,
    accepted.acceptedAt,
    completedAt,
    completedSequence,
    accepted.acceptedAt,
    now,
  );
  const saved = nodeFromAcceptedTurn(db, branch.thread_id, accepted.turnId);
  if (saved === null)
    throw new Error("Failed to materialize accepted Tree Node");
  return saved;
}

function saveNodeMetadata(
  db: Database.Database,
  nodeId: string,
  label: string | null,
  humanLabels: string[],
  conclusion: string | null,
  summaryOverride: string | null,
): TreeNodeMetadata {
  const normalizedHumanLabels = Array.from(
    new Set(
      humanLabels.map((value) => value.trim()).filter((value) => value !== ""),
    ),
  );
  db.prepare(
    `UPDATE tree_nodes
     SET label = ?, human_labels_json = ?, conclusion = ?, summary_override = ?, updated_at = ?
     WHERE node_id = ?`,
  ).run(
    label,
    JSON.stringify(normalizedHumanLabels),
    conclusion,
    summaryOverride,
    Date.now(),
    nodeId,
  );
  const saved = nodeFromId(db, nodeId);
  if (saved === null) throw new Error("Failed to save Tree Node metadata");
  return saved;
}

function acceptSuggestedLabel(
  db: Database.Database,
  node: TreeNodeMetadata,
  label: string,
): TreeNodeMetadata {
  const candidate = label.trim();
  if (!node.suggestedLabels.includes(candidate)) {
    throw new Error("This label is no longer a suggestion for the Tree Node.");
  }
  const humanLabels = Array.from(new Set([...node.humanLabels, candidate]));
  const suggestedLabels = node.suggestedLabels.filter(
    (suggestion) => suggestion !== candidate,
  );
  db.prepare(
    `UPDATE tree_nodes
     SET human_labels_json = ?, suggested_labels_json = ?, updated_at = ?
     WHERE node_id = ?`,
  ).run(
    JSON.stringify(humanLabels),
    JSON.stringify(suggestedLabels),
    Date.now(),
    node.nodeId,
  );
  const saved = nodeFromId(db, node.nodeId);
  if (saved === null) throw new Error("Failed to accept Tree Node label.");
  return saved;
}

function syncQuickSummaryFromServer(
  bb: BbPluginApi,
  db: Database.Database,
  node: TreeNodeMetadata,
): boolean {
  const job = bb.experimental_helperJobs.getQuickSummary({
    acceptedSendId: node.acceptedRequestId,
    nodeId: node.nodeId,
  });
  if (job === null) return false;
  const quickSummary = node.quickSummary ?? job.summary;
  const summaryFallback = node.summaryFallback ?? job.fallbackSummary;
  const changed =
    quickSummary !== node.quickSummary ||
    summaryFallback !== node.summaryFallback ||
    job.state !== node.quickSummaryState ||
    job.model !== node.quickSummaryModel ||
    JSON.stringify(job.usage) !== JSON.stringify(node.quickSummaryUsage);
  if (!changed) return false;
  db.prepare(
    `UPDATE tree_nodes
     SET quick_summary = ?, summary_fallback = ?, quick_summary_state = ?,
         quick_summary_model = ?, quick_summary_usage_json = ?, updated_at = ?
     WHERE node_id = ?`,
  ).run(
    quickSummary,
    summaryFallback,
    job.state,
    job.model,
    JSON.stringify(job.usage),
    Date.now(),
    node.nodeId,
  );
  return true;
}

function syncFinalEnrichmentFromServer(
  bb: BbPluginApi,
  db: Database.Database,
  node: TreeNodeMetadata,
): boolean {
  const job = bb.experimental_helperJobs.getFinalEnrichment({
    acceptedSendId: node.acceptedRequestId,
    nodeId: node.nodeId,
  });
  if (job === null) return false;
  const finalSummary = node.finalSummary ?? job.summary;
  const finalDetail = node.finalDetail ?? job.detail;
  // Once a successful result has been projected, the product record owns the
  // remaining suggestions. Accepting the last candidate must not make a later
  // refresh recreate it from the immutable helper result.
  const suggestedLabels =
    node.finalEnrichmentState === "succeeded"
      ? node.suggestedLabels
      : job.labelCandidates;
  const changed =
    finalSummary !== node.finalSummary ||
    finalDetail !== node.finalDetail ||
    JSON.stringify(suggestedLabels) !== JSON.stringify(node.suggestedLabels) ||
    job.state !== node.finalEnrichmentState ||
    job.model !== node.finalEnrichmentModel ||
    JSON.stringify(job.usage) !== JSON.stringify(node.finalEnrichmentUsage);
  if (!changed) return false;
  db.prepare(
    `UPDATE tree_nodes
     SET final_summary = ?, final_detail = ?, suggested_labels_json = ?,
         final_enrichment_state = ?, final_enrichment_model = ?,
         final_enrichment_usage_json = ?, updated_at = ?
     WHERE node_id = ?`,
  ).run(
    finalSummary,
    finalDetail,
    JSON.stringify(suggestedLabels),
    job.state,
    job.model,
    JSON.stringify(job.usage),
    Date.now(),
    node.nodeId,
  );
  return true;
}

function bindCompletedTurn(
  db: Database.Database,
  args: {
    completedAt: number | null;
    completedEventSeq: number;
    owningThreadId: string;
    status: "completed" | "failed" | "interrupted";
    turnId: string;
  },
): TreeNodeMetadata | null {
  db.prepare(
    `UPDATE tree_nodes
     SET completed_event_seq = COALESCE(completed_event_seq, ?),
         completed_at = COALESCE(completed_at, ?),
         terminal_status = COALESCE(terminal_status, ?),
         updated_at = ?
     WHERE owning_thread_id = ? AND accepted_turn_id = ?`,
  ).run(
    args.completedEventSeq,
    args.completedAt,
    args.status,
    Date.now(),
    args.owningThreadId,
    args.turnId,
  );
  const node = nodeFromAcceptedTurn(db, args.owningThreadId, args.turnId);
  if (node === null) return null;
  db.prepare(
    `WITH RECURSIVE provenance_copies(node_id) AS (
       SELECT node_id FROM tree_nodes WHERE copied_from_node_id = ?
       UNION ALL
       SELECT child.node_id
       FROM tree_nodes child
       JOIN provenance_copies parent ON child.copied_from_node_id = parent.node_id
     )
     UPDATE tree_nodes
     SET accepted_at = COALESCE(accepted_at, ?),
         completed_at = COALESCE(completed_at, ?)
     WHERE node_id IN (SELECT node_id FROM provenance_copies)`,
  ).run(node.nodeId, node.acceptedAt, node.completedAt);
  return node;
}

function markNodeRead(
  db: Database.Database,
  args: { completedEventSeq: number; nodeId: string },
): TreeNodeMetadata {
  const now = Date.now();
  const result = db
    .prepare(
      `UPDATE tree_nodes
       SET read_at = COALESCE(read_at, ?), updated_at = ?
       WHERE node_id = ? AND completed_event_seq = ?`,
    )
    .run(now, now, args.nodeId, args.completedEventSeq);
  if (result.changes !== 1) {
    throw new Error(
      "This completed Tree Node is no longer available to mark read.",
    );
  }
  const node = nodeFromId(db, args.nodeId);
  if (node === null) {
    throw new Error("The Tree Node disappeared while marking it read.");
  }
  return node;
}

async function ensureRootTree(
  bb: BbPluginApi,
  db: Database.Database,
  rootThreadId: string,
): Promise<TreeExecutionBranchRow> {
  const existing = branchFromThread(db, rootThreadId);
  if (existing !== null) return existing;
  const identity = await readTreeRootIdentity(bb, rootThreadId);
  return ensureTreeContainer(db, identity, Date.now());
}

function inheritUnambiguousLegacyMetadata(
  db: Database.Database,
  owningThreadId: string,
): void {
  const nodes = db
    .prepare(
      `SELECT node_id FROM tree_nodes
       WHERE owning_thread_id = ?
       ORDER BY accepted_event_seq`,
    )
    .all(owningThreadId)
    .flatMap((row) => (isObject(row) ? [textAt(row, "node_id")] : []))
    .filter((nodeId): nodeId is string => nodeId !== null);
  if (nodes.length !== 1) return;
  const legacy = db
    .prepare(
      `SELECT label, conclusion FROM legacy_tree_thread_nodes
       WHERE thread_id = ?`,
    )
    .get(owningThreadId);
  if (!isObject(legacy)) return;
  const label = textAt(legacy, "label");
  const conclusion = textAt(legacy, "conclusion");
  if (label === null && conclusion === null) return;
  db.prepare(
    `UPDATE tree_nodes
     SET label = COALESCE(label, ?), conclusion = COALESCE(conclusion, ?),
         updated_at = ?
     WHERE node_id = ?`,
  ).run(label, conclusion, Date.now(), nodes[0]);
}

async function listLiveAcceptedTurnIds(
  bb: BbPluginApi,
  threadId: string,
): Promise<Set<string>> {
  const liveTurnIds = new Set<string>();
  let afterSequence: string | undefined;
  for (;;) {
    const page = await bb.sdk.threads.acceptedTurns({
      threadId,
      ...(afterSequence === undefined ? {} : { afterSequence }),
      limit: "100",
    });
    for (const accepted of page.items) {
      liveTurnIds.add(accepted.turnId);
    }
    if (!page.hasMore || page.nextAfterSequence === null) {
      return liveTurnIds;
    }
    if (page.nextAfterSequence === afterSequence) {
      throw new Error("Accepted Turn pagination returned an invalid cursor.");
    }
    afterSequence = page.nextAfterSequence;
  }
}

function pruneOrphanedAcceptedNodes(
  db: Database.Database,
  branch: TreeExecutionBranchRow,
  liveTurnIds: ReadonlySet<string>,
): boolean {
  const owned = db
    .prepare(
      `SELECT node_id, accepted_turn_id FROM tree_nodes
       WHERE owning_thread_id = ? AND node_kind = 'accepted'
         AND completed_at IS NOT NULL`,
    )
    .all(branch.thread_id);
  const orphanIds = owned.flatMap((row) => {
    if (!isObject(row)) return [];
    const nodeId = textAt(row, "node_id");
    const acceptedTurnId = textAt(row, "accepted_turn_id");
    if (
      nodeId === null ||
      acceptedTurnId === null ||
      liveTurnIds.has(acceptedTurnId)
    ) {
      return [];
    }
    return [nodeId];
  });
  if (orphanIds.length === 0) return false;
  const orphanPlaceholders = orphanIds.map(() => "?").join(", ");
  const removedNodeIds = db
    .prepare(
      `WITH RECURSIVE descendants(node_id) AS (
         SELECT node_id FROM tree_nodes WHERE node_id IN (${orphanPlaceholders})
         UNION
         SELECT child.node_id
         FROM tree_nodes child
         JOIN descendants parent ON child.parent_node_id = parent.node_id
       )
       SELECT node_id FROM descendants`,
    )
    .all(...orphanIds)
    .flatMap((row) => (isObject(row) ? [textAt(row, "node_id")] : []))
    .filter((nodeId): nodeId is string => nodeId !== null);
  if (removedNodeIds.length === 0) return false;
  const placeholders = removedNodeIds.map(() => "?").join(", ");
  db.prepare(
    `DELETE FROM tree_pending_context_references
     WHERE source_node_id IN (${placeholders})
        OR target_parent_node_id IN (${placeholders})`,
  ).run(...removedNodeIds, ...removedNodeIds);
  db.prepare(
    `DELETE FROM tree_context_references
     WHERE source_node_id IN (${placeholders})
        OR consuming_node_id IN (${placeholders})`,
  ).run(...removedNodeIds, ...removedNodeIds);
  db.prepare(
    `DELETE FROM tree_fork_operations WHERE parent_node_id IN (${placeholders})`,
  ).run(...removedNodeIds);
  db.prepare(
    `DELETE FROM tree_response_fork_operations
     WHERE source_node_id IN (${placeholders})`,
  ).run(...removedNodeIds);
  db.prepare(
    `DELETE FROM tree_execution_branches
     WHERE branch_parent_node_id IN (${placeholders})`,
  ).run(...removedNodeIds);
  deleteNodeMemoryRecords(db, removedNodeIds);
  db.prepare(`DELETE FROM tree_nodes WHERE node_id IN (${placeholders})`).run(
    ...removedNodeIds,
  );
  return true;
}

type AcceptedTurnBackfillMode = "reconcile" | "incremental";

async function backfillAcceptedTurns(
  bb: BbPluginApi,
  db: Database.Database,
  branch: TreeExecutionBranchRow,
  pageLimit = Number.POSITIVE_INFINITY,
  mode: AcceptedTurnBackfillMode = "reconcile",
  reconciledBranchThreadIds?: Set<string>,
): Promise<boolean> {
  if (
    db
      .prepare(
        `SELECT 1 FROM tree_rewind_operations WHERE tree_root_thread_id = ? AND is_root = 1 AND result_json IS NULL LIMIT 1`,
      )
      .get(branch.tree_root_thread_id)
  )
    return true;
  let currentBranch = branch;
  if (
    mode === "reconcile" &&
    !reconciledBranchThreadIds?.has(branch.thread_id)
  ) {
    const liveTurnIds = await listLiveAcceptedTurnIds(bb, branch.thread_id);
    const reconciled = db.transaction(() => {
      const stored = branchFromThread(db, branch.thread_id);
      if (stored === null) return null;
      if (stored.minimum_accepted_seq === branch.minimum_accepted_seq) {
        pruneOrphanedAcceptedNodes(db, stored, liveTurnIds);
      }
      return branchFromThread(db, branch.thread_id);
    })();
    reconciledBranchThreadIds?.add(branch.thread_id);
    if (reconciled === null) return false;
    currentBranch = reconciled;
  }
  const latest = db
    .prepare(
      `SELECT MAX(accepted_event_seq) AS accepted_event_seq
       FROM tree_nodes
       WHERE owning_thread_id = ? AND node_kind = 'accepted'
         AND completed_at IS NOT NULL`,
    )
    .get(currentBranch.thread_id);
  const latestSequence = isObject(latest)
    ? nullableIntegerAt(latest, "accepted_event_seq")
    : null;
  let afterSequence =
    Math.max(latestSequence ?? 0, currentBranch.minimum_accepted_seq) === 0
      ? undefined
      : String(
          Math.max(latestSequence ?? 0, currentBranch.minimum_accepted_seq),
        );
  for (let pageNumber = 0; pageNumber < pageLimit; pageNumber += 1) {
    const page = await bb.sdk.threads.acceptedTurns({
      threadId: currentBranch.thread_id,
      ...(afterSequence === undefined ? {} : { afterSequence }),
      limit: "100",
    });
    const stillActive = db.transaction(() => {
      const stored = branchFromThread(db, currentBranch.thread_id);
      if (stored === null) return false;
      for (const accepted of page.items) {
        const node = materializeAcceptedTurn(db, stored, accepted);
        if (node !== null) {
          handleTreeFirstAccepted(
            db,
            node.treeRootThreadId,
            node.owningThreadId,
            node.acceptedTurnId,
          );
        }
      }
      inheritUnambiguousLegacyMetadata(db, stored.thread_id);
      return true;
    })();
    if (!stillActive) return false;
    if (!page.hasMore || page.nextAfterSequence === null) {
      db.prepare(
        `UPDATE tree_execution_branches
         SET last_backfilled_at = ?
         WHERE thread_id = ?`,
      ).run(Date.now(), currentBranch.thread_id);
      return true;
    }
    const next = Number(page.nextAfterSequence);
    if (
      !Number.isSafeInteger(next) ||
      next < 0 ||
      page.nextAfterSequence === afterSequence
    ) {
      throw new Error("Accepted Turn pagination returned an invalid cursor.");
    }
    afterSequence = page.nextAfterSequence;
  }
  db.prepare(
    `UPDATE tree_execution_branches
     SET last_backfilled_at = ?
     WHERE thread_id = ?`,
  ).run(Date.now(), currentBranch.thread_id);
  return false;
}

function listBranchesForBackfill(
  db: Database.Database,
  treeRootThreadId: string,
  activeThreadId: string,
  visibleNodeIds: readonly string[],
): TreeExecutionBranchRow[] {
  const visiblePlaceholders = visibleNodeIds.map(() => "?").join(", ");
  const visibleNodesClause =
    visibleNodeIds.length === 0
      ? "0"
      : `branch.thread_id IN (
           SELECT owning_thread_id FROM tree_nodes
           WHERE node_id IN (${visiblePlaceholders})
         ) OR branch.branch_parent_node_id IN (${visiblePlaceholders})`;
  return db
    .prepare(
      `WITH RECURSIVE selected_path(node_id, parent_node_id, owning_thread_id) AS (
         SELECT node.node_id, node.parent_node_id, node.owning_thread_id
         FROM tree_execution_branches active
         JOIN tree_nodes node ON node.node_id = active.branch_parent_node_id
         WHERE active.thread_id = ?
         UNION ALL
         SELECT parent.node_id, parent.parent_node_id, parent.owning_thread_id
         FROM tree_nodes parent
         JOIN selected_path child ON child.parent_node_id = parent.node_id
       ), candidates AS (
         SELECT branch.*,
                CASE WHEN branch.thread_id = ? THEN 0
                     WHEN path.owning_thread_id IS NOT NULL THEN 1
                     WHEN latest.accepted_event_seq IS NULL THEN 2
                     ELSE 3 END AS priority
         FROM tree_execution_branches branch
         LEFT JOIN selected_path path
           ON path.owning_thread_id = branch.thread_id
         LEFT JOIN (
           SELECT owning_thread_id, MAX(accepted_event_seq) AS accepted_event_seq
           FROM tree_nodes
           WHERE node_kind = 'accepted' AND tree_root_thread_id = ?
           GROUP BY owning_thread_id
         ) latest ON latest.owning_thread_id = branch.thread_id
         WHERE branch.tree_root_thread_id = ?
           AND (branch.thread_id = ? OR path.owning_thread_id IS NOT NULL OR ${visibleNodesClause})
         GROUP BY branch.thread_id
       )
       SELECT * FROM candidates
       ORDER BY priority,
                last_backfilled_at IS NOT NULL,
                last_backfilled_at,
                created_at,
                thread_id
       LIMIT ?`,
    )
    .all(
      activeThreadId,
      activeThreadId,
      treeRootThreadId,
      treeRootThreadId,
      activeThreadId,
      ...visibleNodeIds,
      ...visibleNodeIds,
      TREE_BRANCH_BACKFILL_LIMIT,
    )
    .flatMap((row) => {
      const branch = parseExecutionBranchRow(row);
      return branch === null ? [] : [branch];
    });
}

function listSealedThreadIds(
  db: Database.Database,
  treeRootThreadId: string,
): string[] {
  return db
    .prepare(
      `SELECT thread_id FROM tree_execution_branches
       WHERE tree_root_thread_id = ? AND sealed_source_seq_end IS NOT NULL
       ORDER BY created_at, thread_id`,
    )
    .all(treeRootThreadId)
    .flatMap((row) => {
      const threadId = isObject(row) ? textAt(row, "thread_id") : null;
      return threadId === null ? [] : [threadId];
    });
}

function uniqueNodeForLegacyBranchPoint(
  db: Database.Database,
  owningThreadId: string,
  sourceSeqEnd: number | null,
): TreeNodeMetadata | null {
  const rows = db
    .prepare(
      `SELECT tree_nodes.*, logical_trees.tree_session_id
       FROM tree_nodes
       JOIN logical_trees
         ON logical_trees.root_thread_id = tree_nodes.tree_root_thread_id
       WHERE tree_nodes.owning_thread_id = ?
         AND (? IS NULL OR tree_nodes.accepted_event_seq <= ?)
       ORDER BY tree_nodes.accepted_event_seq DESC
       LIMIT 2`,
    )
    .all(owningThreadId, sourceSeqEnd, sourceSeqEnd)
    .flatMap((row) => {
      const node = parseTreeNodeRow(row);
      return node === null ? [] : [node];
    });
  return rows.length === 1 ? rows[0]! : null;
}

function migrateUnambiguousLegacyBranches(
  db: Database.Database,
  treeRootThreadId: string,
): void {
  const legacyRows = db
    .prepare(
      `SELECT thread_id, parent_node_thread_id, source_thread_id,
              source_seq_end, created_at, updated_at
       FROM legacy_tree_thread_nodes
       WHERE tree_root_thread_id = ? AND thread_id <> ?
       ORDER BY created_at, thread_id`,
    )
    .all(treeRootThreadId, treeRootThreadId);
  for (const legacy of legacyRows) {
    if (!isObject(legacy)) continue;
    const threadId = textAt(legacy, "thread_id");
    const parentThreadId = textAt(legacy, "parent_node_thread_id");
    const sourceSeqEnd = nullableIntegerAt(legacy, "source_seq_end");
    const createdAt = integerAt(legacy, "created_at");
    const updatedAt = integerAt(legacy, "updated_at");
    if (
      !threadId ||
      !parentThreadId ||
      createdAt === null ||
      updatedAt === null ||
      branchFromThread(db, threadId) !== null
    ) {
      continue;
    }
    const parent = uniqueNodeForLegacyBranchPoint(
      db,
      parentThreadId,
      sourceSeqEnd,
    );
    if (parent === null) continue;
    db.prepare(
      `INSERT INTO tree_execution_branches(
         thread_id, tree_root_thread_id, branch_parent_node_id,
         source_thread_id, source_seq_end, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(thread_id) DO NOTHING`,
    ).run(
      threadId,
      treeRootThreadId,
      parent.nodeId,
      textAt(legacy, "source_thread_id") ?? parent.owningThreadId,
      sourceSeqEnd,
      createdAt,
      updatedAt,
    );
  }
}

function persistForkBranch(
  db: Database.Database,
  operation: ForkOperationRow,
  childThreadId: string,
  childProjectId: string,
): { parentNodeId: string; threadId: string } {
  const parentNodeId = operation.parent_node_id;
  const parent = parentNodeId === null ? null : nodeFromId(db, parentNodeId);
  if (parent === null) {
    throw new Error("The fork parent is no longer a Logical Tree Node.");
  }
  const logicalTree = logicalTreeFromRoot(db, parent.treeRootThreadId);
  if (logicalTree === null || logicalTree.project_id !== childProjectId) {
    throw new Error(
      "Recovered fork does not belong to the Logical Tree project.",
    );
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO tree_execution_branches(
       thread_id, tree_root_thread_id, branch_parent_node_id,
       source_thread_id, source_seq_end, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id) DO NOTHING`,
  ).run(
    childThreadId,
    parent.treeRootThreadId,
    parent.nodeId,
    parent.owningThreadId,
    operation.source_seq_end,
    now,
    now,
  );
  db.prepare(
    `UPDATE tree_fork_operations
     SET child_thread_id = ?, state = 'created', updated_at = ?
     WHERE operation_id = ?`,
  ).run(childThreadId, now, operation.operation_id);
  db.prepare(
    `UPDATE tree_pending_context_references
     SET target_thread_id = ?
     WHERE operation_id = ? AND operation_kind = 'fork'`,
  ).run(childThreadId, operation.operation_id);
  return { parentNodeId: parent.nodeId, threadId: childThreadId };
}

function markForkUncertain(db: Database.Database, operationId: string): void {
  db.prepare(
    `UPDATE tree_fork_operations
     SET state = 'uncertain', updated_at = ?
     WHERE operation_id = ?`,
  ).run(Date.now(), operationId);
}

async function recoverForkOperation(
  bb: BbPluginApi,
  db: Database.Database,
  operation: ForkOperationRow,
): Promise<{ parentNodeId: string; threadId: string }> {
  try {
    const matches = await listForkOperationMatches(bb, operation.operation_id);
    if (matches.length !== 1) {
      markForkUncertain(db, operation.operation_id);
      throw new Error(
        "The fork operation has no unique provider Thread yet; it remains uncertain and will not be replayed automatically.",
      );
    }
    const child = matches[0]!;
    const branch = db.transaction(() =>
      persistForkBranch(db, operation, child.id, child.projectId),
    )();
    return branch;
  } catch (error) {
    markForkUncertain(db, operation.operation_id);
    throw error;
  }
}

async function forkNodeOperation(
  bb: BbPluginApi,
  db: Database.Database,
  input: ForkNodeInput,
  publishChanged: (threadId: string) => void,
): Promise<{ parentNodeId: string; threadId: string }> {
  const recoverAndPublish = async (operation: ForkOperationRow) => {
    const recovered = await recoverForkOperation(bb, db, operation);
    publishChanged(operation.parent_thread_id);
    publishChanged(recovered.threadId);
    return recovered;
  };
  const existing = parseForkOperationRow(
    db
      .prepare(`SELECT * FROM tree_fork_operations WHERE operation_id = ?`)
      .get(input.operationId),
  );
  if (existing !== null) {
    if (
      existing.parent_node_id !== input.parentNodeId ||
      existing.source_seq_end !== input.sourceSeqEnd ||
      existing.prompt !== input.prompt ||
      JSON.stringify(existing.mentions) !== JSON.stringify(input.mentions) ||
      existing.title !== input.title
    ) {
      throw new Error(
        "The fork operation ID is already bound to different input; retry with the exact original request or use a new operation ID.",
      );
    }
  }
  if (existing?.state === "created" && existing.child_thread_id) {
    const branch = branchFromThread(db, existing.child_thread_id);
    if (branch !== null && existing.parent_node_id !== null) {
      return {
        parentNodeId: existing.parent_node_id,
        threadId: branch.thread_id,
      };
    }
  }
  if (existing?.state === "pending" || existing?.state === "uncertain") {
    return recoverAndPublish(existing);
  }

  const parent = nodeFromId(db, input.parentNodeId);
  if (parent === null) {
    throw new Error("The selected historical Tree Node no longer exists.");
  }
  if (
    input.sourceThreadId !== undefined &&
    input.sourceThreadId !== parent.timelineThreadId
  ) {
    throw new Error(
      "Historical fork source thread does not match the selected node.",
    );
  }
  const historicalMentions = resolveHistoricalTreeNodeMentions(
    db,
    input,
    parent,
  );
  const providerInput = { ...input, mentions: historicalMentions.mentions };

  const now = Date.now();
  const inserted = db
    .prepare(
      `INSERT INTO tree_fork_operations(
       operation_id, parent_thread_id, child_thread_id, source_seq_end, prompt, mentions_json, title,
       state, created_at, updated_at, parent_node_id
     ) VALUES (?, ?, NULL, ?, ?, ?, ?, 'pending', ?, ?, ?)
     ON CONFLICT(operation_id) DO NOTHING`,
    )
    .run(
      input.operationId,
      parent.owningThreadId,
      input.sourceSeqEnd,
      input.prompt,
      JSON.stringify(input.mentions),
      input.title,
      now,
      now,
      parent.nodeId,
    );
  if (inserted.changes === 0) {
    const concurrent = parseForkOperationRow(
      db
        .prepare(`SELECT * FROM tree_fork_operations WHERE operation_id = ?`)
        .get(input.operationId),
    );
    if (
      concurrent !== null &&
      (concurrent.parent_node_id !== input.parentNodeId ||
        concurrent.source_seq_end !== input.sourceSeqEnd ||
        concurrent.prompt !== input.prompt ||
        JSON.stringify(concurrent.mentions) !==
          JSON.stringify(input.mentions) ||
        concurrent.title !== input.title)
    ) {
      throw new Error(
        "The fork operation ID is already bound to different input; retry with the exact original request or use a new operation ID.",
      );
    }
    if (concurrent?.state === "created" && concurrent.child_thread_id) {
      const branch = branchFromThread(db, concurrent.child_thread_id);
      if (branch !== null && concurrent.parent_node_id !== null) {
        return {
          parentNodeId: concurrent.parent_node_id,
          threadId: branch.thread_id,
        };
      }
    }
    if (concurrent !== null) return recoverAndPublish(concurrent);
    throw new Error("Fork operation creation was not persisted.");
  }
  publishChanged(parent.owningThreadId);

  let childThreadId: string;
  let childProjectId: string;
  try {
    const child = await forkWithOperation(
      bb,
      providerInput,
      historicalMentions.agentContextSeed,
      parent,
    );
    childThreadId = child.id;
    childProjectId = child.projectId;
  } catch (error) {
    const pending = parseForkOperationRow(
      db
        .prepare(`SELECT * FROM tree_fork_operations WHERE operation_id = ?`)
        .get(input.operationId),
    );
    if (pending !== null) {
      try {
        return await recoverAndPublish(pending);
      } catch {
        // The original provider error explains the request failure; the
        // operation record now remains uncertain for explicit recovery.
      }
    }
    publishChanged(parent.owningThreadId);
    throw error;
  }

  try {
    const branch = db.transaction(() => {
      const operation = parseForkOperationRow(
        db
          .prepare(`SELECT * FROM tree_fork_operations WHERE operation_id = ?`)
          .get(input.operationId),
      );
      if (operation === null) throw new Error("Fork operation was lost.");
      return persistForkBranch(db, operation, childThreadId, childProjectId);
    })();
    publishChanged(parent.owningThreadId);
    publishChanged(childThreadId);
    return branch;
  } catch (error) {
    markForkUncertain(db, input.operationId);
    publishChanged(parent.owningThreadId);
    throw error;
  }
}

function deleteOperationFromId(
  db: Database.Database,
  operationId: string,
): TreeNodeDeleteOperationRow | null {
  return parseTreeNodeDeleteOperationRow(
    db
      .prepare(
        `SELECT * FROM tree_node_delete_operations WHERE operation_id = ?`,
      )
      .get(operationId),
  );
}

function listUnresolvedDeleteOperations(
  db: Database.Database,
  treeRootThreadId: string,
): TreeNodeDeleteOperationRow[] {
  return db
    .prepare(
      `SELECT * FROM tree_node_delete_operations
       WHERE tree_root_thread_id = ? AND state <> 'completed'
       ORDER BY updated_at, operation_id`,
    )
    .all(treeRootThreadId)
    .flatMap((row) => {
      const operation = parseTreeNodeDeleteOperationRow(row);
      return operation === null ? [] : [operation];
    });
}

function presentRewindOperation(row: unknown) {
  if (!isObject(row))
    throw new Error("The saved Rewind operation is unavailable.");
  return treeRewindOperationSchema.parse({
    operationId: textAt(row, "operation_id"),
    nodeId: textAt(row, "node_id"),
    prompt: textAt(row, "prompt"),
    targetLabel: textAt(row, "target_label"),
    deletedNodeCount: parseStringArray(textAt(row, "deleted_node_ids_json"))
      .length,
    completed: textAt(row, "result_json") !== null,
  });
}

function presentDeleteOperation(operation: TreeNodeDeleteOperationRow) {
  return {
    operationId: operation.operation_id,
    pendingThreadIds: operation.pending_thread_ids,
    retainedParentNodeId: operation.retained_parent_node_id,
    state: operation.state,
  };
}

function markDeleteCleanupFailure(
  db: Database.Database,
  operationId: string,
): TreeNodeDeleteOperationRow {
  db.prepare(
    `UPDATE tree_node_delete_operations
     SET state = 'cleanup-failed', updated_at = ?
     WHERE operation_id = ?`,
  ).run(Date.now(), operationId);
  const operation = deleteOperationFromId(db, operationId);
  if (operation === null) throw new Error("Node deletion operation was lost.");
  return operation;
}

async function completeDeleteOperation(
  bb: BbPluginApi,
  db: Database.Database,
  operationId: string,
): Promise<TreeNodeDeleteOperationRow> {
  const initial = deleteOperationFromId(db, operationId);
  if (initial === null)
    throw new Error("Node deletion operation was not found.");
  if (initial.state === "completed") return initial;

  for (const threadId of initial.pending_thread_ids) {
    try {
      // The Server delete route is idempotent for a tombstoned Thread. Keeping
      // the id in this durable operation until its request has returned lets a
      // restart safely repeat an acknowledgement lost after Server acceptance.
      await bb.sdk.threads.delete({
        threadId,
        childThreadsConfirmed: true,
      });
    } catch {
      return markDeleteCleanupFailure(db, operationId);
    }
    db.transaction(() => {
      const current = deleteOperationFromId(db, operationId);
      if (current === null || current.state === "completed") return;
      const pendingThreadIds = current.pending_thread_ids.filter(
        (pendingThreadId) => pendingThreadId !== threadId,
      );
      db.prepare(
        `UPDATE tree_node_delete_operations
         SET pending_thread_ids_json = ?,
             state = ?,
             updated_at = ?
         WHERE operation_id = ?`,
      ).run(
        JSON.stringify(pendingThreadIds),
        pendingThreadIds.length === 0 ? "completed" : "pending",
        Date.now(),
        operationId,
      );
    })();
  }
  const completed = deleteOperationFromId(db, operationId);
  if (completed === null) throw new Error("Node deletion operation was lost.");
  return completed;
}

function unreferencedDeletionThreads(
  db: Database.Database,
  candidates: readonly string[],
  deletedNodeIds: readonly string[],
): { removable: string[]; retained: string[] } {
  const placeholders = deletedNodeIds.map(() => "?").join(", ");
  const referenced = db.prepare(
    `SELECT 1 FROM tree_nodes WHERE node_id NOT IN (${placeholders})
     AND (owning_thread_id = ? OR timeline_thread_id = ? OR source_thread_id = ?) LIMIT 1`,
  );
  const removable: string[] = [];
  const retained: string[] = [];
  for (const threadId of new Set(candidates)) {
    (referenced.get(...deletedNodeIds, threadId, threadId, threadId)
      ? retained
      : removable
    ).push(threadId);
  }
  return { removable, retained };
}

async function stopDeletedExecutions(
  bb: BbPluginApi,
  db: Database.Database,
  nodeIds: readonly string[],
  stop = true,
): Promise<void> {
  const placeholders = nodeIds.map(() => "?").join(", ");
  const owners = db
    .prepare(
      `SELECT DISTINCT owning_thread_id FROM tree_nodes WHERE node_id IN (${placeholders})`,
    )
    .all(...nodeIds)
    .flatMap((row) =>
      isObject(row) && textAt(row, "owning_thread_id")
        ? [textAt(row, "owning_thread_id")!]
        : [],
    );
  const threads = await Promise.all(
    owners.map((threadId) => bb.sdk.threads.get({ threadId })),
  );
  if (threads.some((thread) => thread.queuedMessageCount > 0)) {
    throw new Error(
      "Remove queued messages before deleting or rewinding these nodes.",
    );
  }
  if (!stop) return;
  for (const thread of threads) {
    if (thread.status !== "idle" && thread.status !== "error") {
      await bb.sdk.threads.stop({ threadId: thread.id });
    }
  }
}

async function settleDeletionForks(
  bb: BbPluginApi,
  db: Database.Database,
  nodeIds: readonly string[],
): Promise<void> {
  const placeholders = nodeIds.map(() => "?").join(", ");
  const pending = db
    .prepare(
      `SELECT * FROM tree_fork_operations WHERE parent_node_id IN (${placeholders}) AND state <> 'created'`,
    )
    .all(...nodeIds)
    .flatMap((row) => {
      const operation = parseForkOperationRow(row);
      return operation === null ? [] : [operation];
    });
  for (const operation of pending)
    await recoverForkOperation(bb, db, operation);
  const responsePending = db
    .prepare(
      `SELECT * FROM tree_response_fork_operations WHERE source_node_id IN (${placeholders}) AND state <> 'created'`,
    )
    .all(...nodeIds)
    .flatMap((row) => {
      const operation = parseResponseForkOperationRow(row);
      return operation === null ? [] : [operation];
    });
  for (const operation of responsePending)
    await recoverResponseForkOperation(bb, db, operation);
}

async function deleteNodeOperation(
  bb: BbPluginApi,
  db: Database.Database,
  nodeId: string,
  publishChanged: (threadId: string) => void,
  rewind?: { operationId: string; rootContextBoundary: number | null },
): Promise<{
  deletedThreadIds: string[];
  deletedNodeIds: string[];
  operation: ReturnType<typeof presentDeleteOperation>;
  selection: TreeConversationSelection;
}> {
  const before = nodeFromId(db, nodeId);
  if (before === null) throw new Error("The Tree Node no longer exists.");
  if (rewind === undefined) {
    await stopDeletedExecutions(
      bb,
      db,
      nodeDeletionClosure(db, before).deletedNodeIds,
      false,
    );
    await settleDeletionForks(
      bb,
      db,
      nodeDeletionClosure(db, before).deletedNodeIds,
    );
    await stopDeletedExecutions(
      bb,
      db,
      nodeDeletionClosure(db, before).deletedNodeIds,
    );
  }
  const result = db.transaction(() => {
    const target = nodeFromId(db, nodeId);
    if (target === null) throw new Error("The Tree Node no longer exists.");
    const closure = nodeDeletionClosure(db, target, rewind !== undefined);
    const nodePlaceholders = closure.deletedNodeIds.map(() => "?").join(", ");
    const deferredHistory = db
      .prepare(`SELECT thread_id FROM tree_retained_execution_history`)
      .all()
      .flatMap((row) =>
        isObject(row) && textAt(row, "thread_id")
          ? [textAt(row, "thread_id")!]
          : [],
      );
    const history = unreferencedDeletionThreads(
      db,
      [...closure.deletedThreadIds, ...deferredHistory],
      closure.deletedNodeIds,
    );
    for (const threadId of history.retained) {
      db.prepare(
        `INSERT INTO tree_retained_execution_history(thread_id) VALUES (?) ON CONFLICT DO NOTHING`,
      ).run(threadId);
    }
    const removedOwners = db
      .prepare(
        `SELECT owning_thread_id, MIN(accepted_event_seq) AS first_sequence
       FROM tree_nodes WHERE node_id IN (${nodePlaceholders}) GROUP BY owning_thread_id`,
      )
      .all(...closure.deletedNodeIds);
    for (const row of removedOwners) {
      if (!isObject(row)) continue;
      const threadId = textAt(row, "owning_thread_id");
      const firstSequence = integerAt(row, "first_sequence");
      if (
        threadId === null ||
        firstSequence === null ||
        history.removable.includes(threadId)
      )
        continue;
      if (
        closure.retainedParent === null &&
        threadId === target.treeRootThreadId
      ) {
        if (
          rewind?.rootContextBoundary === null ||
          rewind?.rootContextBoundary === undefined
        ) {
          throw new Error("The root conversation context was not cleared.");
        }
        db.prepare(
          `UPDATE tree_execution_branches SET minimum_accepted_seq = ?, sealed_through_node_id = NULL,
          sealed_source_seq_end = NULL, sealed_at = NULL, last_backfilled_at = NULL, updated_at = ? WHERE thread_id = ?`,
        ).run(rewind.rootContextBoundary, Date.now(), threadId);
      } else {
        const cutoff =
          threadId === closure.retainedParent?.owningThreadId
            ? (closure.retainedParent.completedEventSeq ??
              closure.retainedParent.acceptedEventSeq)
            : Math.max(0, firstSequence - 1);
        db.prepare(
          `UPDATE tree_execution_branches SET sealed_through_node_id = ?, sealed_source_seq_end = ?, sealed_at = ?, updated_at = ? WHERE thread_id = ?`,
        ).run(
          closure.retainedParent?.nodeId ?? null,
          cutoff,
          Date.now(),
          Date.now(),
          threadId,
        );
      }
    }
    db.prepare(
      `DELETE FROM tree_fork_operations WHERE parent_node_id IN (${nodePlaceholders})`,
    ).run(...closure.deletedNodeIds);
    db.prepare(
      `DELETE FROM tree_response_fork_operations WHERE source_node_id IN (${nodePlaceholders})`,
    ).run(...closure.deletedNodeIds);
    db.prepare(
      `DELETE FROM tree_pending_context_references WHERE source_node_id IN (${nodePlaceholders}) OR target_parent_node_id IN (${nodePlaceholders})`,
    ).run(...closure.deletedNodeIds, ...closure.deletedNodeIds);
    db.prepare(
      `DELETE FROM tree_context_references WHERE source_node_id IN (${nodePlaceholders}) OR consuming_node_id IN (${nodePlaceholders})`,
    ).run(...closure.deletedNodeIds, ...closure.deletedNodeIds);
    deleteNodeMemoryRecords(db, closure.deletedNodeIds);
    db.prepare(
      `DELETE FROM tree_nodes WHERE node_id IN (${nodePlaceholders})`,
    ).run(...closure.deletedNodeIds);
    for (const threadId of history.removable) {
      db.prepare(`DELETE FROM tree_execution_branches WHERE thread_id = ?`).run(
        threadId,
      );
      db.prepare(
        `DELETE FROM tree_retained_execution_history WHERE thread_id = ?`,
      ).run(threadId);
    }
    const retained =
      closure.retainedParent === null
        ? null
        : nodeFromId(db, closure.retainedParent.nodeId);
    if (closure.retainedParent !== null && retained === null)
      throw new Error("The retained Tree Node disappeared.");
    const operationId = rewind?.operationId ?? randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO tree_node_delete_operations(operation_id, tree_root_thread_id, retained_parent_node_id,
      pending_thread_ids_json, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      operationId,
      target.treeRootThreadId,
      retained?.nodeId ?? null,
      JSON.stringify(history.removable),
      history.removable.length === 0 ? "completed" : "pending",
      now,
      now,
    );
    const selection: TreeConversationSelection =
      retained === null
        ? {
            rootThreadId: target.treeRootThreadId,
            activeThreadId: target.treeRootThreadId,
            selectedNodeId: null,
            segments: [
              { threadId: target.treeRootThreadId, throughSequence: null },
            ],
          }
        : conversationSelectionForNode(db, retained);
    const outstandingRewinds = db
      .prepare(
        `SELECT operation_id, result_json FROM tree_rewind_operations WHERE tree_root_thread_id = ? AND acknowledged_at IS NULL AND result_json IS NOT NULL`,
      )
      .all(target.treeRootThreadId);
    for (const row of outstandingRewinds) {
      if (!isObject(row)) continue;
      const json = textAt(row, "result_json");
      if (json === null) continue;
      const saved = chatTreeRpcContract.rewindNode.output.parse(
        JSON.parse(json),
      );
      if (
        saved.selection.selectedNodeId !== null &&
        closure.deletedNodeIds.includes(saved.selection.selectedNodeId)
      ) {
        db.prepare(
          `UPDATE tree_rewind_operations SET result_json = ? WHERE operation_id = ?`,
        ).run(JSON.stringify({ ...saved, selection }), saved.operationId);
      }
    }
    const replacedRewinds = db
      .prepare(
        `SELECT * FROM tree_rewind_operations WHERE node_id IN (${nodePlaceholders}) AND operation_id <> ? AND result_json IS NULL`,
      )
      .all(...closure.deletedNodeIds, operationId);
    for (const row of replacedRewinds) {
      const operation = presentRewindOperation(row);
      db.prepare(
        `UPDATE tree_rewind_operations SET result_json = ?, deleted_node_ids_json = ? WHERE operation_id = ?`,
      ).run(
        JSON.stringify({
          selection,
          prompt: operation.prompt,
          operationId: operation.operationId,
          deletedNodeIds: closure.deletedNodeIds,
        }),
        JSON.stringify(closure.deletedNodeIds),
        operation.operationId,
      );
    }
    if (rewind !== undefined) {
      const operation = db
        .prepare(
          `SELECT prompt FROM tree_rewind_operations WHERE operation_id = ?`,
        )
        .get(operationId);
      const originalPrompt = isObject(operation)
        ? textAt(operation, "prompt")
        : null;
      if (originalPrompt === null)
        throw new Error("The saved Rewind prompt is unavailable.");
      db.prepare(
        `UPDATE tree_rewind_operations SET result_json = ?, deleted_node_ids_json = ? WHERE operation_id = ?`,
      ).run(
        JSON.stringify({
          selection,
          prompt: originalPrompt,
          operationId,
          deletedNodeIds: closure.deletedNodeIds,
        }),
        JSON.stringify(closure.deletedNodeIds),
        operationId,
      );
    }
    return {
      deletedThreadIds: history.removable,
      deletedNodeIds: closure.deletedNodeIds,
      operationId,
      rootThreadId: target.treeRootThreadId,
      selection,
    };
  })();
  bb.experimental_helperJobs.experimental_cancelForNodes?.({
    nodeIds: result.deletedNodeIds,
    reason: "tree-node-deleted",
  });
  const operation = await completeDeleteOperation(bb, db, result.operationId);
  publishChanged(result.rootThreadId);
  return {
    deletedThreadIds: result.deletedThreadIds,
    deletedNodeIds: result.deletedNodeIds,
    operation: presentDeleteOperation(operation),
    selection: result.selection,
  };
}

async function retryDeleteNodeOperation(
  bb: BbPluginApi,
  db: Database.Database,
  operationId: string,
  publishChanged: (threadId: string) => void,
): Promise<{ operation: ReturnType<typeof presentDeleteOperation> }> {
  const before = deleteOperationFromId(db, operationId);
  if (before === null)
    throw new Error("Node deletion operation was not found.");
  const operation = await completeDeleteOperation(bb, db, operationId);
  publishChanged(before.tree_root_thread_id);
  return { operation: presentDeleteOperation(operation) };
}

function responseForkSelection(
  db: Database.Database,
  operation: ResponseForkOperationRow,
): TreeConversationSelection | null {
  if (operation.child_root_thread_id === null) return null;
  const copiedNode = copiedNodeFromSource(
    db,
    operation.child_root_thread_id,
    operation.source_node_id,
  );
  return copiedNode === null
    ? null
    : conversationSelectionForNode(db, copiedNode);
}

function markResponseForkUncertain(
  db: Database.Database,
  operationId: string,
): void {
  db.prepare(
    `UPDATE tree_response_fork_operations
     SET state = 'uncertain', updated_at = ?
     WHERE operation_id = ?`,
  ).run(Date.now(), operationId);
}

function persistResponseFork(
  db: Database.Database,
  operation: ResponseForkOperationRow,
  child: DiscoveredForkThread,
): TreeConversationSelection {
  const sourceNode = nodeFromId(db, operation.source_node_id);
  const sourceTree = logicalTreeFromRoot(db, operation.source_root_thread_id);
  if (
    sourceNode === null ||
    sourceNode.treeRootThreadId !== operation.source_root_thread_id ||
    sourceTree === null ||
    sourceTree.project_id !== child.projectId
  ) {
    throw new Error(
      "Response Fork source no longer belongs to its Logical Tree.",
    );
  }
  const now = Date.now();
  const path = lineageForNode(db, sourceNode);
  db.prepare(
    `INSERT INTO logical_trees(
       root_thread_id, tree_session_id, project_id, environment_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(root_thread_id) DO NOTHING`,
  ).run(
    child.id,
    randomUUID(),
    sourceTree.project_id,
    sourceTree.environment_id,
    now,
    now,
  );

  let copiedParentNodeId: string | null = null;
  for (const [index, source] of path.entries()) {
    db.prepare(
      `INSERT INTO tree_nodes(
         node_id, node_kind, node_order, tree_root_thread_id, parent_node_id,
         owning_thread_id, timeline_thread_id, copied_from_node_id,
         accepted_turn_id, accepted_event_seq, completed_event_seq,
         accepted_at, completed_at, terminal_status, read_at,
         accepted_request_id, accepted_request_seq, execution_thread_id,
         source_thread_id, source_seq_end, label, conclusion, created_at, updated_at
       ) VALUES (?, 'copied', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    ).run(
      randomUUID(),
      index + 1,
      child.id,
      copiedParentNodeId,
      child.id,
      source.timelineThreadId,
      source.nodeId,
      source.acceptedTurnId,
      source.acceptedEventSeq,
      source.completedEventSeq,
      source.acceptedAt,
      source.completedAt,
      source.terminalStatus,
      source.readAt,
      source.acceptedRequestId,
      source.acceptedRequestSeq,
      source.executionThreadId,
      source.sourceThreadId,
      source.sourceSeqEnd,
      source.label,
      source.conclusion,
      now + index,
      now + index,
    );
    const copied = copiedNodeFromSource(db, child.id, source.nodeId);
    if (copied === null) {
      throw new Error("Could not persist copied Response Fork provenance.");
    }
    copiedParentNodeId = copied.nodeId;
  }
  if (copiedParentNodeId === null) {
    throw new Error("Response Fork source has no Tree Node prefix.");
  }
  db.prepare(
    `INSERT INTO tree_execution_branches(
       thread_id, tree_root_thread_id, branch_parent_node_id,
       source_thread_id, source_seq_end, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id) DO UPDATE SET
       branch_parent_node_id = excluded.branch_parent_node_id,
       source_thread_id = excluded.source_thread_id,
       source_seq_end = excluded.source_seq_end,
       updated_at = excluded.updated_at`,
  ).run(
    child.id,
    child.id,
    copiedParentNodeId,
    operation.source_thread_id,
    operation.source_seq_end,
    now,
    now,
  );
  db.prepare(
    `UPDATE tree_response_fork_operations
     SET child_root_thread_id = ?, state = 'created', updated_at = ?
     WHERE operation_id = ?`,
  ).run(child.id, now, operation.operation_id);
  const completed = parseResponseForkOperationRow(
    db
      .prepare(
        `SELECT * FROM tree_response_fork_operations WHERE operation_id = ?`,
      )
      .get(operation.operation_id),
  );
  const selection =
    completed === null ? null : responseForkSelection(db, completed);
  if (selection === null) {
    throw new Error("Response Fork copied prefix could not be recovered.");
  }
  return selection;
}

async function recoverResponseForkOperation(
  bb: BbPluginApi,
  db: Database.Database,
  operation: ResponseForkOperationRow,
): Promise<TreeConversationSelection> {
  const matches = await listForkOperationMatches(bb, operation.operation_id);
  if (matches.length !== 1) {
    markResponseForkUncertain(db, operation.operation_id);
    throw new Error(
      "The Response Fork has no unique visible Task yet; it remains uncertain and will not be replayed automatically.",
    );
  }
  return db.transaction(() =>
    persistResponseFork(db, operation, matches[0]!),
  )();
}

async function forkResponseOperation(
  bb: BbPluginApi,
  db: Database.Database,
  input: {
    operationId: string;
    rootThreadId: string;
    sourceThreadId: string;
    sourceTurnId: string;
    sourceSeqEnd: number;
  },
): Promise<TreeConversationSelection> {
  const sourceNode = await nodeForResponseIdentity(bb, db, input);
  if (sourceNode === null) {
    throw new Error(
      "This response does not map to a completed Conversation Tree Node.",
    );
  }
  const existing = parseResponseForkOperationRow(
    db
      .prepare(
        `SELECT * FROM tree_response_fork_operations WHERE operation_id = ?`,
      )
      .get(input.operationId),
  );
  if (existing !== null) {
    if (
      existing.source_root_thread_id !== input.rootThreadId ||
      existing.source_node_id !== sourceNode.nodeId ||
      existing.source_thread_id !== input.sourceThreadId ||
      existing.source_seq_end !== input.sourceSeqEnd ||
      (existing.source_turn_id !== null &&
        existing.source_turn_id !== input.sourceTurnId)
    ) {
      throw new Error(
        "The Response Fork operation ID is already bound to different input.",
      );
    }
    const selection = responseForkSelection(db, existing);
    if (existing.state === "created" && selection !== null) return selection;
    return recoverResponseForkOperation(bb, db, existing);
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO tree_response_fork_operations(
       operation_id, source_root_thread_id, source_node_id, source_thread_id,
       source_turn_id, source_seq_end, child_root_thread_id, state, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'pending', ?, ?)`,
  ).run(
    input.operationId,
    input.rootThreadId,
    sourceNode.nodeId,
    input.sourceThreadId,
    input.sourceTurnId,
    input.sourceSeqEnd,
    now,
    now,
  );
  let child: DiscoveredForkThread;
  try {
    const raw = await bb.sdk.threads.fork({
      sourceThreadId: input.sourceThreadId,
      sourceSeqEnd: input.sourceSeqEnd,
      origin: "plugin",
      originPluginId: bb.pluginId,
      originPluginOperationId: input.operationId,
      visibility: "visible",
    });
    const parsed = parseDiscoveredForkThread(raw);
    if (parsed === null)
      throw new Error("Response Fork returned an invalid Task.");
    child = parsed;
  } catch (error) {
    const pending = parseResponseForkOperationRow(
      db
        .prepare(
          `SELECT * FROM tree_response_fork_operations WHERE operation_id = ?`,
        )
        .get(input.operationId),
    );
    if (pending !== null) {
      try {
        return await recoverResponseForkOperation(bb, db, pending);
      } catch {
        // Preserve the provider failure and retain only an explicit recovery path.
      }
    }
    throw error;
  }
  try {
    return db.transaction(() => {
      const operation = parseResponseForkOperationRow(
        db
          .prepare(
            `SELECT * FROM tree_response_fork_operations WHERE operation_id = ?`,
          )
          .get(input.operationId),
      );
      if (operation === null)
        throw new Error("Response Fork operation was lost.");
      return persistResponseFork(db, operation, child);
    })();
  } catch (error) {
    markResponseForkUncertain(db, input.operationId);
    throw error;
  }
}

function chatTreeCliUsage(): string {
  const playback = chatTreePlaybackAvailable()
    ? "|playback [--elapsed MS] [--speed N] [--tape]"
    : "";
  return `用法：tdw chat-tree [show|adopt|fork --operation-id ID --prompt TEXT [--reference NODE_ID]… [--source-seq-end N] [--title TEXT]|rename-tree --title TEXT|rename-node --node NODE_ID --label TEXT|edit --node NODE_ID [--label TEXT|--clear-label] [--human-label TEXT]… [--clear-human-labels] [--conclusion TEXT|--clear-conclusion] [--summary-override TEXT|--clear-summary-override]|accept-label --node NODE_ID --label TEXT|delete --node NODE_ID|retry-delete --operation-id ID|copy --node NODE_ID|export --node NODE_ID --host HOST_ID --directory PATH [--native | --whole-tree]${playback}]`;
}

type ChatTreeCliMutationHandlers = Pick<
  PluginRpcHandlers<typeof chatTreeRpcContract>,
  | "saveNodeMetadata"
  | "renameNode"
  | "renameTree"
  | "acceptSuggestedLabel"
  | "deleteNode"
  | "retryDeleteNode"
  | "conversationMarkdown"
  | "writeMarkdownExport"
  | "exportNativeConversation"
  | "playbackAvailability"
  | "playbackSnapshot"
  | "playbackTape"
>;

async function treeCliDiagnostics(
  bb: BbPluginApi,
  nodes: readonly TreeNodeMetadata[],
) {
  const projections = await listAuthoritativeProjections(bb, [
    ...new Set(nodes.map((node) => node.owningThreadId)),
  ]);
  const turnUsages = await listAuthoritativeTurnUsages(bb, nodes);
  return buildTreeNodeDiagnostics(nodes, projections, turnUsages);
}

function cliOption(argv: readonly string[], name: string): string | undefined {
  const index = argv.lastIndexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  return value === undefined || value.startsWith("--") ? undefined : value;
}

function cliOptionValues(argv: readonly string[], name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === `--${name}`) values.push(argv[index + 1]!);
  }
  return values;
}

function cliText(value: unknown, name: string): string | { error: string } {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text : { error: `必须提供非空 --${name}。` };
}

function cliOptionalText(
  value: unknown,
  name: string,
  clear: boolean,
): string | null | undefined | { error: string } {
  if (value !== undefined && clear) {
    return { error: `--${name} 不能与 --clear-${name} 同时使用。` };
  }
  if (clear) return null;
  if (value === undefined) return undefined;
  const text = typeof value === "string" ? value.trim() : "";
  return text
    ? text
    : { error: `--${name} 不能为空；请使用 --clear-${name} 清空该字段。` };
}

function isCliError(value: unknown): value is { error: string } {
  return value !== null && typeof value === "object" && "error" in value;
}

type ChatTreeCliMutationInput =
  | {
      command: "edit";
      input: {
        activeThreadId: string;
        nodeId: string;
        label?: string | null;
        humanLabels?: string[];
        conclusion?: string | null;
        summaryOverride?: string | null;
      };
    }
  | {
      command: "accept-label";
      input: { activeThreadId: string; nodeId: string; label: string };
    }
  | {
      command: "rename-node";
      input: { activeThreadId: string; nodeId: string; label: string };
    }
  | {
      command: "rename-tree";
      input: { activeThreadId: string; title: string };
    }
  | { command: "delete"; input: { activeThreadId: string; nodeId: string } }
  | {
      command: "retry-delete";
      input: { activeThreadId: string; operationId: string };
    };

function parseNodeMutationCliInput(
  argv: readonly string[],
  activeThreadId: string,
  command: ChatTreeCliMutationInput["command"],
): ChatTreeCliMutationInput | { error: string } {
  try {
    if (command === "rename-tree") {
      const { values } = parseArgs({
        args: argv,
        options: { title: { type: "string" } },
        strict: true,
      });
      const title = cliText(values.title, "title");
      return typeof title === "string"
        ? { command, input: { activeThreadId, title } }
        : title;
    }
    if (command === "rename-node") {
      const { values } = parseArgs({
        args: argv,
        options: { node: { type: "string" }, label: { type: "string" } },
        strict: true,
      });
      const nodeId = cliText(values.node, "node");
      const label = cliText(values.label, "label");
      if (typeof nodeId !== "string") return nodeId;
      return typeof label === "string"
        ? { command, input: { activeThreadId, nodeId, label } }
        : label;
    }
    if (command === "edit") {
      const { values } = parseArgs({
        args: argv,
        options: {
          node: { type: "string" },
          label: { type: "string" },
          "clear-label": { type: "boolean" },
          "human-label": { type: "string", multiple: true },
          "clear-human-labels": { type: "boolean" },
          conclusion: { type: "string" },
          "clear-conclusion": { type: "boolean" },
          "summary-override": { type: "string" },
          "clear-summary-override": { type: "boolean" },
        },
        strict: true,
      });
      const nodeId = cliText(values.node, "node");
      if (typeof nodeId !== "string") return nodeId;
      const label = cliOptionalText(
        values.label,
        "label",
        values["clear-label"] === true,
      );
      const conclusion = cliOptionalText(
        values.conclusion,
        "conclusion",
        values["clear-conclusion"] === true,
      );
      const summaryOverride = cliOptionalText(
        values["summary-override"],
        "summary-override",
        values["clear-summary-override"] === true,
      );
      if (isCliError(label)) return label;
      if (isCliError(conclusion)) return conclusion;
      if (isCliError(summaryOverride)) return summaryOverride;
      const rawHumanLabels = values["human-label"];
      const humanLabels = Array.isArray(rawHumanLabels)
        ? rawHumanLabels.map((value) =>
            typeof value === "string" ? value.trim() : "",
          )
        : undefined;
      if (
        rawHumanLabels !== undefined &&
        (!humanLabels || humanLabels.some((value) => value.length === 0))
      ) {
        return { error: "--human-label 必须为非空文本。" };
      }
      if (humanLabels && values["clear-human-labels"] === true) {
        return {
          error: "--human-label 不能与 --clear-human-labels 同时使用。",
        };
      }
      if ((humanLabels?.length ?? 0) > 20) {
        return { error: "最多可提供 20 个 --human-label。" };
      }
      if (
        label === undefined &&
        humanLabels === undefined &&
        values["clear-human-labels"] !== true &&
        conclusion === undefined &&
        summaryOverride === undefined
      ) {
        return { error: "edit 至少需要提供一个要修改或清空的字段。" };
      }
      return {
        command,
        input: {
          activeThreadId,
          nodeId,
          ...(label === undefined ? {} : { label }),
          ...(humanLabels === undefined
            ? values["clear-human-labels"] === true
              ? { humanLabels: [] }
              : {}
            : { humanLabels }),
          ...(conclusion === undefined ? {} : { conclusion }),
          ...(summaryOverride === undefined ? {} : { summaryOverride }),
        },
      };
    }
    const { values } = parseArgs({
      args: argv,
      options:
        command === "accept-label"
          ? { node: { type: "string" }, label: { type: "string" } }
          : command === "delete"
            ? { node: { type: "string" } }
            : { "operation-id": { type: "string" } },
      strict: true,
    });
    if (command === "retry-delete") {
      const operationId = cliText(values["operation-id"], "operation-id");
      return typeof operationId === "string"
        ? { command, input: { activeThreadId, operationId } }
        : operationId;
    }
    const nodeId = cliText(values.node, "node");
    if (typeof nodeId !== "string") return nodeId;
    if (command === "delete") {
      return { command, input: { activeThreadId, nodeId } };
    }
    const label = cliText(values.label, "label");
    return typeof label === "string"
      ? { command, input: { activeThreadId, nodeId, label } }
      : label;
  } catch {
    return { error: `命令参数无效。\n${chatTreeCliUsage()}` };
  }
}

function parseForkCliInput(
  argv: readonly string[],
  activeThreadId: string,
  parentNodeId: string,
): ForkNodeInput | { error: string } {
  const supportedOptions = new Set([
    "--operation-id",
    "--prompt",
    "--reference",
    "--source-seq-end",
    "--title",
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!supportedOptions.has(token)) {
      return { error: `Unknown fork option: ${token}\n${chatTreeCliUsage()}` };
    }
    index += 1;
    if (index >= argv.length || argv[index]!.startsWith("--")) {
      return { error: `Missing value for ${token}\n${chatTreeCliUsage()}` };
    }
  }
  const operationId = cliOption(argv, "operation-id")?.trim();
  const prompt = cliOption(argv, "prompt")?.trim();
  if (!operationId) {
    return {
      error:
        "fork requires --operation-id so a lost response can be retried without creating a duplicate Thread.",
    };
  }
  if (!prompt) return { error: "fork requires a non-empty --prompt." };
  if (prompt.length > 100_000) {
    return { error: "--prompt must contain at most 100000 characters." };
  }
  const rawSourceSeqEnd = cliOption(argv, "source-seq-end");
  const sourceSeqEnd =
    rawSourceSeqEnd === undefined ? null : Number(rawSourceSeqEnd);
  if (
    rawSourceSeqEnd !== undefined &&
    (!/^(0|[1-9]\d*)$/u.test(rawSourceSeqEnd) ||
      sourceSeqEnd === null ||
      !Number.isSafeInteger(sourceSeqEnd))
  ) {
    return { error: "--source-seq-end must be a non-negative integer." };
  }
  const rawTitle = cliOption(argv, "title")?.trim();
  if (rawTitle !== undefined && rawTitle.length === 0) {
    return { error: "--title must not be empty." };
  }
  if (rawTitle !== undefined && rawTitle.length > 200) {
    return { error: "--title must contain at most 200 characters." };
  }
  const referenceNodeIds = cliOptionValues(argv, "reference").map((value) =>
    value.trim(),
  );
  if (referenceNodeIds.some((nodeId) => nodeId.length === 0)) {
    return { error: "--reference must name a non-empty Tree Node ID." };
  }
  return {
    activeThreadId,
    operationId,
    parentNodeId,
    prompt,
    mentions: referenceNodeIds.map((nodeId) => ({
      end: 0,
      resource: {
        itemId: `${TREE_NODE_MENTION_PROVIDER_ID}:${nodeId}`,
        kind: "plugin" as const,
        label: `Conversation Tree Node ${nodeId}`,
        pluginId: CHAT_TREE_PLUGIN_ID,
      },
      start: 0,
    })),
    sourceSeqEnd,
    title: rawTitle ?? null,
  };
}

async function runCli(
  bb: BbPluginApi,
  db: Database.Database,
  argv: readonly string[],
  threadId: string | undefined,
  publishChanged: (threadId: string) => void,
  mutations: ChatTreeCliMutationHandlers,
  backfill: (branch: TreeExecutionBranchRow) => Promise<boolean>,
): Promise<PluginCliResult> {
  const command = argv[0] ?? "show";
  const allowed = new Set([
    "show",
    "adopt",
    "fork",
    "rename-tree",
    "rename-node",
    "edit",
    "accept-label",
    "delete",
    "retry-delete",
    "copy",
    "export",
  ]);
  if (chatTreePlaybackAvailable()) allowed.add("playback");
  if (!allowed.has(command)) {
    return {
      exitCode: 2,
      stderr: chatTreeCliUsage(),
    };
  }
  if (!threadId) {
    return {
      exitCode: 2,
      stderr: "Run this command from a bb Thread.",
    };
  }
  if (command === "copy" || command === "export") {
    let values;
    try {
      values = parseArgs({
        args: [...argv.slice(1)],
        options: {
          node: { type: "string" },
          host: { type: "string" },
          directory: { type: "string" },
          "whole-tree": { type: "boolean" },
          native: { type: "boolean" },
        },
      }).values;
    } catch (error) {
      return {
        exitCode: 2,
        stderr: error instanceof Error ? error.message : chatTreeCliUsage(),
      };
    }
    if (!values.node?.trim()) {
      return { exitCode: 2, stderr: "--node NODE_ID is required." };
    }
    if (command === "copy") {
      if (
        values.host !== undefined ||
        values.directory !== undefined ||
        values["whole-tree"] ||
        values.native
      ) {
        return {
          exitCode: 2,
          stderr: "copy accepts only --node; use export for files.",
        };
      }
      const result = await mutations.conversationMarkdown({
        activeThreadId: threadId,
        nodeId: values.node,
        mode: "path",
      });
      return { exitCode: 0, stdout: result.files[0]?.content ?? "" };
    }
    if (!values.host?.trim() || !values.directory?.trim()) {
      return {
        exitCode: 2,
        stderr: "export requires --host HOST_ID and --directory PATH.",
      };
    }
    if (values.native && values["whole-tree"]) {
      return {
        exitCode: 2,
        stderr:
          "--native exports one root-to-node path; it cannot be combined with --whole-tree.",
      };
    }
    if (values.native) {
      const result = await mutations.exportNativeConversation({
        activeThreadId: threadId,
        nodeId: values.node,
        hostId: values.host,
        directoryPath: values.directory,
      });
      return { exitCode: 0, stdout: JSON.stringify(result) };
    }
    const result = await mutations.writeMarkdownExport({
      activeThreadId: threadId,
      nodeId: values.node,
      mode: values["whole-tree"] ? "tree" : "path",
      hostId: values.host,
      directoryPath: values.directory,
    });
    return { exitCode: 0, stdout: JSON.stringify(result) };
  }
  if (command === "playback") {
    let values;
    try {
      values = parseArgs({
        args: [...argv.slice(1)],
        options: {
          elapsed: { type: "string" },
          speed: { type: "string" },
          tape: { type: "boolean" },
        },
        strict: true,
      }).values;
    } catch (error) {
      return {
        exitCode: 2,
        stderr: error instanceof Error ? error.message : chatTreeCliUsage(),
      };
    }
    if (values.tape === true) {
      return {
        exitCode: 0,
        stdout: JSON.stringify(
          await mutations.playbackTape({ activeThreadId: threadId }),
        ),
      };
    }
    const elapsedRaw = values.elapsed ?? "0";
    const speedRaw = values.speed ?? "1";
    const elapsedMs = Number(elapsedRaw);
    const speed = Number(speedRaw);
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
      return { exitCode: 2, stderr: "--elapsed must be a number ≥ 0." };
    }
    if (!Number.isFinite(speed) || speed <= 0) {
      return { exitCode: 2, stderr: "--speed must be a number > 0." };
    }
    return {
      exitCode: 0,
      stdout: JSON.stringify(
        await mutations.playbackSnapshot({
          activeThreadId: threadId,
          elapsedMs: effectivePlaybackElapsedMs(elapsedMs, speed),
        }),
      ),
    };
  }
  if (command === "adopt") {
    const branch = await ensureRootTree(bb, db, threadId);
    await backfill(branch);
    const logicalTree = logicalTreeFromRoot(db, branch.tree_root_thread_id);
    if (logicalTree === null)
      throw new Error("Logical Tree was not persisted.");
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        nodes: listNodesForTreeRoot(db, branch.tree_root_thread_id).nodes,
        logicalTreeId: logicalTree.tree_session_id,
      }),
    };
  }
  if (command === "fork") {
    const parent = latestNodeForThread(db, threadId);
    if (parent === null) {
      return {
        exitCode: 1,
        stderr: "The current Thread has no accepted Tree Node to fork.",
      };
    }
    const input = parseForkCliInput(argv.slice(1), threadId, parent.nodeId);
    if ("error" in input) return { exitCode: 2, stderr: input.error };
    const result = await forkNodeOperation(bb, db, input, publishChanged);
    return { exitCode: 0, stdout: JSON.stringify(result) };
  }
  if (
    command === "edit" ||
    command === "rename-tree" ||
    command === "rename-node" ||
    command === "accept-label" ||
    command === "delete" ||
    command === "retry-delete"
  ) {
    const parsed = parseNodeMutationCliInput(argv.slice(1), threadId, command);
    if ("error" in parsed) return { exitCode: 2, stderr: parsed.error };
    if (parsed.command === "edit") {
      const input = chatTreeRpcContract.saveNodeMetadata.input.safeParse(
        parsed.input,
      );
      return input.success
        ? {
            exitCode: 0,
            stdout: JSON.stringify(
              await mutations.saveNodeMetadata(input.data),
            ),
          }
        : { exitCode: 2, stderr: "edit 参数不符合 Node 约束。" };
    }
    if (parsed.command === "rename-tree") {
      const input = chatTreeRpcContract.renameTree.input.safeParse(
        parsed.input,
      );
      return input.success
        ? {
            exitCode: 0,
            stdout: JSON.stringify(await mutations.renameTree(input.data)),
          }
        : { exitCode: 2, stderr: "rename-tree 参数不符合 Tree 名称约束。" };
    }
    if (parsed.command === "rename-node") {
      const input = chatTreeRpcContract.renameNode.input.safeParse(
        parsed.input,
      );
      return input.success
        ? {
            exitCode: 0,
            stdout: JSON.stringify(await mutations.renameNode(input.data)),
          }
        : { exitCode: 2, stderr: "rename-node 参数不符合 Node 名称约束。" };
    }
    if (parsed.command === "accept-label") {
      const input = chatTreeRpcContract.acceptSuggestedLabel.input.safeParse(
        parsed.input,
      );
      return input.success
        ? {
            exitCode: 0,
            stdout: JSON.stringify(
              await mutations.acceptSuggestedLabel(input.data),
            ),
          }
        : { exitCode: 2, stderr: "accept-label 参数不符合 Node 约束。" };
    }
    if (parsed.command === "delete") {
      const input = chatTreeRpcContract.deleteNode.input.safeParse(
        parsed.input,
      );
      return input.success
        ? {
            exitCode: 0,
            stdout: JSON.stringify(await mutations.deleteNode(input.data)),
          }
        : { exitCode: 2, stderr: "delete 参数不符合 Node 约束。" };
    }
    const input = chatTreeRpcContract.retryDeleteNode.input.safeParse(
      parsed.input,
    );
    return input.success
      ? {
          exitCode: 0,
          stdout: JSON.stringify(await mutations.retryDeleteNode(input.data)),
        }
      : { exitCode: 2, stderr: "retry-delete 参数不符合 Node 约束。" };
  }
  const branch = await ensureRootTree(bb, db, threadId);
  await backfill(branch);
  const nodes = listNodesForTreeRoot(db, branch.tree_root_thread_id).nodes;
  return {
    exitCode: 0,
    stdout: JSON.stringify({
      nodes,
      diagnostics: await treeCliDiagnostics(bb, nodes),
      contextReferences: listContextReferencesForTreeRoot(
        db,
        branch.tree_root_thread_id,
      ),
    }),
  };
}

export default async function plugin(bb: BbPluginApi): Promise<void> {
  const db = bb.storage.database();
  const reconciledBranchThreadIds = new Set<string>();
  const backfill = (
    branch: TreeExecutionBranchRow,
    pageLimit = Number.POSITIVE_INFINITY,
    reconcile = true,
  ) => {
    const reconcileBranch = async () => {
      if (!reconcile) {
        return backfillAcceptedTurns(bb, db, branch, pageLimit, "incremental");
      }
      const root = branchFromThread(db, branch.tree_root_thread_id);
      if (root !== null && root.thread_id !== branch.thread_id) {
        await backfillAcceptedTurns(
          bb,
          db,
          root,
          pageLimit,
          "reconcile",
          reconciledBranchThreadIds,
        );
      }
      const current = branchFromThread(db, branch.thread_id);
      if (current === null) return false;
      return backfillAcceptedTurns(
        bb,
        db,
        current,
        pageLimit,
        "reconcile",
        reconciledBranchThreadIds,
      );
    };
    return reconcileBranch();
  };
  bb.storage.migrate(db, migrations);
  rebuildNodeMemoryIndex(db);
  clearRecoveredNodeMemoryActivities(db);
  bb.background.service("node-memory-response-recovery", {
    async start(signal) {
      while (!signal.aborted) {
        const materialized = await reconcileFormalResponseDocuments(bb, db);
        if (materialized < 32) break;
      }
    },
  });
  const settings = bb.settings.define({
    treeFocusShortcut: {
      type: "select",
      label: "Tree focus shortcut",
      experimental_labelByLocale: {
        en: "Tree focus shortcut",
        "zh-Hans": "Tree 专注模式快捷键",
      },
      description:
        "Shortcut for entering or leaving the full-panel TreeView workbench mode.",
      experimental_descriptionByLocale: {
        en: "Shortcut for entering or leaving the full-panel TreeView workbench mode.",
        "zh-Hans": "进入或退出全屏 TreeView 工作台模式的快捷键。",
      },
      options: ["Mod+Shift+Y", "Mod+Shift+T", "Mod+Shift+J"],
      default: "Mod+Shift+Y",
    },
    followSelectedNode: {
      type: "boolean",
      label: "Follow selected node",
      experimental_labelByLocale: {
        en: "Follow selected node",
        "zh-Hans": "跟随选中节点",
      },
      description:
        "When a new or selected Node appears, pan the Tree canvas so that card is centered at the current zoom. Turn this off to keep the current view.",
      experimental_descriptionByLocale: {
        en: "When a new or selected Node appears, pan the Tree canvas so that card is centered at the current zoom. Turn this off to keep the current view.",
        "zh-Hans":
          "出现新的或被选中的节点时，把该卡片移到当前缩放下的画布中心。关闭后保持当前视图。",
      },
      default: false,
    },
    treeWheelZoomSpeed: {
      type: "string",
      label: "Tree wheel zoom speed",
      experimental_labelByLocale: {
        en: "Tree wheel zoom speed",
        "zh-Hans": "Tree 滚轮缩放速度",
      },
      description:
        "Wheel and trackpad zoom multiplier from 0.01 to 20. The default is 0.2.",
      experimental_descriptionByLocale: {
        en: "Wheel and trackpad zoom multiplier from 0.01 to 20. The default is 0.2.",
        "zh-Hans": "滚轮和触控板的缩放倍率，可设为 0.01 到 20；默认为 0.2。",
      },
      default: "0.2",
    },
    ...(process.env.BB_DEV_APP_PORT
      ? {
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
        }
      : {}),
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
  let { automaticAiConsolidation, crossNodeLookup } = await settings.get();
  settings.onChange((next) => {
    automaticAiConsolidation = next.automaticAiConsolidation;
    crossNodeLookup = next.crossNodeLookup;
  });

  bb.ui.registerMentionProvider({
    id: TREE_NODE_MENTION_PROVIDER_ID,
    label: "Conversation Tree Nodes",
    experimental_labelByLocale: {
      en: "Conversation Tree Nodes",
      "zh-Hans": "Conversation Tree 节点",
    },
    search({ query, threadId }) {
      return searchTreeNodeMentions(db, { query, threadId });
    },
    resolve(itemId) {
      throw new Error(
        `Conversation Tree Node ${itemId} requires grouped send resolution.`,
      );
    },
    experimental_resolveMany(itemIds, context) {
      if (context.threadId === null) {
        throw new Error(
          "Conversation Tree Nodes can only be referenced from an existing Logical Tree conversation.",
        );
      }
      const targetParent = latestNodeForThread(db, context.threadId);
      if (targetParent === null) {
        throw new Error(
          "The current conversation has no accepted Conversation Tree Node yet.",
        );
      }
      return {
        context: resolveExplicitTreeNodeReferences(db, {
          itemIds,
          operationId: context.operationId,
          targetParent,
          targetThreadId: context.threadId,
        }),
      };
    },
  });

  const publishChanged = (threadId: string) => {
    bb.realtime.publish("tree-changed", { threadId });
  };

  let playbackTapeCache: {
    key: string;
    nodes: PlaybackNodeInput[];
  } | null = null;

  const treeOperations = new Map<string, Promise<void>>();
  const serializeTreeOperation = async <T>(
    rootThreadId: string,
    action: () => T | Promise<T>,
    allowPendingReset = false,
  ): Promise<T> => {
    const previous = treeOperations.get(rootThreadId);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    treeOperations.set(rootThreadId, pending);
    await previous;
    try {
      if (
        !allowPendingReset &&
        db
          .prepare(
            `SELECT 1 FROM tree_rewind_operations WHERE tree_root_thread_id = ? AND is_root = 1 AND result_json IS NULL LIMIT 1`,
          )
          .get(rootThreadId)
      )
        throw new Error(
          "Recover the pending root Rewind before changing or exporting this Tree.",
        );
      return await action();
    } finally {
      release();
      if (treeOperations.get(rootThreadId) === pending)
        treeOperations.delete(rootThreadId);
    }
  };
  const serializeActiveTreeOperation = async <T>(
    threadId: string,
    action: () => T | Promise<T>,
  ): Promise<T> => {
    const branch = await ensureRootTree(bb, db, threadId);
    return serializeTreeOperation(branch.tree_root_thread_id, action);
  };
  const assertExportNodesPresent = (nodes: readonly TreeNodeMetadata[]) => {
    if (nodes.some((node) => nodeFromId(db, node.nodeId) === null)) {
      throw new Error(
        "The conversation changed during export. Refresh the Tree and export again.",
      );
    }
  };

  const rpcHandlers: {
    -readonly [
      Method in keyof PluginRpcHandlers<typeof chatTreeRpcContract>
    ]: PluginRpcHandlers<typeof chatTreeRpcContract>[Method];
  } = {
    async exportNativeConversation(input) {
      if (!posix.isAbsolute(input.directoryPath)) {
        throw new Error("Select an absolute local directory for export.");
      }
      const selected = await requireNodeInActiveTree(
        bb,
        db,
        input.activeThreadId,
        input.nodeId,
      );
      const thread = await bb.sdk.threads.get({
        threadId: selected.treeRootThreadId,
      });
      if (!isNativeExportProvider(thread.providerId)) {
        throw new Error("Native conversation export supports Codex and Grok.");
      }
      const nodes: ConversationExportNode[] = [];
      const sourceNodes = lineageForNode(db, selected);
      for (const node of sourceNodes) {
        nodes.push(await conversationExportNode(bb, node, "native"));
      }
      assertExportNodesPresent(sourceNodes);
      return bb.hosts
        .experimental_client({ contract: nativeExportContract })
        .call(
          "exportConversation",
          {
            providerId: thread.providerId,
            directoryPath: input.directoryPath,
            title: thread.title ?? nodes.at(-1)!.title,
            turns: nodes.map(({ prompt, response }) => ({ prompt, response })),
          },
          { hostId: input.hostId },
        );
    },
    async conversationMarkdown({ activeThreadId, nodeId, mode }) {
      const tree = await rpcHandlers.listNodes({ activeThreadId });
      const selected = await requireNodeInActiveTree(
        bb,
        db,
        activeThreadId,
        nodeId,
      );
      if (mode === "tree" && tree.truncated) {
        throw new Error(
          "The complete tree is not loaded. Refresh the tree before exporting.",
        );
      }
      const sourceNodes =
        mode === "path" ? lineageForNode(db, selected) : tree.nodes;
      const nodes: ConversationExportNode[] = [];
      for (const node of sourceNodes) {
        nodes.push(await conversationExportNode(bb, node, "markdown"));
      }
      assertExportNodesPresent(sourceNodes);
      if (mode === "path") {
        return {
          files: [
            {
              path: "conversation.md",
              content: formatConversationPathMarkdown({
                nodes,
                targetNodeId: nodeId,
              }),
            },
          ],
          nodeCount: nodes.length,
        };
      }
      const exported = exportConversationTreeMarkdown({ nodes });
      return {
        files: [
          { path: exported.readmePath, content: exported.readme },
          ...exported.files.map((file) => ({
            path: file.path,
            content: file.markdown,
          })),
        ],
        nodeCount: nodes.length,
      };
    },
    async writeMarkdownExport(input) {
      if (!posix.isAbsolute(input.directoryPath)) {
        throw new Error("Select an absolute local directory for export.");
      }
      const exported = await unguardedHandlers.conversationMarkdown(input);
      const directoryPath = posix.join(
        input.directoryPath,
        `thinkdeepwide-${randomUUID()}`,
      );
      await bb.sdk.files.mkdir({
        hostId: input.hostId,
        rootPath: input.directoryPath,
        path: directoryPath,
        recursive: false,
      });
      try {
        for (const file of exported.files) {
          const written = await bb.sdk.files.write({
            hostId: input.hostId,
            rootPath: directoryPath,
            path: posix.join(directoryPath, file.path),
            content: file.content,
            contentEncoding: "utf8",
            createParents: true,
            expectedSha256: null,
          });
          if (written.outcome !== "written") {
            throw new Error(
              "An export file already exists. No existing file was overwritten.",
            );
          }
        }
      } catch (error) {
        try {
          await bb.sdk.files.remove({
            hostId: input.hostId,
            rootPath: input.directoryPath,
            path: directoryPath,
            recursive: true,
          });
        } catch {
          throw new Error(
            `Export failed and its partial files remain at ${directoryPath}.`,
            { cause: error },
          );
        }
        throw error;
      }
      return { directoryPath, fileCount: exported.files.length };
    },
    async listNodes({ activeThreadId }) {
      const activeBranch = await ensureRootTree(bb, db, activeThreadId);
      const logicalTree = logicalTreeFromRoot(
        db,
        activeBranch.tree_root_thread_id,
      );
      if (logicalTree === null) {
        throw new Error("Logical Tree was not persisted.");
      }
      const rootThread = await bb.sdk.threads.get({
        threadId: activeBranch.tree_root_thread_id,
      });
      const activeBackfillComplete = await backfill(
        activeBranch,
        TREE_BRANCH_BACKFILL_PAGE_LIMIT,
      );
      db.transaction(() => {
        migrateUnambiguousLegacyBranches(db, activeBranch.tree_root_thread_id);
      })();
      const visibleBeforeBackfill = listNodesForTreeRoot(
        db,
        activeBranch.tree_root_thread_id,
      );
      const branches = listBranchesForBackfill(
        db,
        activeBranch.tree_root_thread_id,
        activeBranch.thread_id,
        visibleBeforeBackfill.nodes.map((node) => node.nodeId),
      );
      const otherBackfillsComplete = await Promise.all(
        branches
          .filter((branch) => branch.thread_id !== activeBranch.thread_id)
          .map((branch) =>
            backfill(branch, TREE_BRANCH_BACKFILL_PAGE_LIMIT, false),
          ),
      );
      const initialTreeResult = listNodesForTreeRoot(
        db,
        activeBranch.tree_root_thread_id,
      );
      const changed = db.transaction(() => {
        let didChange = false;
        for (const node of initialTreeResult.nodes) {
          didChange = syncQuickSummaryFromServer(bb, db, node) || didChange;
          didChange = syncFinalEnrichmentFromServer(bb, db, node) || didChange;
        }
        return didChange;
      })();
      if (changed) publishChanged(activeBranch.tree_root_thread_id);
      const treeResult = changed
        ? listNodesForTreeRoot(db, activeBranch.tree_root_thread_id)
        : initialTreeResult;
      const forkOperations = listPendingForkOperations(
        db,
        treeResult.nodes.map((node) => node.nodeId),
      );
      const projections = await listAuthoritativeProjections(bb, [
        ...new Set([
          ...treeResult.nodes.map((node) => node.owningThreadId),
          ...forkOperations.flatMap((operation) =>
            operation.childThreadId === null ? [] : [operation.childThreadId],
          ),
        ]),
      ]);
      const turnUsages = await listAuthoritativeTurnUsages(
        bb,
        treeResult.nodes,
      );
      return {
        logicalTreeId: logicalTree.tree_session_id,
        treeTitle: rootThread.title?.trim() || null,
        nodes: treeResult.nodes,
        projections,
        turnUsages,
        diagnosticsAvailable: Boolean(process.env.BB_DEV_APP_PORT),
        nativeExportProvider: isNativeExportProvider(rootThread.providerId)
          ? rootThread.providerId
          : null,
        diagnostics: buildTreeNodeDiagnostics(
          treeResult.nodes,
          projections,
          turnUsages,
        ),
        contextReferences: listContextReferencesForTreeRoot(
          db,
          activeBranch.tree_root_thread_id,
        ),
        nodeMemoryActivities: listNodeMemoryActivitiesForTreeRoot(
          db,
          activeBranch.tree_root_thread_id,
        ),
        forkOperations,
        deleteOperations: listUnresolvedDeleteOperations(
          db,
          activeBranch.tree_root_thread_id,
        ).map(presentDeleteOperation),
        rewindOperations: db
          .prepare(
            `SELECT * FROM tree_rewind_operations WHERE tree_root_thread_id = ? AND acknowledged_at IS NULL ORDER BY created_at`,
          )
          .all(activeBranch.tree_root_thread_id)
          .map(presentRewindOperation),
        sealedThreadIds: listSealedThreadIds(
          db,
          activeBranch.tree_root_thread_id,
        ),
        truncated:
          treeResult.truncated ||
          !activeBackfillComplete ||
          otherBackfillsComplete.includes(false),
        viewport: viewportForTreeRoot(db, activeBranch.tree_root_thread_id),
      };
    },
    async saveViewport({ activeThreadId, viewport }) {
      const branch = await ensureRootTree(bb, db, activeThreadId);
      return {
        viewport: saveViewportForTreeRoot(
          db,
          branch.tree_root_thread_id,
          viewport,
        ),
      };
    },
    async saveFollowSelectedNode({ enabled }) {
      const next = await settings.experimental_set({
        followSelectedNode: enabled,
      });
      return { enabled: next.followSelectedNode };
    },
    async adoptRoot({ threadId }) {
      const branch = await ensureRootTree(bb, db, threadId);
      await backfill(branch);
      const logicalTree = logicalTreeFromRoot(db, branch.tree_root_thread_id);
      if (logicalTree === null)
        throw new Error("Logical Tree was not persisted.");
      publishChanged(threadId);
      return {
        nodes: listNodesForTreeRoot(db, branch.tree_root_thread_id).nodes,
        logicalTreeId: logicalTree.tree_session_id,
      };
    },
    async saveNodeMetadata(input) {
      const current = await requireNodeInActiveTree(
        bb,
        db,
        input.activeThreadId,
        input.nodeId,
      );
      const node = saveNodeMetadata(
        db,
        current.nodeId,
        input.label === undefined ? current.label : input.label,
        input.humanLabels === undefined
          ? current.humanLabels
          : input.humanLabels,
        input.conclusion === undefined ? current.conclusion : input.conclusion,
        input.summaryOverride === undefined
          ? current.summaryOverride
          : input.summaryOverride,
      );
      publishChanged(node.owningThreadId);
      return { node };
    },
    async renameNode(input) {
      const current = await requireNodeInActiveTree(
        bb,
        db,
        input.activeThreadId,
        input.nodeId,
      );
      const node = saveNodeMetadata(
        db,
        current.nodeId,
        input.label,
        current.humanLabels,
        current.conclusion,
        current.summaryOverride,
      );
      publishChanged(node.treeRootThreadId);
      return { node };
    },
    async renameTree({ activeThreadId, title }) {
      const branch = await ensureRootTree(bb, db, activeThreadId);
      const updated = await bb.sdk.threads.update({
        threadId: branch.tree_root_thread_id,
        title,
      });
      if (updated.id !== branch.tree_root_thread_id) {
        throw new Error("The visible Tree Thread changed while renaming it.");
      }
      const treeTitle = updated.title?.trim();
      if (!treeTitle) {
        throw new Error("The Tree title was not saved.");
      }
      publishChanged(branch.tree_root_thread_id);
      return { treeTitle };
    },
    async acceptSuggestedLabel(input) {
      const current = await requireNodeInActiveTree(
        bb,
        db,
        input.activeThreadId,
        input.nodeId,
      );
      const node = acceptSuggestedLabel(db, current, input.label);
      publishChanged(node.owningThreadId);
      return { node };
    },
    async selectNode({ activeThreadId, nodeId }) {
      const activeBranch = await ensureRootTree(bb, db, activeThreadId);
      await backfill(activeBranch);
      const selectedNode = nodeFromId(db, nodeId);
      if (
        selectedNode === null ||
        selectedNode.treeRootThreadId !== activeBranch.tree_root_thread_id
      ) {
        throw new Error(
          "This Conversation Tree Node is unavailable in the active Logical Tree.",
        );
      }
      return { selection: conversationSelectionForNode(db, selectedNode) };
    },
    async resolveResponseNode({
      rootThreadId,
      sourceSeqEnd,
      sourceThreadId,
      sourceTurnId,
    }) {
      if (logicalTreeFromRoot(db, rootThreadId) === null) {
        const branch = await ensureRootTree(bb, db, rootThreadId);
        await backfill(branch);
      }
      const sourceBranch = branchFromThread(db, sourceThreadId);
      if (
        sourceBranch === null ||
        sourceBranch.tree_root_thread_id !== rootThreadId
      ) {
        throw new Error(
          "This response is not part of the selected Logical Tree.",
        );
      }
      await backfill(sourceBranch);
      const selectedNode = await nodeForResponseIdentity(bb, db, {
        rootThreadId,
        sourceSeqEnd,
        sourceThreadId,
        sourceTurnId,
      });
      if (selectedNode === null) {
        throw new Error(
          "This response does not end at a completed Conversation Tree Node.",
        );
      }
      return { selection: conversationSelectionForNode(db, selectedNode) };
    },
    async prepareRewind(input) {
      const { selection } = await rpcHandlers.resolveResponseNode(input);
      const node =
        selection.selectedNodeId === null
          ? null
          : nodeFromId(db, selection.selectedNodeId);
      if (node === null) throw new Error("The response Node no longer exists.");
      const { prompt } = await nodeConversationText(bb, node, true);
      if (prompt.trim() === "" || nodeFromId(db, node.nodeId) === null)
        throw new Error("The original user prompt is unavailable.");
      return {
        nodeId: node.nodeId,
        prompt,
        deletedNodeCount: nodeDeletionClosure(db, node, true).deletedNodeIds
          .length,
        targetLabel:
          node.label ??
          node.finalSummary ??
          node.quickSummary ??
          `Turn ${node.acceptedEventSeq}`,
      };
    },
    async rewindNode(input) {
      const stored = db
        .prepare(`SELECT * FROM tree_rewind_operations WHERE operation_id = ?`)
        .get(input.operationId);
      if (
        !isObject(stored) &&
        deleteOperationFromId(db, input.operationId) !== null
      ) {
        throw new Error(
          "This operation ID is already used by another deletion.",
        );
      }
      if (isObject(stored)) {
        if (
          textAt(stored, "tree_root_thread_id") !== input.rootThreadId ||
          textAt(stored, "node_id") !== input.nodeId
        ) {
          throw new Error(
            "This Rewind operation is already bound to another Node.",
          );
        }
        const resultJson = textAt(stored, "result_json");
        if (resultJson !== null) {
          if (deleteOperationFromId(db, input.operationId) !== null)
            await completeDeleteOperation(bb, db, input.operationId);
          return chatTreeRpcContract.rewindNode.output.parse(
            JSON.parse(resultJson),
          );
        }
      }
      const node = await requireNodeInActiveTree(
        bb,
        db,
        input.rootThreadId,
        input.nodeId,
      );
      if (
        node.treeRootThreadId !== input.rootThreadId ||
        node.completedEventSeq === null
      ) {
        throw new Error("Only a completed response can be rewound.");
      }
      await stopDeletedExecutions(
        bb,
        db,
        nodeDeletionClosure(db, node, true).deletedNodeIds,
        false,
      );
      await settleDeletionForks(
        bb,
        db,
        nodeDeletionClosure(db, node, true).deletedNodeIds,
      );
      const closure = nodeDeletionClosure(db, node, true);
      await stopDeletedExecutions(bb, db, closure.deletedNodeIds);
      const isRoot = closure.retainedParent === null;
      let baseline = isObject(stored)
        ? integerAt(stored, "context_baseline_seq")
        : null;
      if (!isObject(stored)) {
        const { prompt } = await nodeConversationText(bb, node, true);
        if (prompt.trim() === "")
          throw new Error("The original user prompt is unavailable.");
        if (isRoot) {
          baseline = (
            await bb.sdk.threads.timeline({
              threadId: input.rootThreadId,
              segmentLimit: "1",
              includeNestedRows: "false",
            })
          ).contextBoundarySeq;
        }
        if (nodeFromId(db, node.nodeId) === null)
          throw new Error("The Node changed before Rewind could start.");
        db.prepare(
          `INSERT INTO tree_rewind_operations(operation_id, tree_root_thread_id, node_id, prompt, target_label,
          deleted_node_ids_json, context_baseline_seq, is_root, result_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        ).run(
          input.operationId,
          input.rootThreadId,
          node.nodeId,
          prompt,
          node.label ??
            node.finalSummary ??
            node.quickSummary ??
            `Turn ${node.acceptedEventSeq}`,
          JSON.stringify(closure.deletedNodeIds),
          baseline,
          isRoot ? 1 : 0,
          Date.now(),
        );
        publishChanged(input.rootThreadId);
      }
      let rootContextBoundary: number | null = null;
      if (isRoot) {
        const current = await bb.sdk.threads.timeline({
          threadId: input.rootThreadId,
          segmentLimit: "1",
          includeNestedRows: "false",
        });
        if ((current.contextBoundarySeq ?? 0) <= (baseline ?? 0)) {
          await bb.sdk.threads.clearContext({ threadId: input.rootThreadId });
        }
        const cleared = await bb.sdk.threads.timeline({
          threadId: input.rootThreadId,
          segmentLimit: "1",
          includeNestedRows: "false",
        });
        rootContextBoundary = cleared.contextBoundarySeq;
        if (
          rootContextBoundary === null ||
          rootContextBoundary <= (baseline ?? 0)
        ) {
          throw new Error(
            "The native context reset could not be verified. Rewind can be retried safely.",
          );
        }
      }
      await deleteNodeOperation(bb, db, input.nodeId, publishChanged, {
        operationId: input.operationId,
        rootContextBoundary,
      });
      reconciledBranchThreadIds.delete(input.rootThreadId);
      const completed = db
        .prepare(
          `SELECT result_json FROM tree_rewind_operations WHERE operation_id = ?`,
        )
        .get(input.operationId);
      const resultJson = isObject(completed)
        ? textAt(completed, "result_json")
        : null;
      if (resultJson === null)
        throw new Error("The Rewind result is unavailable.");
      return chatTreeRpcContract.rewindNode.output.parse(
        JSON.parse(resultJson),
      );
    },
    async getRewindOperation({ rootThreadId, operationId }) {
      await ensureRootTree(bb, db, rootThreadId);
      return presentRewindOperation(
        db
          .prepare(
            `SELECT * FROM tree_rewind_operations WHERE operation_id = ? AND tree_root_thread_id = ?`,
          )
          .get(operationId, rootThreadId),
      );
    },
    async acknowledgeRewind({ rootThreadId, operationId }) {
      await ensureRootTree(bb, db, rootThreadId);
      const updated = db
        .prepare(
          `UPDATE tree_rewind_operations SET acknowledged_at = ? WHERE operation_id = ? AND tree_root_thread_id = ? AND result_json IS NOT NULL`,
        )
        .run(Date.now(), operationId, rootThreadId);
      if (updated.changes === 0)
        throw new Error("The Rewind operation has not completed.");
      publishChanged(rootThreadId);
      return { acknowledged: true };
    },
    async responseActionAvailability({
      rootThreadId,
      sourceThreadId,
      sourceTurnId,
      sourceSeqEnd,
    }) {
      if (logicalTreeFromRoot(db, rootThreadId) === null) {
        const branch = await ensureRootTree(bb, db, rootThreadId);
        await backfill(branch);
      }
      const sourceBranch = branchFromThread(db, sourceThreadId);
      if (
        sourceBranch === null ||
        sourceBranch.tree_root_thread_id !== rootThreadId
      ) {
        return { available: false };
      }
      await backfill(sourceBranch);
      return {
        available:
          (await nodeForResponseIdentity(bb, db, {
            rootThreadId,
            sourceSeqEnd,
            sourceThreadId,
            sourceTurnId,
          })) !== null,
      };
    },
    async forkResponse(input) {
      return {
        selection: await forkResponseOperation(bb, db, input),
      };
    },
    async forkNode(input) {
      await requireNodeInActiveTree(
        bb,
        db,
        input.activeThreadId,
        input.parentNodeId,
      );
      return forkNodeOperation(bb, db, input, publishChanged);
    },
    async deleteNode({ activeThreadId, nodeId }) {
      await requireNodeInActiveTree(bb, db, activeThreadId, nodeId);
      return deleteNodeOperation(bb, db, nodeId, publishChanged);
    },
    async markNodeRead(input) {
      await requireNodeInActiveTree(bb, db, input.activeThreadId, input.nodeId);
      const node = db.transaction(() => markNodeRead(db, input))();
      publishChanged(node.treeRootThreadId);
      return { node };
    },
    async retryDeleteNode({ activeThreadId, operationId }) {
      const activeBranch = await ensureRootTree(bb, db, activeThreadId);
      const operation = deleteOperationFromId(db, operationId);
      if (
        operation === null ||
        operation.tree_root_thread_id !== activeBranch.tree_root_thread_id
      ) {
        throw new Error(
          "This Node deletion operation is unavailable in the active Logical Tree.",
        );
      }
      return retryDeleteNodeOperation(bb, db, operationId, publishChanged);
    },
    async playbackAvailability() {
      return { available: chatTreePlaybackAvailable() };
    },
    async playbackTape({ activeThreadId }) {
      if (!chatTreePlaybackAvailable()) {
        return { available: false, nodes: [] };
      }
      const tree = await rpcHandlers.listNodes({ activeThreadId });
      const key = tree.nodes
        .map(
          (node) =>
            `${node.nodeId}:${node.updatedAt}:${node.completedAt ?? ""}:${node.quickSummaryUsage.inputTokens ?? ""}:${node.finalEnrichmentUsage.inputTokens ?? ""}`,
        )
        .join("|");
      const cachedTape = playbackTapeCache;
      if (cachedTape !== null && cachedTape.key === key) {
        return { available: true, nodes: cachedTape.nodes };
      }
      const nodes: PlaybackNodeInput[] = [];
      for (const node of tree.nodes) {
        const text = await nodeConversationText(bb, node);
        const turn = tree.turnUsages.find(
          (usage) =>
            usage.threadId === node.owningThreadId &&
            usage.turnId === node.acceptedTurnId,
        );
        nodes.push({
          assistantText: text.response,
          acceptedAt: node.acceptedAt ?? 0,
          acceptedTurnId: node.acceptedTurnId,
          cachedInputTokens: turn?.usage.cachedInputTokens ?? null,
          completedAt: node.completedAt,
          helperInputTokens: helperInputTokensOf(node),
          nodeId: node.nodeId,
          parentNodeId: node.parentNodeId,
          uncachedInputTokens: turn?.usage.uncachedInputTokens ?? null,
          userPrompt: text.prompt,
        });
      }
      playbackTapeCache = { key, nodes };
      return { available: true, nodes };
    },
    async playbackSnapshot({ activeThreadId, elapsedMs }) {
      const tape = await rpcHandlers.playbackTape({ activeThreadId });
      if (!tape.available) {
        return { available: false, ...emptyPlaybackSnapshot() };
      }
      return {
        available: true,
        ...snapshotPlayback(tape.nodes, elapsedMs),
      };
    },
  };
  const unguardedHandlers = { ...rpcHandlers };
  rpcHandlers.exportNativeConversation = (input) =>
    serializeActiveTreeOperation(input.activeThreadId, () =>
      unguardedHandlers.exportNativeConversation(input),
    );
  rpcHandlers.conversationMarkdown = (input) =>
    serializeActiveTreeOperation(input.activeThreadId, () =>
      unguardedHandlers.conversationMarkdown(input),
    );
  rpcHandlers.writeMarkdownExport = (input) =>
    serializeActiveTreeOperation(input.activeThreadId, () =>
      unguardedHandlers.writeMarkdownExport(input),
    );
  rpcHandlers.forkNode = (input) =>
    serializeActiveTreeOperation(input.activeThreadId, () =>
      unguardedHandlers.forkNode(input),
    );
  rpcHandlers.forkResponse = (input) =>
    serializeTreeOperation(input.rootThreadId, () =>
      unguardedHandlers.forkResponse(input),
    );
  rpcHandlers.deleteNode = (input) =>
    serializeActiveTreeOperation(input.activeThreadId, () =>
      unguardedHandlers.deleteNode(input),
    );
  rpcHandlers.rewindNode = (input) =>
    serializeTreeOperation(
      input.rootThreadId,
      () => unguardedHandlers.rewindNode(input),
      true,
    );
  rpcHandlers.retryDeleteNode = (input) =>
    serializeActiveTreeOperation(input.activeThreadId, () =>
      unguardedHandlers.retryDeleteNode(input),
    );
  bb.rpc.register(chatTreeRpcContract, rpcHandlers);

  bb.events.on("thread.deleted", async ({ thread }) => {
    bb.experimental_helperJobs.cancelForThread({ threadId: thread.id });
    const rootThreadId =
      branchFromThread(db, thread.id)?.tree_root_thread_id ?? thread.id;
    await serializeTreeOperation(
      rootThreadId,
      async () => {
        const branchesBefore = db
          .prepare(
            `SELECT thread_id FROM tree_execution_branches WHERE tree_root_thread_id = ?`,
          )
          .all(rootThreadId)
          .flatMap((row) =>
            isObject(row) && textAt(row, "thread_id")
              ? [textAt(row, "thread_id")!]
              : [],
          );
        db.transaction(() => {
          db.prepare(
            `DELETE FROM tree_node_memory_activities WHERE consuming_thread_id = ?`,
          ).run(thread.id);
          deleteTreeRecordsForThread(db, thread.id);
          for (const candidate of branchesBefore) {
            if (
              candidate !== thread.id &&
              branchFromThread(db, candidate) === null
            ) {
              db.prepare(
                `INSERT INTO tree_retained_execution_history(thread_id) VALUES (?) ON CONFLICT DO NOTHING`,
              ).run(candidate);
            }
          }
        })();
        const removedBranches = branchesBefore.filter(
          (candidate) =>
            candidate !== thread.id && branchFromThread(db, candidate) === null,
        );
        for (const candidate of removedBranches) {
          if (
            db
              .prepare(
                `SELECT 1 FROM tree_nodes WHERE owning_thread_id = ? OR timeline_thread_id = ? OR source_thread_id = ? LIMIT 1`,
              )
              .get(candidate, candidate, candidate)
          )
            continue;
          try {
            await bb.sdk.threads.delete({
              threadId: candidate,
              childThreadsConfirmed: true,
            });
            db.prepare(
              `DELETE FROM tree_retained_execution_history WHERE thread_id = ?`,
            ).run(candidate);
          } catch (error) {
            bb.log.warn(
              `Execution cleanup remains pending for ${candidate}: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
        publishChanged(thread.id);
      },
      true,
    );
  });

  bb.events.on("thread.created", async ({ thread }) => {
    if (
      thread.visibility !== "visible" ||
      thread.deletedAt !== null ||
      thread.parentThreadId !== null ||
      thread.originKind !== null
    ) {
      return;
    }
    try {
      registerTreeFirstAccepted(db, thread.id, true);
      await ensureRootTree(bb, db, thread.id);
      publishChanged(thread.id);
    } catch (error) {
      bb.log.warn(
        `Could not initialize Logical Tree ${thread.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  });

  const publishRuntimeChange = (threadId: string) => {
    const branch = branchFromThread(db, threadId);
    if (branch !== null) publishChanged(branch.tree_root_thread_id);
  };

  const memoryScope = (args: {
    threadId: string;
    turnId: string;
  }): { branch: TreeExecutionBranchRow; consumingNode: TreeNodeMetadata } => {
    if (!crossNodeLookup) {
      throw new Error("Cross-node lookup is disabled in Chat Tree settings.");
    }
    const branch = branchFromThread(db, args.threadId);
    const consumingNode = nodeForMemoryTool(db, args);
    if (branch === null || consumingNode === null) {
      throw new Error(
        "Node Memory is available only for an accepted Conversation Tree Node.",
      );
    }
    return { branch, consumingNode };
  };

  bb.agents.configure((context) => {
    const existingBranch = branchFromThread(db, context.thread.id);
    const rootThreadCandidate =
      context.thread.parentThreadId === null &&
      context.origin.kind === null &&
      context.origin.pluginId === null;
    return !crossNodeLookup || (existingBranch === null && !rootThreadCandidate)
      ? { tools: [], skills: [] }
      : { tools: [...NODE_MEMORY_TOOL_NAMES], skills: [] };
  });
  bb.agents.contributeInstructions(({ threadId }) => {
    if (!crossNodeLookup) return null;
    const branch = branchFromThread(db, threadId);
    if (branch === null) return null;
    markMemoryReadUncertain(db, threadId);
    const nodes = listNodesForTreeRoot(db, branch.tree_root_thread_id).nodes;
    if (nodes.length === 0) return null;
    const directory = buildNodeMemoryDirectory({
      nodes,
      selectedNodeId: currentNodeForMemory(db, threadId)?.nodeId ?? null,
    });
    return `${directory.text}${nodeMemoryReadState(db, threadId)}`;
  });
  bb.agents.registerTool({
    name: "search_node_memory_index",
    description:
      "Lexically search bounded metadata for Nodes in this Conversation Tree. terms are keywords from the question; an empty string returns no matches. Do not use this tool to list Nodes. The Directory is already in context.",
    instructions:
      "To inspect another Node, call search_node_memory_index, read_node_memory_detail, search_node_response, or read_node_response. Do not cat files or run tdw chat-tree for that.",
    parameters: z.object({
      cursor: z.number().int().nonnegative().optional(),
      terms: z.string().trim().max(240),
    }),
    execute({ cursor = 0, terms }, context) {
      const { branch, consumingNode } = memoryScope({
        threadId: context.threadId,
        turnId: context.experimental_turnId,
      });
      try {
        return withNodeMemoryActivity(
          db,
          {
            consumingNode,
            disclosureLevel: null,
            operation: "search",
            sourceNodeId: null,
            turnId: context.experimental_turnId,
          },
          () => publishChanged(branch.tree_root_thread_id),
          () => {
            const nodes = listNodesForTreeRoot(
              db,
              branch.tree_root_thread_id,
            ).nodes;
            const directory = buildNodeMemoryDirectory({
              nodes,
              selectedNodeId:
                currentNodeForMemory(db, context.threadId)?.nodeId ?? null,
            });
            const candidates =
              directory.omittedNodeCount > 0
                ? searchMemoryIndexNodeIds(db, {
                    limit: NODE_MEMORY_INDEX_RESULT_LIMIT + cursor,
                    terms,
                    treeRootThreadId: branch.tree_root_thread_id,
                  }).flatMap((nodeId) => {
                    const node = nodeFromId(db, nodeId);
                    return node === null
                      ? []
                      : [{ node, text: nodeMemoryIndexText(node) }];
                  })
                : nodes.map((node) => ({
                    node,
                    text: nodeMemoryIndexText(node),
                  }));
            const matches = searchNodeMemoryLexically({
              candidates,
              limit: NODE_MEMORY_INDEX_RESULT_LIMIT + cursor,
              terms,
            }).slice(cursor, cursor + NODE_MEMORY_INDEX_RESULT_LIMIT);
            return memoryToolResponse({
              method: "lexical",
              nextCursor:
                matches.length === NODE_MEMORY_INDEX_RESULT_LIMIT
                  ? cursor + matches.length
                  : null,
              results: matches.map(({ node, text }) => ({
                index: boundNodeMemoryText(text, 480),
                nodeId: node.nodeId,
                updatedAt: node.updatedAt,
              })),
            });
          },
        );
      } finally {
        publishChanged(branch.tree_root_thread_id);
      }
    },
  });
  bb.agents.registerTool({
    name: "read_node_memory_detail",
    description:
      "Read one bounded Node Memory Detail from this Conversation Tree.",
    parameters: z.object({ nodeId: z.string().trim().min(1) }),
    execute({ nodeId }, context) {
      const { branch, consumingNode } = memoryScope({
        threadId: context.threadId,
        turnId: context.experimental_turnId,
      });
      try {
        return withNodeMemoryActivity(
          db,
          {
            consumingNode,
            disclosureLevel: "detail",
            operation: "read",
            sourceNodeId: nodeId,
            turnId: context.experimental_turnId,
          },
          () => publishChanged(branch.tree_root_thread_id),
          (operationId) => {
            const sourceNode = requireMemorySourceNode(db, {
              nodeId,
              treeRootThreadId: branch.tree_root_thread_id,
            });
            const contentIdentity = `node:${sourceNode.nodeId}:metadata:${sourceNode.updatedAt}`;
            db.transaction(() => {
              recordAutomaticMemoryReference(db, {
                consumingNode,
                contentIdentity,
                disclosureLevel: "detail",
                operationId,
                sourceNode,
                turnId: context.experimental_turnId,
              });
            })();
            return memoryToolResponse({
              contentIdentity,
              detail: nodeMemoryDetail(sourceNode),
              nodeId: sourceNode.nodeId,
            });
          },
        );
      } finally {
        publishChanged(branch.tree_root_thread_id);
      }
    },
  });
  bb.agents.registerTool({
    name: "search_node_response",
    description:
      "Lexically search formal response blocks for one Node; working and tool output are excluded. terms are keywords; an empty string returns no matches.",
    parameters: z.object({
      nodeId: z.string().trim().min(1),
      terms: z.string().trim().max(240),
    }),
    execute({ nodeId, terms }, context) {
      const { branch, consumingNode } = memoryScope({
        threadId: context.threadId,
        turnId: context.experimental_turnId,
      });
      try {
        return withNodeMemoryActivity(
          db,
          {
            consumingNode,
            disclosureLevel: null,
            operation: "search",
            sourceNodeId: nodeId,
            turnId: context.experimental_turnId,
          },
          () => publishChanged(branch.tree_root_thread_id),
          () => {
            const sourceNode = requireMemorySourceNode(db, {
              nodeId,
              treeRootThreadId: branch.tree_root_thread_id,
            });
            const blocks = db
              .prepare(
                `SELECT block_id, ordinal, kind, text, content_identity
                 FROM tree_node_response_blocks WHERE node_id = ? ORDER BY ordinal`,
              )
              .all(sourceNode.nodeId)
              .flatMap((row) => {
                if (!isObject(row)) return [];
                const blockId = textAt(row, "block_id");
                const contentIdentity = textAt(row, "content_identity");
                const kind = textAt(row, "kind");
                const ordinal = integerAt(row, "ordinal");
                const text = textAt(row, "text");
                return blockId &&
                  contentIdentity &&
                  kind &&
                  ordinal !== null &&
                  text
                  ? [{ blockId, contentIdentity, kind, ordinal, text }]
                  : [];
              });
            const matches = searchNodeMemoryLexically({
              candidates: blocks,
              limit: NODE_MEMORY_INDEX_RESULT_LIMIT,
              terms,
            });
            let remaining = NODE_MEMORY_RESPONSE_RESULT_MAX_CHARS;
            const result = matches.flatMap((block) => {
              if (block.text.length > remaining) return [];
              remaining -= block.text.length;
              return [block];
            });
            return memoryToolResponse({
              method: "lexical",
              nodeId: sourceNode.nodeId,
              results: result,
            });
          },
        );
      } finally {
        publishChanged(branch.tree_root_thread_id);
      }
    },
  });
  bb.agents.registerTool({
    name: "read_node_response",
    description:
      "Page bounded formal response blocks for one Node; working and tool output are excluded.",
    parameters: z.object({
      afterOrdinal: z.number().int().nonnegative().optional(),
      nodeId: z.string().trim().min(1),
    }),
    execute({ afterOrdinal = 0, nodeId }, context) {
      const { branch, consumingNode } = memoryScope({
        threadId: context.threadId,
        turnId: context.experimental_turnId,
      });
      try {
        return withNodeMemoryActivity(
          db,
          {
            consumingNode,
            disclosureLevel: "response",
            operation: "read",
            sourceNodeId: nodeId,
            turnId: context.experimental_turnId,
          },
          () => publishChanged(branch.tree_root_thread_id),
          (operationId) => {
            const sourceNode = requireMemorySourceNode(db, {
              nodeId,
              treeRootThreadId: branch.tree_root_thread_id,
            });
            const blocks = db
              .prepare(
                `SELECT block_id, ordinal, kind, text, content_identity
                 FROM tree_node_response_blocks
                 WHERE node_id = ? AND ordinal > ? ORDER BY ordinal LIMIT ?`,
              )
              .all(
                sourceNode.nodeId,
                afterOrdinal,
                NODE_MEMORY_RESPONSE_PAGE_BLOCK_LIMIT,
              )
              .flatMap((row) => {
                if (!isObject(row)) return [];
                const blockId = textAt(row, "block_id");
                const contentIdentity = textAt(row, "content_identity");
                const kind = textAt(row, "kind");
                const ordinal = integerAt(row, "ordinal");
                const text = textAt(row, "text");
                return blockId &&
                  contentIdentity &&
                  kind &&
                  ordinal !== null &&
                  text
                  ? [{ blockId, contentIdentity, kind, ordinal, text }]
                  : [];
              });
            let remaining = NODE_MEMORY_RESPONSE_PAGE_MAX_CHARS;
            const page = blocks.flatMap((block) => {
              if (block.text.length > remaining) return [];
              remaining -= block.text.length;
              return [block];
            });
            const last = page.at(-1);
            if (last !== undefined) {
              db.transaction(() => {
                recordAutomaticMemoryReference(db, {
                  consumingNode,
                  contentIdentity: last.contentIdentity,
                  disclosureLevel: "response",
                  operationId,
                  sourceNode,
                  turnId: context.experimental_turnId,
                });
              })();
            }
            return memoryToolResponse({
              nextAfterOrdinal:
                blocks.length > page.length ||
                blocks.length === NODE_MEMORY_RESPONSE_PAGE_BLOCK_LIMIT
                  ? (last?.ordinal ?? null)
                  : null,
              nodeId: sourceNode.nodeId,
              blocks: page,
            });
          },
        );
      } finally {
        publishChanged(branch.tree_root_thread_id);
      }
    },
  });

  bb.events.on("thread.active", ({ thread }) => {
    publishRuntimeChange(thread.id);
  });
  bb.events.on("thread.idle", ({ thread }) => {
    publishRuntimeChange(thread.id);
  });
  bb.events.on("thread.failed", ({ thread }) => {
    publishRuntimeChange(thread.id);
  });

  bb.events.on("experimental_thread.turnAccepted", async (accepted) => {
    let branch = branchFromThread(db, accepted.thread.id);
    if (
      branch === null &&
      accepted.thread.visibility === "visible" &&
      accepted.thread.parentThreadId === null &&
      accepted.thread.originKind === null
    ) {
      branch = await ensureRootTree(bb, db, accepted.thread.id);
    }
    if (branch === null) return;
    const liveTurnIds = await listLiveAcceptedTurnIds(bb, branch.thread_id);
    liveTurnIds.add(accepted.providerTurnId);
    let firstAccepted = false;
    const node = db.transaction(() => {
      const stored = branchFromThread(db, branch.thread_id);
      if (stored === null) return null;
      if (
        accepted.acceptedSequence <= stored.minimum_accepted_seq ||
        db
          .prepare(
            `SELECT 1 FROM tree_rewind_operations WHERE tree_root_thread_id = ? AND is_root = 1 AND result_json IS NULL LIMIT 1`,
          )
          .get(stored.tree_root_thread_id)
      )
        return null;
      pruneOrphanedAcceptedNodes(db, stored, liveTurnIds);
      const saved = materializeAcceptedTurn(db, stored, {
        acceptedAt: accepted.acceptedAt,
        acceptedSequence: accepted.acceptedSequence,
        completedSequence: null,
        clientRequestId: accepted.clientRequestId,
        executionThreadId: accepted.providerExecutionThreadId,
        initiator: accepted.initiator,
        requestSequence: accepted.requestSequence,
        senderThreadId: accepted.senderThreadId,
        turnId: accepted.providerTurnId,
      });
      if (saved !== null) {
        firstAccepted = handleTreeFirstAccepted(
          db,
          saved.treeRootThreadId,
          saved.owningThreadId,
          saved.acceptedTurnId,
        );
      }
      return saved;
    })();
    if (node !== null) {
      if (firstAccepted) {
        bb.realtime.publish(FIRST_ACCEPTED_CHANNEL, {
          threadId: node.treeRootThreadId,
        });
      }
      db.transaction(() => {
        materializePendingExplicitReferences(db, {
          acceptedRequestId: accepted.clientRequestId,
          consumingNode: node,
        });
      })();
      if (automaticAiConsolidation) {
        bb.experimental_helperJobs.startQuickSummary({
          acceptedSendId: accepted.clientRequestId,
          nodeId: node.nodeId,
          providerTurnId: accepted.providerTurnId,
          threadId: accepted.thread.id,
        });
      }
      publishChanged(node.treeRootThreadId);
    }
  });

  bb.events.on("experimental_thread.turnCompleted", (completed) => {
    const node = db.transaction(() => {
      clearNodeMemoryActivitiesForTurn(db, {
        threadId: completed.thread.id,
        turnId: completed.turnId,
      });
      return bindCompletedTurn(db, {
        completedAt: completed.completedAt,
        completedEventSeq: completed.completedSequence,
        owningThreadId: completed.thread.id,
        status: completed.status,
        turnId: completed.turnId,
      });
    })();
    if (node !== null) {
      if (completed.status === "completed" && automaticAiConsolidation) {
        bb.experimental_helperJobs.startFinalEnrichment({
          acceptedSendId: node.acceptedRequestId,
          completedSequence: completed.completedSequence,
          nodeId: node.nodeId,
          providerTurnId: completed.turnId,
          threadId: completed.thread.id,
        });
        void materializeFormalResponseDocument(bb, db, node)
          .catch(() => undefined)
          .finally(() => publishChanged(node.treeRootThreadId));
      }
      publishChanged(node.treeRootThreadId);
    }
  });

  bb.cli.register({
    name: "chat-tree",
    summary: "Inspect or adopt the current Thread into a Logical Tree.",
    commands: [
      {
        name: "copy",
        summary: "Print the selected root-to-node conversation as Markdown.",
        usage: "tdw chat-tree copy --node NODE_ID",
      },
      {
        name: "export",
        summary:
          "Export a path as a native Codex/Grok session, or export conversation Markdown.",
        usage:
          "tdw chat-tree export --node NODE_ID --host HOST_ID --directory PATH [--native | --whole-tree]",
      },
      {
        name: "show",
        summary: "Show the current Thread's Logical Tree metadata.",
        usage: "tdw chat-tree show",
      },
      {
        name: "adopt",
        summary: "Adopt the current Thread as a Logical Tree root.",
        usage: "tdw chat-tree adopt",
      },
      {
        name: "fork",
        summary: "Fork the current Tree Node with a retry-safe operation ID.",
        usage:
          "tdw chat-tree fork --operation-id ID --prompt TEXT [--reference NODE_ID]… [--source-seq-end N] [--title TEXT]",
      },
      {
        name: "rename-tree",
        summary: "Rename the visible Logical Tree and its root Thread.",
        usage: "tdw chat-tree rename-tree --title TEXT",
      },
      {
        name: "rename-node",
        summary: "Rename one Conversation Tree Node.",
        usage: "tdw chat-tree rename-node --node NODE_ID --label TEXT",
      },
      {
        name: "edit",
        summary: "Edit one Conversation Tree Node's user-owned metadata.",
        usage:
          "tdw chat-tree edit --node NODE_ID [--label TEXT|--clear-label] [--human-label TEXT]… [--clear-human-labels] [--conclusion TEXT|--clear-conclusion] [--summary-override TEXT|--clear-summary-override]",
      },
      {
        name: "accept-label",
        summary: "Accept one suggested label for a Conversation Tree Node.",
        usage: "tdw chat-tree accept-label --node NODE_ID --label TEXT",
      },
      {
        name: "delete",
        summary:
          "Delete one Conversation Tree Node and its required lineage suffix.",
        usage: "tdw chat-tree delete --node NODE_ID",
      },
      {
        name: "retry-delete",
        summary: "Retry a failed Conversation Tree Node deletion cleanup.",
        usage: "tdw chat-tree retry-delete --operation-id ID",
      },
      ...(chatTreePlaybackAvailable()
        ? [
            {
              name: "playback",
              summary:
                "Replay the current Logical Tree from persisted events (unpublished, dev-only).",
              usage:
                "tdw chat-tree playback [--elapsed MS] [--speed N] [--tape]",
            },
          ]
        : []),
    ],
    run(argv, context) {
      return runCli(
        bb,
        db,
        argv,
        context.threadId,
        publishChanged,
        rpcHandlers,
        backfill,
      );
    },
  });
}
