import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBbeGrokStoragePaths } from "./grok-storage-paths.js";

describe("resolveBbeGrokStoragePaths", () => {
  it("keeps default BBE Grok sessions inside the BBE data directory", () => {
    expect(resolveBbeGrokStoragePaths({ dataDir: "/tmp/bbe-data" })).toEqual({
      sessionStateHome: path.resolve(
        "/tmp/bbe-data/runtime/grok/session-state",
      ),
    });
  });

  it("preserves an explicit host-local override", () => {
    expect(
      resolveBbeGrokStoragePaths({
        dataDir: "/tmp/bbe-data",
        grokSessionStateHome: "/scratch/bbe/grok-session-state",
      }),
    ).toEqual({
      sessionStateHome: path.resolve("/scratch/bbe/grok-session-state"),
    });
  });
});
