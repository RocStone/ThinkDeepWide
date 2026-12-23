import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess, spawn } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  HostBundleTransfer,
  quoteSftpPath,
} from "../../src/services/install/host-bundle-transfer.js";

function fakeSftp(statuses: number[]) {
  const calls: { args: readonly string[]; batch: string }[] = [];
  const implementation: typeof spawn = vi.fn((_command, args) => {
    const child = new EventEmitter() as ChildProcess;
    const input = new PassThrough();
    child.stdin = input;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    const call = { args: args as string[], batch: "" };
    calls.push(call);
    input.on("data", (chunk) => {
      call.batch += chunk.toString();
    });
    input.on("finish", () =>
      queueMicrotask(() => child.emit("close", statuses.shift() ?? 0)),
    );
    child.kill = vi.fn(() => {
      queueMicrotask(() => child.emit("close", null));
      return true;
    });
    return child;
  }) as typeof spawn;
  return { calls, implementation };
}

const input = {
  alias: "qa-host",
  bundlePath: "/cache/host.tar.gz",
  bootstrapPath: "/cache/bootstrap",
  channelPath: "/cache/channel.jws",
  manifestPath: "/cache/manifest.jws",
};

describe("self-contained Host SFTP staging", () => {
  it("uploads only the four verified inputs and cleans only its random directory", async () => {
    const fake = fakeSftp([0, 0, 0]);
    const staged = await new HostBundleTransfer({
      spawn: fake.implementation,
    }).upload(input);
    expect(staged.directory).toMatch(
      /^\.thinkdeepwide-machines\/\.install-staging\/[a-f0-9-]{36}$/,
    );
    expect(fake.calls[0]?.args.at(-1)).toBe(input.alias);
    expect(fake.calls[0]?.batch.match(/^put /gm)).toHaveLength(1);
    expect(fake.calls[0]?.batch).toContain(input.bootstrapPath);
    expect(fake.calls[0]?.batch).toContain(`chmod 700 "${staged.bootstrap}"`);
    expect(fake.calls[0]?.batch).not.toContain(input.bundlePath);
    expect(fake.calls[1]?.batch.match(/^put /gm)).toHaveLength(3);
    expect(fake.calls[1]?.batch).toContain(input.bundlePath);
    expect(fake.calls[1]?.batch).not.toContain(input.bootstrapPath);
    expect(fake.calls[0]?.batch).not.toMatch(/curl|npm|python|tar -/);
    await staged.cleanup();
    await staged.cleanup();
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[2]?.batch).toContain(`rmdir "${staged.directory}"`);
    expect(fake.calls[2]?.batch).not.toContain(
      'rmdir ".thinkdeepwide-machines"',
    );
    expect(fake.calls[2]?.batch.match(/^-rm /gm)).toHaveLength(4);
  });

  it("does not leave a candidate after a partial upload failure", async () => {
    const fake = fakeSftp([1, 0]);
    await expect(
      new HostBundleTransfer({ spawn: fake.implementation }).upload(input),
    ).rejects.toThrow("Host bootstrap staging failed for");
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]?.batch).toContain("-rm ");
  });

  it("cleans a staged bootstrap after payload failure and preserves its directory", async () => {
    const fake = fakeSftp([0, 1, 0]);
    await expect(
      new HostBundleTransfer({ spawn: fake.implementation }).upload(input),
    ).rejects.toThrow(/Host payload upload failed for .*\.install-staging\//u);
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[2]?.batch.match(/^-rm /gm)).toHaveLength(4);
  });

  it("reports cleanup failure without pretending the staging area is gone", async () => {
    const fake = fakeSftp([1, 1]);
    await expect(
      new HostBundleTransfer({ spawn: fake.implementation }).upload(input),
    ).rejects.toThrow("cleanup was not confirmed");
  });

  it("stages bootstrap separately and allows only one payload attempt", async () => {
    const fake = fakeSftp([0, 0, 0]);
    const service = new HostBundleTransfer({ spawn: fake.implementation });
    const staged = await service.stageBootstrap({
      alias: input.alias,
      bootstrapPath: input.bootstrapPath,
    });
    expect(fake.calls[0]?.batch.match(/^put /gm)).toHaveLength(1);
    expect(fake.calls[0]?.batch).toContain(input.bootstrapPath);
    const first = staged.uploadPayload({
      bundlePath: input.bundlePath,
      channelPath: input.channelPath,
      manifestPath: input.manifestPath,
    });
    await expect(
      staged.uploadPayload({
        bundlePath: input.bundlePath,
        channelPath: input.channelPath,
        manifestPath: input.manifestPath,
      }),
    ).rejects.toThrow("already used");
    const bundle = await first;
    expect(bundle.directory).toBe(staged.directory);
    expect(fake.calls[1]?.batch.match(/^put /gm)).toHaveLength(3);
    await bundle.cleanup();
    expect(fake.calls).toHaveLength(3);
  });

  it("rejects payload after cleanup and accepts missing cleanup targets", async () => {
    const fake = fakeSftp([0, 0]);
    const staged = await new HostBundleTransfer({
      spawn: fake.implementation,
    }).stageBootstrap({
      alias: input.alias,
      bootstrapPath: input.bootstrapPath,
    });
    await staged.cleanup();
    await expect(
      staged.uploadPayload({
        bundlePath: input.bundlePath,
        channelPath: input.channelPath,
        manifestPath: input.manifestPath,
      }),
    ).rejects.toThrow("already cleaned");
    expect(fake.calls[1]?.batch).toContain('-rmdir "');
  });

  it("quotes spaces, globs and quote characters without accepting batch injection", () => {
    expect(quoteSftpPath('/cache/A [1] "*.zip')).toBe(
      '"/cache/A \\[1\\] \\"\\*.zip"',
    );
    expect(() => quoteSftpPath("/safe\n! rm -rf /")).toThrow();
  });

  it("rejects unsafe inputs and cancellation before creating any process", async () => {
    const fake = fakeSftp([]);
    const service = new HostBundleTransfer({ spawn: fake.implementation });
    await expect(
      service.upload({ ...input, bundlePath: "relative" }),
    ).rejects.toThrow();
    await expect(
      service.upload({ ...input, alias: "-oProxyCommand=evil" }),
    ).rejects.toThrow();
    await expect(
      service.upload({
        ...input,
        signal: AbortSignal.abort(new Error("cancelled")),
      }),
    ).rejects.toThrow("cancelled");
    expect(fake.calls).toHaveLength(0);
  });
});
