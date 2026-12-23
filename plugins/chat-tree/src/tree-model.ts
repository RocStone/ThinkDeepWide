import type { PluginSidebarThread } from "@get-bb/plugin-sdk";
import type {
  TreeNodeMetadata,
  TreeThreadProjection,
  TreeTurnUsageProjection,
} from "./rpc.js";

export type TreeUsageState =
  | "available"
  | "unavailable"
  | "running"
  | "not-eligible";

export interface TreeUsage {
  state: TreeUsageState;
  cachedInputTokens: number | null;
  uncachedInputTokens: number | null;
  inputTokens: number | null;
  turnId: string | null;
  executionThreadId: string | null;
  model: string | null;
}

export interface TreeNode {
  children: TreeNode[];
  depth: number;
  metadata: TreeNodeMetadata;
  playbackElapsedMs?: number | null;
  projection: TreeThreadProjection | null;
  turnUsage: TreeTurnUsageProjection | null;
  thread: PluginSidebarThread | null;
}

const RUBRIC_NARRATION_PREFIXES = [
  /^(?:the\s+)?highest[-\s]?impact(?:ful)?\s+action\s+(?:is|was)\b/i,
  /^最高影响(?:力)?(?:的)?行动(?:是|为|[:：])/,
] as const;

function isRubricNarratedFinalSummary(value: string): boolean {
  const normalized = value.trim();
  return RUBRIC_NARRATION_PREFIXES.some((pattern) => pattern.test(normalized));
}

export function effectiveNodeSummary(metadata: TreeNodeMetadata): {
  source: "user" | "final" | "quick" | "fallback" | "none";
  value: string | null;
} {
  if (metadata.summaryOverride?.trim()) {
    return { source: "user", value: metadata.summaryOverride };
  }
  if (
    metadata.finalSummary?.trim() &&
    !isRubricNarratedFinalSummary(metadata.finalSummary)
  ) {
    return { source: "final", value: metadata.finalSummary };
  }
  if (metadata.quickSummary?.trim()) {
    return { source: "quick", value: metadata.quickSummary };
  }
  if (metadata.summaryFallback?.trim()) {
    return { source: "fallback", value: metadata.summaryFallback };
  }
  return { source: "none", value: null };
}

function unavailableUsage(): TreeUsage {
  return {
    state: "unavailable",
    cachedInputTokens: null,
    uncachedInputTokens: null,
    inputTokens: null,
    turnId: null,
    executionThreadId: null,
    model: null,
  };
}

export function threadTitle(
  thread: PluginSidebarThread | null,
  projection: TreeThreadProjection | null,
  fallback: string,
): string {
  const title = projection?.title?.trim() || thread?.title?.trim() || "";
  if (title) return title;
  const titleFallback =
    projection?.titleFallback?.trim() || thread?.titleFallback?.trim() || "";
  return titleFallback || fallback;
}

/**
 * Builds product-tree edges solely from plugin records. bb parentThreadId is
 * intentionally ignored: it is bb hierarchy metadata, not a Logical Tree
 * edge, and a fork may have no bb parent at all.
 */
