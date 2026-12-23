import type {
  ComputerUseCapabilityState,
  ComputerUseRunStatus,
} from "@bb/domain";
import type { ThreadComputerUseStatusResponse } from "@bb/server-contract";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { PromptStackCard } from "@/components/promptbox/banner/PromptStackCard";
import {
  activityIconClass,
  activityMetaClass,
  activityRowClass,
  activityTextClass,
} from "@bb/shared-ui/activity-row-styles";
import {
  useCancelThreadComputerUse,
  usePauseThreadComputerUse,
} from "@/hooks/mutations/thread-computer-use-mutations";
import { useThreadComputerUse } from "@/hooks/queries/thread-computer-use";
import { appMessage, computerUseFailureCodeLabel } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import { getMutationErrorMessage } from "@/lib/mutation-errors";

const ACTIVE_RUN_STATUSES = new Set<ComputerUseRunStatus>([
  "planning",
  "awaiting-action-confirmation",
  "executing",
  "verifying",
  "paused",
]);

const PAUSABLE_RUN_STATUSES = new Set<ComputerUseRunStatus>([
  "planning",
  "awaiting-action-confirmation",
  "executing",
  "verifying",
]);

function capabilityLabel(
  capability: {
    state: ComputerUseCapabilityState;
    reasonCode: string | null;
  },
  locale: ReturnType<typeof useAppLocale>,
): string {
  if (capability.reasonCode === "not-enabled") {
    return appMessage(locale, "computerUseNotEnabled");
  }
  switch (capability.state) {
    case "ready":
      return appMessage(locale, "computerUseReady");
    case "permission-required":
      return appMessage(locale, "computerUsePermissionRequired");
    case "permission-denied":
      return appMessage(locale, "computerUsePermissionDenied");
    case "permission-revoked":
      return appMessage(locale, "computerUsePermissionRevoked");
    case "unsupported":
      return appMessage(locale, "computerUseUnsupported");
    case "driver-failed":
      return appMessage(locale, "computerUseDriverFailed");
    case "unavailable":
      return appMessage(locale, "computerUseUnavailable");
  }
}

function runLabel(
  status: ComputerUseRunStatus,
  locale: ReturnType<typeof useAppLocale>,
): string {
  switch (status) {
    case "planning":
      return appMessage(locale, "computerUsePlanning");
    case "awaiting-action-confirmation":
      return appMessage(locale, "computerUseAwaitingApproval");
    case "executing":
      return appMessage(locale, "computerUseExecuting");
    case "verifying":
      return appMessage(locale, "computerUseVerifying");
    case "paused":
      return appMessage(locale, "computerUsePaused");
    case "cancelled":
      return appMessage(locale, "computerUseCancelled");
    case "succeeded":
      return appMessage(locale, "computerUseSucceeded");
    case "failed":
      return appMessage(locale, "computerUseFailed");
  }
}

function statusTone(
  status: ThreadComputerUseStatusResponse,
): "active" | "failed" | "pending" {
  if (status.run?.status === "failed") return "failed";
  if (status.run && ACTIVE_RUN_STATUSES.has(status.run.status)) return "active";
  return "pending";
}

/**
 * One compact projection of the Server-owned Computer Use status. It exists in
 * both main and embedded Thread surfaces; React Query deduplicates their read.
 */
