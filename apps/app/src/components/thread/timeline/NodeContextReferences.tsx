import { Icon } from "@bb/shared-ui/icon";
import { Button } from "@bb/shared-ui/button";
import { cn } from "@bb/shared-ui/lib/utils";
import type {
  TimelineNodeContextLabels,
  TimelineNodeContextReference,
  TimelineNodeMemoryActivity,
} from "./types.js";
import type { AppLocale } from "@bb/domain";
import { useAppLocale } from "@/lib/app-locale";
import { appMessage } from "@/lib/app-i18n";

function defaultNodeContextReferenceLabels(
  locale: AppLocale,
): TimelineNodeContextLabels {
  return {
    automatic: appMessage(locale, "automaticContext"),
    context: appMessage(locale, "nodeContext"),
    detail: appMessage(locale, "nodeContextDetail"),
    explicit: appMessage(locale, "explicitContext"),
    failed: appMessage(locale, "nodeContextFailed"),
    metadata: appMessage(locale, "nodeContextMetadata"),
    readingDetail: appMessage(locale, "nodeContextReadingDetail"),
    readingResponse: appMessage(locale, "nodeContextReadingResponse"),
    response: appMessage(locale, "nodeContextResponse"),
    retry: appMessage(locale, "nodeContextRetry"),
    requested: appMessage(locale, "nodeContextRequested"),
    searching: appMessage(locale, "nodeContextSearching"),
    supplied: appMessage(locale, "nodeContextSupplied"),
  };
}

export const DEFAULT_NODE_CONTEXT_REFERENCE_LABELS =
  defaultNodeContextReferenceLabels("en");

interface AggregatedReference {
  disclosureLevel: TimelineNodeContextReference["disclosureLevel"];
  origin: TimelineNodeContextReference["origin"];
  referenceIds: string[];
  sourceNodeId: string;
  sourceNodeLabel: string;
  state: TimelineNodeContextReference["state"];
}

const DISCLOSURE_LEVEL_ORDER = {
  metadata: 0,
  detail: 1,
  response: 2,
} as const;

function resolveLabels(
  locale: AppLocale,
  labels: Partial<TimelineNodeContextLabels> | undefined,
): TimelineNodeContextLabels {
  return { ...defaultNodeContextReferenceLabels(locale), ...labels };
}

function aggregateReferences(
  references: readonly TimelineNodeContextReference[],
): AggregatedReference[] {
  const grouped = new Map<string, AggregatedReference>();
  for (const reference of references) {
    // Explicit requests and automatic reads remain distinct even when they
    // have the same source Node: their provenance answers different questions.
    const key = `${reference.sourceNodeId}\u0000${reference.origin}`;
    const current = grouped.get(key);
    if (current === undefined) {
      grouped.set(key, {
        disclosureLevel: reference.disclosureLevel,
        origin: reference.origin,
        referenceIds: [reference.referenceId],
        sourceNodeId: reference.sourceNodeId,
        sourceNodeLabel: reference.sourceNodeLabel,
        state: reference.state,
      });
      continue;
    }
    current.referenceIds.push(reference.referenceId);
    if (
      DISCLOSURE_LEVEL_ORDER[reference.disclosureLevel] >
      DISCLOSURE_LEVEL_ORDER[current.disclosureLevel]
    ) {
      current.disclosureLevel = reference.disclosureLevel;
    }
    if (reference.state === "supplied") {
      current.state = "supplied";
    }
  }
  return [...grouped.values()].sort(
    (left, right) =>
      left.sourceNodeLabel.localeCompare(right.sourceNodeLabel) ||
      left.origin.localeCompare(right.origin),
  );
}

function disclosureLevelLabel(
  level: TimelineNodeContextReference["disclosureLevel"],
  labels: TimelineNodeContextLabels,
): string {
  switch (level) {
    case "metadata":
      return labels.metadata;
    case "detail":
      return labels.detail;
    case "response":
      return labels.response;
  }
}

function SourceNodeControl({
  label,
  nodeId,
  onOpenNode,
}: {
  label: string;
  nodeId: string;
  onOpenNode: ((nodeId: string) => void) | undefined;
}) {
  if (onOpenNode === undefined) {
    return <span className="min-w-0 truncate font-medium">{label}</span>;
  }
  return (
    <button
      type="button"
      className="min-w-0 truncate rounded-sm text-left font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => onOpenNode(nodeId)}
      title={label}
    >
      {label}
    </button>
  );
}

/**
 * Compact, inspectable context retained below one completed assistant reply.
 * The timeline's owner maps only references for that reply's consuming Turn;
 * this component keeps explicit and automatic provenance visually distinct.
 */
