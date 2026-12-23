import { test } from "node:test";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import {
  isPortClosed,
  inspectDesktopProcesses,
  assertPassedVerification,
  areDiagnosticsHidden,
} from "./desktop-handoff.mjs";
test("accepts absent release diagnostics and still requires Dev diagnostics to be hidden", () => {
  assert.equal(areDiagnosticsHidden({ schema: {}, values: {} }), true);
  const schema = { hideDiagnostics: { type: "boolean" } };
  assert.equal(
    areDiagnosticsHidden({ schema, values: { hideDiagnostics: true } }),
    true,
  );
  assert.equal(
    areDiagnosticsHidden({ schema, values: { hideDiagnostics: false } }),
    false,
  );
  assert.equal(areDiagnosticsHidden({ schema, values: {} }), false);
  assert.equal(areDiagnosticsHidden({}), false);
});
test("rejects a latest failure even when an earlier run passed", () => {
  assert.throws(() =>
    assertPassedVerification(
      { runs: [{ status: "passed" }, { status: "failed" }] },
      "fixture",
    ),
  );
  assert.throws(() => assertPassedVerification({ runs: [] }, "fixture"));
  assert.doesNotThrow(() =>
    assertPassedVerification(
      { runs: [{ status: "failed" }, { status: "passed" }] },
      "fixture",
    ),
  );
});
test("distinguishes the normal app from debugging clients and unrelated tooling", () => {
  const binary = "/Applications/ThinkDeepWide.app/Contents/MacOS/ThinkDeepWide";
  const result = inspectDesktopProcesses(
    [
      `1 ${binary}`,
      `2 ${binary} --remote-debugging-port=9222`,
      `3 ${binary} --use-mock-keychain`,
      `4 /other/app --inspect=9229`,
      `5 /qa/run/app --inspect=9228`,
      `6 node desktop-handoff.mjs --qa-workspace /qa/run`,
    ],
    "/Applications/ThinkDeepWide.app",
    ["/qa/run"],
  );
  assert.deepEqual(result, {
    normalMainCount: 1,
    testProcessIds: [2, 3],
    qaProcessIds: [5],
  });
});

test("detects a leftover listener instead of treating a live test port as clean", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    assert.equal(await isPortClosed(port), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await isPortClosed(port), true);
});
