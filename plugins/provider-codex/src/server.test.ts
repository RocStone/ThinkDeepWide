import { describe, expect, it } from "vitest";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "../server.js";
import { CODEX_ACCOUNT_CHANGED_CHANNEL } from "./account-rpc.js";

const PLUGIN_ID = "provider-codex";

function hostRecord(
  id: string,
  status: "connected" | "disconnected" = "connected",
  name = id,
) {
  return {
    id,
    name,
    type: "persistent" as const,
    status,
    maxPermissionMode: "full" as const,
    lastSeenAt: null,
    lastRejectedProtocolVersion: null,
    createdAt: 1,
    updatedAt: 1,
  };
}

function account(email: string) {
  return {
    account: { type: "chatgpt" as const, email, planType: "plus" },
    requiresOpenaiAuth: true,
  };
}

async function setup() {
  const hosts = [
    hostRecord("host-a", "connected", "Laptop"),
    hostRecord("host-b", "connected", "Studio"),
  ];
  const calls: Array<{ method: string; hostId: string; input: unknown }> = [];
  const fake = createFakePluginHost({
    pluginId: PLUGIN_ID,
    sdk: { hosts: { list: async () => hosts } },
    experimental_callHostRpc: async (call) => {
      calls.push({
        method: call.method,
        hostId: call.hostId,
        input: call.input,
      });
      if (call.method === "account/read") {
        return call.hostId === "host-a"
          ? { account: null, requiresOpenaiAuth: true }
          : account("studio@example.com");
      }
      if (call.method === "account/login/start") {
        return {
          type: "chatgpt",
          authUrl: "https://auth.example.test/login?opaque=1",
          loginId: `login-${call.hostId}`,
        };
      }
      if (call.method === "account/login/cancel") return { status: "canceled" };
      if (call.method === "account/logout") return {};
      throw new Error(`Unexpected host RPC method ${call.method}`);
    },
  });
  await plugin(fake.bb);
  return { ...fake, calls, hosts };
}

describe("Codex account settings RPC", () => {
  it("keeps account calls on the selected Host and switches isolation explicitly", async () => {
    const fake = await setup();
    await expect(
      fake.harness.callRpc("status.get", { hostId: null }),
    ).resolves.toMatchObject({
      selectedHostId: "host-a",
      account: null,
    });

    await expect(
      fake.harness.callRpc("account.login.start", { hostId: "host-a" }),
    ).resolves.toMatchObject({
      hostId: "host-a",
      login: { loginId: "login-host-a" },
    });
    expect(fake.calls.at(-1)).toMatchObject({
      method: "account/login/start",
      hostId: "host-a",
      input: { type: "chatgpt" },
    });

    await expect(
      fake.harness.callRpc("host.select", { hostId: "host-b" }),
    ).resolves.toMatchObject({
      selectedHostId: "host-b",
      account: { type: "chatgpt", email: "studio@example.com" },
    });
    await expect(
      fake.harness.callRpc("account.logout", { hostId: "host-b" }),
    ).resolves.toMatchObject({
      selectedHostId: "host-b",
      account: { type: "chatgpt" },
    });
    expect(fake.calls.at(-1)?.hostId).toBe("host-b");
  });

  it("keeps a client's explicit Host when another client changes the default", async () => {
    const fake = await setup();
    await fake.harness.callRpc("host.select", { hostId: "host-b" });
    await expect(
      fake.harness.callRpc("status.get", { hostId: "host-a" }),
    ).resolves.toMatchObject({ selectedHostId: "host-a", account: null });
    await expect(
      fake.harness.callRpc("account.logout", { hostId: "host-a" }),
    ).resolves.toMatchObject({ selectedHostId: "host-a" });
    expect(fake.calls.at(-1)?.hostId).toBe("host-a");
  });

  it("publishes native login completion without exposing auth URL data", async () => {
    const fake = await setup();
    await fake.harness.behavior.experimental_emitHostSignal(
      "host-a",
      "account/login/completed",
      {
        loginId: "login-host-a",
        success: false,
        error: "authorization failed",
      },
    );
    expect(fake.harness.realtimeSignals).toContainEqual({
      channel: CODEX_ACCOUNT_CHANGED_CHANNEL,
      payload: {
        hostId: "host-a",
        kind: "login-completed",
        loginId: "login-host-a",
        success: false,
        error: "authorization failed",
      },
    });
    expect(
      fake.harness.realtimeSignals.some((signal) =>
        JSON.stringify(signal.payload).includes("auth.example"),
      ),
    ).toBe(false);
  });
});
