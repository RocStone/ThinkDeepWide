import {
  deleteQueuedThreadMessage,
  getEnvironment,
  getGitHubActionsAttentionDeliveryByEventSequence,
  getGitHubActionsMonitor,
  listStoredEventRowsInRange,
  getQueuedThreadMessage,
  listActiveVisiblePinnedThreadRootsWithPendingInteractionState,
  listLatestThreadStateEventRowsByThreadIds,
  pinThread,
  reorderPinnedThread,
  reorderQueuedThreadMessage,
  setQueuedThreadMessageGroupBoundary,
  unarchiveThread,
  unpinThread,
  updateQueuedThreadMessage,
  updateThread,
  type ReorderPinnedThreadResult,
  type ReorderQueuedThreadMessageResult,
  type SetQueuedThreadMessageGroupBoundaryResult,
} from "@bb/db";
import {
  publicApiRoutes,
  typedRoutes,
  type ThreadListResponse,
  type PublicApiSchema,
} from "@bb/server-contract";
import type { Hono } from "hono";
import {
  createStandaloneBuiltinCompactCommandInput,
  LEGACY_CODEX_GOAL_EXTENSION_KIND,
  type Thread,
  type ThreadQueuedMessage,
  type ThreadTimelineGoal,
  type ThreadTimelineGoalStatus,
} from "@bb/domain";
import { extractThreadTimelineGoal } from "@bb/thread-view";
import type { AppDeps } from "../../types.js";
import { ApiError } from "../../errors.js";
import { toThreadQueuedMessage } from "../../services/threads/thread-queued-messages.js";
import {
  requestEnvironmentCleanup,
  requestEnvironmentCleanupAdvance,
  wouldCleanupEnvironment,
} from "../../services/environments/environment-cleanup-internal.js";
import { applyLoggedEnvironmentLifecycleEvent } from "../../services/environments/lifecycle-outcome.js";
import { retryFailedTurn } from "../../services/threads/turn-retry.js";
import { requirePublicThread } from "../../services/lib/entity-lookup.js";
import { parseSafeRelativeRoutePath } from "../relative-route-path.js";
import { validatePromptAttachmentReferences } from "../../services/projects/attachments.js";
import {
  createQueuedMessageForThread,
  sendQueuedMessageNow,
} from "../../services/threads/queued-messages.js";
import {
  ensureThreadIsNotAwaitingUserInteraction,
  ensureThreadIsWritable,
  sendThreadMessage,
} from "../../services/threads/thread-send.js";
import {
  acceptThreadSendRequest,
  validateManualThreadCompaction,
} from "../../services/threads/thread-send-request.js";
import { editThreadMessage } from "../../services/threads/thread-edit-message.js";
import { clearThreadContext } from "../../services/threads/thread-context-clear.js";
import {
  buildExecutionOptions,
  dispatchThreadUnarchiveCommand,
  prepareTurnSubmitCommandPayload,
} from "../../services/threads/thread-commands.js";
import { getLastProviderThreadId } from "../../services/threads/thread-events.js";
import { stopThreadForCurrentState } from "../../services/threads/thread-lifecycle.js";
import { toThreadEventWithMeta } from "../../services/threads/timeline.js";
import {
  getThreadPromptBannerActivity,
  toThreadListEntryResponses,
  toThreadResponseFromThread,
} from "../../services/threads/thread-runtime-display.js";
import {
  archiveThreadAndChildren,
  archiveThreadAndHiddenSourceForks,
  resolveArchiveThreadEnvironment,
} from "../../services/threads/thread-archive.js";
import {
  requireThreadCommandEnvironment,
  requireThreadHostCommandEnvironment,
  resolveThreadHostCommandEnvironment,
} from "../../services/threads/thread-command-environment.js";
import {
  LIVE_DAEMON_COMMAND_TIMEOUT_MS,
  runLiveHostCommand,
} from "../../services/hosts/live-command.js";

