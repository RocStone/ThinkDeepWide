import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import type { PluginThreadSecondaryPanelFocusView } from "@get-bb/plugin-sdk";
import type { PluginThreadSecondaryPanelSlot } from "@/lib/plugin-slots";
import { PluginSlotMount } from "./PluginSlotMount";

export function PluginThreadSecondaryPanelContent({
  experimentalActiveConversationThreadId,
  experimentalFocusView,
  experimentalSelectedConversationNodeId,
  panel,
  projectId,
  threadId,
  threadTitle,
}: {
  experimentalActiveConversationThreadId?: string;
  experimentalFocusView: PluginThreadSecondaryPanelFocusView;
  experimentalSelectedConversationNodeId?: string;
  panel: PluginThreadSecondaryPanelSlot;
  projectId: string;
  threadId: string;
  threadTitle: string;
}) {
  const isCompactViewport = useIsCompactViewport();
  const Component = panel.component;
  return (
    <PluginSlotMount
      key={`${panel.pluginId}/${panel.id}/${panel.generation}/${threadId}`}
      pluginId={panel.pluginId}
      slotKind="threadSecondaryPanel"
      slotId={panel.id}
      instanceId={threadId}
    >
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <Component
          threadId={threadId}
          experimental_threadTitle={threadTitle}
          projectId={projectId}
          isCompactViewport={isCompactViewport}
          experimental_selectedConversationNodeId={
            experimentalSelectedConversationNodeId
          }
          experimental_activeConversationThreadId={
            experimentalActiveConversationThreadId
          }
          experimental_focusView={experimentalFocusView}
        />
      </div>
    </PluginSlotMount>
  );
}
