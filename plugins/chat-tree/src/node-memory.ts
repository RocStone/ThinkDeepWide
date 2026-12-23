import type { TreeNodeMetadata } from "./rpc.js";

export const NODE_MEMORY_DIRECTORY_MAX_CHARS = 3_600;
export const NODE_MEMORY_DIRECTORY_ENTRY_MAX_CHARS = 320;
export const NODE_MEMORY_INDEX_RESULT_LIMIT = 8;
export const NODE_MEMORY_DETAIL_MAX_CHARS = 2_400;
export const NODE_MEMORY_RESPONSE_RESULT_MAX_CHARS = 4_800;
export const NODE_MEMORY_RESPONSE_PAGE_MAX_CHARS = 6_000;
export const NODE_MEMORY_RESPONSE_PAGE_BLOCK_LIMIT = 8;
export const NODE_MEMORY_RESPONSE_BLOCK_MAX_CHARS = 1_800;
const DIRECTORY_OMISSION_NOTICE_MAX_CHARS = 128;

export interface NodeMemoryIndexEntry {
  nodeId: string;
  text: string;
  updatedAt: number;
}

export interface NodeMemoryResponseBlock {
  blockId: string;
  kind: "code" | "heading" | "list" | "math" | "paragraph" | "table";
  ordinal: number;
  text: string;
}

export interface NodeMemoryDirectory {
  omittedNodeCount: number;
  text: string;
}

function bounded(value: string, maxChars: number): string {
  const trimmed = value.trim();
  return trimmed.length <= maxChars
    ? trimmed
    : `${trimmed.slice(0, Math.max(1, maxChars - 1))}…`;
}

/** Bounded text shared by tool result projections; Unicode is kept intact. */
export function boundNodeMemoryText(value: string, maxChars: number): string {
  return bounded(value, maxChars);
}

function effectiveSummary(node: TreeNodeMetadata): string {
  return (
    node.summaryOverride ??
    node.finalSummary ??
    node.quickSummary ??
    node.summaryFallback ??
    node.label ??
    "Untitled conversation point"
  );
}

/** Canonical, bounded metadata-only Index text. It never contains prompt or response text. */
export function nodeMemoryIndexText(node: TreeNodeMetadata): string {
  const parts = [`Summary: ${bounded(effectiveSummary(node), 700)}`];
  if (node.conclusion?.trim()) {
    parts.push(`Human note: ${bounded(node.conclusion, 900)}`);
  }
  if (node.humanLabels.length > 0) {
    parts.push(`Human labels: ${node.humanLabels.slice(0, 20).join(", ")}`);
  }
  return parts.join("\n");
}

/** Detail intentionally reuses the post-answer enrichment detail. */
export function nodeMemoryDetail(node: TreeNodeMetadata): string {
  const parts = [`Node ${node.nodeId}`, nodeMemoryIndexText(node)];
  if (node.finalDetail?.trim()) {
    parts.push(
      `Detail: ${bounded(node.finalDetail, NODE_MEMORY_DETAIL_MAX_CHARS)}`,
    );
  }
  return bounded(parts.join("\n\n"), NODE_MEMORY_DETAIL_MAX_CHARS);
}

function orderedDirectoryNodes(
  nodes: readonly TreeNodeMetadata[],
  selectedNodeId: string | null,
): TreeNodeMetadata[] {
  const parentIds = new Set(
    nodes.flatMap((node) =>
      node.parentNodeId === null ? [] : [node.parentNodeId],
    ),
  );
  return [...nodes].sort((left, right) => {
    const leftSelected = left.nodeId === selectedNodeId ? 0 : 1;
    const rightSelected = right.nodeId === selectedNodeId ? 0 : 1;
    if (leftSelected !== rightSelected) return leftSelected - rightSelected;
    const leftLeaf = parentIds.has(left.nodeId) ? 1 : 0;
    const rightLeaf = parentIds.has(right.nodeId) ? 1 : 0;
    if (leftLeaf !== rightLeaf) return leftLeaf - rightLeaf;
    if (left.updatedAt !== right.updatedAt)
      return right.updatedAt - left.updatedAt;
    if (left.localNodeOrder !== right.localNodeOrder) {
      return left.localNodeOrder - right.localNodeOrder;
    }
    return left.nodeId.localeCompare(right.nodeId);
  });
}

/**
 * Deterministic Directory policy: current Node first, then leaf Nodes before
 * non-leaves, then newest metadata revision, local order, and Node ID. The
 * full eligible set remains searchable when this bounded projection omits it.
 */
