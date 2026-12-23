import { describe, expect, it } from "vitest";
import {
  allocateSshRemoteTunnelPort,
  buildSshRemoteDaemonArgs,
  SSH_REMOTE_TUNNEL_PORT_BASE,
  SSH_REMOTE_TUNNEL_PORT_SPAN,
} from "./remote-daemon.js";

describe("allocateSshRemoteTunnelPort", () => {
  it("stays in the private loopback range and avoids the shared bb defaults", () => {
    const port = allocateSshRemoteTunnelPort("host_devbox");
    expect(port).toBeGreaterThanOrEqual(SSH_REMOTE_TUNNEL_PORT_BASE);
    expect(port).toBeLessThan(
      SSH_REMOTE_TUNNEL_PORT_BASE + SSH_REMOTE_TUNNEL_PORT_SPAN,
    );
    expect(port).not.toBe(28_634);
    expect(port).not.toBe(38_888);
    expect(allocateSshRemoteTunnelPort("host_devbox")).toBe(port);
  });
});

describe("buildSshRemoteDaemonArgs", () => {
  it("starts an isolated host daemon through the reverse tunnel as dev-box", () => {
    const argv = buildSshRemoteDaemonArgs({
      alias: "dev-box",
      hostId: "host_devbox",
      enrollKey: "bbde_test",
      remoteTunnelPort: 42_187,
    });
    expect(argv).toContain("dev-box");
    const remoteCommand = argv.at(-1) ?? "";
    expect(remoteCommand).toContain("BB_HOST_NAME='dev-box'");
    expect(remoteCommand).toContain("BB_HOST_ID='host_devbox'");
    expect(remoteCommand).toContain("BB_HOST_ENROLL_KEY='bbde_test'");
    expect(remoteCommand).toContain("BB_SERVER_URL='http://127.0.0.1:42187'");
    expect(remoteCommand).toContain(
      "BB_REMOTE_ENGINE_FEED_REPO='RocStone/ThinkDeepWide'",
    );
    expect(remoteCommand).toContain(
      "BB_REMOTE_ENGINE_FEED_TAG='remote-engines-linux-x64-d01de3f55a04-5602b060abb7'",
    );
    expect(remoteCommand).not.toContain("GH_TOKEN");
    expect(remoteCommand).toContain("https://github.com/");
    expect(remoteCommand).toContain("curl -f -L -sS");
    expect(remoteCommand).not.toContain("release download");
    expect(remoteCommand).toContain("engine_matches_pin");
    expect(remoteCommand).toContain("sh -c");
    expect(remoteCommand).toContain(".thinkdeepwide-machines");
    expect(remoteCommand).toContain(
      'data_dir="${machines_root}/ssh-${host_id}"',
    );
    expect(remoteCommand).toContain("pin.json");
    expect(remoteCommand).toContain("ROC_ENGINE_PROGRESS");
    expect(remoteCommand).not.toContain('if [ -x "${dest}" ]; then');
    expect(remoteCommand).toContain("provider-env");
    expect(remoteCommand).toContain("BB_CODEX_SQLITE_HOME");
    expect(remoteCommand).toContain("BB_APP_NPM_PREFIX");
    expect(remoteCommand).toContain("/install/bb-app.tgz");
    expect(remoteCommand).toContain("/install/engines/");
    expect(remoteCommand).toContain("linux-x64");
    expect(remoteCommand).toContain("darwin-arm64");
    expect(remoteCommand).toContain("engines/codex-app-server");
    expect(remoteCommand).toContain("engines/xai-grok-pager");
    expect(remoteCommand).toContain("Remote+engine+unavailable");
    expect(remoteCommand).toContain("host-daemon");
    expect(remoteCommand).toContain("--auto-update");
    expect(argv).not.toContain("--host-daemon-port");
    expect(argv).not.toContain("38888");
  });
});
