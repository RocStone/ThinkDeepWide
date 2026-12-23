import { describe, expect, it, vi } from "vitest";
import type { RuntimeThreadExecutionOptions } from "@bb/domain";
import { resolveCodexComputerUseHostPaths } from "../codex-computer-use.js";
import { withComputerUseObservation } from "./observation-options.js";

vi.mock("../codex-computer-use.js", () => ({
  resolveCodexComputerUseHostPaths: vi.fn(),
}));

const execution: RuntimeThreadExecutionOptions = {
  model: "gpt-5",
  serviceTier: "default",
  reasoningLevel: "medium",
  permissionMode: "full",
  permissionScope: "full",
  approvalReviewer: null,
  permissionEscalation: null,
  providerOptions: {
    memoryEnabled: true,
    computerUseObservation: {
      clientPath: "/untrusted",
      launcherPath: "/untrusted",
    },
  },
};
const tools = [{ name: "computer_use_scroll" }];

describe("Host-owned Computer Use observation", () => {
  it("strips caller paths without inspecting the host when disabled or non-Codex", async () => {
    vi.mocked(resolveCodexComputerUseHostPaths).mockClear();
    for (const [provider, dynamicTools] of [
      ["codex", []],
      ["grok", tools],
    ] as const) {
      await expect(
        withComputerUseObservation(execution, provider, dynamicTools, {}),
      ).resolves.toMatchObject({ providerOptions: { memoryEnabled: true } });
    }
    expect(resolveCodexComputerUseHostPaths).not.toHaveBeenCalled();
  });

  it("fails closed when the signed runtime is unavailable", async () => {
    vi.mocked(resolveCodexComputerUseHostPaths).mockResolvedValue(undefined);
    await expect(
      withComputerUseObservation(execution, "codex", tools, {}),
    ).resolves.toMatchObject({ providerOptions: { memoryEnabled: true } });
  });

  it("only forwards trusted observation executables", async () => {
    const paths = {
      clientPath: "/signed/client",
      launcherPath: "/signed/launcher",
      codexHome: "/home",
      nodeModulesPath: "/modules",
      nodePath: "/node",
      nodeReplPath: "/repl",
      servicePath: "/service",
    };
    await expect(
      withComputerUseObservation(execution, "codex", tools, {
        codexComputerUseHostPaths: paths,
      }),
    ).resolves.toMatchObject({
      providerOptions: {
        memoryEnabled: true,
        computerUseObservation: {
          clientPath: paths.clientPath,
          launcherPath: paths.launcherPath,
        },
      },
    });
    expect(execution.providerOptions.computerUseObservation).toEqual({
      clientPath: "/untrusted",
      launcherPath: "/untrusted",
    });
  });
});
