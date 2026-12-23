import { useState } from "react";
import {
  ExpandablePanel,
  getCollapsibleHeaderToneClass,
} from "../../ui/disclosure.js";
import { cn } from "@bb/shared-ui/lib/utils";
import { TimelineStatusIndicator } from "./TimelineStatusIndicator.js";
import { NodeMemoryWorkingActivities } from "./NodeContextReferences.js";
import type {
  TimelineNodeContextLabels,
  TimelineNodeMemoryActivity,
} from "./types.js";

const INDICATOR_HEADER_HEIGHT_CLASS = "min-h-7 items-center";

interface TimelineWorkingIndicatorProps {
  label?: string;
  isThinking?: boolean;
  details?: string;
  className?: string;
  /** Ephemeral retrieval progress for the active Turn, supplied by the owner. */
  nodeMemoryActivities?: readonly TimelineNodeMemoryActivity[];
  nodeMemoryLabels?: Partial<TimelineNodeContextLabels>;
  onOpenNodeMemoryNode?: (nodeId: string) => void;
  onRetryNodeMemoryActivity?: (operationId: string) => void;
}

export function TimelineWorkingIndicator({
  label,
  isThinking = false,
  details,
  className,
  nodeMemoryActivities = [],
  nodeMemoryLabels,
  onOpenNodeMemoryNode,
  onRetryNodeMemoryActivity,
}: TimelineWorkingIndicatorProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const resolvedLabel = label ?? (isThinking ? "Thinking..." : "Working...");
  const trimmedDetails = details?.trim() ?? "";

  if (trimmedDetails.length > 0) {
    return (
      <div className={cn("mt-4", className)}>
        <ExpandablePanel
          isExpanded={isExpanded}
          summaryContent={
            <span className="animate-shine">{resolvedLabel}</span>
          }
          headerToneClass={getCollapsibleHeaderToneClass(isExpanded)}
          headerClassName={INDICATOR_HEADER_HEIGHT_CLASS}
          onToggle={() => setIsExpanded((current) => !current)}
        >
          <div className="max-h-80 overflow-auto whitespace-pre-wrap text-sm italic leading-relaxed text-muted-foreground">
            {details}
          </div>
        </ExpandablePanel>
        <NodeMemoryWorkingActivities
          activities={nodeMemoryActivities}
          labels={nodeMemoryLabels}
          onOpenNode={onOpenNodeMemoryNode}
          onRetry={onRetryNodeMemoryActivity}
        />
      </div>
    );
  }

  return (
    <div className={cn("mt-4", className)}>
      <TimelineStatusIndicator
        label={<span className="animate-shine">{resolvedLabel}</span>}
        className={cn("flex", INDICATOR_HEADER_HEIGHT_CLASS)}
      />
      <NodeMemoryWorkingActivities
        activities={nodeMemoryActivities}
        labels={nodeMemoryLabels}
        onOpenNode={onOpenNodeMemoryNode}
        onRetry={onRetryNodeMemoryActivity}
      />
    </div>
  );
}
