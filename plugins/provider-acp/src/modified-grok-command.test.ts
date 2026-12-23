import { describe, expect, it } from "vitest";
import { resolveModifiedGrokLaunchCommand } from "./modified-grok-command.js";

describe("resolveModifiedGrokLaunchCommand", () => {
  it("uses BB_GROK_CLI_PATH for the shipped modified Grok command", () => {
    expect(
      resolveModifiedGrokLaunchCommand("xai-grok-pager", {
        BB_GROK_CLI_PATH: "/opt/bbe/xai-grok-pager",
      }),
    ).toBe("/opt/bbe/xai-grok-pager");
    expect(
      resolveModifiedGrokLaunchCommand("/usr/local/bin/xai-grok-pager", {
        BB_GROK_CLI_PATH: "/opt/bbe/xai-grok-pager",
      }),
    ).toBe("/opt/bbe/xai-grok-pager");
  });

  it("leaves official Grok Build and custom agents unchanged", () => {
    const env = { BB_GROK_CLI_PATH: "/opt/bbe/xai-grok-pager" };
    expect(resolveModifiedGrokLaunchCommand("grok", env)).toBe("grok");
    expect(resolveModifiedGrokLaunchCommand("/opt/grok-private", env)).toBe(
      "/opt/grok-private",
    );
    expect(resolveModifiedGrokLaunchCommand("xai-grok-pager", {})).toBe(
      "xai-grok-pager",
    );
  });
});