import { requireWorkspaceCommandTarget } from "../../services/environments/workspace-command-target.js";
import { callHostOnlineRpc } from "../../services/hosts/online-rpc.js";
import { parseStoredEvent } from "../../services/threads/thread-data.js";
import {
  registerGitHubActionsMonitorInTransaction,
  requestGitHubActionsMonitor,
} from "../../services/github-actions/monitor.js";

function parseGitHubActionsAttentionSequence(value: string): number {
  if (!/^[1-9][0-9]*$/u.test(value)) {
    throw new ApiError(
      400,
      "invalid_request",
      "GitHub Actions attention sequence must be a positive integer",
    );
  }
  const sequence = Number(value);
  if (!Number.isSafeInteger(sequence)) {
    throw new ApiError(
      400,
      "invalid_request",
      "GitHub Actions attention sequence is out of range",
    );
  }
  return sequence;
}

function toQueuedMessageOrderResponse(
  result: ReorderQueuedThreadMessageResult,
): ThreadQueuedMessage[] {
  switch (result.kind) {
    case "reordered":
    case "unchanged":
      return result.queuedMessages.map(toThreadQueuedMessage);
    case "not_found":
      throw new ApiError(404, "invalid_request", "Queued message not found");
    case "claimed":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued message is already being sent",
      );
    case "stale_neighbor":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued message order changed",
      );
    case "invalid_neighbor_order":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued message order is invalid",
      );
    case "invalid_sender":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued messages from different senders cannot be grouped",
      );
    case "invalid_execution_options":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued messages with different execution options cannot be grouped",
      );
  }
}

function getThreadGoalProjection(
  deps: AppDeps,
  threadId: string,
): ThreadTimelineGoal | null {
  const row = listLatestThreadStateEventRowsByThreadIds(deps.db, {
    threadIds: [threadId],
    kind: LEGACY_CODEX_GOAL_EXTENSION_KIND,
  })[0];
  if (row === undefined) {
    return null;
  }
  return extractThreadTimelineGoal([toThreadEventWithMeta(row)]);
}

async function setProviderThreadGoal(
  deps: AppDeps,
  args: {
    objective?: string;
    status: ThreadTimelineGoalStatus;
    thread: Thread;
  },
): Promise<ThreadTimelineGoal> {
  const environment = await requireThreadCommandEnvironment(deps, {
    thread: args.thread,
  });
  const execution = await buildExecutionOptions(
    deps,
    {},
    { threadId: args.thread.id },
  );
  const preparedRuntimeCommand = await prepareTurnSubmitCommandPayload(deps, {
    environment,
    execution,
    input: [],
    permissionEscalation: "deny",
    target: { mode: "auto", expectedTurnId: null },
    thread: args.thread,
  });
  const commandContext = {
    environmentId: environment.id,
    threadId: args.thread.id,
    status: args.status,
    options: preparedRuntimeCommand.options,
    resumeContext: preparedRuntimeCommand.resumeContext,
    bridgeLaunch: preparedRuntimeCommand.bridgeLaunch,
  };
  const result = await runLiveHostCommand(deps, {
    command:
      args.objective === undefined
        ? { ...commandContext, type: "thread.goal.status.set" as const }
        : {
            ...commandContext,
            type: "thread.goal.set" as const,
            objective: args.objective,
          },
    hostId: environment.hostId,
    timeoutMs: LIVE_DAEMON_COMMAND_TIMEOUT_MS,
  });
  const goal = getThreadGoalProjection(deps, args.thread.id);
  if (
    !result.confirmed ||
    goal === null ||
    goal.objective !== result.goal.objective
  ) {
    throw new ApiError(
      409,
      "invalid_request",
      "The provider did not confirm the Goal update",
    );
  }
  return goal;
}

