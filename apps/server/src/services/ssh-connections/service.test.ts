import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import { allocateSshRemoteTunnelPort } from "./remote-daemon.js";
import { createSshConnectionService } from "./service.js";

class FakeSshProcess extends EventEmitter {
  killed = false;
  exitCode: number | null = null;
  stderr = new EventEmitter();
  kill = (signal?: string) => {
    this.killed = true;
    this.exitCode = signal === "SIGKILL" ? 137 : 0;
    this.emit("exit", this.exitCode, signal ?? null);
    return true;
  };
}

async function waitForCondition(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 1_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("timed out waiting for SSH runtime");
}

describe("ssh connection service", () => {
  it("releases the owned daemon before reconnecting a dropped tunnel", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-owned-daemon-"));
    const tunnels: FakeSshProcess[] = [];
    const daemons: FakeSshProcess[] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 1,
      hostConnectedWaitMs: 0,
      reconnectDelayMs: () => 1,
      readSshConfig: async () => "Host dev-box\n",
      issueEnrollKey: async () => ({ enrollKey: "test-secret" }),
      startSignedHost: async () => {
        if (daemons.length > 0) expect(daemons.at(-1)?.killed).toBe(true);
        const daemon = new FakeSshProcess();
        daemons.push(daemon);
        return daemon as unknown as ChildProcess;
      },
      spawnSsh: (() => {
        const tunnel = new FakeSshProcess();
        tunnels.push(tunnel);
        return tunnel as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });
    try {
      const created = await service.create({ alias: "dev-box" });
      await service.update(created.id, { enabled: true });
      await waitForCondition(() => daemons.length === 1);
      tunnels[0]!.kill("SIGTERM");
      await waitForCondition(() => daemons.length === 2);
      expect(daemons[0]!.killed).toBe(true);
      expect(daemons[1]!.killed).toBe(false);
    } finally {
      await service.stopAll();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("rejects a refused product forwarding port before installing without rejecting unrelated forwarding", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-refused-forward-"));
    let tunnel: FakeSshProcess | undefined;
    let installed = false;
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 100,
      hostConnectedWaitMs: 0,
      reconnectDelayMs: () => 60_000,
      readSshConfig: async () => "Host dev-box\n",
      issueEnrollKey: async () => ({ enrollKey: "test-secret" }),
      startSignedHost: async () => {
        installed = true;
        return new FakeSshProcess() as unknown as ChildProcess;
      },
      spawnSsh: (() => {
        tunnel = new FakeSshProcess();
        return tunnel as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });
    try {
      const created = await service.create({ alias: "dev-box" });
      await service.update(created.id, { enabled: true });
      await waitForCondition(() => tunnel !== undefined);
      tunnel!.stderr.emit(
        "data",
        "Warning: remote port forwarding failed for listen port 1024\n",
      );
      expect(tunnel!.killed).toBe(false);
      tunnel!.stderr.emit(
        "data",
        "Warning: remote port forwarding failed for listen ",
      );
      tunnel!.stderr.emit("data", `port ${created.remoteTunnelPort}\n`);
      await waitForCondition(
        async () => (await service.list()).connections[0]?.status === "error",
      );
      expect(installed).toBe(false);
      expect(tunnel!.killed).toBe(true);
    } finally {
      await service.stopAll();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("uses the signed installer after opening the tunnel and cancels superseded installation", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-signed-"));
    const spawned: string[][] = [];
    let signal: AbortSignal | undefined;
    let requestedHost = "";
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 1,
      hostConnectedWaitMs: 0,
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      issueEnrollKey: async () => ({ enrollKey: "enrollment-secret" }),
      startSignedHost: async (input) => {
        signal = input.signal;
        requestedHost = input.hostId;
        expect(input.enrollKey).toBe("enrollment-secret");
        expect(input.isHostConnected()).toBe(false);
        return new Promise<ChildProcess>((_resolve, reject) =>
          input.signal.addEventListener(
            "abort",
            () => reject(input.signal.reason),
            { once: true },
          ),
        );
      },
      spawnSsh: ((_binary, argv) => {
        spawned.push(Array.isArray(argv) ? [...argv] : []);
        return new FakeSshProcess() as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });
    try {
      const created = await service.create({ alias: "dev-box" });
      await service.update(created.id, { enabled: true });
      await waitForCondition(() => signal !== undefined);
      expect(requestedHost).toBe(created.hostId);
      expect(spawned).toHaveLength(1);
      expect(spawned[0]).toContain("-R");
      expect(spawned.flat().join(" ")).not.toContain("enrollment-secret");
      await service.update(created.id, { enabled: false });
      expect(signal?.aborted).toBe(true);
      expect((await service.list()).connections[0]?.enabled).toBe(false);
    } finally {
      await service.stopAll();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("adds a config host and opens a reverse tunnel", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const spawned: string[][] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      spawnSsh: ((_binary, argv) => {
        spawned.push(Array.isArray(argv) ? [...argv] : []);
        return new FakeSshProcess() as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    expect(created.enabled).toBe(false);
    expect(created.hostId).toBe("host_ssh_dev-box");
    const enabled = await service.update(created.id, { enabled: true });
    expect(enabled.status).toBe("connecting");
    expect(enabled.statusDetail).toBe("ssh-tunnel");
    await waitForCondition(async () => {
      const listed = await service.list();
      return (
        listed.connections[0]?.status === "connected" && spawned.length >= 1
      );
    });
    expect(spawned[0]).toContain("dev-box");
    expect(spawned[0]).toContain("-R");
    expect(spawned[0]).not.toContain("ClearAllForwardings=yes");
    expect(spawned[0]?.join(" ")).toContain(
      `127.0.0.1:${allocateSshRemoteTunnelPort("host_ssh_dev-box")}:127.0.0.1:26634`,
    );

    const listed = await service.list();
    expect(listed.availableAliases).toEqual([]);
    expect(listed.connections[0]?.alias).toBe("dev-box");
    await service.stopAll();
  });

  it("does not start a second remote daemon when the Host is already connected", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const spawned: string[][] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      hostConnectedWaitMs: 0,
      isHostConnected: () => true,
      issueEnrollKey: async () => ({ enrollKey: "bbde_test" }),
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      spawnSsh: ((_binary, argv) => {
        spawned.push(Array.isArray(argv) ? [...argv] : []);
        return new FakeSshProcess() as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    await service.update(created.id, { enabled: true });
    await waitForCondition(() => spawned.length >= 1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toContain("-R");
    expect(spawned[0]?.join(" ")).not.toContain("host-daemon");
    await service.stopAll();
  });

  it("does not restart a remote daemon SSH session while the Host stays connected", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const processes: FakeSshProcess[] = [];
    let connected = false;
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      hostConnectedWaitMs: 0,
      reconnectDelayMs: () => 20,
      isHostConnected: () => connected,
      issueEnrollKey: async () => ({ enrollKey: "bbde_test" }),
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      spawnSsh: ((_binary, argv) => {
        const child = new FakeSshProcess();
        processes.push(child);
        if (
          Array.isArray(argv) &&
          argv.some((arg) => String(arg).includes("host-daemon"))
        ) {
          connected = true;
        }
        return child as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    await service.update(created.id, { enabled: true });
    await waitForCondition(() => processes.length >= 2);
    expect(processes).toHaveLength(2);
    processes[1]?.emit("exit", 255, null);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(processes).toHaveLength(2);
    await service.stopAll();
  });

  it("starts the remote host daemon after the tunnel is up", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const spawned: string[][] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      hostConnectedWaitMs: 0,
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      issueEnrollKey: async () => ({ enrollKey: "bbde_test" }),
      spawnSsh: ((_binary, argv) => {
        spawned.push(Array.isArray(argv) ? [...argv] : []);
        return new FakeSshProcess() as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    await service.update(created.id, { enabled: true });
    await waitForCondition(() => spawned.length >= 2);
    expect(spawned).toHaveLength(2);
    expect(spawned[1]?.at(-1)).toContain("BB_HOST_NAME='dev-box'");
    expect(spawned[1]?.at(-1)).toContain("BB_HOST_ENROLL_KEY='bbde_test'");
    expect(spawned[1]?.some((arg) => String(arg).includes("host-daemon"))).toBe(
      true,
    );
    expect(
      spawned[1]?.some((arg) =>
        String(arg).includes(".thinkdeepwide-machines"),
      ),
    ).toBe(true);
    expect(spawned[1]).not.toContain("38888");
    await service.stopAll();
  });

  it("keeps the tunnel up when the remote daemon cannot start", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const spawned: string[][] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      hostConnectedWaitMs: 0,
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      issueEnrollKey: async () => {
        throw new Error("enroll failed");
      },
      spawnSsh: ((_binary, argv) => {
        spawned.push(Array.isArray(argv) ? [...argv] : []);
        return new FakeSshProcess() as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    const enabled = await service.update(created.id, { enabled: true });
    expect(enabled.status).toBe("connecting");
    await waitForCondition(async () => {
      const listed = await service.list();
      return listed.connections[0]?.status === "error" && spawned.length >= 1;
    });
    expect((await service.list()).connections[0]?.statusDetail).toBe(
      "enroll failed",
    );
    expect(spawned).toHaveLength(1);
    await service.stopAll();
  });

  it("stops the tunnel when the bound host is removed", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      spawnSsh: ((_binary, _argv) => {
        return new FakeSshProcess() as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    await service.update(created.id, { enabled: true });
    await waitForCondition(async () => {
      const listed = await service.list();
      return listed.connections[0]?.status === "connected";
    });
    await service.removeByHostId(created.hostId);
    const listed = await service.list();
    expect(listed.connections).toEqual([]);
    expect(listed.availableAliases).toContain("dev-box");
    await service.stopAll();
  });

  it("reconnects an enabled tunnel after the SSH process exits", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const processes: FakeSshProcess[] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      reconnectDelayMs: () => 20,
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      spawnSsh: ((_binary, _argv) => {
        const child = new FakeSshProcess();
        processes.push(child);
        return child as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    await service.update(created.id, { enabled: true });
    await waitForCondition(() => processes.length >= 1);
    expect(processes).toHaveLength(1);
    processes[0]?.emit("exit", 255, null);

    await new Promise((resolve) => setTimeout(resolve, 80));
    const listed = await service.list();
    expect(processes.length).toBeGreaterThan(1);
    expect(listed.connections[0]?.status).toBe("connected");
    await service.stopAll();
  });

  it("does not reconnect after the tunnel is disabled", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const processes: FakeSshProcess[] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      reconnectDelayMs: () => 20,
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      spawnSsh: ((_binary, _argv) => {
        const child = new FakeSshProcess();
        processes.push(child);
        return child as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    await service.update(created.id, { enabled: true });
    await waitForCondition(() => processes.length >= 1);
    await service.update(created.id, { enabled: false });
    const spawnedAfterDisable = processes.length;
    processes[0]?.emit("exit", 255, null);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(processes).toHaveLength(spawnedAfterDisable);
    await service.stopAll();
  });

  it("writes state without resolved host names", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      readSshConfig: async () => "Host dev-box\n  HostName secret.example\n",
    });
    await service.create({ alias: "dev-box" });
    const saved = await (
      await import("node:fs/promises")
    ).readFile(
      join(dataDir, "runtime", "ssh-connections", "state.json"),
      "utf8",
    );
    expect(saved).not.toContain("secret.example");
    const listed = await service.list();
    expect(JSON.stringify(listed)).not.toContain("secret.example");
  });

  it("preserves a saved alias binding during ordinary reads", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const stateDir = join(dataDir, "runtime", "ssh-connections");
    await mkdir(stateDir, { recursive: true });
    await writeFile(
      join(stateDir, "state.json"),
      JSON.stringify({
        version: 2,
        connections: [
          {
            id: "sshconn_uts",
            alias: "dev-box",
            hostId: "host_saved_uts",
            enabled: false,
            remoteTunnelPort: 38001,
            remoteStartCommand: null,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
    );
    const ensured: string[] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      ensureHost: async (alias) => {
        ensured.push(alias);
        return { hostId: `host_rebound_${alias}` };
      },
      readSshConfig: async () => "Host dev-box\n",
    });

    const first = await service.list();
    const second = await service.list();

    expect(first.connections[0]?.hostId).toBe("host_saved_uts");
    expect(second.connections[0]?.hostId).toBe("host_saved_uts");
    expect(ensured).toEqual([]);
  });

  it("serializes concurrent creates, updates, and removals", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      ensureHost: async (alias) => ({ hostId: `host_${alias}` }),
      readSshConfig: async () => "Host dev-box gpu-node\n",
    });

    const [devbox, gpunode] = await Promise.all([
      service.create({ alias: "dev-box" }),
      service.create({ alias: "gpu-node" }),
    ]);
    await Promise.all([
      service.update(devbox.id, { remoteStartCommand: "bb host" }),
      service.remove(gpunode.id),
    ]);

    const listed = await service.list();
    expect(listed.connections).toEqual([
      expect.objectContaining({
        id: devbox.id,
        alias: "dev-box",
        remoteStartCommand: "bb host",
      }),
    ]);
    const stored = JSON.parse(
      await readFile(
        join(dataDir, "runtime", "ssh-connections", "state.json"),
        "utf8",
      ),
    ) as { connections: Array<{ id: string }> };
    expect(stored.connections.map((connection) => connection.id)).toEqual([
      devbox.id,
    ]);
  });

  it("rejects corrupt state and recovers after the error is repaired", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const stateDir = join(dataDir, "runtime", "ssh-connections");
    await mkdir(stateDir, { recursive: true });
    const statePath = join(stateDir, "state.json");
    await writeFile(statePath, "not json");
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      readSshConfig: async () => "Host dev-box\n",
    });

    await expect(service.list()).rejects.toThrow();
    await rm(statePath);
    await expect(service.create({ alias: "dev-box" })).resolves.toEqual(
      expect.objectContaining({ alias: "dev-box" }),
    );
  });

  it("stops a late remote daemon when the connection is disabled during enrollment", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const processes: FakeSshProcess[] = [];
    let enrolled: () => void = () => {
      throw new Error("enrollment was not requested");
    };
    let releaseEnrollment: (value: { enrollKey: string }) => void = () => {
      throw new Error("enrollment resolver was not installed");
    };
    const enrollmentStarted = new Promise<void>((resolve) => {
      enrolled = resolve;
    });
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 0,
      hostConnectedWaitMs: 0,
      readSshConfig: async () => "Host dev-box\n",
      issueEnrollKey: async () => {
        enrolled();
        return new Promise<{ enrollKey: string }>((resolve) => {
          releaseEnrollment = resolve;
        });
      },
      spawnSsh: ((_binary, _argv) => {
        const child = new FakeSshProcess();
        processes.push(child);
        return child as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    const enable = service.update(created.id, { enabled: true });
    await enrollmentStarted;
    await service.update(created.id, { enabled: false });
    releaseEnrollment({ enrollKey: "bbde_test" });
    await enable;
    await service.stopAll();

    expect(processes).toHaveLength(1);
    expect(processes[0]?.killed).toBe(true);
  });

  it("returns from enable before remote engines finish and records install progress", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ssh-conn-"));
    const processes: FakeSshProcess[] = [];
    const service = createSshConnectionService({
      dataDir,
      localServerPort: 26634,
      connectConfirmMs: 20,
      hostConnectedWaitMs: 0,
      readSshConfig: async () => "Host dev-box\n  HostName example.invalid\n",
      issueEnrollKey: async () => ({ enrollKey: "bbde_test" }),
      spawnSsh: ((_binary, _argv) => {
        const child = new FakeSshProcess();
        processes.push(child);
        return child as unknown as ChildProcess;
      }) as typeof import("node:child_process").spawn,
    });

    const created = await service.create({ alias: "dev-box" });
    const startedAt = Date.now();
    const enabled = await service.update(created.id, { enabled: true });
    expect(Date.now() - startedAt).toBeLessThan(100);
    expect(enabled.status).toBe("connecting");
    expect(enabled.statusDetail).toBe("ssh-tunnel");
    await waitForCondition(() => processes.length >= 2);
    processes[1]?.stderr.emit("data", "ROC_ENGINE_PROGRESS pin\n");
    await waitForCondition(async () => {
      const listed = await service.list();
      return listed.connections[0]?.statusDetail === "pin";
    });
    processes[1]?.stderr.emit("data", "ROC_ENGINE_PROGRESS xai-grok-pager\n");
    await waitForCondition(async () => {
      const listed = await service.list();
      return listed.connections[0]?.statusDetail === "xai-grok-pager";
    });
    await service.stopAll();
  });
});
