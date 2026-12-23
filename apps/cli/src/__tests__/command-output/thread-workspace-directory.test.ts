import { describe, expect, it, vi } from "vitest";
import {
  collectLogPayloads,
  runCommand,
  setupCommandOutputTestEnvironment,
  stubServerApi,
} from "../helpers/command-output-harness.js";
import type { CommandRegistrar } from "../helpers/command-output-harness.js";
import { registerThreadCommands } from "../../commands/thread/index.js";

describe("tdw thread workspace-directory command output", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerThreadCommands(program, () => "http://server");

  it("lists one workspace directory level with a workspace-relative path", async () => {
    const directory = vi.fn(async () => ({
      directory: "docs",
      parent: "",
      entries: [
        { kind: "file" as const, name: "guide.md", path: "docs/guide.md" },
      ],
    }));
    stubServerApi({
      "v1.threads.:id.workspace.directory.$get": directory,
    });

    await runCommand(
      ["thread", "workspace-directory", "thread-1", "--path", "docs"],
      register,
    );

    expect(directory).toHaveBeenCalledWith({
      param: { id: "thread-1" },
      query: { path: "docs" },
    });
    expect(collectLogPayloads(vi.mocked(console.log))).toEqual([
      "Directory: docs",
      "Parent: ",
      "file\tdocs/guide.md",
    ]);
  });

  it("uses --path without consuming it as the Thread ID in --self mode", async () => {
    vi.stubEnv("BB_THREAD_ID", "thread-self");
    const directory = vi.fn(async () => ({
      directory: "notes",
      parent: "",
      entries: [],
    }));
    stubServerApi({
      "v1.threads.:id.workspace.directory.$get": directory,
    });

    await runCommand(
      ["thread", "workspace-directory", "--self", "--path", "notes"],
      register,
    );

    expect(directory).toHaveBeenCalledWith({
      param: { id: "thread-self" },
      query: { path: "notes" },
    });
  });
});
