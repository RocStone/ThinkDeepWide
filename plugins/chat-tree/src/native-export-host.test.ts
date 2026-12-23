import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  codex: vi.fn(async (_input: Record<string, unknown>) => ({
    sessionId: "c0d3c0d3-0000-4000-8000-000000000001",
  })),
  grok: vi.fn(async (_input: Record<string, unknown>) => ({
    sessionId: "6a0a6a0a-0000-4000-8000-000000000001",
  })),
}));

vi.mock("./native-codex-export.js", () => ({
  importCodexConversation: mocks.codex,
}));
vi.mock("./native-grok-export.js", () => ({
  importGrokConversation: mocks.grok,
}));

import hostEntry from "./native-export-host.js";

const workspaces: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  mocks.codex.mockClear();
  mocks.grok.mockClear();
  await Promise.all(
    workspaces
      .splice(0)
      .map((workspace) => rm(workspace, { force: true, recursive: true })),
  );
});

async function workspace(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "native-export-host-"));
  workspaces.push(path);
  return path;
}

const turns = [{ prompt: "Prompt", response: "Response" }];

describe("native export host", () => {
  it("passes the selected project directory to Codex and returns that directory", async () => {
    const project = await workspace();
    const canonicalProject = await realpath(project);
    const codexHome = join(project, "codex-home");
    vi.stubEnv("CODEX_HOME", codexHome);
    vi.stubEnv("BB_CODEX_APP_SERVER_PATH", "/trusted/codex-app-server");
    vi.stubEnv("CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID", "must-be-removed");

    const harness = experimental_createHostEntryHarness(hostEntry);
    await expect(
      harness.experimental_call("exportConversation", {
        providerId: "codex",
        directoryPath: project,
        title: "Imported conversation",
        turns,
      }),
    ).resolves.toEqual({
      directoryPath: canonicalProject,
      providerId: "codex",
      sessionId: "c0d3c0d3-0000-4000-8000-000000000001",
    });

    const input = mocks.codex.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      args: ["-c", `sqlite_home=${JSON.stringify(codexHome)}`],
      command: "/trusted/codex-app-server",
      cwd: canonicalProject,
      title: "Imported conversation",
      turns,
    });
    expect(input?.env).toMatchObject({
      CODEX_HOME: codexHome,
      CODEX_SESSION_STATE_HOME: codexHome,
      CODEX_SQLITE_HOME: codexHome,
    });
    expect(input?.env).not.toHaveProperty(
      "CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID",
    );
    expect(input).not.toHaveProperty("exportDirectory");
    await expect(readdir(project)).resolves.toEqual([]);
    await harness.experimental_dispose();
  });

  it("passes the selected project directory to Grok without creating a package", async () => {
    const project = await workspace();
    const canonicalProject = await realpath(project);
    const grokHome = join(project, "grok-home");
    vi.stubEnv("GROK_HOME", grokHome);
    vi.stubEnv("BB_GROK_CLI_PATH", "/trusted/grok");
    vi.stubEnv("GROK_CHAT_TREE_INHERIT_FORK_SESSION_ID", "must-be-removed");

    const harness = experimental_createHostEntryHarness(hostEntry);
    await expect(
      harness.experimental_call("exportConversation", {
        providerId: "grok",
        directoryPath: project,
        title: "Imported conversation",
        turns,
      }),
    ).resolves.toEqual({
      directoryPath: canonicalProject,
      providerId: "grok",
      sessionId: "6a0a6a0a-0000-4000-8000-000000000001",
    });

    const input = mocks.grok.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      command: "/trusted/grok",
      cwd: canonicalProject,
      title: "Imported conversation",
      turns,
    });
    expect(input?.env).toMatchObject({
      GROK_HOME: grokHome,
      GROK_SESSION_STATE_HOME: grokHome,
    });
    expect(input?.env).not.toHaveProperty(
      "GROK_CHAT_TREE_INHERIT_FORK_SESSION_ID",
    );
    expect(input).not.toHaveProperty("exportDirectory");
    await expect(readdir(project)).resolves.toEqual([]);
    await harness.experimental_dispose();
  });
});
