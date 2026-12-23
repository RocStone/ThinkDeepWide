// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";

const app = await loadPluginApp(() => import("./app"));

afterEach(cleanup);

function view(hosts: unknown[]) {
  return { hosts };
}

function host(
  id: string,
  state:
    | "authenticated"
    | "unauthenticated"
    | "authorizing"
    | "error"
    | "unavailable",
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    name: id === "host-1" ? "Laptop" : "Studio",
    connection: "connected",
    status: {
      state,
      engineAvailable: state !== "unavailable",
      email: state === "authenticated" ? "user@example.com" : null,
      authUrl: null,
      mode: null,
      requestSeq: null,
      message: null,
      ...overrides,
    },
  };
}

describe("Grok account settings", () => {
  it("starts login on the selected host and exposes the authorization URL", async () => {
    let current = view([
      host("host-1", "unauthenticated"),
      host("host-2", "unauthenticated"),
    ]);
    const slot = renderSlot(
      app.settingsSections[0]!,
      {},
      {
        rpc: {
          "grokAuth.get": () => current,
          "grokAuth.start": ({ hostId }: { hostId: string }) => {
            current = view([
              host(hostId, "authorizing", {
                requestSeq: 1,
                authUrl: "https://auth.example.test/device",
                mode: "device_code",
              }),
              host("host-2", "unauthenticated"),
            ]);
            return current;
          },
          "grokAuth.submitCode": () => current,
          "grokAuth.cancel": () => current,
          "grokAuth.logout": () => current,
        },
      },
    );

    fireEvent.click(
      await slot.findByRole("button", { name: "Sign in with Grok" }),
    );
    await waitFor(() => {
      expect(
        slot
          .getByRole("link", { name: "Open authorization page" })
          .getAttribute("href"),
      ).toBe("https://auth.example.test/device");
    });
    expect(
      slot.getByRole("textbox", { name: "Grok authorization code" }),
    ).toBeTruthy();
    expect(slot.getByRole("button", { name: "Cancel login" })).toBeTruthy();
    expect(slot.rpcCalls).toContainEqual({
      method: "grokAuth.start",
      input: { hostId: "host-1" },
    });
  });

  it("keeps host account state separate when switching hosts", async () => {
    let current = view([
      host("host-1", "unauthenticated"),
      host("host-2", "authenticated"),
    ]);
    const slot = renderSlot(
      app.settingsSections[0]!,
      {},
      {
        rpc: {
          "grokAuth.get": () => current,
          "grokAuth.start": () => current,
          "grokAuth.submitCode": () => current,
          "grokAuth.cancel": () => current,
          "grokAuth.logout": ({ hostId }: { hostId: string }) => {
            current = view([
              host("host-1", "unauthenticated"),
              host(hostId, "unauthenticated"),
            ]);
            return current;
          },
        },
      },
    );

    const select = await slot.findByRole("combobox", { name: "Grok host" });
    fireEvent.change(select, { target: { value: "host-2" } });
    fireEvent.click(await slot.findByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(slot.rpcCalls).toContainEqual({
        method: "grokAuth.logout",
        input: { hostId: "host-2" },
      }),
    );
  });
});
