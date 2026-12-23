import { describe, expect, it, vi } from "vitest";
import {
  EXPECTED_LINUX_X64_ENGINE_PIN,
  linuxX64EngineFeedIdentity,
  remoteEngineAssetUrl,
  remoteEngineReleaseTag,
  resolveRemoteEngineAsset,
} from "./remote-engine-feed.js";

describe("remote engine feed", () => {
  it("names the product release by platform and engine commits", () => {
    expect(
      remoteEngineReleaseTag({
        platform: "linux-x64",
        ...EXPECTED_LINUX_X64_ENGINE_PIN,
      }),
    ).toBe("remote-engines-linux-x64-d01de3f55a04-5602b060abb7");
  });

  it("exposes the linux-x64 feed identity for remote bootstrap", () => {
    expect(linuxX64EngineFeedIdentity()).toEqual({
      repo: "RocStone/ThinkDeepWide",
      tag: "remote-engines-linux-x64-d01de3f55a04-5602b060abb7",
    });
  });

  it("builds an anonymous GitHub asset URL from safe path components", () => {
    expect(
      remoteEngineAssetUrl({
        name: "xai-grok-pager",
        repo: "RocStone/ThinkDeepWide",
        tag: "remote-engines-linux-x64-d01de3f55a04-5602b060abb7",
      }),
    ).toBe(
      "https://github.com/RocStone/ThinkDeepWide/releases/download/remote-engines-linux-x64-d01de3f55a04-5602b060abb7/xai-grok-pager",
    );
    expect(() =>
      remoteEngineAssetUrl({
        name: "xai-grok-pager",
        repo: "RocStone/ThinkDeepWide/../../private",
        tag: "remote-engines-linux-x64-d01de3f55a04-5602b060abb7",
      }),
    ).toThrow("Invalid remote engine feed identity");
    expect(() =>
      remoteEngineAssetUrl({
        name: "xai-grok-pager",
        repo: "RocStone/ThinkDeepWide",
        tag: "../../private",
      }),
    ).toThrow("Invalid remote engine feed identity");
    expect(() =>
      remoteEngineAssetUrl({
        name: "../xai-grok-pager",
        repo: "RocStone/ThinkDeepWide",
        tag: "remote-engines-linux-x64-d01de3f55a04-5602b060abb7",
      }),
    ).toThrow("Invalid remote engine feed identity");
  });

  it("proxies a linux-x64 asset from the public feed without Authorization", async () => {
    const fetch = vi.fn(async (input: string, init: RequestInit) => {
      expect(input).toBe(
        "https://github.com/RocStone/ThinkDeepWide/releases/download/remote-engines-linux-x64-d01de3f55a04-5602b060abb7/xai-grok-pager",
      );
      expect(init).toMatchObject({
        redirect: "follow",
        signal: expect.any(AbortSignal),
      });
      expect(init).not.toHaveProperty("headers");
      return new Response("xai-grok-pager-bytes", { status: 200 });
    });
    const file = await resolveRemoteEngineAsset({
      name: "xai-grok-pager",
      platform: "linux-x64",
      env: {},
      fetch,
    });
    expect(file?.body.toString("utf8")).toBe("xai-grok-pager-bytes");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the injectable feed proxy for local tests", async () => {
    const download = vi.fn(async ({ name }: { name: string }) =>
      Buffer.from(`${name}-bytes`),
    );
    const file = await resolveRemoteEngineAsset({
      name: "xai-grok-pager",
      platform: "linux-x64",
      download,
    });
    expect(file?.body.toString("utf8")).toBe("xai-grok-pager-bytes");
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]?.[0]).toMatchObject({
      name: "xai-grok-pager",
      repo: "RocStone/ThinkDeepWide",
      tag: "remote-engines-linux-x64-d01de3f55a04-5602b060abb7",
    });
  });

  it("does not fetch unpublished platforms", async () => {
    const download = vi.fn();
    await expect(
      resolveRemoteEngineAsset({
        name: "xai-grok-pager",
        platform: "linux-arm64",
        download,
      }),
    ).resolves.toBeUndefined();
    expect(download).not.toHaveBeenCalled();
  });
});
