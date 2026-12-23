// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginRpcResult } from "@get-bb/plugin-sdk/app";
import {
  CODEX_ACCOUNT_CHANGED_CHANNEL,
  codexAccountRpcContract,
} from "./account-rpc.js";

const app = await loadPluginApp(() => import("../app"));
afterEach(cleanup);

type Status = PluginRpcResult<(typeof codexAccountRpcContract)["status.get"]>;

const hosts: Status["hosts"] = [
  { id: "host-a", name: "Laptop", status: "connected" },
  { id: "host-b", name: "Studio", status: "connected" },
];

function status(overrides: Partial<Status> = {}): Status {
  return {
    hosts,
    selectedHostId: "host-a",
    selectedHost: hosts[0]!,
    account: null,
    requiresOpenaiAuth: true,
    pendingLogin: null,
    error: null,
    ...overrides,
  };
}

function render(
  initial: Status,
  options: {
    login?: () => unknown;
    cancel?: () => unknown;
    select?: (input: { hostId: string }) => unknown;
    logout?: () => unknown;
  } = {},
) {
  let current = initial;
  const rpcHandlers = {
    "status.get": () => current,
    "host.select": (rawInput: unknown) => {
      const input = rawInput as { hostId: string };
      current =
        (options.select?.(input) as Status | undefined) ??
        status({
          selectedHostId: input.hostId,
          selectedHost: hosts.find((host) => host.id === input.hostId)!,
          account:
            input.hostId === "host-b"
              ? {
                  type: "chatgpt" as const,
                  email: "studio@example.com",
                  planType: "plus",
                }
              : null,
        });
      return current;
    },
    "account.login.start": () =>
      options.login?.() ?? {
        hostId: current.selectedHostId,
        login: {
          type: "chatgpt" as const,
          authUrl: "https://auth.example.test/login?opaque=1",
          loginId: "login-host-a",
        },
      },
    "account.login.cancel": () =>
      options.cancel?.() ?? { hostId: "host-a", status: "canceled" as const },
    "account.logout": () => {
      current =
        (options.logout?.() as Status | undefined) ?? status({ account: null });
      return current;
    },
  };
  return renderSlot(
    app.settingsSections[0]!,
    {},
    { rpc: rpcHandlers, openUrl: () => true },
  );
}

