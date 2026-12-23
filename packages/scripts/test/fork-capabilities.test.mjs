import { describe, it, expect } from "vitest";
import {
  loadCapabilities,
  parseCapabilities,
  pendingCapabilities,
  resolveRegression,
} from "../../../scripts/fork-capabilities.mjs";
import { fileURLToPath } from "node:url";

const entry = `## Repair\n- **Capability ID:** \`repair-one\`\n- **Behavior:** correct result\n- **Regression:** trigger / wrong / correct\n- **Automated checks:** gap: manual inspection\n- **Dependencies:** owner\n- **Upstream disposition:** verify trigger\n- **Owning files:** \`src/fix.ts\`\n`;
describe("capability inventory and behavior migration", () => {
  it("reads real Markdown fields and rejects missing behavior", () => {
    expect(parseCapabilities(entry, "doc.md")[0]).toMatchObject({
      id: "repair-one",
      behavior: "correct result",
    });
    expect(() =>
      parseCapabilities(
        entry.replace("- **Behavior:** correct result\n", ""),
        "doc.md",
      ),
    ).toThrow("Missing Behavior");
  });
  it("validates the actual capability inventory without treating watchpoints as features", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const entries = loadCapabilities(root);
    expect(entries.length).toBeGreaterThan(50);
    expect(
      entries.some(
        (entry) => entry.id === "node-memory-directory-bounded-tools",
      ),
    ).toBe(true);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
  });
  it("requires an explicit decision even when implementation files did not change", () => {
    const state = {
      capabilities: [{ id: "repair-one" }],
      capabilityReviews: [],
    };
    expect(pendingCapabilities(state, "tree")).toHaveLength(1);
    state.capabilityReviews.push({
      id: "repair-one",
      decision: "unresolved",
      tree: "tree",
    });
    expect(pendingCapabilities(state, "tree")).toHaveLength(1);
    state.capabilityReviews[0].decision = "upstream";
    expect(pendingCapabilities(state, "tree")).toHaveLength(0);
    expect(pendingCapabilities(state, "new-tree")).toHaveLength(1);
  });
  function baseline(decision = "reimplemented") {
    return {
      regression: {
        suites: [
          {
            packageName: "pkg",
            packagePath: "packages/pkg",
            testFiles: ["packages/pkg/old.test.ts"],
          },
        ],
        assertions: [
          "packages/pkg/old.test.ts\0old",
          "packages/pkg/old.test.ts\0keep",
        ],
      },
      capabilityReviews: [{ id: "repair-one", decision, tree: "tree" }],
      testReplacements: {
        tree: "tree",
        items: [
          {
            capabilityId: "repair-one",
            from: "packages/pkg/old.test.ts\0old",
            to: "packages/pkg/new.test.ts\0new",
            reason: "same behavior after upstream restructure",
            evidence: "new caller tested",
          },
        ],
      },
    };
  }
  it("requires replacement tests but preserves every unmapped original case", () => {
    const result = resolveRegression(baseline(), "tree");
    expect(result.assertions).toEqual([
      "packages/pkg/new.test.ts\0new",
      "packages/pkg/old.test.ts\0keep",
    ]);
    expect(result.suites[0].testFiles).toEqual([
      "packages/pkg/old.test.ts",
      "packages/pkg/new.test.ts",
    ]);
    expect(resolveRegression(baseline(), "changed").assertions).toContain(
      "packages/pkg/old.test.ts\0old",
    );
  });
  it("rejects unknown mappings and retirement of still-applicable bugs", () => {
    const state = baseline();
    state.testReplacements.items[0].to = null;
    expect(() => resolveRegression(state, "tree")).toThrow("obsolete");
    state.capabilityReviews[0].decision = "obsolete";
    expect(resolveRegression(state, "tree").assertions).toEqual([
      "packages/pkg/old.test.ts\0keep",
    ]);
    state.testReplacements.items[0].from = "invented";
    expect(() => resolveRegression(state, "tree")).toThrow("Unknown");
  });
  it("can move the regression into a newly owning package", () => {
    const state = baseline("upstream");
    state.testReplacements.items[0].to = "packages/new/new.test.ts\0new";
    state.testReplacements.items[0].suite = {
      packageName: "new",
      packagePath: "packages/new",
    };
    expect(resolveRegression(state, "tree").suites[1].testFiles).toEqual([
      "packages/new/new.test.ts",
    ]);
  });
});
