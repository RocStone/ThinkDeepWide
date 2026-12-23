import { createRequire } from "node:module";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

const previousConfig = process.env.ROC_MACOS_SIGNING_CONFIG;
process.env.ROC_MACOS_SIGNING_CONFIG = resolve(
  process.cwd(),
  "test/fixtures/macos-signing.json",
);
const signing: {
  resolveIdentity(options: { discover: boolean }): {
    identityHash: string;
    teamIdentifier: string;
  };
  verifyBundle(
    path: string,
    id: string,
    run: (...args: unknown[]) => string,
  ): void;
} = createRequire(resolve(process.cwd(), "package.json"))(
  "./scripts/verify-macos-signing.cjs",
);

if (previousConfig === undefined) delete process.env.ROC_MACOS_SIGNING_CONFIG;
else process.env.ROC_MACOS_SIGNING_CONFIG = previousConfig;
const identity = signing.resolveIdentity({ discover: false });

describe("macOS signing boundary", () => {
  it.each([
    "com.thinkdeepwide.app",
    "com.thinkdeepwide.app.dev",
    "com.thinkdeepwide.app.nightly",
  ])("requires the pinned Apple certificate and team for %s", (appId) => {
    const run = vi.fn(
      () =>
        'designated => identifier "com.thinkdeepwide.app" and certificate leaf = H"test"',
    );
    signing.verifyBundle("/fixture app/Product.app", appId, run);
    expect(run.mock.calls[0]).toEqual([
      "/usr/bin/codesign",
      [
        "--verify",
        "--deep",
        "--strict",
        "-R",
        `=identifier "${appId}" and certificate leaf = H"${identity.identityHash}" and anchor apple generic and certificate leaf[subject.OU] = "${identity.teamIdentifier}"`,
        "/fixture app/Product.app",
      ],
      expect.any(Object),
    ]);
    expect(() =>
      signing.verifyBundle("/fixture.app", "other.app", run),
    ).toThrow("Unexpected");
  });

  it("propagates invalid signature errors and rejects build-specific identity", () => {
    expect(() =>
      signing.verifyBundle("/fixture.app", "com.thinkdeepwide.app", () => {
        throw new Error("certificate mismatch");
      }),
    ).toThrow("certificate mismatch");
    expect(() =>
      signing.verifyBundle(
        "/fixture.app",
        "com.thinkdeepwide.app",
        () => 'designated => cdhash H"123"',
      ),
    ).toThrow("build-specific");
  });
});