describe("Codex account settings", () => {
  it("shows native authorization URL, supports cancel, and polls pending state", async () => {
    const slot = render(status());
    expect(await slot.findByText("Not signed in")).toBeTruthy();

    fireEvent.click(slot.getByRole("button", { name: "Sign in to Codex" }));
    expect(
      await slot.findByDisplayValue("https://auth.example.test/login?opaque=1"),
    ).toBeTruthy();
    expect(
      slot.getByRole("button", { name: "Open authorization page" }),
    ).toBeTruthy();
    fireEvent.click(slot.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        slot.queryByDisplayValue("https://auth.example.test/login?opaque=1"),
      ).toBeNull(),
    );
    expect(slot.rpcCalls).toContainEqual({
      method: "account.login.cancel",
      input: { hostId: "host-a", loginId: "login-host-a" },
    });
  });

  it("cancels a pending login before switching Host and renders the new Host account", async () => {
    const slot = render(status());
    fireEvent.click(
      await slot.findByRole("button", { name: "Sign in to Codex" }),
    );
    await slot.findByDisplayValue("https://auth.example.test/login?opaque=1");

    fireEvent.change(slot.getByRole("combobox", { name: "Codex Host" }), {
      target: { value: "host-b" },
    });
    await waitFor(() =>
      expect(slot.getByText("studio@example.com · plus")).toBeTruthy(),
    );
    expect(slot.rpcCalls).toContainEqual({
      method: "account.login.cancel",
      input: { hostId: "host-a", loginId: "login-host-a" },
    });
    expect(slot.rpcCalls).toContainEqual({
      method: "host.select",
      input: { hostId: "host-b" },
    });
  });

  it("restores a pending login when the account page is reopened", async () => {
    const slot = render(
      status({
        pendingLogin: {
          loginId: "pending-reopened",
          authUrl: "https://auth.example.test/reopened",
          expiresAt: Date.now() + 60_000,
        },
      }),
    );
    expect(
      await slot.findByDisplayValue("https://auth.example.test/reopened"),
    ).toBeTruthy();
    fireEvent.click(slot.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(slot.rpcCalls).toContainEqual({
        method: "account.login.cancel",
        input: { hostId: "host-a", loginId: "pending-reopened" },
      }),
    );
  });

  it("shows a retryable status failure without claiming the account is signed out", async () => {
    const slot = render(status({ error: "Engine initialize timed out" }));
    expect(await slot.findByText("Engine initialize timed out")).toBeTruthy();
    expect(slot.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(slot.queryByText("Not signed in")).toBeNull();
    expect(slot.queryByRole("button", { name: "Sign in to Codex" })).toBeNull();
  });

  it("requires an explicit second click before shared Host logout", async () => {
    const slot = render(
      status({
        account: {
          type: "chatgpt",
          email: "person@example.com",
          planType: "plus",
        },
      }),
    );
    fireEvent.click(await slot.findByRole("button", { name: "Sign out" }));
    expect(slot.getByText(/every Codex client/u)).toBeTruthy();
    fireEvent.click(slot.getByRole("button", { name: "Confirm sign out" }));
    await waitFor(() =>
      expect(slot.rpcCalls).toContainEqual({
        method: "account.logout",
        input: { hostId: "host-a" },
      }),
    );
  });

  it("refreshes after a native completion event and surfaces a failed login", async () => {
    const slot = render(status());
    fireEvent.click(
      await slot.findByRole("button", { name: "Sign in to Codex" }),
    );
    await slot.findByDisplayValue("https://auth.example.test/login?opaque=1");
    slot.emitRealtime(CODEX_ACCOUNT_CHANGED_CHANNEL, {
      hostId: "host-a",
      kind: "login-completed",
      loginId: "login-host-a",
      success: false,
      error: "authorization failed",
    });
    expect((await slot.findByRole("alert")).textContent).toContain(
      "authorization failed",
    );
  });

  it("exits loading and coalesces an overlapping account-updated signal during initial status.get", async () => {
    const resolvers: Array<(value: Status) => void> = [];
    const signedIn = status({
      account: {
        type: "chatgpt",
        email: "person@example.com",
        planType: "plus",
      },
    });
    const slot = renderSlot(
      app.settingsSections[0]!,
      {},
      {
        rpc: {
          "status.get": () =>
            new Promise<Status>((resolve) => {
              resolvers.push(resolve);
            }),
        },
        openUrl: () => true,
      },
    );

    expect(slot.getByText("Loading Codex account…")).toBeTruthy();
    await waitFor(() => expect(resolvers).toHaveLength(1));

    // Signal arrives before the initial status.get response completes.
    slot.emitRealtime(CODEX_ACCOUNT_CHANGED_CHANNEL, {
      hostId: "host-a",
      kind: "account-updated",
    });

    // Overlapping signal must not start a competing status.get before rev 1 resolves.
    expect(resolvers).toHaveLength(1);
    resolvers[0]!(signedIn);

    expect(await slot.findByText("person@example.com · plus")).toBeTruthy();
    expect(slot.queryByText("Loading Codex account…")).toBeNull();

    // Coalesced trailing refresh runs once after rev 1 finishes.
    await waitFor(() => expect(resolvers).toHaveLength(2));
    resolvers[1]!(signedIn);
    await waitFor(() => expect(slot.rpcCalls).toHaveLength(2));
    expect(slot.getByText("person@example.com · plus")).toBeTruthy();
    expect(slot.queryByText("Loading Codex account…")).toBeNull();
  });
});
