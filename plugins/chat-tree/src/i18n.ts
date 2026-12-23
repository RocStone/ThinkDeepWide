export type TreeLocale = "en" | "zh-Hans";

export type TreeMessageKey =
  | "tree"
  | "treeNodeCount"
  | "treeNodeCountOne"
  | "treeRunningNodes"
  | "treeWaitingForHost"
  | "refreshTree"
  | "emptyTree"
  | "loadingTree"
  | "unavailableTree"
  | "staleTree"
  | "treeDisconnected"
  | "truncatedTree"
  | "retryTree"
  | "retryViewportSave"
  | "switchingNode"
  | "nodeSelectionFailed"
  | "recoverBranchSend"
  | "createBranch"
  | "branchPrompt"
  | "branchTitle"
  | "creatingBranch"
  | "branchFailed"
  | "retryBranch"
  | "cancelBranch"
  | "cancel"
  | "pendingRewind"
  | "recoverRewind"
  | "recoverRewindScope"
  | "confirmRewind"
  | "confirmRewindAction"
  | "preparingRewind"
  | "rewindScope"
  | "rewindDraftSeparator"
  | "rewindToResponse"
  | "rewindingToResponse"
  | "rewindResponseFailed"
  | "retryResponseAction"
  | "responseActionUnavailable"
  | "forkResponse"
  | "forkingResponse"
  | "forkResponseFailed"
  | "openThread"
  | "focusTree"
  | "exitFocus"
  | "zoomIn"
  | "zoomOut"
  | "fitTree"
  | "resetViewport"
  | "zoomSlider"
  | "zoomInput"
  | "followSelectedNode"
  | "keepCurrentView"
  | "collapseAncestors"
  | "expandAncestors"
  | "collapseDescendants"
  | "expandDescendants"
  | "editNode"
  | "nodeMetadata"
  | "moveNodeEditor"
  | "editMenuItem"
  | "deleteNode"
  | "deleteMenuItem"
  | "confirmDeleteNode"
  | "deleteNodeScope"
  | "deletingNode"
  | "deleteNodeFailed"
  | "deleteCleanupFailed"
  | "retryDeleteCleanup"
  | "cancelEdit"
  | "saveNode"
  | "nodeName"
  | "nodeNameHint"
  | "renameTree"
  | "treeRenameScope"
  | "treeName"
  | "treeNameRequired"
  | "saveTreeName"
  | "renameTreeFailed"
  | "labels"
  | "humanLabels"
  | "suggestedLabels"
  | "acceptSuggestedLabel"
  | "summary"
  | "restoreGeneratedSummary"
  | "generatedSummaryPreview"
  | "generatedSummaryUnavailable"
  | "conclusion"
  | "noConclusion"
  | "saving"
  | "saved"
  | "noChanges"
  | "unsavedChanges"
  | "saveFailed"
  | "discardChangesTitle"
  | "discardChangesDescription"
  | "keepEditing"
  | "discardChanges"
  | "viewportSaveFailed"
  | "pendingInteraction"
  | "runtimeRunning"
  | "runtimeError"
  | "runtimeStopped"
  | "runtimeIdle"
  | "runtimeCompleted"
  | "runtimeUnread"
  | "runtimeDisconnected"
  | "runtimeUnavailable"
  | "duration"
  | "durationUnavailable"
  | "completedAt"
  | "cachedInput"
  | "uncachedInput"
  | "cachedInputTokens"
  | "uncachedInputTokens"
  | "tokens"
  | "usageUnavailable"
  | "usageRunning"
  | "usageNotEligible"
  | "usageDetails"
  | "showUsageDetails"
  | "hideUsageDetails"
  | "copyPathMarkdown"
  | "copyingMarkdown"
  | "exportConversation"
  | "exportNativeCodex"
  | "exportNativeGrok"
  | "exportNativeConversation"
  | "exportPathMarkdown"
  | "exportTreeMarkdown"
  | "exportingMarkdown"
  | "exportingNativeConversation"
  | "markdownCopyFailed"
  | "markdownCopied"
  | "markdownExportFailed"
  | "markdownExported"
  | "nativeExportFailed"
  | "exportCompleted"
  | "confirmExport"
  | "nativeCodexExported"
  | "nativeGrokExported"
  | "nativeConversationExported"
  | "cacheHit"
  | "cacheMeasuredZero"
  | "logicalTreeId"
  | "productNodeId"
  | "bbThreadId"
  | "executionThread"
  | "acceptedProviderTurn"
  | "acceptedSend"
  | "backendSession"
  | "promptCacheGroup"
  | "promptCacheKey"
  | "promptCacheUnavailable"
  | "model"
  | "cacheEfficiency"
  | "cacheHitCompact"
  | "currentConversation"
  | "currentSession"
  | "cacheHitRate"
  | "cacheRateUnavailable"
  | "selectedNodeContext"
  | "selectedNodePath"
  | "selectedNodeSendTarget"
  | "selectedNodeSendCurrentThread"
  | "selectedNodeSendNewBranch"
  | "selectedNodeBranchHistorical"
  | "selectedNodeBranchSealed"
  | "contextReferences"
  | "allContextReferences"
  | "showAllContextReferences"
  | "hideAllContextReferences"
  | "hideReferenceLines"
  | "showReferenceLines"
  | "explicitContextReference"
  | "automaticContextReference"
  | "contextReferenceRequested"
  | "contextReferenceSupplied"
  | "contextReferenceMetadata"
  | "contextReferenceDetail"
  | "contextReferenceResponse"
  | "contextReferenceSource"
  | "contextReferenceConsumer"
  | "helperUsageUnavailable"
  | "aiHelper"
  | "helperState"
  | "helperStateCancelled"
  | "helperStateFailed"
  | "helperStatePending"
  | "helperStateRunning"
  | "helperStateSkipped"
  | "helperStateSucceeded"
  | "helperStateTimedOut"
  | "helperInputTokens"
  | "helperCachedInputTokens"
  | "helperOutputTokens"
  | "helperTotalTokens"
  | "quickSummaryHelper"
  | "finalEnrichmentHelper"
  | "accountingScope"
  | "accountingScopeDescription"
  | "diagnosticValueUnavailable"
  | "diagnosticValueNotEstablished"
  | "turn"
  | "untitledThread"
  | "playTreePlayback"
  | "pauseTreePlayback"
  | "stopTreePlayback"
  | "playbackSpeed"
  | "playbackCaption"
  | "playbackSpeed1x"
  | "playbackSpeed2x"
  | "playbackSpeed3x"
  | "playbackSpeed4x";