export function buildNodeMemoryDirectory(args: {
  nodes: readonly TreeNodeMetadata[];
  selectedNodeId: string | null;
}): NodeMemoryDirectory {
  const prefix =
    "# Node Memory Directory\n" +
    "Look at other Nodes only with search_node_memory_index, read_node_memory_detail, search_node_response, and read_node_response. " +
    "Do not use shell, AGENTS.md, repository files, or tdw chat-tree to read another Node. " +
    "Directory entries are metadata only; prior reads may be uncertain after recovery.\n";
  const entries: string[] = [];
  let used = prefix.length;
  const entryBudget =
    NODE_MEMORY_DIRECTORY_MAX_CHARS - DIRECTORY_OMISSION_NOTICE_MAX_CHARS;
  let omittedNodeCount = 0;
  for (const node of orderedDirectoryNodes(args.nodes, args.selectedNodeId)) {
    const entry = `\n## Node ${node.nodeId}\n${bounded(
      nodeMemoryIndexText(node),
      NODE_MEMORY_DIRECTORY_ENTRY_MAX_CHARS,
    )}\n`;
    if (used + entry.length > entryBudget) {
      omittedNodeCount += 1;
      continue;
    }
    entries.push(entry);
    used += entry.length;
  }
  const suffix =
    omittedNodeCount === 0
      ? ""
      : `\n${omittedNodeCount} eligible Nodes are omitted here but remain searchable by lexical index.\n`;
  return {
    omittedNodeCount,
    text: bounded(
      `${prefix}${entries.join("")}${suffix}`,
      NODE_MEMORY_DIRECTORY_MAX_CHARS,
    ),
  };
}

function blockKind(lines: readonly string[]): NodeMemoryResponseBlock["kind"] {
  const first = lines[0]?.trim() ?? "";
  if (first.startsWith("```")) return "code";
  if (first.startsWith("$$") || first.startsWith("\\[")) return "math";
  if (/^#{1,6}\s/u.test(first)) return "heading";
  if (/^(?:[-*+]\s|\d+[.)]\s)/u.test(first)) return "list";
  if (first.includes("|") && lines.length > 1) return "table";
  return "paragraph";
}

function isBlockStart(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.startsWith("```") ||
    trimmed.startsWith("$$") ||
    trimmed.startsWith("\\[") ||
    /^#{1,6}\s/u.test(trimmed) ||
    /^(?:[-*+]\s|\d+[.)]\s)/u.test(trimmed) ||
    trimmed.includes("|")
  );
}

function isListItem(line: string): boolean {
  return /^(?:[-*+]\s|\d+[.)]\s)/u.test(line.trim());
}

/** Stable, line-oriented Markdown blocks. Unclosed code/math stays one bounded block. */
export function splitNodeMemoryResponse(args: {
  nodeId: string;
  responseIdentity: string;
  text: string;
}): NodeMemoryResponseBlock[] {
  const lines = args.text.replaceAll("\r\n", "\n").split("\n");
  const groups: string[][] = [];
  let current: string[] = [];
  let fence: "code" | "math" | null = null;
  const flush = () => {
    if (current.some((line) => line.trim().length > 0)) groups.push(current);
    current = [];
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (fence === "code") {
      current.push(line);
      if (trimmed.startsWith("```")) fence = null;
      continue;
    }
    if (fence === "math") {
      current.push(line);
      if (trimmed === "$$" || trimmed === "\\]") fence = null;
      continue;
    }
    if (trimmed.length === 0) {
      flush();
      continue;
    }
    if (
      current.length > 0 &&
      isBlockStart(line) &&
      !(isListItem(current[0] ?? "") && isListItem(line))
    ) {
      flush();
    }
    current.push(line);
    if (trimmed.startsWith("```")) fence = "code";
    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) fence = "math";
  }
  flush();
  const blocks = groups.flatMap((group) => {
    const text = group.join("\n").trim();
    const chunks = Array.from(
      {
        length: Math.ceil(text.length / NODE_MEMORY_RESPONSE_BLOCK_MAX_CHARS),
      },
      (_, index) =>
        text.slice(
          index * NODE_MEMORY_RESPONSE_BLOCK_MAX_CHARS,
          (index + 1) * NODE_MEMORY_RESPONSE_BLOCK_MAX_CHARS,
        ),
    );
    return chunks.map((chunk) => ({ kind: blockKind(group), text: chunk }));
  });
  return blocks.map((block, index) => ({
    blockId: `${args.nodeId}:${args.responseIdentity}:${index + 1}`,
    kind: block.kind,
    ordinal: index + 1,
    text: block.text,
  }));
}

function lexicalScore(text: string, terms: readonly string[]): number {
  const normalized = text.toLocaleLowerCase();
  return terms.reduce((score, term) => {
    let offset = 0;
    let matches = 0;
    while (offset < normalized.length) {
      const next = normalized.indexOf(term, offset);
      if (next === -1) break;
      matches += 1;
      offset = next + term.length;
    }
    return score + matches;
  }, 0);
}

export function lexicalTerms(value: string): string[] {
  return [
    ...new Set(value.toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []),
  ]
    .filter((term) => term.length > 0)
    .slice(0, 12);
}

export function searchNodeMemoryLexically<T extends { text: string }>(args: {
  candidates: readonly T[];
  terms: string;
  limit: number;
}): T[] {
  const terms = lexicalTerms(args.terms);
  if (terms.length === 0) return [];
  return args.candidates
    .map((candidate, index) => ({
      candidate,
      index,
      score: lexicalScore(candidate.text, terms),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, args.limit)
    .map((entry) => entry.candidate);
}
