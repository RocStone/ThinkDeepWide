import { describe, expect, it } from "vitest";
import {
  normalizeMarkdownMathDelimiters,
  unescapeMarkdownEscapesInTex,
} from "./markdown-math-delimiters.js";

describe("normalizeMarkdownMathDelimiters", () => {
  it("turns paired display TeX brackets into remark-math dollars", () => {
    const input = [
      "把循环模型写成：",
      "",
      "\\[",
      "h_{t+1}=F_\\theta(h_t,z)",
      "\\]",
      "",
      "其中 \\(z\\) 是输入。",
    ].join("\n");
    const normalized = normalizeMarkdownMathDelimiters(input);
    expect(normalized).toContain("$$\n\nh_{t+1}=F_\\theta(h_t,z)\n\n$$");
    expect(normalized).toContain("\\(z\\)");
    expect(normalized).not.toMatch(/(^|[^\\])\\\[/u);
    expect(
      normalizeMarkdownMathDelimiters("状态 \\(h^\\*\\) 满足收缩。"),
    ).toContain("\\(h^*\\)");
  });

  it("leaves code fences, unmatched brackets, and single-dollar prose alone", () => {
    const fenced = ["```tex", "\\[", "x = y", "\\]", "```"].join("\n");
    expect(normalizeMarkdownMathDelimiters(fenced)).toBe(fenced);
    expect(normalizeMarkdownMathDelimiters("cost is \\[ unfinished")).toBe(
      "cost is \\[ unfinished",
    );
    expect(normalizeMarkdownMathDelimiters("Plain $x$ and $5.")).toBe(
      "Plain $x$ and $5.",
    );
  });
});

describe("unescapeMarkdownEscapesInTex", () => {
  it("turns a markdown-escaped asterisk into a TeX superscript star", () => {
    expect(unescapeMarkdownEscapesInTex("F_\\theta(h^\\*,z)=h^\\*")).toBe(
      "F_\\theta(h^*,z)=h^*",
    );
  });

  it("leaves real TeX commands including norms alone", () => {
    expect(
      unescapeMarkdownEscapesInTex("\\|h-h^\\*\\|\\leq\\rho\\|h-h^\\*\\|"),
    ).toBe("\\|h-h^*\\|\\leq\\rho\\|h-h^*\\|");
  });
});
