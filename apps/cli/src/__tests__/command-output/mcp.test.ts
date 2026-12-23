import { describe, expect, it, vi } from "vitest";
import {
  collectLogPayloads,
  runCommand,
  setupCommandOutputTestEnvironment,
  stubServerApi,
} from "../helpers/command-output-harness.js";
import type { CommandRegistrar } from "../helpers/command-output-harness.js";
import { registerMcpCommands } from "../../commands/mcp.js";

const hosts = [
  {
    id: "host-primary",
    name: "workstation",
    type: "persistent" as const,
    status: "connected" as const,
    maxPermissionMode: "full" as const,
    lastSeenAt: 1,
    lastRejectedProtocolVersion: null,
    createdAt: 1,
    updatedAt: 1,
  },
];

describe("tdw mcp command output", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerMcpCommands(program, () => "http://server");

  it("lists through a machine name and preserves pagination in JSON mode", async () => {
    const list = vi.fn(async () => ({
      supported: true as const,
      servers: [],
      nextCursor: "next",
      operations: [],
    }));
    stubServerApi({
      "v1.hosts.$get": vi.fn(async () => hosts),
      "v1.system.mcp-servers.$get": list,
    });

    await runCommand(
      [
        "mcp",
        "list",
        "--machine",
        "workstation",
        "--provider",
        "codex",
        "--thread",
        "thread-1",
        "--cursor",
        "cursor-1",
        "--limit",
        "2",
        "--json",
      ],
      register,
    );

    expect(list).toHaveBeenCalledWith({
      query: {
        hostId: "host-primary",
        providerId: "codex",
        threadId: "thread-1",
        cursor: "cursor-1",
        limit: 2,
      },
    });
    expect(
      JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])),
    ).toEqual({
      supported: true,
      servers: [],
      nextCursor: "next",
      operations: [],
    });
  });

  it("prints only the authorization URL for a successful login", async () => {
    const login = vi.fn(async () => ({
      supported: true as const,
      authorizationUrl: "https://oauth.example.test/authorize",
      operation: {
        id: "op-login",
        serverName: "github",
        threadId: null,
        state: "pending" as const,
        error: null,
        startedAt: 1,
        completedAt: null,
      },
    }));
    stubServerApi({
      "v1.hosts.$get": vi.fn(async () => hosts),
      "v1.system.mcp-servers.oauth.$post": login,
    });

    await runCommand(
      [
        "mcp",
        "login",
        "--machine",
        "workstation",
        "--provider",
        "codex",
        "--name",
        "github",
      ],
      register,
    );

    expect(login).toHaveBeenCalledWith({
      json: { hostId: "host-primary", providerId: "codex", name: "github" },
    });
    expect(collectLogPayloads(vi.mocked(console.log))).toEqual([
      "https://oauth.example.test/authorize",
    ]);
  });

  it("sends an exact operation ID for cancellation and preserves reload status", async () => {
    const cancel = vi.fn(async () => ({
      supported: true as const,
      operation: {
        id: "op-exact",
        serverName: "github",
        threadId: null,
        state: "cancelled" as const,
        error: null,
        startedAt: 1,
        completedAt: 2,
      },
    }));
    const reload = vi.fn(async () => ({ supported: false as const }));
    stubServerApi({
      "v1.hosts.$get": vi.fn(async () => hosts),
      "v1.system.mcp-servers.oauth.cancel.$post": cancel,
      "v1.system.mcp-servers.reload.$post": reload,
    });

    await runCommand(
      [
        "mcp",
        "cancel",
        "--machine",
        "workstation",
        "--provider",
        "codex",
        "--operation-id",
        "op-exact",
        "--json",
      ],
      register,
    );
    expect(cancel).toHaveBeenCalledWith({
      json: {
        hostId: "host-primary",
        providerId: "codex",
        operationId: "op-exact",
      },
    });

    await runCommand(
      [
        "mcp",
        "reload",
        "--machine",
        "workstation",
        "--provider",
        "codex",
        "--json",
      ],
      register,
    );
    expect(reload).toHaveBeenCalledWith({
      json: { hostId: "host-primary", providerId: "codex" },
    });
    expect(
      JSON.parse(String(vi.mocked(console.log).mock.calls[1]?.[0])),
    ).toEqual({
      supported: false,
    });
  });
});
