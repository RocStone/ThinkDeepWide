import { describe, expect, it, vi } from "vitest";
import {
  collectLogPayloads,
  runCommand,
  setupCommandOutputTestEnvironment,
  stubServerApi,
} from "../helpers/command-output-harness.js";
import type { CommandRegistrar } from "../helpers/command-output-harness.js";
import { registerSshConnectionCommands } from "../../commands/ssh-connection.js";

describe("tdw ssh-connection command output", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerSshConnectionCommands(program, () => "http://server");

  it("tdw ssh-connection list renders aliases and unused hosts", async () => {
    stubServerApi({
      "v1.ssh-connections.$get": vi.fn(async () => ({
        connections: [
          {
            id: "sshconn_test",
            alias: "dev-box",
            hostId: "host_devbox",
            enabled: true,
            remoteTunnelPort: 28634,
            remoteStartCommand: null,
            status: "connected",
            statusDetail: null,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        availableAliases: ["laptop"],
      })),
    });

    await runCommand(["ssh-connection", "list"], register);

    const text = collectLogPayloads(vi.mocked(console.log)).join("\n");
    expect(text).toContain("dev-box");
    expect(text).toContain("Unused SSH hosts: laptop");
  });
});
