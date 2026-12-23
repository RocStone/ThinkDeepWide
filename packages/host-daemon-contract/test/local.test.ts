import { describe, expect, it } from "vitest";
import {
  HOST_DAEMON_PROTOCOL_VERSION,
  PATHS_EXIST_MAX_PATHS,
  hostPlatformSchema,
  pathsExistRequestSchema,
  pathsExistResponseSchema,
  providerCliInstallEventSchema,
  providerCliInstallRequestSchema,
  providerCliStatusResponseSchema,
  statusResponseSchema,
} from "../src/index.js";

describe("hostPlatformSchema", () => {
  it("accepts the supported platform values", () => {
    for (const value of [
      "darwin",
      "linux",
      "win32",
      "wsl",
      "unknown",
    ] as const) {
      expect(hostPlatformSchema.parse(value)).toBe(value);
    }
  });

  it("rejects other strings", () => {
    expect(() => hostPlatformSchema.parse("windows")).toThrow();
    expect(() => hostPlatformSchema.parse("")).toThrow();
  });
});

describe("statusResponseSchema", () => {
  it("requires platform", () => {
    expect(() =>
      statusResponseSchema.parse({
        hostId: "host_1",
        connected: true,
        protocolVersion: HOST_DAEMON_PROTOCOL_VERSION,
        serverUrl: "http://localhost:3334",
        supportsNativeFolderPicker: false,
      }),
    ).toThrow();
  });

  it("accepts a fully formed status", () => {
    expect(
      statusResponseSchema.parse({
        hostId: "host_1",
        connected: true,
        protocolVersion: HOST_DAEMON_PROTOCOL_VERSION,
        serverUrl: "http://localhost:3334",
        supportsNativeFolderPicker: true,
        platform: "darwin",
      }),
    ).toMatchObject({ platform: "darwin" });
  });

  it("accepts the optional self-contained runtime identity", () => {
    expect(
      statusResponseSchema.parse({
        hostId: "host_1",
        connected: true,
        protocolVersion: HOST_DAEMON_PROTOCOL_VERSION,
        serverUrl: "http://localhost:3334",
        supportsNativeFolderPicker: false,
        platform: "linux",
        bundleRuntime: {
          releaseId: "release-1",
          candidateId: "00000000-0000-4000-8000-000000000001",
          hostVersion: "1.2.3-alpha.1+build.7",
          bundleSha256: "a".repeat(64),
          launchNonce: "b".repeat(64),
          nodePath: "/srv/host-runtime/runtime/bin/node",
          daemonPath: "/srv/host-runtime/host/daemon-bundle.mjs",
        },
      }),
    ).toMatchObject({
      bundleRuntime: { releaseId: "release-1" },
    });
  });

  it("rejects identity fields outside the frozen shape", () => {
    expect(() =>
      statusResponseSchema.parse({
        hostId: "host_1",
        connected: true,
        protocolVersion: HOST_DAEMON_PROTOCOL_VERSION,
        serverUrl: "http://localhost:3334",
        supportsNativeFolderPicker: false,
        platform: "linux",
        bundleRuntime: {
          releaseId: "release-1",
          candidateId: "00000000-0000-4000-8000-000000000001",
          hostVersion: "1.2.3",
          bundleSha256: "a".repeat(64),
          launchNonce: "b".repeat(64),
          nodePath: "/srv/host-runtime/runtime/bin/node",
          daemonPath: "/srv/host-runtime/host/daemon-bundle.mjs",
          source: "caller",
        },
      }),
    ).toThrow();
  });
});

describe("pathsExistRequestSchema", () => {
  it("dedupes repeated paths", () => {
    const result = pathsExistRequestSchema.parse({
      paths: ["/a", "/a", "/b"],
    });
    expect(result.paths).toEqual(["/a", "/b"]);
  });

  it("rejects empty path arrays", () => {
    expect(() => pathsExistRequestSchema.parse({ paths: [] })).toThrow();
  });

  it("rejects empty-string path entries", () => {
    expect(() => pathsExistRequestSchema.parse({ paths: [""] })).toThrow();
  });

  it("rejects oversized batches", () => {
    const oversized = Array.from(
      { length: PATHS_EXIST_MAX_PATHS + 1 },
      (_, i) => `/p${i}`,
    );
    expect(() => pathsExistRequestSchema.parse({ paths: oversized })).toThrow();
  });
});

describe("pathsExistResponseSchema", () => {
  it("requires existence to be a boolean record", () => {
    expect(
      pathsExistResponseSchema.parse({
        existence: { "/a": true, "/b": false },
      }),
    ).toEqual({ existence: { "/a": true, "/b": false } });
  });

  it("rejects non-boolean values", () => {
    expect(() =>
      pathsExistResponseSchema.parse({ existence: { "/a": "yes" } }),
    ).toThrow();
  });
});

