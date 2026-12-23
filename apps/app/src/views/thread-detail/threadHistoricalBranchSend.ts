import type { AppLocale, PromptInput } from "@bb/domain";
import type { PluginThreadConversationSelection } from "@get-bb/plugin-sdk";
import { appMessage } from "@/lib/app-i18n";

export interface HistoricalBranchRpcRequest {
  input: {
    activeThreadId: string;
    operationId: string;
    parentNodeId: string;
    prompt: string;
    mentions: Extract<PromptInput, { type: "text" }>["mentions"];
    sourceSeqEnd: number;
    sourceThreadId: string;
    title: null;
  };
  method: string;
  pluginId: string;
}

function branchTextInput(
  input: readonly PromptInput[],
  locale: AppLocale,
): Extract<PromptInput, { type: "text" }> {
  if (input.length !== 1 || input[0]?.type !== "text") {
    throw new Error(appMessage(locale, "historicalAttachmentsUnsupported"));
  }
  if (input[0].text.trim() === "") {
    throw new Error(appMessage(locale, "historicalEmptyPrompt"));
  }
  return input[0];
}

export function buildHistoricalBranchRpcRequest(args: {
  input: readonly PromptInput[];
  operationId: string;
  selection: PluginThreadConversationSelection;
  locale?: AppLocale;
}): HistoricalBranchRpcRequest {
  const intent = args.selection.experimental_branchOnSend;
  if (intent === undefined) {
    throw new Error(appMessage(args.locale ?? "en", "historicalCannotBranch"));
  }
  const textInput = branchTextInput(args.input, args.locale ?? "en");
  const sourceThreadId = args.selection.segments.at(-1)?.threadId;
  if (sourceThreadId === undefined) {
    throw new Error(appMessage(args.locale ?? "en", "historicalCannotBranch"));
  }
  return {
    pluginId: intent.pluginId,
    method: intent.method,
    input: {
      activeThreadId: args.selection.rootThreadId,
      operationId: args.operationId,
      parentNodeId: intent.parentNodeId,
      prompt: textInput.text,
      mentions: textInput.mentions,
      sourceSeqEnd: intent.sourceSeqEnd,
      sourceThreadId,
      title: null,
    },
  };
}

export function branchThreadIdFromRpcResult(
  value: unknown,
  locale: AppLocale = "en",
): string {
  if (typeof value !== "object" || value === null) {
    throw new Error(appMessage(locale, "historicalMissingThreadIdentity"));
  }
  const threadId = Reflect.get(value, "threadId");
  if (typeof threadId !== "string" || threadId.trim() === "") {
    throw new Error(appMessage(locale, "historicalInvalidThreadIdentity"));
  }
  return threadId;
}

export function selectionForHistoricalBranchThread(
  selection: PluginThreadConversationSelection,
  childThreadId: string,
  locale: AppLocale = "en",
): PluginThreadConversationSelection {
  if (childThreadId === selection.activeThreadId) {
    throw new Error(appMessage(locale, "historicalSourceThreadReturned"));
  }
  const { experimental_branchOnSend: _intent, ...base } = selection;
  return {
    ...base,
    activeThreadId: childThreadId,
    segments: [
      ...base.segments,
      { threadId: childThreadId, throughSequence: null },
    ],
  };
}
