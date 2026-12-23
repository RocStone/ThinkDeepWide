import { describe, expect, it } from "vitest";
import { readBundledRuntimeIdentity } from "./bundled-runtime-identity.js";

const identity = {
  releaseId: "release-1",
  candidateId: "00000000-0000-4000-8000-000000000001",
  hostVersion: "1.2.3-alpha.1+build.7",
  bundleSha256: "a".repeat(64),
  launchNonce: "b".repeat(64),
};

const paths = {
  nodePath: "/srv/host-runtime/runtime/bin/node",
  daemonPath: "/srv/host-runtime/host/daemon-bundle.mjs",
};

describe("readBundledRuntimeIdentity", () => {
  it("returns undefined when no candidate identity is injected", () => {
    expect(readBundledRuntimeIdentity({}, paths)).toBeUndefined();
  });

  it("strictly parses candidate metadata and adds process paths", () => {
    expect(
      readBundledRuntimeIdentity(
        { TDW_HOST_BUNDLE_IDENTITY: JSON.stringify(identity) },
        paths,
      ),
    ).toEqual({ ...identity, ...paths });
  });

  it("rejects caller-supplied executable paths", () => {
    expect(() =>
      readBundledRuntimeIdentity(
        {
          TDW_HOST_BUNDLE_IDENTITY: JSON.stringify({
            ...identity,
            nodePath: "/tmp/claimed-node",
            daemonPath: "/tmp/claimed-daemon",
          }),
        },
        paths,
      ),
    ).toThrow();
  });

  it("rejects malformed JSON and invalid identity fields", () => {
    expect(() =>
      readBundledRuntimeIdentity({ TDW_HOST_BUNDLE_IDENTITY: "{" }, paths),
    ).toThrow();

    for (const field of [
      { candidateId: "not-a-uuid" },
      { hostVersion: "1.2" },
      { bundleSha256: "A".repeat(64) },
      { launchNonce: "0".repeat(63) },
      { releaseId: "" },
    ]) {
      expect(() =>
        readBundledRuntimeIdentity(
          {
            TDW_HOST_BUNDLE_IDENTITY: JSON.stringify({ ...identity, ...field }),
          },
          paths,
        ),
      ).toThrow();
    }
  });

  it("rejects non-absolute injected test paths", () => {
    expect(() =>
      readBundledRuntimeIdentity(
        { TDW_HOST_BUNDLE_IDENTITY: JSON.stringify(identity) },
        { nodePath: "runtime/bin/node", daemonPath: "host/daemon-bundle.mjs" },
      ),
    ).toThrow();
  });
});