export function buildLogicalTree(
  metadata: readonly TreeNodeMetadata[],
  threads: readonly PluginSidebarThread[],
  projections: readonly TreeThreadProjection[],
  turnUsages: readonly TreeTurnUsageProjection[] = [],
): TreeNode[] {
  const threadById = new Map(threads.map((thread) => [thread.id, thread]));
  const projectionByThreadId = new Map(
    projections.map((projection) => [projection.threadId, projection]),
  );
  const turnUsageByIdentity = new Map(
    turnUsages.map((usage) => [
      `${usage.threadId}\u0000${usage.turnId}`,
      usage,
    ]),
  );
  const metadataById = new Map(metadata.map((node) => [node.nodeId, node]));
  const childrenByParentId = new Map<string, TreeNodeMetadata[]>();
  const roots: TreeNodeMetadata[] = [];

  for (const node of metadata) {
    const parentId = node.parentNodeId;
    if (parentId === null || !metadataById.has(parentId)) {
      roots.push(node);
      continue;
    }
    const siblings = childrenByParentId.get(parentId) ?? [];
    siblings.push(node);
    childrenByParentId.set(parentId, siblings);
  }

  const sortNodes = (nodes: TreeNodeMetadata[]) =>
    nodes.sort(
      (left, right) =>
        left.createdAt - right.createdAt ||
        left.nodeId.localeCompare(right.nodeId),
    );
  sortNodes(roots);
  for (const children of childrenByParentId.values()) sortNodes(children);

  const visit = (
    node: TreeNodeMetadata,
    depth: number,
    ancestors: ReadonlySet<string>,
  ): TreeNode => {
    // A corrupted plugin database must not make the sidebar recurse forever.
    if (ancestors.has(node.nodeId)) {
      return {
        metadata: node,
        projection: projectionByThreadId.get(node.owningThreadId) ?? null,
        turnUsage:
          turnUsageByIdentity.get(
            `${node.owningThreadId}\u0000${node.acceptedTurnId}`,
          ) ?? null,
        thread: threadById.get(node.owningThreadId) ?? null,
        depth,
        children: [],
      };
    }
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(node.nodeId);
    return {
      metadata: node,
      projection: projectionByThreadId.get(node.owningThreadId) ?? null,
      turnUsage:
        turnUsageByIdentity.get(
          `${node.owningThreadId}\u0000${node.acceptedTurnId}`,
        ) ?? null,
      thread: threadById.get(node.owningThreadId) ?? null,
      depth,
      children: (childrenByParentId.get(node.nodeId) ?? []).map((child) =>
        visit(child, depth + 1, nextAncestors),
      ),
    };
  };

  return roots.map((root) => visit(root, 1, new Set()));
}

export function collectVisibleTreeThreadIds(
  nodes: readonly TreeNode[],
): string[] {
  const ids: string[] = [];
  const visit = (node: TreeNode): void => {
    if (!ids.includes(node.metadata.owningThreadId)) {
      ids.push(node.metadata.owningThreadId);
    }
    for (const child of node.children) visit(child);
  };
  for (const node of nodes) visit(node);
  return ids;
}

export type TreeRuntimeState =
  | "pending"
  | "running"
  | "disconnected"
  | "error"
  | "stopped"
  | "unread"
  | "idle"
  | "unavailable";

export function runtimeStateOf(
  node: Pick<TreeNode, "metadata" | "projection">,
): TreeRuntimeState {
  const { metadata, projection } = node;
  if (metadata.terminalStatus === "failed") {
    return "error";
  }
  if (metadata.terminalStatus === "interrupted") {
    return "stopped";
  }
  if (metadata.completedEventSeq !== null) {
    return metadata.readAt === null ? "unread" : "idle";
  }
  if (
    metadata.nodeKind !== "accepted" ||
    projection?.activeTurn?.turnId !== metadata.acceptedTurnId
  ) {
    return "unavailable";
  }
  if (projection.hasPendingInteraction) {
    return "pending";
  }
  if (projection.status === "error") return "error";
  if (
    projection.runtimeDisplayStatus === "host-reconnecting" ||
    projection.runtimeDisplayStatus === "waiting-for-host"
  ) {
    return "disconnected";
  }
  return projection.runtimeDisplayStatus === "active" ||
    projection.runtimeDisplayStatus === "working"
    ? "running"
    : "unavailable";
}

export function runtimeStartedAtOf(
  node: Pick<TreeNode, "metadata" | "projection">,
): number | null {
  return runtimeStateOf(node) === "running" ||
    runtimeStateOf(node) === "pending"
    ? (node.projection?.activeTurn?.acceptedAt ?? null)
    : null;
}

export function usageForNode(
  node: Pick<TreeNode, "projection" | "turnUsage">,
): TreeUsage {
  if (node.turnUsage !== null) {
    return {
      state: node.turnUsage.usage.state,
      cachedInputTokens: node.turnUsage.usage.cachedInputTokens,
      uncachedInputTokens: node.turnUsage.usage.uncachedInputTokens,
      inputTokens: node.turnUsage.usage.inputTokens,
      turnId: node.turnUsage.usage.turnId,
      executionThreadId: node.projection?.executionThreadId ?? null,
      model: node.turnUsage.usage.model,
    };
  }
  return unavailableUsage();
}