async function compactThreadContext(
  deps: AppDeps,
  thread: Thread,
): Promise<void> {
  validateManualThreadCompaction(deps, thread);

  const environment = await requireThreadCommandEnvironment(deps, { thread });
  await sendThreadMessage(deps, {
    environment,
    payload: {
      input: createStandaloneBuiltinCompactCommandInput(),
      mode: "start",
    },
    thread,
    trigger: "user",
  });
}

function toQueuedMessageGroupBoundaryResponse(
  result: SetQueuedThreadMessageGroupBoundaryResult,
): ThreadQueuedMessage[] {
  switch (result.kind) {
    case "updated":
    case "unchanged":
      return result.queuedMessages.map(toThreadQueuedMessage);
    case "not_found":
      throw new ApiError(404, "invalid_request", "Queued message not found");
    case "claimed":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued message is already being sent",
      );
    case "stale_neighbor":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued message order changed",
      );
    case "invalid_sender":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued messages from different senders cannot be grouped",
      );
    case "invalid_execution_options":
      throw new ApiError(
        409,
        "invalid_request",
        "Queued messages with different execution options cannot be grouped",
      );
  }
}

function buildActivePinnedThreadRootListResponse(
  deps: AppDeps,
): ThreadListResponse {
  return toThreadListEntryResponses(deps, {
    threads: listActiveVisiblePinnedThreadRootsWithPendingInteractionState(
      deps.db,
    ),
  });
}

function assertPinnedThreadOrderResult(
  result: ReorderPinnedThreadResult,
): void {
  switch (result.kind) {
    case "reordered":
    case "unchanged":
      return;
    case "not_found":
      throw new ApiError(404, "thread_not_found", "Thread not found");
    case "not_pinned":
      throw new ApiError(409, "invalid_request", "Thread is not pinned");
    case "stale_neighbor":
      throw new ApiError(409, "invalid_request", "Pinned thread order changed");
    case "invalid_neighbor_order":
      throw new ApiError(
        409,
        "invalid_request",
        "Pinned thread order is invalid",
      );
  }
}