type TreeMessages = Record<TreeMessageKey, string>;

const MESSAGES: Record<TreeLocale, TreeMessages> = {
  en: {
    tree: "Conversation tree",
    treeNodeCount: "{count} nodes · automatically laid out",
    treeNodeCountOne: "1 node · automatically laid out",
    treeRunningNodes: "{count} nodes running",
    treeWaitingForHost: "Waiting for Host reconnect",
    refreshTree: "Refresh TreeView",
    emptyTree: "No conversation tree is available for this thread.",
    loadingTree: "Loading conversation tree…",
    unavailableTree: "Conversation tree is unavailable.",
    staleTree:
      "Could not refresh the conversation tree. Showing the last loaded tree.",
    treeDisconnected:
      "One or more Tree Nodes are waiting for their Host to reconnect.",
    truncatedTree:
      "This tree is incomplete because it reached the 200-node display limit.",
    retryTree: "Retry tree",
    retryViewportSave: "Retry saving view",
    switchingNode: "Switching node…",
    nodeSelectionFailed:
      "Could not open this node. The previous conversation is still shown.",
    recoverBranchSend: "Recover unfinished send",
    createBranch: "Create branch",
    branchPrompt: "Branch prompt",
    branchTitle: "Branch title (optional)",
    creatingBranch: "Creating branch…",
    branchFailed:
      "The send result is unconfirmed. Retry checks the original send operation first.",
    retryBranch: "Retry send",
    cancelBranch: "Cancel branch",
    cancel: "Cancel",
    pendingRewind: "A Rewind operation has a saved prompt to recover.",
    recoverRewind: "Recover Rewind",
    recoverRewindScope:
      "The nodes have already been deleted. Restore the saved prompt before your current and destination drafts, preserving attachments. Nothing will be sent.",
    confirmRewind: "Rewind this response?",
    confirmRewindAction: "Delete and restore prompt",
    preparingRewind: "Checking the response and deletion scope…",
    rewindScope:
      "This permanently deletes ‘{label}’ and its entire subtree ({count} nodes), including associated memory and references. Its original prompt will be restored before your existing drafts, preserving attachments. Nothing is sent and project files are unchanged.",
    rewindDraftSeparator:
      "=======⚠️Note: the text above is the prompt from the rewound node. You can keep or delete it.======",
    rewindToResponse: "Rewind",
    rewindingToResponse: "Rewinding to this response…",
    rewindResponseFailed: "Could not rewind to this response.",
    retryResponseAction: "Retry response action",
    responseActionUnavailable:
      "This response is not linked to a completed Conversation Tree Node.",
    forkResponse: "Fork",
    forkingResponse: "Forking a new session from this response…",
    forkResponseFailed: "Could not fork a new session from this response.",
    openThread: "Open thread",
    focusTree: "Focus TreeView",
    exitFocus: "Exit TreeView focus",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    fitTree: "Fit entire tree (max 100%)",
    resetViewport: "Reset view to 100%",
    zoomSlider: "Zoom slider",
    zoomInput: "Zoom percentage",
    followSelectedNode: "Follow selected node",
    keepCurrentView: "Keep current view",
    collapseAncestors: "Collapse ancestors",
    expandAncestors: "Show ancestors",
    collapseDescendants: "Collapse descendants",
    expandDescendants: "Show descendants",
    editNode: "Edit node details",
    nodeMetadata: "Node metadata",
    moveNodeEditor: "Move node editor",
    editMenuItem: "Edit",
    deleteNode: "Delete node",
    deleteMenuItem: "Delete",
    confirmDeleteNode: "Delete this node?",
    deleteNodeScope:
      "This permanently deletes ‘{label}’, its subsequent nodes in this execution and their entire subtrees. Associated memory and references are removed. Ancestors and unrelated sibling branches are kept. This cannot be undone.",
    deletingNode: "Deleting node…",
    deleteNodeFailed: "Could not delete this node. Retry or cancel.",
    deleteCleanupFailed:
      "The Tree changed, but a deleted branch still needs Server cleanup.",
    retryDeleteCleanup: "Retry cleanup",
    cancelEdit: "Cancel editing node details",
    saveNode: "Save node details",
    nodeName: "Node name",
    nodeNameHint: "Leave blank to use the generated summary.",
    renameTree: "Rename conversation tree",
    treeRenameScope: "This also changes the visible root Thread title.",
    treeName: "Tree name",
    treeNameRequired: "A Tree name is required.",
    saveTreeName: "Save Tree name",
    renameTreeFailed: "Could not rename the Tree. Your name is still here.",
    labels: "Separate with commas; duplicates are merged.",
    humanLabels: "Human labels",
    suggestedLabels: "Suggested labels",
    acceptSuggestedLabel: "Add",
    summary: "Summary",
    restoreGeneratedSummary: "Restore generated summary",
    generatedSummaryPreview: "Generated summary preview",
    generatedSummaryUnavailable:
      "No generated summary is available to restore yet.",
    conclusion: "Human note",
    noConclusion: "No human note",
    saving: "Saving…",
    saved: "Saved",
    noChanges: "No changes",
    unsavedChanges: "Unsaved changes",
    saveFailed: "Could not save node details. Your draft is still here.",
    discardChangesTitle: "Discard unsaved changes?",
    discardChangesDescription:
      "The node name, human labels, summary override, or human note have unsaved changes. Discard them?",
    keepEditing: "Keep editing",
    discardChanges: "Discard changes",
    viewportSaveFailed:
      "Could not save this Tree view. The current view is still usable; retry to keep it after reopening.",
    pendingInteraction: "Needs your input",
    runtimeRunning: "Running",
    runtimeError: "Needs attention",
    runtimeStopped: "Stopped",
    runtimeIdle: "Idle",
    runtimeCompleted: "Completed",
    runtimeUnread: "Completed, unread",
    runtimeDisconnected: "Waiting for Host reconnect",
    runtimeUnavailable: "Runtime state unavailable",
    duration: "Duration",
    durationUnavailable: "Duration unavailable",
    completedAt: "Completed at",
    cachedInput: "Cache hit",
    uncachedInput: "Miss",
    cachedInputTokens: "Cached input tokens",
    uncachedInputTokens: "Uncached input tokens",
    tokens: "tokens",
    usageUnavailable: "Token telemetry unavailable",
    usageRunning: "Token telemetry is still running",
    usageNotEligible: "No completed turn is measurable yet",
    usageDetails: "Token diagnostics",
    showUsageDetails: "Show token diagnostics",
    hideUsageDetails: "Hide token diagnostics",
    copyPathMarkdown: "Copy root to this node",
    copyingMarkdown: "Copying Markdown…",
    exportConversation: "Export",
    exportNativeCodex: "Export root to this node to Codex",
    exportNativeGrok: "Export root to this node to Grok",
    exportNativeConversation: "Export root to this node",
    exportPathMarkdown: "Export root to this node (md)",
    exportTreeMarkdown: "Export entire conversation tree (md)",
    exportingMarkdown: "Exporting Markdown…",
    exportingNativeConversation: "Exporting native conversation…",
    markdownCopyFailed: "Could not copy Markdown. Please try again.",
    markdownCopied: "Copied Markdown for {node}.",
    markdownExportFailed: "Could not export Markdown. Please try again.",
    markdownExported: "Exported {count} Markdown files to {path}.",
    nativeExportFailed:
      "Could not export the native conversation. Please try again.",
    exportCompleted: "Export complete",
    confirmExport: "OK",
    nativeCodexExported:
      "Exported to {path}. Open Codex app or Codex CLI to view it.",
    nativeGrokExported: "Exported to {path}. Open Grok to view it.",
    nativeConversationExported:
      "Exported native conversation to {path}. Session ID: {sessionId}.",
    cacheHit: "Cache hit confirmed by provider usage",
    cacheMeasuredZero: "Measured: cached input is zero",
    logicalTreeId: "Logical Tree ID",
    productNodeId: "Product Node ID",
    bbThreadId: "bb Thread ID",
    executionThread: "Execution Thread",
    acceptedProviderTurn: "Accepted provider Turn",
    acceptedSend: "Accepted send",
    backendSession: "Backend/Cache Session ID",
    promptCacheGroup: "Prompt Cache Group",
    promptCacheKey: "Prompt Cache Key",
    promptCacheUnavailable: "Not observed in this runtime",
    model: "Model",
    cacheEfficiency: "Cache efficiency",
    cacheHitCompact: "Hit",
    currentConversation: "Turn",
    currentSession: "Session",
    cacheHitRate: "Hit rate",
    cacheRateUnavailable: "No input tokens",
    selectedNodeContext: "Current conversation point",
    selectedNodePath: "Path",
    selectedNodeSendTarget: "Next message",
    selectedNodeSendCurrentThread: "Continue this execution thread",
    selectedNodeSendNewBranch: "Start an isolated branch from this node",
    selectedNodeBranchHistorical:
      "This historical node remains unchanged; the next message starts a branch.",
    selectedNodeBranchSealed:
      "This retained ancestor is sealed; the next message starts a branch.",
    contextReferences: "Context references",
    allContextReferences: "All context references",
    showAllContextReferences: "Show all context references",
    hideAllContextReferences: "Show selected-node context references",
    hideReferenceLines: "Hide reference lines",
    showReferenceLines: "Show reference lines",
    explicitContextReference: "Explicit reference",
    automaticContextReference: "Node Memory read",
    contextReferenceRequested: "Requested",
    contextReferenceSupplied: "Supplied",
    contextReferenceMetadata: "Metadata",
    contextReferenceDetail: "Detail",
    contextReferenceResponse: "Response",
    contextReferenceSource: "Source node",
    contextReferenceConsumer: "Consuming node",
    helperUsageUnavailable: "Helper cost: no helper generated",
    aiHelper: "AI helper",
    helperState: "Helper state",
    helperStateCancelled: "Cancelled",
    helperStateFailed: "Failed",
    helperStatePending: "Pending",
    helperStateRunning: "Running",
    helperStateSkipped: "Skipped",
    helperStateSucceeded: "Succeeded",
    helperStateTimedOut: "Timed out",
    helperInputTokens: "Helper input tokens",
    helperCachedInputTokens: "Helper cached input tokens",
    helperOutputTokens: "Helper output tokens",
    helperTotalTokens: "Helper total tokens",
    quickSummaryHelper: "Quick summary helper",
    finalEnrichmentHelper: "Final enrichment helper",
    accountingScope: "Accounting scope",
    accountingScopeDescription:
      "This Tree Node: sum of final provider usage for each completed, non-nested root Turn.",
    diagnosticValueUnavailable: "Unavailable",
    diagnosticValueNotEstablished: "Not established",
    turn: "Turn",
    untitledThread: "Untitled thread",
    playTreePlayback: "Play tree replay",
    pauseTreePlayback: "Pause tree replay",
    stopTreePlayback: "Stop tree replay",
    playbackSpeed: "Replay speed",
    playbackCaption: "Replay caption",
    playbackSpeed1x: "1x",
    playbackSpeed2x: "2x",
    playbackSpeed3x: "3x",
    playbackSpeed4x: "4x",
  },
  "zh-Hans": {
    tree: "对话树",
    treeNodeCount: "{count} 个节点 · 自动布局",
    treeNodeCountOne: "1 个节点 · 自动布局",
    treeRunningNodes: "{count} 个节点正在运行",
    treeWaitingForHost: "正在等待主机重新连接",
    refreshTree: "刷新对话树",
    emptyTree: "当前任务没有可用的对话树。",
    loadingTree: "正在加载对话树…",
    unavailableTree: "对话树暂时不可用。",
    staleTree: "无法刷新对话树，当前显示的是上一次加载的树。",
    treeDisconnected: "一个或多个树节点正在等待其主机重新连接。",
    truncatedTree: "此树已达到 200 个节点的显示上限，当前内容不完整。",
    retryTree: "重试对话树",
    retryViewportSave: "重试保存视图",
    switchingNode: "正在切换节点…",
    nodeSelectionFailed: "无法打开此节点。仍在显示先前的对话。",
    recoverBranchSend: "恢复未完成的发送",
    createBranch: "创建分支",
    branchPrompt: "分支提示词",
    branchTitle: "分支标题（可选）",
    creatingBranch: "正在创建分支…",
    branchFailed: "发送结果尚未确认。重试会先检查原发送操作。",
    retryBranch: "重试发送",
    cancelBranch: "取消创建分支",
    cancel: "取消",
    pendingRewind: "有一次回退尚未收尾，原始 prompt 已保存，可继续恢复。",
    recoverRewind: "恢复回退操作",
    recoverRewindScope:
      "节点删除已经完成。将已保存的原始 prompt 放到当前及目的节点草稿前面，保留已有附件，不会自动发送。",
    confirmRewind: "确认回退此回复？",
    confirmRewindAction: "删除并恢复 prompt",
    preparingRewind: "正在检查回复及删除范围…",
    rewindScope:
      "这会永久删除“{label}”及全部子树（共 {count} 个节点），并清理关联记忆与引用。该节点的原始 prompt 将放回输入框最前面，已有草稿和附件会保留。不会自动发送或回滚项目文件。",
    rewindDraftSeparator:
      "=======⚠️注意：以上为rewind 节点的 prompt，你可以考虑保留或删除======",
    rewindToResponse: "回退",
    rewindingToResponse: "正在回退到此响应…",
    rewindResponseFailed: "无法回退到此响应。",
    retryResponseAction: "重试回复操作",
    responseActionUnavailable: "这条回复尚未关联到已完成的对话树节点。",
    forkResponse: "分叉",
    forkingResponse: "正在从此响应另开一个会话…",
    forkResponseFailed: "无法从此响应另开一个会话。",
    openThread: "打开任务",
    focusTree: "聚焦对话树",
    exitFocus: "退出对话树聚焦视图",
    zoomIn: "放大",
    zoomOut: "缩小",
    fitTree: "适应整棵树（最高 100%）",
    resetViewport: "重置视图为 100%",
    zoomSlider: "缩放滑块",
    zoomInput: "缩放百分比",
    followSelectedNode: "跟随选中节点",
    keepCurrentView: "保持当前视图",
    collapseAncestors: "收起上级节点",
    expandAncestors: "展开上级节点",
    collapseDescendants: "收起下级节点",
    expandDescendants: "展开下级节点",
    editNode: "编辑节点信息",
    nodeMetadata: "节点元数据",
    moveNodeEditor: "移动节点编辑器",
    editMenuItem: "编辑",
    deleteNode: "删除节点",
    deleteMenuItem: "删除",
    confirmDeleteNode: "删除这个节点？",
    deleteNodeScope:
      "这会永久删除“{label}”、同一执行中之后的节点及其全部子树，并清理关联记忆与引用。祖先和无关兄弟分支会保留。此操作无法撤销。",
    deletingNode: "正在删除节点…",
    deleteNodeFailed: "无法删除此节点。请重试或取消。",
    deleteCleanupFailed: "对话树已更新，但已删除分支仍需由服务器清理。",
    retryDeleteCleanup: "重试清理",
    cancelEdit: "取消编辑节点信息",
    saveNode: "保存节点信息",
    nodeName: "节点名称",
    nodeNameHint: "留空时使用生成的摘要。",
    renameTree: "重命名对话树",
    treeRenameScope: "这也会修改可见根任务的标题。",
    treeName: "树名称",
    treeNameRequired: "必须填写树名称。",
    saveTreeName: "保存树名称",
    renameTreeFailed: "无法重命名对话树，输入的名称仍然保留。",
    labels: "用逗号分隔；重复标签会自动合并。",
    humanLabels: "人工标签",
    suggestedLabels: "建议标签",
    acceptSuggestedLabel: "添加",
    summary: "摘要",
    restoreGeneratedSummary: "恢复生成的摘要",
    generatedSummaryPreview: "生成摘要预览",
    generatedSummaryUnavailable: "暂时没有可恢复的生成摘要。",
    conclusion: "人工备注",
    noConclusion: "暂无人工备注",
    saving: "正在保存…",
    saved: "已保存",
    noChanges: "尚未修改",
    unsavedChanges: "有未保存修改",
    saveFailed: "无法保存节点信息，草稿仍被保留。",
    discardChangesTitle: "放弃未保存的修改？",
    discardChangesDescription:
      "节点名称、人工标签、节点摘要或人工备注尚未保存。放弃这些修改吗？",
    keepEditing: "继续编辑",
    discardChanges: "放弃修改",
    viewportSaveFailed:
      "无法保存此对话树视图。当前视图仍可使用；重试后可在重新打开时恢复。",
    pendingInteraction: "需要你的输入",
    runtimeRunning: "运行中",
    runtimeError: "需要处理",
    runtimeStopped: "已停止",
    runtimeIdle: "空闲",
    runtimeCompleted: "已完成",
    runtimeUnread: "已完成，未读",
    runtimeDisconnected: "正在等待主机重新连接",
    runtimeUnavailable: "运行状态不可用",
    duration: "耗时",
    durationUnavailable: "耗时不可用",
    completedAt: "完成于",
    cachedInput: "缓存命中",
    uncachedInput: "未命中",
    cachedInputTokens: "缓存输入 Token",
    uncachedInputTokens: "未缓存输入 Token",
    tokens: "Token",
    usageUnavailable: "Token 遥测不可用",
    usageRunning: "Token 遥测仍在生成",
    usageNotEligible: "尚无可计量的已完成 Turn",
    usageDetails: "Token 诊断信息",
    showUsageDetails: "显示 Token 诊断信息",
    hideUsageDetails: "隐藏 Token 诊断信息",
    copyPathMarkdown: "复制根节点到本节点",
    copyingMarkdown: "正在复制 Markdown…",
    exportConversation: "导出",
    exportNativeCodex: "导出根节点到本节点到codex",
    exportNativeGrok: "导出根节点到本节点到grok",
    exportNativeConversation: "导出根节点到本节点",
    exportPathMarkdown: "导出根节点到本节点（md）",
    exportTreeMarkdown: "导出整个对话树（md）",
    exportingMarkdown: "正在导出 Markdown…",
    exportingNativeConversation: "正在导出原生会话…",
    markdownCopyFailed: "无法复制 Markdown，请重试。",
    markdownCopied: "已复制 {node} 的 Markdown。",
    markdownExportFailed: "无法导出 Markdown，请重试。",
    markdownExported: "已向 {path} 导出 {count} 个 Markdown 文件。",
    nativeExportFailed: "无法导出原生会话，请重试。",
    exportCompleted: "导出完成",
    confirmExport: "确定",
    nativeCodexExported: "已经导出至 {path}，请打开 codex app/codex cli 查看",
    nativeGrokExported: "已经导出至 {path}，请打开 grok 查看",
    nativeConversationExported:
      "已将原生会话导出到 {path}。会话 ID：{sessionId}。",
    cacheHit: "已由提供方用量确认缓存命中",
    cacheMeasuredZero: "已测量：缓存输入为零",
    logicalTreeId: "逻辑树 ID",
    productNodeId: "产品节点 ID",
    bbThreadId: "bb 任务 ID",
    executionThread: "执行任务线程",
    acceptedProviderTurn: "已接受的提供方 Turn",
    acceptedSend: "已接受的发送请求",
    backendSession: "后端/缓存会话 ID",
    promptCacheGroup: "提示词缓存组",
    promptCacheKey: "提示词缓存键",
    promptCacheUnavailable: "此运行时未观测到",
    model: "模型",
    cacheEfficiency: "缓存效率",
    cacheHitCompact: "命中",
    currentConversation: "对话",
    currentSession: "本 Session",
    cacheHitRate: "命中率",
    cacheRateUnavailable: "没有输入 Token",
    selectedNodeContext: "当前对话位置",
    selectedNodePath: "路径",
    selectedNodeSendTarget: "下一条消息",
    selectedNodeSendCurrentThread: "继续当前执行线程",
    selectedNodeSendNewBranch: "从此节点创建隔离分支",
    selectedNodeBranchHistorical:
      "这是历史节点，下一条消息会创建新分支，不会改写原执行线程。",
    selectedNodeBranchSealed: "这个保留祖先已封存，下一条消息会创建新分支。",
    contextReferences: "上下文引用",
    allContextReferences: "全部上下文引用",
    showAllContextReferences: "显示全部上下文引用",
    hideAllContextReferences: "只显示选中节点的上下文引用",
    hideReferenceLines: "隐藏引用连线",
    showReferenceLines: "显示引用连线",
    explicitContextReference: "显式引用",
    automaticContextReference: "节点记忆读取",
    contextReferenceRequested: "已请求",
    contextReferenceSupplied: "已提供",
    contextReferenceMetadata: "元数据",
    contextReferenceDetail: "详情",
    contextReferenceResponse: "回复",
    contextReferenceSource: "来源节点",
    contextReferenceConsumer: "使用节点",
    helperUsageUnavailable: "Helper 成本：未生成 Helper",
    aiHelper: "AI 整理",
    helperState: "Helper 状态",
    helperStateCancelled: "已取消",
    helperStateFailed: "失败",
    helperStatePending: "等待中",
    helperStateRunning: "运行中",
    helperStateSkipped: "已跳过",
    helperStateSucceeded: "已完成",
    helperStateTimedOut: "已超时",
    helperInputTokens: "Helper 输入 Token",
    helperCachedInputTokens: "Helper 缓存输入 Token",
    helperOutputTokens: "Helper 输出 Token",
    helperTotalTokens: "Helper 总 Token",
    quickSummaryHelper: "快速摘要 Helper",
    finalEnrichmentHelper: "最终整理 Helper",
    accountingScope: "统计范围",
    accountingScopeDescription:
      "当前树节点：逐个累加每个已完成、非嵌套根 Turn 的最终提供方用量。",
    diagnosticValueUnavailable: "不可用",
    diagnosticValueNotEstablished: "尚未建立",
    turn: "Turn",
    untitledThread: "未命名任务",
    playTreePlayback: "演播",
    pauseTreePlayback: "暂停演播",
    stopTreePlayback: "停止演播",
    playbackSpeed: "演播倍速",
    playbackCaption: "演播字幕",
    playbackSpeed1x: "1x",
    playbackSpeed2x: "2x",
    playbackSpeed3x: "3x",
    playbackSpeed4x: "4x",
  },
};

export function treeMessage(locale: TreeLocale, key: TreeMessageKey): string {
  return MESSAGES[locale][key];
}

const CJK_CHAR = /[\u3400-\u9FFF\uF900-\uFAFF]/u;

export function treeEnglishCatalogHasNoChinese(): boolean {
  return Object.values(MESSAGES.en).every((message) => !CJK_CHAR.test(message));
}
