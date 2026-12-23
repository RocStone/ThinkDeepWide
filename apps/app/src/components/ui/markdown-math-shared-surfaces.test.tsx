// @vitest-environment jsdom

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { FilePreview } from "@/components/secondary-panel/FilePreview";
import { ConversationMessageContent } from "@/components/thread/timeline/ConversationMessageContent";
import { RouteNavigationProvider } from "./app-route-anchor";

afterEach(cleanup);

describe("shared Markdown math surfaces", () => {
  it("renders accepted math in a formal assistant reply", async () => {
    const { container } = render(
      <MemoryRouter>
        <RouteNavigationProvider>
          <ConversationMessageContent
            role="assistant"
            attachments={null}
            id="msg_math"
            threadId="thr_math"
            turnId="turn_math"
            showActions={false}
            mobileActionDisplay="overflow"
            streaming={false}
            text={"Answer: \\(x^2\\).\n\n$$\nx^2 + y^2 = z^2\n$$"}
          />
        </RouteNavigationProvider>
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(container.querySelectorAll(".katex").length).toBe(2),
    );
    expect(container.querySelector(".katex-display")).not.toBeNull();
  });

  it("renders accepted math in the Markdown file preview", async () => {
    const { container } = render(
      <FilePreview
        path="README.md"
        state={{
          kind: "ready",
          file: {
            name: "README.md",
            contents: "Inline \\(x^2\\) and $$E = mc^2$$.",
          },
          lineRange: null,
          textPreviewKind: "markdown",
        }}
      />,
    );

    await waitFor(() =>
      expect(container.querySelectorAll(".katex").length).toBe(2),
    );
  });
});
