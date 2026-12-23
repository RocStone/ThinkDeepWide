import type { AppLocale } from "@bb/domain";
import type { PluginCatalogSearchEntry } from "@/hooks/queries/plugin-catalog-queries";

const BUILTIN_OVERVIEWS: Readonly<
  Record<string, Readonly<Record<AppLocale, string>>>
> = {
  "chat-tree": {
    en: `# Conversation tree

Turn a long ThinkDeepWide conversation into a tree you can explore without leaving your workspace.

## What you get

- A canvas that shows every accepted turn and its place in the conversation.
- Node summaries, labels, and token or cache status beside the timeline.
- The ability to select an earlier node, continue asking questions, and keep the other discussion paths.

## How it works

Open the Conversation tree panel on a thread. Select any node to review that point in the discussion or continue from it in the same workspace.
`,
    "zh-Hans": `# 对话树

把一段很长的 ThinkDeepWide 对话变成一棵可以自由查看的树，不用离开当前工作区。

## 你可以做什么

- 在画布上看到每一轮已经完成的对话，以及它在整段讨论中的位置。
- 在时间线旁查看节点摘要、标签和 token 或缓存状态。
- 选中之前的节点继续提问，同时保留其他讨论路径。

## 怎么使用

打开对话中的 Conversation tree 面板。选中任意节点，就可以回看那一轮讨论，或者在同一个工作区里从那里继续提问。
`,
  },
};

export function localizePluginMarketplaceOverview(
  locale: AppLocale,
  entry: Pick<PluginCatalogSearchEntry, "pluginId" | "source" | "overview">,
): string | undefined {
  if (!entry.source.startsWith("builtin:")) return entry.overview;
  return BUILTIN_OVERVIEWS[entry.pluginId]?.[locale] ?? entry.overview;
}
