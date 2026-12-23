import { describe, expect, it } from "vitest";
import {
  assertBuildOutputUnused,
  resolveBuildOutputDirectory,
} from "../scripts/build-output-safety.mjs";
describe("packaged runtime output protection", () => {
  it("rejects output used by a running application even after its files were removed", () => {
    expect(() =>
      assertBuildOutputUnused("/tmp/release", [
        "42 /tmp/release/mac-arm64/bb.app/Contents/MacOS/bb",
      ]),
    ).toThrow("running processes 42");
  });
  it("also protects a node bridge running from the output", () => {
    expect(() =>
      assertBuildOutputUnused("/tmp/release", [
        "51 /usr/bin/node /tmp/release/app/bridge.mjs",
      ]),
    ).toThrow();
  });
  it("allows a separate output without matching a sibling prefix", () => {
    expect(() =>
      assertBuildOutputUnused("/tmp/release-new", ["42 /tmp/release/app/main"]),
    ).not.toThrow();
    expect(() =>
      assertBuildOutputUnused("/tmp/release", [
        "42 /tmp/release-other/app/main",
      ]),
    ).not.toThrow();
  });
  it("resolves explicit output overrides before inspecting processes", () => {
    expect(
      resolveBuildOutputDirectory(
        "/tmp/project",
        { directories: { output: "release" } },
        ["--config.directories.output=isolated"],
      ),
    ).toBe("/tmp/project/isolated");
    expect(
      resolveBuildOutputDirectory("/tmp/project", {}, [
        "--config.directories.output",
        "/tmp/isolated",
      ]),
    ).toBe("/tmp/isolated");
  });
  it("refuses uninspected alternate config files and missing output values", () => {
    expect(() =>
      resolveBuildOutputDirectory("/tmp/project", {}, [
        "--config",
        "custom.json",
      ]),
    ).toThrow();
    expect(() =>
      resolveBuildOutputDirectory("/tmp/project", {}, [
        "--config.directories.output",
      ]),
    ).toThrow();
  });
});
