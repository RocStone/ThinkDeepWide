import type { PromptInput } from "@bb/domain";
import { ApiError } from "../../errors.js";
import { resolvePluginMentions } from "./plugin-agent-contributions.js";

type PluginMentionResource = Extract<
  Extract<PromptInput, { type: "text" }>["mentions"][number]["resource"],
  { kind: "plugin" }
>;

function collectPluginMentionResources(
  input: readonly PromptInput[],
): PluginMentionResource[] {
  const seen = new Set<string>();
  const resources: PluginMentionResource[] = [];
  for (const item of input) {
    if (item.type !== "text") continue;
    for (const mention of item.mentions) {
      const resource = mention.resource;
      if (resource.kind !== "plugin") continue;
      const key = `${resource.pluginId}::${resource.itemId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      resources.push(resource);
    }
  }
  return resources;
}

export async function resolvePluginMentionContextInputs(
  input: readonly PromptInput[],
  context: { operationId: string; projectId: string; threadId: string | null },
): Promise<PromptInput[]> {
  const resources = collectPluginMentionResources(input);
  if (resources.length === 0) return [];
  const contextInputs: PromptInput[] = [];
  const groups = new Map<string, PluginMentionResource[]>();
  for (const resource of resources) {
    const providerId = resource.itemId.split(":", 1)[0] ?? "";
    const key = `${resource.pluginId}::${providerId}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [resource]);
    else group.push(resource);
  }
  for (const resourcesForProvider of groups.values()) {
    const first = resourcesForProvider[0]!;
    const results = await resolvePluginMentions({
      pluginId: first.pluginId,
      itemIds: resourcesForProvider.map((resource) => resource.itemId),
      context,
    });
    const failure = results.find((result) => !result.ok);
    if (failure !== undefined && !failure.ok) {
      throw new ApiError(
        422,
        "plugin_mention_resolve_failed",
        `Could not resolve @${first.label} (plugin "${first.pluginId}"): ${failure.error}`,
      );
    }
    for (const result of results) {
      if (!result.ok) continue;
      contextInputs.push({
        type: "text",
        text: `Context for @${resourcesForProvider.map((resource) => resource.label).join(", ")} (resolved by plugin "${first.pluginId}"):\n\n${result.context}`,
        mentions: [],
        visibility: "agent-only",
      });
    }
  }
  return contextInputs;
}
