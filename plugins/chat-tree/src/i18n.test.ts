import { describe, expect, it } from "vitest";
import { treeEnglishCatalogHasNoChinese, treeMessage } from "./i18n.js";

describe("chat-tree translations", () => {
  it("uses concise export menu labels without manual ellipses", () => {
    const labels = {
      copyPathMarkdown: "复制根节点到本节点",
      exportPathMarkdown: "导出根节点到本节点（md）",
      exportTreeMarkdown: "导出整个对话树（md）",
      exportNativeCodex: "导出根节点到本节点到codex",
      exportNativeGrok: "导出根节点到本节点到grok",
    } as const;
    for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
      expect(treeMessage("zh-Hans", key)).toBe(labels[key]);
      expect(treeMessage("en", key)).not.toMatch(/…|\.\.\./);
    }
  });
  it("has every required Tree message in both supported languages", () => {
    const keys = [
      "tree",
      "emptyTree",
      "loadingTree",
      "unavailableTree",
      "staleTree",
      "treeDisconnected",
      "truncatedTree",
      "retryTree",
      "createBranch",
      "branchPrompt",
      "branchTitle",
      "creatingBranch",
      "branchFailed",
      "retryBranch",
      "cancelBranch",
      "cancel",
      "focusTree",
      "exitFocus",
      "zoomIn",
      "zoomOut",
      "fitTree",
      "resetViewport",
      "zoomSlider",
      "zoomInput",
      "followSelectedNode",
      "keepCurrentView",
      "editMenuItem",
      "cachedInput",
      "uncachedInput",
      "usageUnavailable",
      "usageRunning",
      "usageNotEligible",
      "usageDetails",
      "showUsageDetails",
      "hideUsageDetails",
      "cacheHit",
      "cacheMeasuredZero",
      "logicalTreeId",
      "productNodeId",
      "bbThreadId",
      "executionThread",
      "acceptedProviderTurn",
      "acceptedSend",
      "backendSession",
      "promptCacheGroup",
      "promptCacheKey",
      "promptCacheUnavailable",
      "model",
      "cacheEfficiency",
      "cacheHitCompact",
      "currentConversation",
      "currentSession",
      "cacheHitRate",
      "cacheRateUnavailable",
      "helperUsageUnavailable",
      "aiHelper",
      "humanLabels",
      "suggestedLabels",
      "acceptSuggestedLabel",
      "quickSummaryHelper",
      "finalEnrichmentHelper",
      "accountingScope",
      "accountingScopeDescription",
      "diagnosticValueUnavailable",
      "saveFailed",
      "playTreePlayback",
      "pauseTreePlayback",
      "stopTreePlayback",
      "playbackCaption",
    ] as const;
    for (const key of keys) {
      expect(treeMessage("en", key)).not.toHaveLength(0);
      expect(treeMessage("zh-Hans", key)).not.toHaveLength(0);
    }
    expect(treeEnglishCatalogHasNoChinese()).toBe(true);
  });
});
