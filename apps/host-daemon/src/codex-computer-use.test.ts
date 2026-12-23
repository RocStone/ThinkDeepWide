import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { resolveCodexComputerUseHostPaths } from "./codex-computer-use.js";

const codexHome = "/Users/test/.codex";
const launcher = "/Applications/ChatGPT.app/Contents/Resources/codex";
const servicePath = path.join(
  codexHome,
  "computer-use",
  "Codex Computer Use.app",
);
const serviceExecutable = path.join(
  servicePath,
  "Contents",
  "MacOS",
  "SkyComputerUseService",
);
const clientPath = path.join(
  servicePath,
  "Contents",
  "SharedSupport",
  "SkyComputerUseClient.app",
  "Contents",
  "MacOS",
  "SkyComputerUseClient",
);
const nodeReplPath =
  "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl";
const nodePath =
  "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node";
const nodeModulesPath =
  "/Applications/ChatGPT.app/Contents/Resources/cua_node/lib/node_modules";

describe("resolveCodexComputerUseHostPaths", () => {
  it("returns only a complete OpenAI-signed macOS installation", async () => {
    const existing = new Set([
      codexHome,
      launcher,
      nodeModulesPath,
      nodePath,
      nodeReplPath,
      serviceExecutable,
      clientPath,
    ]);
    const verify = vi.fn(async () => true);

    await expect(
      resolveCodexComputerUseHostPaths({
        codexHome,
        exists: (candidatePath) => existing.has(candidatePath),
        isOpenAiSignedExecutable: verify,
        platform: "darwin",
        realpath: (candidatePath) => candidatePath,
      }),
    ).resolves.toEqual({
      clientPath,
      codexHome,
      launcherPath: launcher,
      nodeModulesPath,
      nodePath,
      nodeReplPath,
      servicePath,
    });
    expect(verify).toHaveBeenCalledWith(serviceExecutable);
    expect(verify).toHaveBeenCalledWith(clientPath);
    expect(verify).toHaveBeenCalledWith(launcher);
    expect(verify).toHaveBeenCalledWith(nodePath);
    expect(verify).toHaveBeenCalledWith(nodeReplPath);
  });

  it("stays unavailable off macOS or when a required signature fails", async () => {
    await expect(
      resolveCodexComputerUseHostPaths({ platform: "linux" }),
    ).resolves.toBeUndefined();

    const existing = new Set([
      codexHome,
      launcher,
      nodeModulesPath,
      nodePath,
      nodeReplPath,
      serviceExecutable,
      clientPath,
    ]);
    await expect(
      resolveCodexComputerUseHostPaths({
        codexHome,
        exists: (candidatePath) => existing.has(candidatePath),
        isOpenAiSignedExecutable: async (candidatePath) =>
          candidatePath !== launcher,
        platform: "darwin",
        realpath: (candidatePath) => candidatePath,
      }),
    ).resolves.toBeUndefined();
  });
});
