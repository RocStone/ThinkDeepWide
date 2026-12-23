import { describe, expect, it } from "vitest";
import { planSshHostBind } from "./host-binding.js";

describe("planSshHostBind", () => {
  it("creates a host named after the SSH alias", () => {
    expect(
      planSshHostBind({
        alias: "dev-box",
        primaryHostId: "host_mac",
        hosts: [{ id: "host_mac", name: "MacBook" }],
      }),
    ).toEqual({ kind: "create", name: "dev-box" });
  });

  it("reuses a host that already has the alias name", () => {
    expect(
      planSshHostBind({
        alias: "dev-box",
        primaryHostId: "host_mac",
        hosts: [
          { id: "host_mac", name: "MacBook" },
          { id: "host_devbox", name: "dev-box" },
        ],
      }),
    ).toEqual({ kind: "reuse", hostId: "host_devbox" });
  });

  it("creates a separate host when one unrelated remote host exists", () => {
    expect(
      planSshHostBind({
        alias: "dev-box",
        primaryHostId: "host_mac",
        hosts: [
          { id: "host_mac", name: "MacBook" },
          { id: "host_gbrep44r87", name: "janus0-p180" },
        ],
      }),
    ).toEqual({ kind: "create", name: "dev-box" });
  });
});
