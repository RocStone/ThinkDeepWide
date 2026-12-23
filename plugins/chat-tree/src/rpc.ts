import { promptTextMentionSchema } from "@bb/domain";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { nativeExportProviderSchema } from "./native-export-contract.js";

export const CHAT_TREE_PLUGIN_ID = "chat-tree";

const treeIdSchema = z.string().trim().min(1);

export const treeNodeMetadataSchema = z.object({
  nodeId: treeIdSchema,
  nodeKind: z.enum(["accepted", "copied"]),
  localNodeOrder: z.number().int(),
  logicalTreeId: treeIdSchema,
  treeRootThreadId: treeIdSchema,
  parentNodeId: treeIdSchema.nullable(),
  owningThreadId: treeIdSchema,
  timelineThreadId: treeIdSchema,
  copiedFromNodeId: treeIdSchema.nullable(),
  acceptedTurnId: treeIdSchema,
  acceptedEventSeq: z.number().int().nonnegative(),
  acceptedAt: z.number().int().nonnegative().nullable(),
  completedAt: z.number().int().nonnegative().nullable(),
  completedEventSeq: z.number().int().nonnegative().nullable(),
  terminalStatus: z.enum(["completed", "failed", "interrupted"]).nullable(),
  readAt: z.number().int().nonnegative().nullable(),
  acceptedRequestId: treeIdSchema,
  acceptedRequestSeq: z.number().int().nonnegative(),
  executionThreadId: treeIdSchema,
  sourceThreadId: treeIdSchema.nullable(),
  sourceSeqEnd: z.number().int().nonnegative().nullable(),
  label: z.string().max(120).nullable(),
  conclusion: z.string().max(4_000).nullable(),
  quickSummary: z.string().max(500).nullable(),
  summaryFallback: z.string().max(500).nullable(),
  summaryOverride: z.string().max(4_000).nullable(),
  quickSummaryState: z
    .enum([
      "pending",
      "running",
      "succeeded",
      "failed",
      "timed-out",
      "skipped",
      "cancelled",
    ])
    .nullable(),
  quickSummaryModel: z.string().nullable(),
  quickSummaryUsage: z.object({
    cachedInputTokens: z.number().int().nonnegative().nullable(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    totalTokens: z.number().int().nonnegative().nullable(),
  }),
  finalSummary: z.string().max(500).nullable(),
  finalDetail: z.string().max(2_000).nullable(),
  suggestedLabels: z.array(z.string().max(80)).max(8),
  humanLabels: z.array(z.string().max(80)).max(20),
  finalEnrichmentState: z
    .enum([
      "pending",
      "running",
      "succeeded",
      "failed",
      "timed-out",
      "skipped",
      "cancelled",
    ])
    .nullable(),
  finalEnrichmentModel: z.string().nullable(),
  finalEnrichmentUsage: z.object({
    cachedInputTokens: z.number().int().nonnegative().nullable(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    totalTokens: z.number().int().nonnegative().nullable(),
  }),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export type TreeNodeMetadata = z.infer<typeof treeNodeMetadataSchema>;

export const treeConversationSegmentSchema = z.object({
  threadId: treeIdSchema,
  throughSequence: z.number().int().nonnegative().nullable(),
});

export const treeConversationSelectionSchema = z.object({
  rootThreadId: treeIdSchema,
  selectedNodeId: treeIdSchema.nullable(),
  activeThreadId: treeIdSchema,
  segments: z.array(treeConversationSegmentSchema).min(1),
  experimental_branchOnSend: z
    .object({
      pluginId: treeIdSchema,
      method: treeIdSchema,
      parentNodeId: treeIdSchema,
      sourceSeqEnd: z.number().int().nonnegative(),
    })
    .optional(),
});

export type TreeConversationSelection = z.infer<
  typeof treeConversationSelectionSchema
>;

export const treeForkOperationSchema = z.object({
  operationId: treeIdSchema,
  parentNodeId: treeIdSchema,
  childThreadId: treeIdSchema.nullable(),
  prompt: z.string().trim().min(1).max(100_000),
  sourceSeqEnd: z.number().int().nonnegative().nullable(),
  title: z.string().trim().min(1).max(200).nullable(),
  state: z.enum(["pending", "starting", "uncertain"]),
});

export type TreeForkOperation = z.infer<typeof treeForkOperationSchema>;

export const treeNodeDeleteOperationSchema = z.object({
  operationId: treeIdSchema,
  pendingThreadIds: z.array(treeIdSchema),
  retainedParentNodeId: treeIdSchema.nullable(),
  state: z.enum(["pending", "cleanup-failed", "completed"]),
});

export type TreeNodeDeleteOperation = z.infer<
  typeof treeNodeDeleteOperationSchema
>;

export const treeRewindOperationSchema = z.object({
  operationId: treeIdSchema,
  nodeId: treeIdSchema,
  prompt: z.string(),
  targetLabel: z.string(),
  deletedNodeCount: z.number().int().positive(),
  completed: z.boolean(),
});
export type TreeRewindOperation = z.infer<typeof treeRewindOperationSchema>;

export const treeUsageProjectionSchema = z.object({
  state: z.enum(["available", "unavailable", "running", "not-eligible"]),
  completedTurnCount: z.number().int().nonnegative(),
  cachedInputTokens: z.number().nullable(),
  uncachedInputTokens: z.number().nullable(),
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  totalTokens: z.number().nullable(),
  turnId: z.string().nullable(),
  model: z.string().nullable(),
});
export type TreeUsageProjection = z.infer<typeof treeUsageProjectionSchema>;

export const treeTurnUsageProjectionSchema = z.object({
  threadId: treeIdSchema,
  turnId: treeIdSchema,
  usage: treeUsageProjectionSchema,
});
export type TreeTurnUsageProjection = z.infer<
  typeof treeTurnUsageProjectionSchema
>;

export const treeThreadProjectionSchema = z.object({
  threadId: treeIdSchema,
  projectId: treeIdSchema,
  executionThreadId: treeIdSchema.nullable(),
  title: z.string().nullable(),
  titleFallback: z.string().nullable(),
  providerId: treeIdSchema,
  hasPendingInteraction: z.boolean(),
  status: z.string().nullable(),
  runtimeDisplayStatus: z.string().nullable(),
  activeTurn: z
    .object({
      turnId: treeIdSchema,
      acceptedAt: z.number().int().nonnegative(),
    })
    .nullable(),
  backendSession: z.discriminatedUnion("state", [
    z.object({ state: z.literal("established"), value: treeIdSchema }),
    z.object({ state: z.literal("not-established") }),
  ]),
  promptCache: z
    .object({
      group: z.object({ state: z.literal("unavailable") }),
      key: z.object({ state: z.literal("unavailable") }),
    })
    .strict(),
  usage: treeUsageProjectionSchema,
});

export type TreeThreadProjection = z.infer<typeof treeThreadProjectionSchema>;

export const treeHelperDiagnosticSchema = z.object({
  kind: z.enum(["quick-summary", "final-enrichment"]),
  state: z.string().nullable(),
  model: z.string().nullable(),
  usage: z.object({
    cachedInputTokens: z.number().int().nonnegative().nullable(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    totalTokens: z.number().int().nonnegative().nullable(),
  }),
});

export const treeNodeDiagnosticSchema = z.object({
  logicalTreeId: treeIdSchema,
  nodeId: treeIdSchema,
  bbThreadId: treeIdSchema,
  executionThreadId: treeIdSchema,
  acceptedTurnId: treeIdSchema,
  acceptedRequestId: treeIdSchema,
  backendSession: z.discriminatedUnion("state", [
    z.object({ state: z.literal("established"), value: treeIdSchema }),
    z.object({ state: z.literal("not-established") }),
  ]),
  promptCache: z
    .object({
      group: z.object({ state: z.literal("unavailable") }),
      key: z.object({ state: z.literal("unavailable") }),
    })
    .strict(),
  mainTurnUsage: treeUsageProjectionSchema,
  helpers: z.array(treeHelperDiagnosticSchema).length(2),
});
export type TreeNodeDiagnostic = z.infer<typeof treeNodeDiagnosticSchema>;

export const treeContextReferenceSchema = z.object({
  referenceId: treeIdSchema,
  sourceNodeId: treeIdSchema,
  consumingNodeId: treeIdSchema,
  consumingThreadId: treeIdSchema,
  consumingTurnId: treeIdSchema,
  origin: z.enum(["explicit", "automatic"]),
  state: z.enum(["requested", "supplied"]),
  disclosureLevel: z.enum(["metadata", "detail", "response"]),
  sourceContentIdentity: treeIdSchema,
  operationId: treeIdSchema,
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type TreeContextReference = z.infer<typeof treeContextReferenceSchema>;

export const treeNodeMemoryActivitySchema = z.object({
  operationId: treeIdSchema,
  consumingThreadId: treeIdSchema,
  consumingTurnId: treeIdSchema,
  sourceNodeId: treeIdSchema.nullable(),
  operation: z.enum(["search", "read"]),
  disclosureLevel: z.enum(["detail", "response"]).nullable(),
  state: z.enum(["in-progress", "error"]),
  errorCode: z.enum(["cancelled", "failed", "unavailable"]).nullable(),
  errorMessage: z.string().max(240).nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type TreeNodeMemoryActivity = z.infer<
  typeof treeNodeMemoryActivitySchema
>;

export const treeViewportSchema = z.object({
  panX: z.number().finite().min(-1_000_000).max(1_000_000),
  panY: z.number().finite().min(-1_000_000).max(1_000_000),
  zoom: z.number().finite().min(0.01).max(20),
});
export type TreeViewport = z.infer<typeof treeViewportSchema>;

const playbackCacheSnapshotSchema = z.object({
  cachedInputTokens: z.number().nullable(),
  helperInputTokens: z.number().nullable(),
  uncachedInputTokens: z.number().nullable(),
});

const playbackTapeNodeSchema = z.object({
  assistantText: z.string(),
  acceptedAt: z.number().int().nonnegative(),
  acceptedTurnId: treeIdSchema,
  cachedInputTokens: z.number().nullable(),
  completedAt: z.number().int().nonnegative().nullable(),
  helperInputTokens: z.number().nullable(),
  nodeId: treeIdSchema,
  parentNodeId: treeIdSchema.nullable(),
  uncachedInputTokens: z.number().nullable(),
  userPrompt: z.string(),
});

const playbackSnapshotOutputSchema = z.object({
  available: z.boolean(),
  cacheByNodeId: z.record(z.string(), playbackCacheSnapshotSchema),
  composerText: z.string(),
  durationMs: z.number().int().nonnegative(),
  elapsedMs: z.number().int().nonnegative(),
  displayElapsedByNodeId: z.record(z.string(), z.number().int().nonnegative()),
  generatingNodeId: treeIdSchema.nullable(),
  generatingNodeIds: z.array(treeIdSchema),
  generatingTurnId: treeIdSchema.nullable(),
  originAcceptedAt: z.number().int().nonnegative(),
  phase: z.enum(["idle", "select", "type", "generate"]),
  revealedReferenceCount: z.number().int().nonnegative(),
  revealUntil: z.number().int().nonnegative(),
  selectedNodeId: treeIdSchema.nullable(),
  selectedTurnId: treeIdSchema.nullable(),
  streamedAssistantText: z.string(),
  streamedTextByNodeId: z.record(z.string(), z.string()),
  userPromptByNodeId: z.record(z.string(), z.string()),
  visibleNodeIds: z.array(treeIdSchema),
  visibleTurnIds: z.array(treeIdSchema),
});

export const chatTreeRpcContract = defineRpcContract({
  exportNativeConversation: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
      hostId: treeIdSchema,
      directoryPath: z.string().trim().min(1),
    }),
    output: z.object({
      directoryPath: z.string(),
      sessionId: z.string(),
      providerId: nativeExportProviderSchema,
    }),
  },
  conversationMarkdown: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
      mode: z.enum(["path", "tree"]),
    }),
    output: z.object({
      files: z.array(z.object({ path: z.string(), content: z.string() })),
      nodeCount: z.number().int().positive(),
    }),
  },
  writeMarkdownExport: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
      mode: z.enum(["path", "tree"]),
      hostId: treeIdSchema,
      directoryPath: z.string().trim().min(1),
    }),
    output: z.object({
      directoryPath: z.string(),
      fileCount: z.number().int().positive(),
    }),
  },
  listNodes: {
    input: z.object({
      activeThreadId: treeIdSchema,
    }),
    output: z.object({
      logicalTreeId: treeIdSchema,
      treeTitle: z.string().trim().min(1).max(200).nullable(),
      nodes: z.array(treeNodeMetadataSchema),
      projections: z.array(treeThreadProjectionSchema),
      turnUsages: z.array(treeTurnUsageProjectionSchema),
      diagnostics: z.array(treeNodeDiagnosticSchema),
      diagnosticsAvailable: z.boolean().default(false),
      nativeExportProvider: nativeExportProviderSchema.nullable().default(null),
      contextReferences: z.array(treeContextReferenceSchema),
      nodeMemoryActivities: z.array(treeNodeMemoryActivitySchema),
      forkOperations: z.array(treeForkOperationSchema),
      deleteOperations: z.array(treeNodeDeleteOperationSchema),
      rewindOperations: z.array(treeRewindOperationSchema).default([]),
      sealedThreadIds: z.array(treeIdSchema),
      truncated: z.boolean(),
      viewport: treeViewportSchema.nullable(),
    }),
  },
  saveViewport: {
    input: z.object({
      activeThreadId: treeIdSchema,
      viewport: treeViewportSchema,
    }),
    output: z.object({ viewport: treeViewportSchema }),
  },
  saveFollowSelectedNode: {
    input: z.object({
      enabled: z.boolean(),
    }),
    output: z.object({ enabled: z.boolean() }),
  },
  adoptRoot: {
    input: z.object({ threadId: treeIdSchema }),
    output: z.object({
      nodes: z.array(treeNodeMetadataSchema),
      logicalTreeId: treeIdSchema,
    }),
  },
  saveNodeMetadata: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
      label: z.string().max(120).nullable().optional(),
      humanLabels: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
      conclusion: z.string().max(4_000).nullable().optional(),
      summaryOverride: z.string().max(4_000).nullable().optional(),
    }),
    output: z.object({ node: treeNodeMetadataSchema }),
  },
  renameNode: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
      label: z.string().trim().min(1).max(120),
    }),
    output: z.object({ node: treeNodeMetadataSchema }),
  },
  renameTree: {
    input: z.object({
      activeThreadId: treeIdSchema,
      title: z.string().trim().min(1).max(200),
    }),
    output: z.object({ treeTitle: z.string().trim().min(1).max(200) }),
  },
  acceptSuggestedLabel: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
      label: z.string().trim().min(1).max(80),
    }),
    output: z.object({ node: treeNodeMetadataSchema }),
  },
  selectNode: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
    }),
    output: z.object({ selection: treeConversationSelectionSchema }),
  },
  resolveResponseNode: {
    input: z.object({
      rootThreadId: treeIdSchema,
      sourceThreadId: treeIdSchema,
      sourceTurnId: treeIdSchema,
      sourceSeqEnd: z.number().int().nonnegative(),
    }),
    output: z.object({ selection: treeConversationSelectionSchema }),
  },
  prepareRewind: {
    input: z.object({
      rootThreadId: treeIdSchema,
      sourceThreadId: treeIdSchema,
      sourceTurnId: treeIdSchema,
      sourceSeqEnd: z.number().int().nonnegative(),
    }),
    output: z.object({
      nodeId: treeIdSchema,
      prompt: z.string(),
      deletedNodeCount: z.number().int().positive(),
      targetLabel: z.string(),
    }),
  },
  rewindNode: {
    input: z.object({
      rootThreadId: treeIdSchema,
      nodeId: treeIdSchema,
      operationId: treeIdSchema,
    }),
    output: z.object({
      selection: treeConversationSelectionSchema,
      prompt: z.string(),
      operationId: treeIdSchema,
      deletedNodeIds: z.array(treeIdSchema),
    }),
  },
  getRewindOperation: {
    input: z.object({ rootThreadId: treeIdSchema, operationId: treeIdSchema }),
    output: treeRewindOperationSchema,
  },
  acknowledgeRewind: {
    input: z.object({ rootThreadId: treeIdSchema, operationId: treeIdSchema }),
    output: z.object({ acknowledged: z.literal(true) }),
  },
  responseActionAvailability: {
    input: z.object({
      rootThreadId: treeIdSchema,
      sourceThreadId: treeIdSchema,
      sourceTurnId: treeIdSchema,
      sourceSeqEnd: z.number().int().nonnegative(),
    }),
    output: z.object({ available: z.boolean() }),
  },
  forkResponse: {
    input: z.object({
      operationId: treeIdSchema,
      rootThreadId: treeIdSchema,
      sourceThreadId: treeIdSchema,
      sourceTurnId: treeIdSchema,
      sourceSeqEnd: z.number().int().nonnegative(),
    }),
    output: z.object({ selection: treeConversationSelectionSchema }),
  },
  forkNode: {
    input: z.object({
      activeThreadId: treeIdSchema,
      operationId: treeIdSchema,
      parentNodeId: treeIdSchema,
      prompt: z.string().trim().min(1).max(100_000),
      mentions: z.array(promptTextMentionSchema).max(100).default([]),
      sourceSeqEnd: z.number().int().nonnegative().nullable(),
      sourceThreadId: treeIdSchema.optional(),
      title: z.string().trim().min(1).max(200).nullable(),
    }),
    output: z.object({
      parentNodeId: treeIdSchema,
      threadId: treeIdSchema,
    }),
  },
  deleteNode: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
    }),
    output: z.object({
      selection: treeConversationSelectionSchema,
      deletedThreadIds: z.array(treeIdSchema),
      deletedNodeIds: z.array(treeIdSchema).default([]),
      operation: treeNodeDeleteOperationSchema,
    }),
  },
  markNodeRead: {
    input: z.object({
      activeThreadId: treeIdSchema,
      nodeId: treeIdSchema,
      completedEventSeq: z.number().int().nonnegative(),
    }),
    output: z.object({ node: treeNodeMetadataSchema }),
  },
  retryDeleteNode: {
    input: z.object({
      activeThreadId: treeIdSchema,
      operationId: treeIdSchema,
    }),
    output: z.object({ operation: treeNodeDeleteOperationSchema }),
  },
  playbackAvailability: {
    input: z.object({
      activeThreadId: treeIdSchema,
    }),
    output: z.object({ available: z.boolean() }),
  },
  playbackTape: {
    input: z.object({
      activeThreadId: treeIdSchema,
    }),
    output: z.object({
      available: z.boolean(),
      nodes: z.array(playbackTapeNodeSchema),
    }),
  },
  playbackSnapshot: {
    input: z.object({
      activeThreadId: treeIdSchema,
      elapsedMs: z.number().finite().min(0),
    }),
    output: playbackSnapshotOutputSchema,
  },
});
