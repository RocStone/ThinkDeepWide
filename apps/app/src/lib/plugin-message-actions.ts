import type {
  PluginMessageActionContext,
  ThreadChatMessageReference,
} from "@get-bb/plugin-sdk";
import type { MarkdownMessageDirectiveOpenThreadPanel } from "@/components/ui/markdown-message-directives";
import type { PluginMessageActionSlot } from "./plugin-slots";

export function pluginMessageActionMatchesSurface(
  slot: Pick<PluginMessageActionSlot, "experimental_surfaces">,
  surface: "message" | "selection",
): boolean {
  const surfaces = slot.experimental_surfaces;
  return surfaces === undefined || surfaces.includes(surface);
}

export function pluginMessageActionMatchesRole(
  slot: Pick<PluginMessageActionSlot, "experimental_roles">,
  role: ThreadChatMessageReference["role"],
): boolean {
  const roles = slot.experimental_roles;
  return roles === undefined || roles.includes(role);
}

interface RunPluginMessageActionArgs {
  slot: PluginMessageActionSlot;
  threadId: string;
  experimental_rootThreadId: string;
  message: ThreadChatMessageReference;
  selectedText?: string;
  openThreadPanel: MarkdownMessageDirectiveOpenThreadPanel | undefined;
}

export function runPluginMessageAction({
  slot,
  threadId,
  experimental_rootThreadId,
  message,
  selectedText,
  openThreadPanel,
}: RunPluginMessageActionArgs): void {
  const context: PluginMessageActionContext = {
    threadId,
    experimental_rootThreadId,
    message,
    ...(selectedText !== undefined ? { selectedText } : {}),
    openPanel: (options) => {
      if (openThreadPanel === undefined) {
        console.warn(
          `[plugin:${slot.pluginId}] messageAction "${slot.id}" openPanel declined: this surface has no thread side panel`,
        );
        return false;
      }
      return openThreadPanel({ ...options, pluginId: slot.pluginId });
    },
  };
  const warn = (error: unknown) => {
    console.warn(
      `[plugin:${slot.pluginId}] messageAction "${slot.id}" failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  };
  try {
    const result = slot.run(context);
    if (result instanceof Promise) {
      result.catch(warn);
    }
  } catch (error) {
    warn(error);
  }
}
