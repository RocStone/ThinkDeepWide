import { useEffect, useRef, useState } from "react";
import {
  experimental_useAppLocale,
  useBbNavigate,
  useRpc,
  type PluginThreadPanelProps,
} from "@get-bb/plugin-sdk/app";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@bb/shared-ui/alert-dialog";
import { treeMessage } from "./i18n.js";
import type { chatTreeRpcContract } from "./rpc.js";

function parseParams(value: PluginThreadPanelProps["params"]) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const sourceSeqEnd = Reflect.get(value, "sourceSeqEnd");
  const sourceThreadId = Reflect.get(value, "sourceThreadId");
  const sourceTurnId = Reflect.get(value, "sourceTurnId");
  const operationId = Reflect.get(value, "operationId");
  if (
    Reflect.get(value, "action") === "rewind" &&
    typeof operationId === "string" &&
    operationId.trim() !== "" &&
    Reflect.get(value, "recover") === true
  ) {
    return { operationId, recover: true as const };
  }
  if (
    Reflect.get(value, "action") !== "rewind" ||
    typeof operationId !== "string" ||
    operationId.trim() === "" ||
    typeof sourceThreadId !== "string" ||
    sourceThreadId.trim() === "" ||
    typeof sourceTurnId !== "string" ||
    sourceTurnId.trim() === "" ||
    typeof sourceSeqEnd !== "number" ||
    !Number.isSafeInteger(sourceSeqEnd) ||
    sourceSeqEnd < 0
  )
    return null;
  return {
    operationId,
    sourceSeqEnd,
    sourceThreadId,
    sourceTurnId,
    recover: false as const,
  };
}

interface RewindPreview {
  nodeId: string;
  prompt: string;
  deletedNodeCount: number;
  targetLabel: string;
  completed?: boolean;
}

export function RewindResponsePanel({
  experimental_closePanel,
  params,
  threadId,
}: PluginThreadPanelProps) {
  const locale = experimental_useAppLocale();
  const navigate = useBbNavigate();
  const rpc = useRpc<typeof chatTreeRpcContract>();
  const [preview, setPreview] = useState<RewindPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const mounted = useRef(true);
  const submitting = useRef(false);
  const restoreNavigation = useRef(
    navigate.experimental_selectThreadConversation,
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const input = parseParams(params);
    if (input === null) {
      setFailed(true);
      return;
    }
    let cancelled = false;
    setFailed(false);
    const request = input.recover
      ? rpc.call("getRewindOperation", {
          rootThreadId: threadId,
          operationId: input.operationId,
        })
      : rpc.call("prepareRewind", {
          rootThreadId: threadId,
          sourceSeqEnd: input.sourceSeqEnd,
          sourceThreadId: input.sourceThreadId,
          sourceTurnId: input.sourceTurnId,
        });
    void request
      .then((result) => {
        if (!cancelled) setPreview(result);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [params, retryAttempt, rpc, threadId]);

  const confirm = async () => {
    const input = parseParams(params);
    if (input === null || preview === null || submitting.current) return;
    submitting.current = true;
    if (!failed)
      restoreNavigation.current =
        navigate.experimental_selectThreadConversation;
    setBusy(true);
    setFailed(false);
    try {
      if (!input.recover)
        navigate.experimental_preserveDraftForOperation(input.operationId);
      const result = await rpc.call("rewindNode", {
        rootThreadId: threadId,
        nodeId: preview.nodeId,
        operationId: input.operationId,
      });
      if (!mounted.current) return;
      await restoreNavigation.current(result.selection, {
        experimental_removedMentionItemIds: result.deletedNodeIds.map(
          (id) => `tree-nodes:${id}`,
        ),
        experimental_restorePrompt: {
          operationId: result.operationId,
          prompt: result.prompt,
          separator: treeMessage(locale, "rewindDraftSeparator"),
        },
      });
      if (!mounted.current) return;
      if (
        !navigate.experimental_openThreadSecondaryPanel({ id: "logical-tree" })
      ) {
        throw new Error("Tree panel unavailable");
      }
      await rpc.call("acknowledgeRewind", {
        rootThreadId: threadId,
        operationId: input.operationId,
      });
      if (!mounted.current) return;
      experimental_closePanel();
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) experimental_closePanel();
      }}
    >
      <AlertDialogContent
        onEscapeKeyDown={(event) => {
          if (submitting.current) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {treeMessage(locale, "confirmRewind")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {preview === null
              ? treeMessage(locale, "preparingRewind")
              : preview.completed
                ? treeMessage(locale, "recoverRewindScope")
                : treeMessage(locale, "rewindScope")
                    .replace("{label}", () => preview.targetLabel)
                    .replace("{count}", () => String(preview.deletedNodeCount))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {preview !== null ? (
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded border p-3 text-sm">
            {preview.prompt}
          </pre>
        ) : null}
        {failed ? (
          <p role="alert" className="text-sm text-destructive">
            {treeMessage(locale, "rewindResponseFailed")}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>
            {treeMessage(locale, "cancel")}
          </AlertDialogCancel>
          {preview === null && failed ? (
            <button
              type="button"
              onClick={() => setRetryAttempt((attempt) => attempt + 1)}
            >
              {treeMessage(locale, "retryResponseAction")}
            </button>
          ) : (
            <AlertDialogAction
              disabled={busy || preview === null}
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void confirm();
              }}
            >
              {treeMessage(
                locale,
                busy
                  ? "rewindingToResponse"
                  : failed
                    ? "retryResponseAction"
                    : preview?.completed
                      ? "recoverRewind"
                      : "confirmRewindAction",
              )}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
