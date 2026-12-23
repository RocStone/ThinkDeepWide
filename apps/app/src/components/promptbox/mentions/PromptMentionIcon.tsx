import type { PromptMentionResource } from "@bb/domain";
import { Icon } from "@bb/shared-ui/icon";
import { PluginIcon } from "@/components/plugin/PluginIcon";
import {
  isTreeNodePromptMention,
  promptMentionIconName,
} from "./prompt-mention-display";

export function PromptMentionIcon({
  className,
  resource,
}: {
  className?: string;
  resource: PromptMentionResource;
}) {
  if (isTreeNodePromptMention(resource)) {
    return <Icon name="GitBranch" className={className} aria-hidden />;
  }
  if (resource.kind === "plugin") {
    return (
      <PluginIcon
        pluginId={resource.pluginId}
        icon={resource.icon ?? null}
        className={className}
      />
    );
  }
  return (
    <Icon
      name={promptMentionIconName(resource)}
      className={className}
      aria-hidden
    />
  );
}
