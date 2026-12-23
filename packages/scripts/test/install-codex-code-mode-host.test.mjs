import { describe, expect, it } from "vitest";
import {
  buildInstallPlan,
  companionPathForAppServer,
  officialCodeModeHostArchiveUrl,
  parseArgs,
  resolveOfficialCodeModeHostTarget,
} from "../../../scripts/install-codex-code-mode-host.mjs";

describe("install-codex-code-mode-host", () => {
  it("places the companion beside the App Server", () => {
    expect(
      companionPathForAppServer(
        "/tmp/build/codex-engine-target/debug/codex-app-server",
      ),
    ).toBe(
      "/tmp/build/codex-engine-target/debug/codex-code-mode-host",
    );
  });

  it("uses the official exact-version archive for Mac and Linux musl", () => {
    expect(
      officialCodeModeHostArchiveUrl("0.153.4", "aarch64-apple-darwin"),
    ).toBe(
      "https://github.com/openai/codex/releases/download/rust-v0.153.4/codex-code-mode-host-aarch64-apple-darwin.tar.gz",
    );
    expect(
      officialCodeModeHostArchiveUrl("0.153.4", "x86_64-unknown-linux-musl"),
    ).toBe(
      "https://github.com/openai/codex/releases/download/rust-v0.153.4/codex-code-mode-host-x86_64-unknown-linux-musl.tar.gz",
    );
  });

  it("maps this product's Hosts onto official triples", () => {
    expect(resolveOfficialCodeModeHostTarget("darwin", "arm64")).toBe(
      "aarch64-apple-darwin",
    );
    expect(resolveOfficialCodeModeHostTarget("linux", "x64")).toBe(
      "x86_64-unknown-linux-musl",
    );
    expect(() =>
      resolveOfficialCodeModeHostTarget("linux", "ia32"),
    ).toThrow("No official codex-code-mode-host target");
  });

  it("prints a plan that names the archive member Codex ships", () => {
    const parsed = parseArgs([
      "--app-server-path",
      "/opt/codex/codex-app-server",
      "--version",
      "0.153.4",
      "--target",
      "x86_64-unknown-linux-musl",
      "--print-plan",
    ]);
    const plan = buildInstallPlan({
      appServerPath: parsed.appServerPath,
      version: parsed.version,
      target: parsed.target,
    });
    expect(plan.archiveMember).toBe(
      "codex-code-mode-host-x86_64-unknown-linux-musl",
    );
    expect(plan.dest).toBe("/opt/codex/codex-code-mode-host");
    expect(plan.versionMarker).toBe("/opt/codex/codex-code-mode-host.version");
  });
});
