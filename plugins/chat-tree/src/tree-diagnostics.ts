import type {
  TreeNodeMetadata,
  TreeThreadProjection,
  TreeTurnUsageProjection,
  TreeUsageProjection,
} from "./rpc.js";

/**
 * Safe, product-facing diagnostic projection. It intentionally contains
 * durable identities and accounting only: no prompt, response, credential,
 * rollout location, file path, or provider payload crosses this boundary.
 */
export interface TreeNodeDiagnostic {
  acceptedRequestId: string;
  acceptedTurnId: string;
  backendSession:
    | { state: "established"; value: string }
    | { state: "not-established" };
  bbThreadId: string;
  executionThreadId: string;
  helpers: TreeHelperDiagnostic[];
  logicalTreeId: string;
  mainTurnUsage: TreeUsageProjection;
  nodeId: string;
  promptCache: {
    group: { state: "unavailable" };
    key: { state: "unavailable" };
  };
}

export interface TreeHelperDiagnostic {
  kind: "final-enrichment" | "quick-summary";
  model: string | null;
  state: string | null;
  usage: TreeNodeMetadata["quickSummaryUsage"];
}

export function compactHelperTokenTotal(
  usage: TreeNodeMetadata["quickSummaryUsage"],
): number | null {
  if (usage.totalTokens !== null) return usage.totalTokens;
  const parts = [usage.inputTokens, usage.outputTokens].filter(
    (amount): amount is number => amount !== null,
  );
  return parts.length === 0
    ? null
    : parts.reduce((sum, amount) => sum + amount, 0);
}

export function compactNodeHelperTokenTotal(
  node: Pick<TreeNodeMetadata, "finalEnrichmentUsage" | "quickSummaryUsage">,
): number | null {
  const amounts = [
    compactHelperTokenTotal(node.quickSummaryUsage),
    compactHelperTokenTotal(node.finalEnrichmentUsage),
  ].filter((amount): amount is number => amount !== null);
  return amounts.length === 0
    ? null
    : amounts.reduce((sum, amount) => sum + amount, 0);
}

function unavailableUsage(): TreeUsageProjection {
  return {
    state: "unavailable",
    completedTurnCount: 0,
    cachedInputTokens: null,
    uncachedInputTokens: null,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    turnId: null,
    model: null,
  };
}

export function buildTreeNodeDiagnostic({
  node,
  projection,
  turnUsage,
}: {
  node: TreeNodeMetadata;
  projection: TreeThreadProjection | null;
  turnUsage: TreeTurnUsageProjection | null;
}): TreeNodeDiagnostic {
  return {
    acceptedRequestId: node.acceptedRequestId,
    acceptedTurnId: node.acceptedTurnId,
    backendSession: projection?.backendSession ?? { state: "not-established" },
    bbThreadId: node.owningThreadId,
    executionThreadId: node.executionThreadId,
    helpers: [
      {
        kind: "quick-summary",
        state: node.quickSummaryState,
        model: node.quickSummaryModel,
        usage: node.quickSummaryUsage,
      },
      {
        kind: "final-enrichment",
        state: node.finalEnrichmentState,
        model: node.finalEnrichmentModel,
        usage: node.finalEnrichmentUsage,
      },
    ],
    logicalTreeId: node.logicalTreeId,
    mainTurnUsage: turnUsage?.usage ?? unavailableUsage(),
    nodeId: node.nodeId,
    promptCache: {
      group: { state: "unavailable" },
      key: { state: "unavailable" },
    },
  };
}

export function buildTreeNodeDiagnostics(
  nodes: readonly TreeNodeMetadata[],
  projections: readonly TreeThreadProjection[],
  turnUsages: readonly TreeTurnUsageProjection[],
): TreeNodeDiagnostic[] {
  const projectionByThreadId = new Map(
    projections.map((projection) => [projection.threadId, projection]),
  );
  const usageByIdentity = new Map(
    turnUsages.map((usage) => [
      `${usage.threadId}\u0000${usage.turnId}`,
      usage,
    ]),
  );
  return nodes.map((node) =>
    buildTreeNodeDiagnostic({
      node,
      projection: projectionByThreadId.get(node.owningThreadId) ?? null,
      turnUsage:
        usageByIdentity.get(
          `${node.owningThreadId}\u0000${node.acceptedTurnId}`,
        ) ?? null,
    }),
  );
}
