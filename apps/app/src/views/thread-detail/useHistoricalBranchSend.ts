import { useCallback, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { PromptInput } from "@bb/domain";
import type { PluginThreadConversationSelection } from "@get-bb/plugin-sdk";
import { cacheThreadTimelineSnapshots } from "@/hooks/cache-owners/thread-detail-cache-owner";
import { useLatestRef } from "@/hooks/useLatestRef";
import { useAppLocale } from "@/lib/app-locale";
import { appMessage } from "@/lib/app-i18n";
import { fetchWithAppSurface } from "@/lib/app-surface";
import {
  callPluginRpc,
  preloadPluginThreadConversationSelection,
} from "@/lib/plugin-sdk-hooks";
import {
  branchThreadIdFromRpcResult,
  buildHistoricalBranchRpcRequest,
  selectionForHistoricalBranchThread,
} from "./threadHistoricalBranchSend";

export function useHistoricalBranchSend(
  selection: PluginThreadConversationSelection | null,
  rootThreadId: string,
): ((input: PromptInput[]) => Promise<void>) | undefined {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const locale = useAppLocale();
  const locationKeyRef = useLatestRef(location.key);
  const operationRef = useRef<{
    key: string;
    operationId: string;
    pending?: Promise<void>;
  } | null>(null);
  const preloadAbortRef = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => preloadAbortRef.current?.abort(), [location.key]);

  const send = useCallback(
    (input: PromptInput[]): Promise<void> => {
      if (selection === null)
        return Promise.reject(
          new Error(appMessage(locale, "historicalNoSelection")),
        );
      const key = JSON.stringify({ input, selection });
      const previous = operationRef.current;
      if (previous?.pending) return previous.pending;
      const operation: NonNullable<typeof operationRef.current> =
        previous?.key === key
          ? previous
          : { key, operationId: globalThis.crypto.randomUUID() };
      operationRef.current = operation;
      const submittedLocationKey = location.key;
      const abort = new AbortController();
      preloadAbortRef.current = abort;
      const isCurrent = () =>
        !abort.signal.aborted &&
        locationKeyRef.current === submittedLocationKey;
      const pending = (async () => {
        const request = buildHistoricalBranchRpcRequest({
          input,
          operationId: operation.operationId,
          selection,
          locale,
        });
        const result = await callPluginRpc(
          fetchWithAppSurface,
          request.pluginId,
          request.method,
          request.input,
        );
        const childThreadId = branchThreadIdFromRpcResult(result, locale);
        if (!isCurrent()) return;
        const nextSelection = selectionForHistoricalBranchThread(
          selection,
          childThreadId,
          locale,
        );
        let preloaded;
        try {
          preloaded = await preloadPluginThreadConversationSelection(
            nextSelection,
            abort.signal,
            undefined,
            queryClient,
          );
        } catch (error) {
          if (!isCurrent()) return;
          throw error;
        }
        if (!isCurrent()) return;
        if (!preloaded.snapshotsAreCached) {
          cacheThreadTimelineSnapshots({
            queryClient,
            snapshots: preloaded.snapshots.map((snapshot) => ({
              threadId: snapshot.identity.threadId,
              throughSequence: snapshot.identity.throughSequence,
              timeline: snapshot.timeline,
            })),
          });
        }
        navigate(location.pathname, {
          replace: true,
          state: { pluginThreadConversationSelection: nextSelection },
        });
        if (operationRef.current === operation) operationRef.current = null;
      })();
      operation.pending = pending;
      void pending
        .finally(() => {
          delete operation.pending;
          if (preloadAbortRef.current === abort) preloadAbortRef.current = null;
        })
        .catch(() => {});
      return pending;
    },
    [
      locale,
      location.key,
      location.pathname,
      locationKeyRef,
      navigate,
      queryClient,
      selection,
    ],
  );
  return selection?.rootThreadId === rootThreadId &&
    selection.experimental_branchOnSend
    ? send
    : undefined;
}
