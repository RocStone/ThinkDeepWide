import { describe, expect, it } from "vitest";
import { isBundledEngineProvider } from "./bundled-engine-providers.js";

describe("bundled engine providers", () => {
  it("Grok test: Codex and Grok are bundled engines, other CLIs are optional", () => {
    expect(isBundledEngineProvider("codex")).toBe(true);
    expect(isBundledEngineProvider("grok")).toBe(true);
    expect(isBundledEngineProvider("claude-code")).toBe(false);
    expect(isBundledEngineProvider("acp-cursor")).toBe(false);
  });
});
