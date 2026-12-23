// @vitest-environment jsdom

import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMarkdownFileOutline,
  MarkdownFileOutline,
  useRenderedMarkdownHeadingIds,
} from "./MarkdownFileOutline";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";

function OutlineFixture({ source }: { source: string }) {
  const previewRef = createRef<HTMLDivElement>();
  const headings = buildMarkdownFileOutline(source);
  useRenderedMarkdownHeadingIds({ headings, previewRef });

  return (
    <>
      <MarkdownFileOutline headings={headings} previewRef={previewRef} />
      <div ref={previewRef}>
        {headings.map((heading) =>
          heading.level === 1 ? (
            <h1 key={heading.id}>{heading.text}</h1>
          ) : heading.level === 2 ? (
            <h2 key={heading.id}>{heading.text}</h2>
          ) : heading.level === 3 ? (
            <h3 key={heading.id}>{heading.text}</h3>
          ) : heading.level === 4 ? (
            <h4 key={heading.id}>{heading.text}</h4>
          ) : heading.level === 5 ? (
            <h5 key={heading.id}>{heading.text}</h5>
          ) : (
            <h6 key={heading.id}>{heading.text}</h6>
          ),
        )}
      </div>
    </>
  );
}

afterEach(() => cleanup());

describe("MarkdownFileOutline", () => {
  it("localizes the outline navigation without changing authored headings", () => {
    render(
      <AppLocaleOverrideProvider locale="zh-Hans">
        <OutlineFixture source="# User heading" />
      </AppLocaleOverrideProvider>,
    );

    expect(screen.getByRole("navigation", { name: "文档大纲" })).toBeTruthy();
    expect(screen.getByText("大纲")).toBeTruthy();
    expect(screen.getByRole("button", { name: "User heading" })).toBeTruthy();
  });

  it("keeps fenced examples out of the outline and gives duplicate headings stable IDs", () => {
    expect(
      buildMarkdownFileOutline(
        [
          "# Overview",
          "```md",
          "## Example only",
          "```",
          "## Details",
          "~~~markdown",
          "# Also only an example",
          "~~~",
          "## Details",
        ].join("\n"),
      ),
    ).toEqual([
      { id: "markdown-heading-overview", level: 1, text: "Overview" },
      { id: "markdown-heading-details", level: 2, text: "Details" },
      { id: "markdown-heading-details-2", level: 2, text: "Details" },
    ]);
  });

  it("uses rendered Markdown heading semantics for Setext, blockquotes, and inline content", () => {
    expect(
      buildMarkdownFileOutline(
        [
          "Primary *topic* and [guide](https://example.com)",
          "===============================================",
          "",
          "> ## Quoted `API` ~~removed~~",
          ">",
          "> ### Duplicate **heading**",
          "",
          "```md",
          "# Ignored fenced heading",
          "Also ignored",
          "------------",
          "```",
          "",
          "## Duplicate **heading**",
        ].join("\n"),
      ),
    ).toEqual([
      {
        id: "markdown-heading-primary-topic-and-guide",
        level: 1,
        text: "Primary topic and guide",
      },
      {
        id: "markdown-heading-quoted-api-removed",
        level: 2,
        text: "Quoted API removed",
      },
      {
        id: "markdown-heading-duplicate-heading",
        level: 3,
        text: "Duplicate heading",
      },
      {
        id: "markdown-heading-duplicate-heading-2",
        level: 2,
        text: "Duplicate heading",
      },
    ]);
  });

  it("scrolls and focuses the actual rendered heading from its keyboard-accessible control", () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    try {
      render(<OutlineFixture source={"# First\n## Second"} />);

      fireEvent.click(screen.getByRole("button", { name: "Second" }));

      const heading = screen.getByRole("heading", { name: "Second" });
      expect(heading.id).toBe("markdown-heading-second");
      expect(scrollIntoView).toHaveBeenCalledWith({
        behavior: "smooth",
        block: "start",
      });
      expect(document.activeElement).toBe(heading);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }
  });
});