export function registerThreadActionRoutes(app: Hono, deps: AppDeps): void {
  const { get, post, patch, del } = typedRoutes<PublicApiSchema>(app, {
    onValidationError: (msg) => new ApiError(400, "invalid_request", msg),
  });
  const routes = publicApiRoutes.threads;

  post(routes.send, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    return context.json(
      await acceptThreadSendRequest(deps, { payload, thread }),
    );
  });

  post(routes.editMessage, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const environment = await requireThreadCommandEnvironment(deps, {
      thread,
    });
    const result = await editThreadMessage(deps, {
      environment,
      payload,
      thread,
    });
    return context.json(result);
  });

  post(routes.retry, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    ensureThreadIsWritable(thread);
    const result = await retryFailedTurn(deps, { request: payload, thread });
    return context.json(result);
  });

  post(routes.push, async (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const environment = await requireThreadCommandEnvironment(deps, {
      thread,
    });
    const target = requireWorkspaceCommandTarget(environment);
    const result = await runLiveHostCommand(deps, {
      command: {
        type: "workspace.push",
        environmentId: target.environmentId,
        workspaceContext: target.workspaceContext,
      },
      hostId: target.hostId,
      timeoutMs: LIVE_DAEMON_COMMAND_TIMEOUT_MS,
    });
    deps.db.transaction(
      (tx) => {
        registerGitHubActionsMonitorInTransaction(tx, {
          branch: result.branch,
          commitSha: result.commitSha,
          hostId: target.hostId,
          repository: result.repository,
          threadId: thread.id,
        });
      },
      { behavior: "immediate" },
    );
    requestGitHubActionsMonitor(deps, thread.id);
    return context.json(result);
  });

  post(routes.githubActionsAttentionDetails, async (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const sourceSeq = parseGitHubActionsAttentionSequence(
      context.req.param("sourceSeq"),
    );
    const delivery = getGitHubActionsAttentionDeliveryByEventSequence(deps.db, {
      eventSequence: sourceSeq,
      threadId: thread.id,
    });
    const [row] = listStoredEventRowsInRange(deps.db, {
      seqStart: sourceSeq,
      seqEnd: sourceSeq,
      threadId: thread.id,
    });
    if (!delivery || !row) {
      throw new ApiError(
        404,
        "invalid_request",
        "CI attention event not found",
      );
    }
    const event = parseStoredEvent(row);
    if (
      event.type !== "system/github-actions/attention" ||
      event.repository !== delivery.repository ||
      event.branch !== delivery.branch ||
      event.commitSha !== delivery.commitSha ||
      event.runId !== delivery.runId ||
      event.attempt !== delivery.attempt ||
      event.conclusion !== delivery.conclusion ||
      event.runUrl !== delivery.runUrl
    ) {
      throw new ApiError(
        404,
        "invalid_request",
        "CI attention event not found",
      );
    }
    const monitor = getGitHubActionsMonitor(deps.db, {
      branch: delivery.branch,
      commitSha: delivery.commitSha,
      repository: delivery.repository,
      threadId: thread.id,
    });
    if (!monitor) {
      throw new ApiError(404, "invalid_request", "CI monitor not found");
    }
    const result = await callHostOnlineRpc(deps, {
      command: {
        type: "github.actions_run_details",
        repository: delivery.repository,
        runId: delivery.runId,
      },
      hostId: monitor.hostId,
      timeoutMs: 30_000,
    });
    return context.json(result);
  });

  post(routes.createQueuedMessage, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const queuedMessage = await createQueuedMessageForThread(deps, {
      payload,
      thread,
    });
    return context.json(queuedMessage, 201);
  });

  post(routes.sendQueuedMessage, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    ensureThreadIsWritable(thread);
    ensureThreadIsNotAwaitingUserInteraction(deps, thread.id);
    const result = await sendQueuedMessageNow(deps, {
      queuedMessageId: context.req.param("queuedMessageId"),
      mode: payload.mode,
      threadId: context.req.param("id"),
    });
    return context.json({ ok: true, ...result });
  });

  patch(routes.reorderQueuedMessage, (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    ensureThreadIsWritable(thread);
    return context.json(
      toQueuedMessageOrderResponse(
        reorderQueuedThreadMessage({
          db: deps.db,
          notifier: deps.hub,
          threadId: thread.id,
          queuedMessageId: context.req.param("queuedMessageId"),
          previousQueuedMessageId: payload.previousQueuedMessageId,
          nextQueuedMessageId: payload.nextQueuedMessageId,
          groupBoundaryQueuedMessageId: payload.groupBoundaryQueuedMessageId,
        }),
      ),
    );
  });

  patch(routes.setQueuedMessageGroupBoundary, (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    ensureThreadIsWritable(thread);
    return context.json(
      toQueuedMessageGroupBoundaryResponse(
        setQueuedThreadMessageGroupBoundary({
          db: deps.db,
          notifier: deps.hub,
          threadId: thread.id,
          expectedGroupedPrefixQueuedMessageIds:
            payload.expectedGroupedPrefixQueuedMessageIds,
          groupBoundaryQueuedMessageId: payload.groupBoundaryQueuedMessageId,
        }),
      ),
    );
  });

  patch(routes.updateQueuedMessage, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    ensureThreadIsWritable(thread);
    await validatePromptAttachmentReferences({
      dataDir: deps.config.dataDir,
      input: payload.input,
      projectId: thread.projectId,
    });
    const result = updateQueuedThreadMessage(deps.db, deps.hub, {
      content: payload.input,
      expectedUpdatedAt: payload.expectedUpdatedAt,
      id: context.req.param("queuedMessageId"),
      threadId: thread.id,
    });
    if (result.kind === "not_found") {
      throw new ApiError(404, "invalid_request", "Queued message not found");
    }
    if (result.kind === "claimed") {
      throw new ApiError(
        409,
        "invalid_request",
        "Queued message is already being sent",
      );
    }
    if (result.kind === "stale") {
      throw new ApiError(
        409,
        "invalid_request",
        "Queued message changed since editing began",
      );
    }
    return context.json(toThreadQueuedMessage(result.queuedMessage));
  });

  del(routes.deleteQueuedMessage, (context) => {
    const queuedMessage = getQueuedThreadMessage(
      deps.db,
      context.req.param("queuedMessageId"),
    );
    if (!queuedMessage || queuedMessage.threadId !== context.req.param("id")) {
      throw new ApiError(404, "invalid_request", "Queued message not found");
    }
    const deleted = deleteQueuedThreadMessage(
      deps.db,
      deps.hub,
      context.req.param("queuedMessageId"),
    );
    if (!deleted) {
      throw new ApiError(404, "invalid_request", "Queued message not found");
    }
    return context.json({ ok: true });
  });

  post(routes.stop, async (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const environment = resolveThreadHostCommandEnvironment({
      db: deps.db,
      thread,
    });
    await stopThreadForCurrentState(deps, thread, environment);
    return context.json({ ok: true });
  });

  post(routes.compact, async (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    await compactThreadContext(deps, thread);
    return context.json({ ok: true });
  });

  post(routes.clearContext, async (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const environment = await requireThreadCommandEnvironment(deps, { thread });
    await clearThreadContext(deps, { environment, thread });
    return context.json({ ok: true });
  });

  post(routes.cancelPlan, async (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const activity = getThreadPromptBannerActivity(deps, thread);
    if (activity.activePlanModeCount === 0) {
      throw new ApiError(409, "invalid_request", "Plan mode is not active");
    }
    if (activity.activePlanTurnId === null) {
      throw new ApiError(
        409,
        "invalid_request",
        "The active Plan turn could not be identified",
      );
    }
    const environment = requireThreadHostCommandEnvironment({
      db: deps.db,
      thread,
    });
    await runLiveHostCommand(deps, {
      command: {
        type: "thread.plan.cancel",
        environmentId: environment.id,
        threadId: thread.id,
        expectedTurnId: activity.activePlanTurnId,
      },
      hostId: environment.hostId,
      timeoutMs: LIVE_DAEMON_COMMAND_TIMEOUT_MS,
    });
    const updatedThread = requirePublicThread(deps.db, thread.id);
    if (
      getThreadPromptBannerActivity(deps, updatedThread).activePlanModeCount > 0
    ) {
      throw new ApiError(
        409,
        "invalid_request",
        "The provider did not confirm that Plan mode exited",
      );
    }
    return context.json({ ok: true });
  });

  post(routes.clearGoal, async (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const activity = getThreadPromptBannerActivity(deps, thread);
    if (activity.activeGoalCount === 0) {
      throw new ApiError(409, "invalid_request", "No active Goal to clear");
    }
    const environment = await requireThreadCommandEnvironment(deps, {
      thread,
    });
    const execution = await buildExecutionOptions(
      deps,
      {},
      { threadId: thread.id },
    );
    const preparedRuntimeCommand = await prepareTurnSubmitCommandPayload(deps, {
      environment,
      execution,
      input: [],
      permissionEscalation: "deny",
      target: { mode: "auto", expectedTurnId: null },
      thread,
    });
    const result = await runLiveHostCommand(deps, {
      command: {
        type: "thread.goal.clear",
        environmentId: environment.id,
        threadId: thread.id,
        options: preparedRuntimeCommand.options,
        resumeContext: preparedRuntimeCommand.resumeContext,
        bridgeLaunch: preparedRuntimeCommand.bridgeLaunch,
      },
      hostId: environment.hostId,
      timeoutMs: LIVE_DAEMON_COMMAND_TIMEOUT_MS,
    });
    const updatedThread = requirePublicThread(deps.db, thread.id);
    const updatedActivity = getThreadPromptBannerActivity(deps, updatedThread);
    if (updatedActivity.activeGoalCount > 0 && !result.cleared) {
      throw new ApiError(
        409,
        "invalid_request",
        "The provider did not clear the active Goal",
      );
    }
    if (updatedActivity.activeGoalCount > 0) {
      throw new ApiError(
        409,
        "invalid_request",
        "The provider did not confirm that the active Goal was cleared",
      );
    }
    return context.json({ ok: true });
  });

  get(routes.goal, (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    return context.json({ goal: getThreadGoalProjection(deps, thread.id) });
  });

  post(routes.setGoal, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    if (thread.providerId !== "codex") {
      throw new ApiError(
        409,
        "invalid_request",
        "This provider does not support Goals",
      );
    }
    if (getThreadGoalProjection(deps, thread.id) !== null) {
      throw new ApiError(
        409,
        "invalid_request",
        "This Thread already has a Goal",
      );
    }
    const goal = await setProviderThreadGoal(deps, {
      objective: payload.objective,
      status: payload.status,
      thread,
    });
    return context.json({ goal, changed: true });
  });

  patch(routes.editGoal, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    if (thread.providerId !== "codex") {
      throw new ApiError(
        409,
        "invalid_request",
        "This provider does not support Goals",
      );
    }
    const currentGoal = getThreadGoalProjection(deps, thread.id);
    if (currentGoal === null) {
      throw new ApiError(
        409,
        "invalid_request",
        "This Thread has no Goal to edit",
      );
    }
    if (currentGoal.sourceSeq !== payload.expectedSourceSeq) {
      throw new ApiError(
        409,
        "invalid_request",
        "The Goal changed after editing started; review the latest Goal and retry",
      );
    }
    if (currentGoal.objective === payload.objective) {
      return context.json({ goal: currentGoal, changed: false });
    }
    const goal = await setProviderThreadGoal(deps, {
      objective: payload.objective,
      status: currentGoal.status,
      thread,
    });
    return context.json({ goal, changed: true });
  });

  patch(routes.setGoalStatus, async (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    if (thread.providerId !== "codex") {
      throw new ApiError(
        409,
        "invalid_request",
        "This provider does not support Goals",
      );
    }
    const currentGoal = getThreadGoalProjection(deps, thread.id);
    if (currentGoal === null) {
      throw new ApiError(
        409,
        "invalid_request",
        "This Thread has no Goal to control",
      );
    }
    if (currentGoal.sourceSeq !== payload.expectedSourceSeq) {
      throw new ApiError(
        409,
        "invalid_request",
        "The Goal changed before its status could be updated; review the latest Goal and retry",
      );
    }
    if (currentGoal.status === payload.status) {
      return context.json({ goal: currentGoal, changed: false });
    }
    const goal = await setProviderThreadGoal(deps, {
      status: payload.status,
      thread,
    });
    return context.json({ goal, changed: true });
  });

  post(routes.open, (context, payload) => {
    const publicThread = requirePublicThread(deps.db, context.req.param("id"));
    if (payload.file !== null) {
      parseSafeRelativeRoutePath(payload.file.path);
    }
    const delivered = deps.hub.notifyThreadOpen(
      { projectId: publicThread.projectId, threadId: publicThread.id },
      { split: payload.split ?? "replace", file: payload.file },
    );
    return context.json({ delivered });
  });

  post(routes.paneAction, (context, payload) => {
    const publicThread = requirePublicThread(deps.db, context.req.param("id"));
    const delivered = deps.hub.notifyThreadPaneAction(
      { projectId: publicThread.projectId, threadId: publicThread.id },
      payload.action,
    );
    return context.json({ delivered });
  });

  post(routes.pin, (context) => {
    const publicThread = requirePublicThread(deps.db, context.req.param("id"));
    const thread = pinThread(deps.db, deps.hub, {
      threadId: publicThread.id,
    });
    if (!thread) {
      throw new ApiError(404, "thread_not_found", "Thread not found");
    }
    return context.json(toThreadResponseFromThread(deps, { thread }));
  });

  post(routes.unpin, (context) => {
    const publicThread = requirePublicThread(deps.db, context.req.param("id"));
    const thread = unpinThread(deps.db, deps.hub, {
      threadId: publicThread.id,
    });
    if (!thread) {
      throw new ApiError(404, "thread_not_found", "Thread not found");
    }
    return context.json(toThreadResponseFromThread(deps, { thread }));
  });

  patch(routes.pinOrder, (context, payload) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    assertPinnedThreadOrderResult(
      reorderPinnedThread({
        db: deps.db,
        notifier: deps.hub,
        threadId: thread.id,
        previousThreadId: payload.previousThreadId,
        nextThreadId: payload.nextThreadId,
      }),
    );
    return context.json(buildActivePinnedThreadRootListResponse(deps));
  });

  post(routes.archive, async (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    if (thread.archivedAt !== null) {
      deps.terminalSessions.closeArchivedThreadTerminals({
        threadId: thread.id,
      });
      return context.json({ ok: true });
    }
    const shouldRequestCleanup = wouldCleanupEnvironment(deps, {
      environmentId: thread.environmentId,
      excludeThreadId: thread.id,
    });
    const environment = resolveArchiveThreadEnvironment(deps, { thread });
    const archiveResult = archiveThreadAndHiddenSourceForks(deps, {
      environment,
      thread,
    });
    if (!archiveResult) {
      throw new ApiError(404, "thread_not_found", "Thread not found");
    }
    if (shouldRequestCleanup) {
      requestEnvironmentCleanup(deps, {
        environmentId: thread.environmentId,
      });
      requestEnvironmentCleanupAdvance(deps, {
        environmentId: thread.environmentId,
      });
    }
    return context.json({ ok: true });
  });

  post(routes.archiveAll, (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const archivedThreadIds = archiveThreadAndChildren(deps, {
      parentThread: thread,
    });
    return context.json({
      ok: true,
      archivedThreadIds,
    });
  });

  post(routes.unarchive, (context) => {
    const thread = requirePublicThread(deps.db, context.req.param("id"));
    const providerThreadId = getLastProviderThreadId(deps, thread.id);
    unarchiveThread(deps.db, deps.hub, thread.id);
    let environment = thread.environmentId
      ? getEnvironment(deps.db, thread.environmentId)
      : null;
    if (environment?.status === "retiring") {
      applyLoggedEnvironmentLifecycleEvent(deps, {
        environmentId: environment.id,
        event: { type: "retire.cancelled" },
      });
      environment = getEnvironment(deps.db, environment.id);
    }
    if (providerThreadId && environment) {
      dispatchThreadUnarchiveCommand(deps, {
        environment,
        providerThreadId,
        thread,
      });
    }
    return context.json({ ok: true });
  });

  post(routes.read, (context) => {
    requirePublicThread(deps.db, context.req.param("id"));
    const thread = updateThread(deps.db, deps.hub, context.req.param("id"), {
      lastReadAt: Date.now(),
    });
    if (!thread) {
      throw new ApiError(404, "thread_not_found", "Thread not found");
    }
    return context.json(toThreadResponseFromThread(deps, { thread }));
  });

  post(routes.unread, (context) => {
    requirePublicThread(deps.db, context.req.param("id"));
    const thread = updateThread(deps.db, deps.hub, context.req.param("id"), {
      lastReadAt: null,
    });
    if (!thread) {
      throw new ApiError(404, "thread_not_found", "Thread not found");
    }
    return context.json(toThreadResponseFromThread(deps, { thread }));
  });
}
