import { listThreadEventRows } from "../../src/services/threads/thread-data.js";
import {
  registerGitHubActionsMonitorInTransaction,
  runGitHubActionsMonitorSweep,
} from "../../src/services/github-actions/monitor.js";
import { threadGitHubActionsAttentionDetailsResponseSchema } from "@bb/server-contract";
import { describe, expect, it } from "vitest";
import {
  reportQueuedCommandSuccess,
  waitForQueuedCommand,
} from "../helpers/commands.js";
import {
  seedHostSession,
  seedProjectWithSource,
  seedThread,
} from "../helpers/seed.js";
import { readJson } from "../helpers/json.js";
import { withTestHarness } from "../helpers/test-app.js";

const COMMIT_SHA = "a".repeat(40);
const RUN_ID = "123456789";
const RUN_URL = `https://github.com/acme/bb/actions/runs/${RUN_ID}`;

describe("public Thread GitHub Actions attention details route", () => {
  it("reads only the exact durable failure event and returns untrusted details without recording them", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, {
        id: "github-actions-details-host",
      });
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const thread = seedThread(harness.deps, { projectId: project.id });
      const identity = {
        branch: "bb/ci-attention",
        commitSha: COMMIT_SHA,
        repository: "acme/bb",
        threadId: thread.id,
      };
      harness.db.transaction((tx) => {
        registerGitHubActionsMonitorInTransaction(tx, {
          ...identity,
          hostId: host.id,
        });
      });

      const sweep = runGitHubActionsMonitorSweep(harness.deps, {
        threadId: thread.id,
      });
      const monitorCommand = await waitForQueuedCommand(
        harness,
        ({ command }) => command.type === "github.actions_runs",
      );
      await reportQueuedCommandSuccess(harness, monitorCommand, {
        runs: [
          {
            runId: RUN_ID,
            attempt: 1,
            status: "completed",
            conclusion: "failure",
            runUrl: RUN_URL,
          },
        ],
      });
      await sweep;

      const attention = listThreadEventRows(harness.db, {
        threadId: thread.id,
      }).find((event) => event.type === "system/github-actions/attention");
      if (!attention) {
        throw new Error("Expected a GitHub Actions attention event");
      }

      const responsePromise = harness.app.request(
        `/api/v1/threads/${thread.id}/github-actions-attention/${attention.seq}/details`,
        { method: "POST" },
      );
      const detailsCommand = await waitForQueuedCommand(
        harness,
        ({ command }) => command.type === "github.actions_run_details",
      );
      expect(detailsCommand.command).toEqual({
        type: "github.actions_run_details",
        repository: "acme/bb",
        runId: RUN_ID,
      });
      await reportQueuedCommandSuccess(harness, detailsCommand, {
        source: "github-actions",
        trust: "untrusted",
        content: '{"jobs":[{"name":"repository-controlled"}]}',
      });

      const response = await responsePromise;
      expect(response.status).toBe(200);
      expect(
        threadGitHubActionsAttentionDetailsResponseSchema.parse(
          await readJson(response),
        ),
      ).toEqual({
        source: "github-actions",
        trust: "untrusted",
        content: '{"jobs":[{"name":"repository-controlled"}]}',
      });
      expect(
        listThreadEventRows(harness.db, { threadId: thread.id }),
      ).toHaveLength(1);

      const otherThread = seedThread(harness.deps, { projectId: project.id });
      const rejected = await harness.app.request(
        `/api/v1/threads/${otherThread.id}/github-actions-attention/${attention.seq}/details`,
        { method: "POST" },
      );
      expect(rejected.status).toBe(404);
    });
  });
});