export function NodeContextReferences({
  labels: labelsProp,
  onOpenNode,
  references,
}: {
  labels?: Partial<TimelineNodeContextLabels>;
  onOpenNode?: (nodeId: string) => void;
  references: readonly TimelineNodeContextReference[];
}) {
  const locale = useAppLocale();
  const labels = resolveLabels(locale, labelsProp);
  const aggregated = aggregateReferences(references);
  if (aggregated.length === 0) return null;

  return (
    <details
      className="mt-3 max-w-2xl rounded-md border border-border-seam bg-surface-recessed/70 px-2.5 py-1.5 text-xs text-muted-foreground"
      data-node-context-references=""
    >
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-sm py-0.5 font-medium text-foreground marker:content-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Icon name="GitBranch" className="size-3.5" aria-hidden />
        <span>{labels.context}</span>
        <span className="text-muted-foreground">· {aggregated.length}</span>
      </summary>
      <ul className="mt-2 space-y-1.5 border-t border-border-seam pt-2">
        {aggregated.map((reference) => (
          <li
            key={`${reference.sourceNodeId}:${reference.origin}`}
            className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1"
            data-node-context-reference-origin={reference.origin}
            data-node-context-reference-state={reference.state}
          >
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 font-medium",
                reference.origin === "explicit"
                  ? "bg-primary/10 text-primary"
                  : "bg-muted text-muted-foreground",
              )}
            >
              <Icon
                name={
                  reference.origin === "explicit" ? "GitBranch" : "Workflow"
                }
                className="size-3"
                aria-hidden
              />
              {reference.origin === "explicit"
                ? labels.explicit
                : labels.automatic}
            </span>
            <SourceNodeControl
              label={reference.sourceNodeLabel}
              nodeId={reference.sourceNodeId}
              onOpenNode={onOpenNode}
            />
            <span className="text-subtle-foreground">·</span>
            <span>
              {disclosureLevelLabel(reference.disclosureLevel, labels)}
            </span>
            <span className="text-subtle-foreground">·</span>
            <span>
              {reference.state === "supplied"
                ? labels.supplied
                : labels.requested}
            </span>
            {reference.referenceIds.length > 1 ? (
              <span className="text-subtle-foreground">
                ×{reference.referenceIds.length}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function workingActivityLabel(
  activity: TimelineNodeMemoryActivity,
  labels: TimelineNodeContextLabels,
): string {
  if (activity.operation === "search") return labels.searching;
  return activity.disclosureLevel === "response"
    ? labels.readingResponse
    : labels.readingDetail;
}

/**
 * Visible progress for normal provider tool calls. It intentionally does not
 * imply a Context Reference exists: a Directory search alone never creates one.
 */
export function NodeMemoryWorkingActivities({
  labels: labelsProp,
  activities,
  onOpenNode,
  onRetry,
}: {
  activities: readonly TimelineNodeMemoryActivity[];
  labels?: Partial<TimelineNodeContextLabels>;
  onOpenNode?: (nodeId: string) => void;
  onRetry?: (operationId: string) => void;
}) {
  const locale = useAppLocale();
  const labels = resolveLabels(locale, labelsProp);
  if (activities.length === 0) return null;

  return (
    <ul
      className="mt-2 space-y-1 border-l border-border-seam pl-2.5 text-xs"
      data-node-memory-activities=""
    >
      {activities.map((activity) => {
        const failed = activity.state === "error";
        return (
          <li
            key={activity.operationId}
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1",
              failed ? "text-destructive" : "text-muted-foreground",
            )}
            data-node-memory-activity-state={activity.state}
          >
            <Icon
              name={failed ? "AlertCircle" : "Search"}
              className="size-3.5 shrink-0"
              aria-hidden
            />
            <span className="font-medium">
              {failed ? labels.failed : workingActivityLabel(activity, labels)}
            </span>
            {activity.sourceNodeId === null ||
            activity.sourceNodeLabel === null ? (
              <span className="min-w-0 truncate font-medium">
                {labels.context}
              </span>
            ) : (
              <SourceNodeControl
                label={activity.sourceNodeLabel}
                nodeId={activity.sourceNodeId}
                onOpenNode={onOpenNode}
              />
            )}
            {failed && activity.errorMessage !== null ? (
              <span role="alert" className="min-w-0 break-words">
                · {activity.errorMessage}
              </span>
            ) : null}
            {failed && onRetry !== undefined ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-5 px-1.5 text-xs"
                onClick={() => onRetry(activity.operationId)}
              >
                {labels.retry}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
