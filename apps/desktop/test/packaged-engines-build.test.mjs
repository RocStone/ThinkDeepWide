import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  desktopEngineBuildTarget,
  resolvePackagedEngineResources,
  verifyPackagedEngineProvenance,
} from "../scripts/packaged-engines.mjs";

const roots = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
async function fixture(cpu = 0x100000c) {
  const root = await mkdtemp(join(tmpdir(), "roc-engine-artifacts-"));
  roots.push(root);
  const header = Buffer.alloc(64);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(cpu, 4);
  for (const name of [
    "codex-app-server",
    "codex-code-mode-host",
    "xai-grok-pager",
  ]) {
    await writeFile(join(root, name), header, { mode: 0o755 });
  }
  return {
    repoRoot: join(root, "checkout"),
    env: {
      BB_CODEX_APP_SERVER_PATH: join(root, "codex-app-server"),
      BB_GROK_CLI_PATH: join(root, "xai-grok-pager"),
    },
    platform: "darwin",
    arch: "arm64",
  };
}
it("packages both engines and the Codex companion outside asar with artifact identities", async () => {
  const args = await fixture();
  const result = await resolvePackagedEngineResources(args);
  expect(result.resources.map((entry) => entry.to)).toEqual([
    "engines/codex-app-server",
    "engines/codex-code-mode-host",
    "engines/xai-grok-pager",
  ]);
  expect(
    result.manifest.every(
      (entry) =>
        entry.platform === "darwin" &&
        entry.arch === "arm64" &&
        entry.sha256BeforeSigning.length === 64,
    ),
  ).toBe(true);
});
it("rejects missing artifacts before invoking electron-builder", async () => {
  const args = await fixture();
  await rm(args.env.BB_GROK_CLI_PATH);
  await expect(resolvePackagedEngineResources(args)).rejects.toThrow(
    "requires built Codex and Grok",
  );
});
it("rejects a wrong-architecture binary rather than producing an unusable app", async () => {
  await expect(
    resolvePackagedEngineResources(await fixture(0x1000007)),
  ).rejects.toThrow("packaging requires darwin-arm64");
});
it("rejects a missing companion", async () => {
  const args = await fixture();
  await rm(
    join(args.env.BB_CODEX_APP_SERVER_PATH, "..", "codex-code-mode-host"),
  );
  await expect(resolvePackagedEngineResources(args)).rejects.toThrow();
});
it("does not let one engine set masquerade as multiple build targets", () => {
  expect(
    desktopEngineBuildTarget(["--mac", "--arm64"], {
      platform: "linux",
      arch: "x64",
    }),
  ).toEqual({ platform: "darwin", arch: "arm64" });
  expect(() => desktopEngineBuildTarget(["--mac", "--win"])).toThrow(
    "one supported platform",
  );
  expect(() => desktopEngineBuildTarget(["--universal"])).toThrow(
    "one supported platform",
  );
});

it("requires the reviewed engine artifacts and an exact upstream companion", () => {
  const manifest = [
    { name: "codex-app-server", sha256BeforeSigning: "codex-hash" },
    { name: "codex-code-mode-host", sha256BeforeSigning: "helper-hash" },
    { name: "xai-grok-pager", sha256BeforeSigning: "grok-hash" },
  ];
  const builds = {
    codex: {
      engine: { upstream_commit: "upstream", modified_commit: "codex-commit" },
      artifact: {
        binary: "codex-app-server",
        sha256: "codex-hash",
        version: "1.0",
      },
      companions: [
        {
          binary: "/build/codex-code-mode-host",
          sha256: "helper-hash",
          upstream_commit: "upstream",
        },
      ],
    },
    grok: {
      engine: { modified_commit: "grok-commit" },
      artifact: {
        binary: "xai-grok-pager",
        sha256: "grok-hash",
        version: "2.0",
      },
    },
  };
  expect(verifyPackagedEngineProvenance(manifest, builds)[0]).toMatchObject({
    version: "1.0",
    modifiedCommit: "codex-commit",
  });
  expect(() =>
    verifyPackagedEngineProvenance(
      [{ name: "codex-app-server", sha256BeforeSigning: "unreviewed" }],
      builds,
    ),
  ).toThrow("does not match");
  builds.codex.companions[0].upstream_commit = "wrong-version";
  expect(() => verifyPackagedEngineProvenance(manifest, builds)).toThrow(
    "codex-code-mode-host does not match",
  );
});
