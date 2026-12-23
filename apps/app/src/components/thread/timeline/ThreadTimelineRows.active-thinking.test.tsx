// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import {
  conversationRow,
  toolRow,
  turnRow,
} from "@/test/fixtures/thread-timeline-rows";
import { ThreadProviderContext } from "../thread-provider-context";
import { ThreadTimelineRows } from "./ThreadTimelineRows.js";

afterEach(() => {
  cleanup();
});

describe("ThreadTimelineRows active thinking placement", () => {
  it("inserts Thinking after the current prompt and before current-turn activity", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ThreadProviderContext.Provider
            value={{ providerId: null, pluginId: null }}
          >
            <ThreadTimelineRows
              activeThinkingContent={
                <span data-testid="active-thinking">Thinking...</span>
              }
              activeThinkingTurnId="turn-running"
              threadId="thread-1"
              threadRuntimeDisplayStatus="active"
              timelineRows={[
                turnRow({
                  id: "turn-completed",
                  status: "completed",
                  turnId: "turn-completed",
                }),
                conversationRow({
                  id: "active-prompt",
                  role: "user",
                  text: "Inspect the current implementation",
                  turnId: "turn-running",
                  seq: 2,
                }),
                toolRow({
                  id: "active-tool",
                  status: "pending",
                  toolName: "Read",
                  turnId: "turn-running",
                  seq: 3,
                }),
              ]}
              workspaceRootPath={undefined}
            />
          </ThreadProviderContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const thinking = screen.getByTestId("active-thinking");
    const prompt = document.querySelector(
      '[data-timeline-row-id="active-prompt"]',
    );
    const tool = document.querySelector('[data-timeline-row-id="active-tool"]');
    const completedTurn = document.querySelector(
      '[data-timeline-row-id="turn-completed"]',
    );

    expect(prompt).not.toBeNull();
    expect(tool).not.toBeNull();
    expect(completedTurn).not.toBeNull();
    expect(
      completedTurn!.compareDocumentPosition(prompt!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      prompt!.compareDocumentPosition(thinking) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      thinking.compareDocumentPosition(tool!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps Thinking inside a current turn's lazily loaded detail rows", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <ThreadProviderContext.Provider
            value={{ providerId: null, pluginId: null }}
          >
            <ThreadTimelineRows
              activeThinkingContent={
                <span data-testid="active-thinking">Thinking...</span>
              }
              activeThinkingTurnId="turn-running"
              initialExpanded={new Set(["turn-running"])}
              threadId="thread-1"
              threadRuntimeDisplayStatus="active"
              timelineRows={[
                turnRow({
                  id: "turn-completed",
                  status: "completed",
                  turnId: "turn-completed",
                }),
                turnRow({
                  id: "turn-running",
                  status: "pending",
                  turnId: "turn-running",
                  children: [
                    conversationRow({
                      id: "active-prompt",
                      role: "user",
                      text: "Inspect the current implementation",
                      turnId: "turn-running",
                      seq: 2,
                    }),
                    toolRow({
                      id: "active-tool",
                      status: "pending",
                      toolName: "Read",
                      turnId: "turn-running",
                      seq: 3,
                    }),
                  ],
                }),
              ]}
              workspaceRootPath={undefined}
            />
          </ThreadProviderContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const thinking = screen.getByTestId("active-thinking");
    const prompt = document.querySelector(
      '[data-timeline-row-id="active-prompt"]',
    );
    const tool = document.querySelector('[data-timeline-row-id="active-tool"]');

    expect(prompt).not.toBeNull();
    expect(tool).not.toBeNull();
    expect(
      prompt!.compareDocumentPosition(thinking) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      thinking.compareDocumentPosition(tool!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
