import { githubActionsMonitors } from "@bb/db";
import { threadPushResponseSchema } from "@bb/server-contract";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  reportQueuedCommandSuccess,
  waitForQueuedCommand,
} from "../helpers/commands.js";
import { readJson } from "../helpers/json.js";
import {
  seedEnvironment,
  seedHostSession,
  seedProjectWithSource,
  seedThread,
} from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

describe("public Thread push route", () => {
  it("uses the requested Thread's ready managed workspace and returns only canonical GitHub identity", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, {
        id: "host-thread-push",
      });
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const environment = seedEnvironment(harness.deps, {
        hostId: host.id,
        managed: true,
        path: "/tmp/thread-push-workspace",
        projectId: project.id,
        workspaceProvisionType: "managed-worktree",
      });
      const thread = seedThread(harness.deps, {
        environmentId: environment.id,
        projectId: project.id,
      });

      const responsePromise = harness.app.request(
        `/api/v1/threads/${thread.id}/push`,
        { method: "POST" },
      );
      const command = await waitForQueuedCommand(
        harness,
        ({ command: queuedCommand }) =>
          queuedCommand.type === "workspace.push" &&
          queuedCommand.environmentId === environment.id,
      );
      expect(command.command).toMatchObject({
        type: "workspace.push",
        environmentId: environment.id,
        workspaceContext: {
          workspacePath: "/tmp/thread-push-workspace",
          workspaceProvisionType: "managed-worktree",
        },
      });

      await reportQueuedCommandSuccess(harness, command, {
        repository: "acme/bb",
        branch: "feature/thread-push",
        commitSha: "c".repeat(40),
      });

      const response = await responsePromise;
      expect(response.status).toBe(200);
      expect(threadPushResponseSchema.parse(await readJson(response))).toEqual({
        repository: "acme/bb",
        branch: "feature/thread-push",
        commitSha: "c".repeat(40),
      });
      expect(
        harness.db
          .select({
            branch: githubActionsMonitors.branch,
            commitSha: githubActionsMonitors.commitSha,
            hostId: githubActionsMonitors.hostId,
            repository: githubActionsMonitors.repository,
            threadId: githubActionsMonitors.threadId,
          })
          .from(githubActionsMonitors)
          .where(
            and(
              eq(githubActionsMonitors.threadId, thread.id),
              eq(githubActionsMonitors.repository, "acme/bb"),
              eq(githubActionsMonitors.branch, "feature/thread-push"),
              eq(githubActionsMonitors.commitSha, "c".repeat(40)),
            ),
          )
          .get(),
      ).toEqual({
        branch: "feature/thread-push",
        commitSha: "c".repeat(40),
        hostId: host.id,
        repository: "acme/bb",
        threadId: thread.id,
      });
    });
  });

  it("keeps two Thread-initiated pushes in a shared Environment bound to their explicit requests", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, {
        id: "host-shared-thread-push",
      });
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const environment = seedEnvironment(harness.deps, {
        hostId: host.id,
        managed: true,
        path: "/tmp/shared-thread-push-workspace",
        projectId: project.id,
        workspaceProvisionType: "managed-worktree",
      });
      const firstThread = seedThread(harness.deps, {
        environmentId: environment.id,
        projectId: project.id,
      });
      const secondThread = seedThread(harness.deps, {
        environmentId: environment.id,
        projectId: project.id,
      });

      const firstResponsePromise = harness.app.request(
        `/api/v1/threads/${firstThread.id}/push`,
        { method: "POST" },
      );
      const firstCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "workspace.push" &&
          command.environmentId === environment.id,
      );
      await reportQueuedCommandSuccess(harness, firstCommand, {
        repository: "acme/bb",
        branch: "feature/shared",
        commitSha: "d".repeat(40),
      });
      expect((await firstResponsePromise).status).toBe(200);

      const secondResponsePromise = harness.app.request(
        `/api/v1/threads/${secondThread.id}/push`,
        { method: "POST" },
      );
      const secondCommand = await waitForQueuedCommand(
        harness,
        ({ command }) =>
          command.type === "workspace.push" &&
          command.environmentId === environment.id,
      );
      await reportQueuedCommandSuccess(harness, secondCommand, {
        repository: "acme/bb",
        branch: "feature/shared",
        commitSha: "e".repeat(40),
      });
      expect((await secondResponsePromise).status).toBe(200);
    });
  });
});
