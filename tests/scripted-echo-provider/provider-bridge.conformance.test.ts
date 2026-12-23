import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  experimental_captureBridgeJsonRpcOutput as captureBridgeJsonRpcOutput,
  experimental_formatConformanceReport as formatConformanceReport,
  experimental_runBridgeConformance as runBridgeConformance,
} from "@get-bb/plugin-sdk/provider-bridge/testing";
import type { CapturedBridgeJsonRpcOutput } from "@get-bb/plugin-sdk/provider-bridge/testing";
import { handleLine } from "./src/provider-bridge.js";

let output: CapturedBridgeJsonRpcOutput;
let workspaceDir: string;

beforeEach(() => {
  workspaceDir = mkdtempSync(join(tmpdir(), "bb-scripted-echo-conformance-"));
  output = captureBridgeJsonRpcOutput();
});

afterEach(() => {
  output.restore();
  rmSync(workspaceDir, { recursive: true, force: true });
});

it("passes the canonical protocol suite", async () => {
  const report = await runBridgeConformance({
    transport: { send: handleLine, takeMessages: output.takeMessages },
    providerId: "scripted-echo",
    session: {
      cwd: workspaceDir,
      promptInput: [{ type: "text", text: "say hello", mentions: [] }],
      interruptiblePromptInput: [
        { type: "text", text: "hold_turn", mentions: [] },
      ],
    },
    timeoutMs: 5_000,
  });

  output.restore();
  console.info(
    `scripted echo bridge conformance:\n${formatConformanceReport(report)}`,
  );
  expect(report.results.filter((result) => result.status !== "pass")).toEqual(
    [],
  );
  expect(report.results.map((result) => result.id)).toEqual(
    expect.arrayContaining([
      "recovery/session-archived",
      "session/threads-independent",
      "stop/interrupt-settles-before-result",
    ]),
  );
  expect(report.passed).toBe(true);
}, 30_000);

it("opens a keyed turn before acknowledging its input", () => {
  const threadId = "scripted-echo-keyed-input-order";
  const options = {
    permissionMode: "full",
    permissionScope: "full",
    approvalReviewer: null,
    permissionEscalation: null,
  } as const;

  handleLine(
    JSON.stringify({
      jsonrpc: "2.0",
      id: "thread-start",
      method: "thread/start",
      params: {
        threadId,
        cwd: workspaceDir,
        options,
        instructionMode: "append",
      },
    }),
  );
  const startResponse = output.messages.find(
    (message) => message.id === "thread-start",
  );
  expect(startResponse).toMatchObject({
    id: "thread-start",
    result: { providerThreadId: expect.any(String) },
  });
  const providerThreadId = (
    startResponse?.result as { providerThreadId: string }
  ).providerThreadId;

  const beforeTurnMessageCount = output.messages.length;
  handleLine(
    JSON.stringify({
      jsonrpc: "2.0",
      id: "turn-start",
      method: "turn/start",
      params: {
        threadId,
        providerThreadId,
        input: [{ type: "text", text: "hold_turn", mentions: [] }],
        clientRequestId: "creq_23456789ab",
        options,
      },
    }),
  );

  const turnDeltaMessage = output.messages
    .slice(beforeTurnMessageCount)
    .find((message) => message.method === "thread/delta");
  expect(turnDeltaMessage?.params).toBeDefined();
  const deltas = (
    turnDeltaMessage?.params as {
      deltas: Array<{
        kind: string;
        clientRequestId?: string;
        providerTurnId?: string;
      }>;
    }
  ).deltas;
  const turnStartedIndex = deltas.findIndex(
    (delta) => delta.kind === "turn.open",
  );
  const inputAcceptedIndex = deltas.findIndex(
    (delta) => delta.kind === "input.accepted",
  );

  expect(turnStartedIndex).toBeGreaterThanOrEqual(0);
  expect(inputAcceptedIndex).toBeGreaterThanOrEqual(0);
  expect(turnStartedIndex).toBeLessThan(inputAcceptedIndex);
  expect(deltas[inputAcceptedIndex]).toMatchObject({
    clientRequestId: "creq_23456789ab",
    providerTurnId: deltas[turnStartedIndex]?.providerTurnId,
  });
});
