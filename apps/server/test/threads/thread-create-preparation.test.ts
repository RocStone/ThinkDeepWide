import { getEnvironment, listEnvironments, threads } from "@bb/db";
import { describe, expect, it } from "vitest";
import { prepareThreadCreateRequest } from "../../src/services/threads/thread-create.js";
import {
  seedEnvironment,
  seedHostSession,
  seedProjectWithSource,
} from "../helpers/seed.js";
import { textInput } from "../helpers/prompt-input.js";
import { withTestHarness } from "../helpers/test-app.js";

describe("thread creation preparation", () => {
  it("resolves the actual target and execution without creating a thread or workspace", async () => {
    await withTestHarness(async ({ deps }) => {
      const { host } = seedHostSession(deps);
      const { project } = seedProjectWithSource(deps, { hostId: host.id });
      const before = deps.db.select().from(threads).all();
      const plan = await prepareThreadCreateRequest(deps, {
        projectId: project.id,
        providerId: "codex",
        origin: "app",
        environment: {
          type: "host",
          hostId: host.id,
          workspace: { type: "unmanaged", path: "/tmp/prepared-create" },
        },
        input: textInput("Only prepare this request"),
        startedOnBehalfOf: null,
      });
      expect(plan.environmentIntent).toEqual({
        type: "direct-unmanaged",
        hostId: host.id,
        path: "/tmp/prepared-create",
      });
      expect(plan.execution.model).toBeTruthy();
      expect(deps.db.select().from(threads).all()).toEqual(before);
      expect(listEnvironments(deps.db, project.id)).toEqual([]);
    });
  });

  it("does not cancel retirement until actual creation", async () => {
    await withTestHarness(async ({ deps }) => {
      const { host } = seedHostSession(deps);
      const { project } = seedProjectWithSource(deps, { hostId: host.id });
      const environment = seedEnvironment(deps, {
        hostId: host.id,
        projectId: project.id,
        status: "retiring",
      });
      const before = deps.db.select().from(threads).all();
      const plan = await prepareThreadCreateRequest(deps, {
        projectId: project.id,
        providerId: "codex",
        origin: "app",
        environment: { type: "reuse", environmentId: environment.id },
        input: textInput("Prepare while retiring"),
        startedOnBehalfOf: null,
      });
      expect(plan.environmentId).toBe(environment.id);
      expect(getEnvironment(deps.db, environment.id)).toEqual(environment);
      expect(deps.db.select().from(threads).all()).toEqual(before);
    });
  });

  it("rejects a missing section before accepting a preparation", async () => {
    await withTestHarness(async ({ deps }) => {
      const { host } = seedHostSession(deps);
      const { project } = seedProjectWithSource(deps, { hostId: host.id });
      await expect(
        prepareThreadCreateRequest(deps, {
          projectId: project.id,
          providerId: "codex",
          origin: "app",
          sectionId: "missing-section",
          environment: {
            type: "host",
            hostId: host.id,
            workspace: { type: "unmanaged", path: "/tmp/prepared-create" },
          },
          input: textInput("Invalid section"),
          startedOnBehalfOf: null,
        }),
      ).rejects.toThrow("Section not found");
      expect(listEnvironments(deps.db, project.id)).toEqual([]);
    });
  });
});
