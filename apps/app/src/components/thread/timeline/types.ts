import type { ThreadChatMessageReference } from "@get-bb/plugin-sdk";
import type { PromptInput } from "@bb/domain";
import type {
  MarkdownPreviewLocalFileLink,
  MarkdownPreviewLocalFileLinkHandler,
} from "../../ui/markdown-local-file-link.js";
import type { MarkdownPreviewLinkHandler } from "../../ui/markdown-link.js";
import type { PromptDraftAttachment } from "@bb/client-core";
import type { MarkdownMessageDirectiveOpenThreadPanel } from "@/components/ui/markdown-message-directives";

export type ThreadTimelineLocalFileLink = MarkdownPreviewLocalFileLink;

export type ThreadTimelineLocalFileLinkHandler =
  MarkdownPreviewLocalFileLinkHandler;

export type ThreadTimelineLinkHandler = MarkdownPreviewLinkHandler;

export type ThreadTimelineOpenPluginPanelHandler =
  MarkdownMessageDirectiveOpenThreadPanel;

interface ThreadTimelineForkMessageTarget {
  sourceSeqEnd: number;
}

export type ThreadTimelineForkMessageHandler = (
  target: ThreadTimelineForkMessageTarget,
) => void;

export interface ThreadTimelineEditMessageTarget {
  messageId: string;
  expectedRequestSequence: number;
  input: PromptInput[];
}

export type ThreadTimelineEditMessageHandler = (
  target: ThreadTimelineEditMessageTarget,
) => void;

export interface ThreadTimelineInlineMessageEditor {
  messageId: string;
  onHostElementChange: (element: HTMLDivElement | null) => void;
}

export interface ThreadTimelineSendToMainMessageTarget {
  messageText: string;
}

export type ThreadTimelineSendToMainMessageHandler = (
  target: ThreadTimelineSendToMainMessageTarget,
) => void;

export type ThreadTimelineAddToChatHandler = (
  text: string,
  attachments?: readonly PromptDraftAttachment[],
) => void;

export interface ThreadTimelinePluginMessageAction {
  key: string;
  pluginId: string | null;
  icon: string | null;
  label: string;
  onSelect: () => void;
}

export interface ThreadTimelineConsumerMessageAction {
  id: string;
  pluginId: string | null;
  icon: string | null;
  label: string;
  roles?: readonly ("user" | "assistant")[];
  run(message: ThreadChatMessageReference): void | Promise<void>;
}

export type ThreadTimelineUnreadDividerPlacement =
  | {
      kind: "after-cutoff";
      cutoffAt: number;
    }
  | {
      kind: "before-first";
    };

export type UserAttachmentImageSrcResolver = (
  pathOrUrl: string,
  projectId?: string,
) => string;

export interface ThreadTimelineImageViewSrcTarget {
  path: string;
  threadId: string;
}

export type ThreadTimelineImageViewSrcResolver = (
  target: ThreadTimelineImageViewSrcTarget,
) => string;

export interface TimelineNodeContextLabels {
  automatic: string;
  context: string;
  detail: string;
  explicit: string;
  failed: string;
  metadata: string;
  readingDetail: string;
  readingResponse: string;
  response: string;
  retry: string;
  requested: string;
  searching: string;
  supplied: string;
}

export type TimelineNodeContextDisclosureLevel =
  | "metadata"
  | "detail"
  | "response";

export interface TimelineNodeContextReference {
  consumingTurnId: string;
  disclosureLevel: TimelineNodeContextDisclosureLevel;
  origin: "automatic" | "explicit";
  referenceId: string;
  sourceNodeId: string;
  sourceNodeLabel: string;
  state: "supplied" | "requested";
}

export interface TimelineNodeMemoryActivity {
  disclosureLevel: TimelineNodeContextDisclosureLevel | null;
  errorMessage: string | null;
  operation: "read" | "search";
  operationId: string;
  sourceNodeId: string | null;
  sourceNodeLabel: string | null;
  state: "in-progress" | "error";
}