describe("provider CLI schemas", () => {
  it("accepts status for provider CLIs", () => {
    expect(
      providerCliStatusResponseSchema.parse({
        codex: {
          displayName: "Codex",
          executableName: "codex",
          executablePath: null,
          installed: false,
          installSource: "notInstalled",
          currentVersion: null,
          latestVersion: "0.133.0",
          minimumSupportedVersion: "0.136.0",
          npmPackageName: "@openai/codex",
          npmGlobalPackageVersion: null,
          installAction: {
            kind: "install",
            label: "Install",
            command: "npm install -g @openai/codex@latest",
          },
          needsUpdate: false,
          versionUnsupported: false,
          codexRuntime: null,
        },
        "claude-code": {
          displayName: "Claude Code",
          executableName: "claude",
          executablePath: "/opt/homebrew/bin/claude",
          installed: true,
          installSource: "npmGlobal",
          currentVersion: "2.1.147",
          latestVersion: "2.1.148",
          minimumSupportedVersion: null,
          npmPackageName: "@anthropic-ai/claude-code",
          npmGlobalPackageVersion: "2.1.147",
          installAction: {
            kind: "update",
            label: "Update",
            command: "claude update",
          },
          needsUpdate: true,
          versionUnsupported: false,
          codexRuntime: null,
        },
        "acp-cursor": {
          displayName: "Cursor",
          executableName: "agent",
          executablePath: null,
          installed: false,
          installSource: "notInstalled",
          currentVersion: null,
          latestVersion: null,
          minimumSupportedVersion: null,
          npmPackageName: null,
          npmGlobalPackageVersion: null,
          installAction: {
            kind: "install",
            label: "Install",
            command:
              'tmp=$(mktemp "${TMPDIR:-/tmp}/provider-cli-install.XXXXXX") && trap \'rm -f "$tmp"\' EXIT && curl -fsSL https://cursor.com/install -o "$tmp" && bash "$tmp"',
          },
          needsUpdate: false,
          versionUnsupported: false,
          codexRuntime: null,
        },
      })["claude-code"].needsUpdate,
    ).toBe(true);

    expect(
      providerCliStatusResponseSchema.parse({
        codex: {
          displayName: "Codex",
          executableName: "codex",
          executablePath: "/usr/local/bin/codex",
          installed: true,
          installSource: "npmGlobal",
          currentVersion: "0.133.0",
          latestVersion: "0.133.0",
          minimumSupportedVersion: "0.136.0",
          npmPackageName: "@openai/codex",
          npmGlobalPackageVersion: "0.133.0",
          installAction: {
            kind: "update",
            label: "Update",
            command: "codex update",
          },
          needsUpdate: false,
          versionUnsupported: true,
          codexRuntime: null,
        },
        "claude-code": {
          displayName: "Claude Code",
          executableName: "claude",
          executablePath: null,
          installed: false,
          installSource: "notInstalled",
          currentVersion: null,
          latestVersion: "2.1.148",
          minimumSupportedVersion: null,
          npmPackageName: "@anthropic-ai/claude-code",
          npmGlobalPackageVersion: null,
          installAction: {
            kind: "install",
            label: "Install",
            command:
              'tmp=$(mktemp "${TMPDIR:-/tmp}/provider-cli-install.XXXXXX") && trap \'rm -f "$tmp"\' EXIT && curl -fsSL https://claude.ai/install.sh -o "$tmp" && bash "$tmp"',
          },
          needsUpdate: false,
          versionUnsupported: false,
          codexRuntime: null,
        },
        "acp-cursor": {
          displayName: "Cursor",
          executableName: "agent",
          executablePath: "/Users/me/.local/bin/agent",
          installed: true,
          installSource: "external",
          currentVersion: null,
          latestVersion: null,
          minimumSupportedVersion: null,
          npmPackageName: null,
          npmGlobalPackageVersion: null,
          installAction: null,
          needsUpdate: false,
          versionUnsupported: false,
          codexRuntime: null,
        },
      })["claude-code"].installAction,
    ).toMatchObject({ kind: "install" });
  });

  it("accepts install requests and streamed install events", () => {
    expect(
      providerCliInstallRequestSchema.parse({
        provider: "codex",
        actionKind: "update",
      }),
    ).toEqual({ provider: "codex", actionKind: "update" });
    expect(
      providerCliInstallEventSchema.parse({
        type: "output",
        provider: "claude-code",
        stream: "stderr",
        text: "installing\n",
      }),
    ).toMatchObject({ type: "output", stream: "stderr" });
  });
});
