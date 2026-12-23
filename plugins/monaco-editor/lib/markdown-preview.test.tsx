// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownPreviewPane } from "./markdown-preview.js";

afterEach(() => {
  cleanup();
});

describe("MarkdownPreviewPane", () => {
  it("renders markdown and KaTeX math", async () => {
    render(
      <MarkdownPreviewPane content={"# Title\n\nThe energy is $$E = mc^2$$."} />,
    );

    expect(screen.getByRole("heading", { name: "Title" })).toBeTruthy();
    await waitFor(() => {
      expect(document.querySelector(".katex")).not.toBeNull();
    });
  });
});
