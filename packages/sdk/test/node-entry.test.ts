import { afterEach, describe, expect, it, vi } from "vitest";

// The dynamic import makes Vitest transform the complete Node entry graph inside
// the test. On the packages CI shard that work competes with every other package
// test, so allow scheduler contention without weakening the import assertion.
const NODE_ENTRY_IMPORT_TEST_TIMEOUT_MS = 60_000;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("@bb/sdk/node entry", () => {
  it(
    "imports and builds explicit SDKs without BB server configuration",
    async () => {
      vi.stubEnv("BB_SERVER_URL", undefined);
      vi.stubEnv("BB_HOST_DAEMON_PORT", undefined);

      const nodeEntry = await import("../src/node.js");
      const sdk = nodeEntry.createNodeBbSdk({ baseUrl: "http://server" });

      expect(typeof sdk.computerUse.getStatus).toBe("function");
      expect(typeof sdk.threads.list).toBe("function");
    },
    NODE_ENTRY_IMPORT_TEST_TIMEOUT_MS,
  );
});
