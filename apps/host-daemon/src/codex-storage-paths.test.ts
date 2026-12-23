import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBbeCodexStoragePaths } from "./codex-storage-paths.js";

describe("resolveBbeCodexStoragePaths", () => {
  it("keeps default BBE provider state inside the BBE data directory", () => {
    expect(resolveBbeCodexStoragePaths({ dataDir: "/tmp/bbe-data" })).toEqual({
      sessionStateHome: path.resolve(
        "/tmp/bbe-data/runtime/codex/session-state",
      ),
      sqliteHome: path.resolve("/tmp/bbe-data/runtime/codex/sqlite"),
    });
  });

  it("preserves explicit host-local overrides", () => {
    expect(
      resolveBbeCodexStoragePaths({
        dataDir: "/tmp/bbe-data",
        codexSessionStateHome: "/scratch/bbe/codex-session-state",
        codexSqliteHome: "/scratch/bbe/codex-sqlite",
      }),
    ).toEqual({
      sessionStateHome: path.resolve("/scratch/bbe/codex-session-state"),
      sqliteHome: path.resolve("/scratch/bbe/codex-sqlite"),
    });
  });
});
