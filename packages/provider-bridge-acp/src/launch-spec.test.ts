import { describe, expect, it } from "vitest";
import {
  applyHostModifiedGrokCliPath,
  applyHostModifiedGrokCliPathToLaunchSpec,
  acpLaunchSpecSchema,
  normalizeAcpLaunchSpec,
} from "./launch-spec.js";

const shippedGrokLaunch = acpLaunchSpecSchema.parse({
  displayName: "Modified Grok",
  command: "xai-grok-pager",
  args: ["agent", "stdio"],
  env: { GROK_CHAT_TREE_INHERIT_FORK_SESSION_ID: "1" },
});

describe("normalizeAcpLaunchSpec", () => {
  it("drops a model CLI that lists nothing, a mode-less permission CLI and every absent field", () => {
    expect(
      normalizeAcpLaunchSpec({
        displayName: "Custom ACP",
        command: "custom-agent",
        args: [],
        env: {},
        modelCli: {
          listArgs: [],
          selectFlag: "--model",
          primaryModels: ["model-a"],
        },
        reasoningCli: {
          flag: "--reasoning-effort",
          supportedLevels: ["low", "medium", "high"],
          levelValues: { max: "high" },
          defaultLevel: "high",
        },
        permissionCli: {},
      }),
    ).toEqual({
      displayName: "Custom ACP",
      command: "custom-agent",
      args: [],
      env: {},
      reasoningCli: {
        flag: "--reasoning-effort",
        supportedLevels: ["low", "medium", "high"],
        levelValues: { max: "high" },
        defaultLevel: "high",
      },
    });
  });

  it("keeps every part that carries something, and is idempotent over a parsed spec", () => {
    const spec = acpLaunchSpecSchema.parse({
      displayName: "Cursor",
      command: "cursor-agent",
      args: ["acp"],
      env: { CURSOR_API_KEY: "k" },
      cwd: "/repo",
      modelCli: {
        listArgs: ["models"],
        selectFlag: "--model",
        primaryModels: ["composer"],
      },
      permissionCli: { full: ["--force"] },
      nativeSkillRoots: { user: [".cursor/skills"], project: [] },
    });
    const normalized = normalizeAcpLaunchSpec(spec);
    expect(normalized).toEqual(spec);
    expect(normalizeAcpLaunchSpec(normalized)).toEqual(normalized);
  });
});

describe("applyHostModifiedGrokCliPath", () => {
  it("replaces the shipped modified Grok command with BB_GROK_CLI_PATH", () => {
    expect(
      applyHostModifiedGrokCliPath("xai-grok-pager", {
        BB_GROK_CLI_PATH: "/opt/bbe/xai-grok-pager",
      }),
    ).toBe("/opt/bbe/xai-grok-pager");
    expect(
      applyHostModifiedGrokCliPath("/usr/local/bin/xai-grok-pager", {
        BB_GROK_CLI_PATH: "/opt/bbe/xai-grok-pager",
      }),
    ).toBe("/opt/bbe/xai-grok-pager");
  });

  it("leaves official Grok Build and custom agents on their own commands", () => {
    const env = { BB_GROK_CLI_PATH: "/opt/bbe/xai-grok-pager" };
    expect(applyHostModifiedGrokCliPath("grok", env)).toBe("grok");
    expect(applyHostModifiedGrokCliPath("/opt/grok-private", env)).toBe(
      "/opt/grok-private",
    );
    expect(applyHostModifiedGrokCliPath("xai-grok-pager", {})).toBe(
      "xai-grok-pager",
    );
  });

  it("rewrites only the command on a launch spec", () => {
    expect(
      applyHostModifiedGrokCliPathToLaunchSpec(shippedGrokLaunch, {
        BB_GROK_CLI_PATH: "/opt/bbe/xai-grok-pager",
      }),
    ).toEqual({
      ...shippedGrokLaunch,
      command: "/opt/bbe/xai-grok-pager",
    });
  });
});
