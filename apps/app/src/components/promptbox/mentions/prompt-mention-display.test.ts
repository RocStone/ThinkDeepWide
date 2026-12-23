import { describe, expect, it } from "vitest";
import type { PromptMentionResource } from "@bb/domain";
import {
  isTreeNodePromptMention,
  promptMentionIconLabel,
  promptMentionIconName,
  promptMentionTooltipLabel,
} from "./prompt-mention-display.js";

describe("promptMentionIconName", () => {
  it("uses distinct icons for threads, projects, and sections", () => {
    expect(
      promptMentionIconName({
        kind: "thread",
        threadId: "thr_test",
        label: "Test thread",
      }),
    ).toBe("UserRound");
    expect(
      promptMentionIconName({
        kind: "project",
        projectId: "proj_test",
        label: "Test project",
      }),
    ).toBe("Folder");
    expect(
      promptMentionIconName({
        kind: "section",
        sectionId: "sec_test",
        label: "Test section",
      }),
    ).toBe("SectionAdd");
  });
});

function treeNodeResource(): Extract<
  PromptMentionResource,
  { kind: "plugin" }
> {
  return {
    kind: "plugin",
    pluginId: "chat-tree",
    itemId: "tree-nodes:node_sibling",
    label: "Keep shared provider sessions",
    icon: null,
  };
}

describe("Conversation Tree Node prompt mentions", () => {
  it("gives the opaque plugin mention a stable node presentation identity", () => {
    const resource = treeNodeResource();

    expect(isTreeNodePromptMention(resource)).toBe(true);
    expect(promptMentionIconName(resource)).toBe("GitBranch");
    expect(promptMentionIconLabel(resource)).toBe("Conversation Tree Node");
    expect(promptMentionTooltipLabel(resource)).toBe(
      "Conversation Tree Node: Keep shared provider sessions",
    );
  });

  it("does not treat another chat-tree provider as a Tree Node", () => {
    expect(
      isTreeNodePromptMention({
        ...treeNodeResource(),
        itemId: "other-provider:node_sibling",
      }),
    ).toBe(false);
  });
});
