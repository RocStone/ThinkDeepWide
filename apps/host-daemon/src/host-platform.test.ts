import { describe, expect, it } from "vitest";
import { hostPlatformSchema } from "@bb/host-daemon-contract";
import { resolveHostPlatform } from "./host-platform.js";

describe("Host platform identity", () => {
  it("distinguishes native Windows from WSL", () => {
    expect(hostPlatformSchema.parse(resolveHostPlatform("win32", {}))).toBe(
      "win32",
    );
    expect(resolveHostPlatform("linux", { WSL_DISTRO_NAME: "Ubuntu" })).toBe(
      "wsl",
    );
    expect(resolveHostPlatform("linux", {})).toBe("linux");
    expect(resolveHostPlatform("darwin", {})).toBe("darwin");
  });
});
