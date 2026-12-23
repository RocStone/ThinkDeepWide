import { describe, expect, it } from "vitest";
import {
  formatMarkdownCodeLanguageLabel,
  getMarkdownCodeLanguage,
  isMarkdownCodeBlock,
  isMarkdownPlainFenceLanguage,
} from "./markdown-code-block";

describe("getMarkdownCodeLanguage", () => {
  it("reads the language class from a react-markdown code fence", () => {
    expect(getMarkdownCodeLanguage({ className: "language-mermaid" })).toBe(
      "mermaid",
    );
    expect(
      getMarkdownCodeLanguage({
        className: "hljs language-TypeScript extra-class",
      }),
    ).toBe("typescript");
  });

  it("returns null when there is no language class", () => {
    expect(getMarkdownCodeLanguage({ className: undefined })).toBeNull();
    expect(getMarkdownCodeLanguage({ className: "font-mono" })).toBeNull();
    expect(getMarkdownCodeLanguage({ className: "language-" })).toBeNull();
  });
});

describe("isMarkdownCodeBlock", () => {
  it("treats language-tagged code as a block", () => {
    expect(
      isMarkdownCodeBlock({ codeText: "graph TD; A-->B", language: "mermaid" }),
    ).toBe(true);
  });

  it("treats multiline untagged code as a block", () => {
    expect(isMarkdownCodeBlock({ codeText: "one\ntwo", language: null })).toBe(
      true,
    );
  });

  it("keeps inline code containing mermaid as inline code", () => {
    expect(isMarkdownCodeBlock({ codeText: "mermaid", language: null })).toBe(
      false,
    );
  });
});

describe("isMarkdownPlainFenceLanguage", () => {
  it("treats untagged and plaintext fences as plain cards", () => {
    expect(isMarkdownPlainFenceLanguage(null)).toBe(true);
    expect(isMarkdownPlainFenceLanguage("text")).toBe(true);
    expect(isMarkdownPlainFenceLanguage("plaintext")).toBe(true);
    expect(isMarkdownPlainFenceLanguage("txt")).toBe(true);
    expect(isMarkdownPlainFenceLanguage("plain")).toBe(true);
  });

  it("keeps programming languages on the highlighted code card", () => {
    expect(isMarkdownPlainFenceLanguage("python")).toBe(false);
    expect(isMarkdownPlainFenceLanguage("ts")).toBe(false);
  });
});

describe("formatMarkdownCodeLanguageLabel", () => {
  it("shows Codex-style title-case labels instead of uppercase fence tags", () => {
    expect(formatMarkdownCodeLanguageLabel("python")).toBe("Python");
    expect(formatMarkdownCodeLanguageLabel("ts")).toBe("TypeScript");
    expect(formatMarkdownCodeLanguageLabel("js")).toBe("JavaScript");
    expect(formatMarkdownCodeLanguageLabel("cpp")).toBe("C++");
  });

  it("capitalizes unknown language tags without uppercasing the rest", () => {
    expect(formatMarkdownCodeLanguageLabel("graphql")).toBe("Graphql");
  });
});
