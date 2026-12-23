import { describe, expect, it, vi } from "vitest";

const listGitHubActionsRunsMock = vi.hoisted(() => vi.fn());
const readGitHubActionsRunDetailsMock = vi.hoisted(() => vi.fn());

vi.mock("@bb/host-workspace", async () => {
  const actual =
    await vi.importActual<typeof import("@bb/host-workspace")>(
      "@bb/host-workspace",
    );
  return {
    ...actual,
    listGitHubActionsRuns: listGitHubActionsRunsMock,
    readGitHubActionsRunDetails: readGitHubActionsRunDetailsMock,
  };
});

describe("GitHub Actions run details command dispatch", () => {
  it("returns bounded untrusted details only for an explicit read", async () => {
    readGitHubActionsRunDetailsMock.mockResolvedValueOnce(
      '{"jobs":[{"name":"repository-controlled"}]}',
    );
    const harness = createHarness();

    await expect(
      dispatchOnlineRpcCommand(
        {
          type: "github.actions_run_details",
          repository: "acme/bb",
          runId: "123456789",
        },
        harness.dispatchOptions(),
      ),
    ).resolves.toEqual({
      source: "github-actions",
      trust: "untrusted",
      content: '{"jobs":[{"name":"repository-controlled"}]}',
    });
    expect(readGitHubActionsRunDetailsMock).toHaveBeenCalledWith({
      repository: "acme/bb",
      runId: "123456789",
    });
  });
});

import { dispatchOnlineRpcCommand } from "../../src/command-dispatch.js";
import { createHarness } from "./dispatch-helpers.js";

describe("GitHub Actions run command dispatch", () => {
  it("uses only the exact immutable identity and returns the safe run subset", async () => {
    listGitHubActionsRunsMock.mockResolvedValueOnce([
      {
        runId: "123456789",
        attempt: 2,
        status: "completed",
        conclusion: "failure",
        runUrl: "https://github.com/acme/bb/actions/runs/123456789",
      },
    ]);
    const harness = createHarness();

    await expect(
      dispatchOnlineRpcCommand(
        {
          type: "github.actions_runs",
          repository: "acme/bb",
          branch: "bb/ci-monitor",
          commitSha: "abcdefabcdefabcdefabcdefabcdefabcdefabcd",
        },
        harness.dispatchOptions(),
      ),
    ).resolves.toEqual({
      runs: [
        {
          runId: "123456789",
          attempt: 2,
          status: "completed",
          conclusion: "failure",
          runUrl: "https://github.com/acme/bb/actions/runs/123456789",
        },
      ],
    });
    expect(listGitHubActionsRunsMock).toHaveBeenCalledWith({
      repository: "acme/bb",
      branch: "bb/ci-monitor",
      commitSha: "abcdefabcdefabcdefabcdefabcdefabcdefabcd",
    });
  });
});
