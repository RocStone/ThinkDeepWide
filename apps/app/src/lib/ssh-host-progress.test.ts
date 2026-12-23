import { describe, expect, it } from "vitest";
import { makeHost } from "@bb/test-helpers/domain-fixtures";
import type { SshConnection } from "@bb/server-contract";
import {
  formatSshHostProgress,
  sshConnectionShowsProgress,
  sshHostIsPreparing,
  sshProgressRefetchIntervalMs,
} from "./ssh-host-progress";

const host = makeHost({
  id: "host_devbox",
  name: "dev-box",
  status: "disconnected",
  lastSeenAt: null,
});

function connection(
  overrides: Partial<SshConnection> = {},
): SshConnection {
  return {
    id: "sshconn_uts",
    alias: "dev-box",
    hostId: host.id,
    enabled: true,
    remoteTunnelPort: 42_187,
    remoteStartCommand: null,
    status: "connecting",
    statusDetail: "ssh-tunnel",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("ssh host progress", () => {
  it("maps engine install stages to localized copy", () => {
    expect(
      formatSshHostProgress({
        host,
        locale: "en",
        sshConnection: connection({ statusDetail: "xai-grok-pager" }),
      }),
    ).toBe("Installing Grok on dev-box…");
    expect(
      formatSshHostProgress({
        host,
        locale: "zh-Hans",
        sshConnection: connection({ statusDetail: "codex-app-server" }),
      }),
    ).toBe("正在把 Codex 安装到 dev-box…");
    expect(
      formatSshHostProgress({
        host,
        locale: "zh-Hans",
        sshConnection: connection({ statusDetail: "pin" }),
      }),
    ).toBe("正在检查 dev-box 上的引擎…");
  });

  it("spins only while the SSH host is still coming online", () => {
    const preparing = connection({
      status: "connected",
      statusDetail: "codex-app-server",
    });
    expect(
      sshHostIsPreparing({ host, sshConnection: preparing }),
    ).toBe(true);
    expect(sshConnectionShowsProgress(preparing)).toBe(true);
    expect(
      sshHostIsPreparing({
        host: { ...host, status: "connected" },
        sshConnection: preparing,
      }),
    ).toBe(false);
    expect(
      sshHostIsPreparing({
        host,
        sshConnection: connection({
          status: "error",
          statusDetail: "Permission denied",
        }),
      }),
    ).toBe(false);
  });

  it("keeps polling while engines are installing even after the tunnel is up", () => {
    expect(
      sshProgressRefetchIntervalMs([
        connection({
          status: "connected",
          statusDetail: "xai-grok-pager",
        }),
      ]),
    ).toBe(2_000);
    expect(
      sshProgressRefetchIntervalMs([
        connection({ status: "connected", statusDetail: null }),
      ]),
    ).toBe(false);
  });

  it("shows a connect failure without a spinner label", () => {
    expect(
      formatSshHostProgress({
        host,
        locale: "en",
        sshConnection: connection({
          status: "error",
          statusDetail: "Permission denied",
        }),
      }),
    ).toBe("Couldn't connect to dev-box");
  });
});
