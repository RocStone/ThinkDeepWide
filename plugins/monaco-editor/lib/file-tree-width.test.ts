import { describe, expect, it } from "vitest";
import { clampTreeWidth, MIN_TREE_WIDTH } from "./file-tree-width.js";

describe("clampTreeWidth", () => {
  it("keeps enough room for the editor", () => {
    expect(clampTreeWidth(900, 500)).toBe(280);
    expect(clampTreeWidth(80, 800)).toBe(MIN_TREE_WIDTH);
    expect(clampTreeWidth(220, 800)).toBe(220);
  });
});