export function ThreadComputerUseStatusStrip({
  threadId,
}: {
  threadId: string;
}) {
  const locale = useAppLocale();
  const statusQuery = useThreadComputerUse(threadId);
  const pause = usePauseThreadComputerUse();
  const cancel = useCancelThreadComputerUse();
  const status = statusQuery.data;

  if (statusQuery.isError && !status) {
    return (
      <PromptStackCard ariaLabel={appMessage(locale, "computerUse")}>
        <div className="flex min-h-8 items-center gap-2 px-3 py-1.5 text-xs">
          <Icon name="Browser" className="size-3.5 shrink-0 text-destructive" />
          <span role="alert" className="min-w-0 flex-1 text-destructive">
            {appMessage(locale, "computerUseStatusLoadFailed")}
          </span>
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => void statusQuery.refetch()}
          >
            {appMessage(locale, "computerUseRetry")}
          </Button>
        </div>
      </PromptStackCard>
    );
  }

  // Capability is host-wide information, not a Thread entry point. Keep this
  // Thread surface absent until the Server has created a run; an approval is
  // presented by the dedicated pending-interaction card.
  if (!status || status.run === null) {
    return null;
  }

  const tone = statusTone(status);
  const run = status.run;
  const controlsPending = pause.isPending || cancel.isPending;
  const canPause = run !== null && PAUSABLE_RUN_STATUSES.has(run.status);
  const canCancel = run !== null && ACTIVE_RUN_STATUSES.has(run.status);
  const mutationError = pause.error ?? cancel.error;
  const mutationErrorMessage = mutationError
    ? getMutationErrorMessage({
        error: mutationError,
        fallbackMessage: appMessage(locale, "computerUseFailed"),
      })
    : null;
  const statusLabel = run
    ? runLabel(run.status, locale)
    : capabilityLabel(status.capability, locale);
  const capabilityStatusLabel =
    status.capability.state === "ready"
      ? null
      : capabilityLabel(status.capability, locale);
  const target = run?.target ?? status.currentAction?.proposal.target ?? null;
  const runFailureReason =
    run.status === "failed" && run.failureCode
      ? appMessage(locale, "computerUseFailureReason", {
          reason: computerUseFailureCodeLabel(locale, run.failureCode),
          code: run.failureCode,
        })
      : run.status === "failed"
        ? appMessage(locale, "computerUseFailed")
        : null;
  const submitControl = (operation: "pause" | "cancel"): void => {
    // A new explicit control intent supersedes an earlier local request error.
    // The follow-up status is still fetched from the Server; this only avoids
    // leaving a stale pause error beside a later cancel request.
    pause.reset();
    cancel.reset();
    if (operation === "pause") {
      pause.mutate(threadId);
      return;
    }
    cancel.mutate(threadId);
  };

  return (
    <PromptStackCard ariaLabel={appMessage(locale, "computerUse")}>
      <div
        role="status"
        aria-live="polite"
        className={activityRowClass(
          tone,
          "flex min-h-8 min-w-0 items-center gap-1.5 px-3 py-1.5 text-xs",
        )}
      >
        <Icon
          name="Browser"
          className={activityIconClass(tone, "size-3.5 shrink-0")}
          aria-hidden="true"
        />
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className={activityTextClass(tone, "shrink-0")}>
            {appMessage(locale, "computerUse")}
          </span>
          <span className={activityMetaClass(tone, "min-w-0 truncate")}>
            {statusLabel}
            {capabilityStatusLabel ? ` · ${capabilityStatusLabel}` : ""}
            {target ? ` · ${target.appDisplayName}` : ""}
          </span>
        </span>
        {canPause ? (
          <Button
            size="sm"
            type="button"
            variant="ghost"
            disabled={controlsPending}
            aria-busy={pause.isPending || undefined}
            onClick={() => submitControl("pause")}
            className="h-6 px-2 text-xs"
          >
            {pause.isPending
              ? appMessage(locale, "computerUsePausing")
              : appMessage(locale, "computerUsePause")}
          </Button>
        ) : null}
        {canCancel ? (
          <Button
            size="sm"
            type="button"
            variant="ghost"
            disabled={controlsPending}
            aria-busy={cancel.isPending || undefined}
            onClick={() => submitControl("cancel")}
            className="h-6 px-2 text-xs"
          >
            {cancel.isPending
              ? appMessage(locale, "computerUseCancelling")
              : appMessage(locale, "computerUseCancel")}
          </Button>
        ) : null}
      </div>
      {runFailureReason ? (
        <p className="border-t border-border px-3 py-2 text-xs text-destructive">
          {runFailureReason}
        </p>
      ) : null}
      {mutationErrorMessage ? (
        <p
          role="alert"
          className="border-t border-border px-3 py-2 text-xs text-destructive"
        >
          {mutationErrorMessage}
        </p>
      ) : null}
    </PromptStackCard>
  );
}
