import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { codexExtensionKinds } from "./src/extension-kinds.js";
import { CODEX_NATIVE_ROOTS_DECLARATION } from "./src/native-roots.js";
import {
  CODEX_ACCOUNT_CHANGED_CHANNEL,
  codexAccountHostContract,
  codexAccountHostSignals,
  codexAccountRpcContract,
  type CodexAccountHostSummary,
  type CodexAccountSettingsStatus,
} from "./src/account-rpc.js";

const SELECTED_HOST_KEY = "account.selectedHostId";

function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(
      /((?:access|refresh|id)[_-]?token|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/giu,
      "$1=[redacted]",
    )
    .replace(/https?:\/\/[^\s)]+/giu, "[URL redacted]");
}

export default function plugin(bb: BbPluginApi) {
  const accountHost = bb.hosts.experimental_client({
    contract: codexAccountHostContract,
    experimental_signals: codexAccountHostSignals,
  });

  const availableHosts = async (): Promise<CodexAccountHostSummary[]> =>
    (await bb.sdk.hosts.list()).map(({ id, name, status }) => ({
      id,
      name,
      status,
    }));

  async function selectedHostId(
    hosts: readonly CodexAccountHostSummary[],
  ): Promise<string | null> {
    const stored = await bb.storage.kv.get<string>(SELECTED_HOST_KEY);
    if (stored !== undefined && hosts.some((host) => host.id === stored)) {
      return stored;
    }
    return (
      hosts.find((host) => host.status === "connected")?.id ??
      hosts[0]?.id ??
      null
    );
  }

  async function readStatus(
    requestedHostId: string | null = null,
  ): Promise<CodexAccountSettingsStatus> {
    const hosts = await availableHosts();
    const hostId = requestedHostId ?? (await selectedHostId(hosts));
    const selectedHost = hosts.find((host) => host.id === hostId) ?? null;
    if (selectedHost === null) {
      return {
        hosts,
        selectedHostId: null,
        selectedHost: null,
        account: null,
        requiresOpenaiAuth: true,
        pendingLogin: null,
        error: "No Host is enrolled for Codex.",
      };
    }
    if (selectedHost.status !== "connected") {
      return {
        hosts,
        selectedHostId: selectedHost.id,
        selectedHost,
        account: null,
        requiresOpenaiAuth: true,
        pendingLogin: null,
        error:
          "This Host is disconnected. Select a connected Host to manage Codex.",
      };
    }
    try {
      const account = await accountHost.call(
        "account/read",
        {},
        { hostId: selectedHost.id },
      );
      return {
        hosts,
        selectedHostId: selectedHost.id,
        selectedHost,
        account: account.account ?? null,
        requiresOpenaiAuth: account.requiresOpenaiAuth,
        pendingLogin: account.pendingLogin ?? null,
        error: null,
      };
    } catch (error) {
      return {
        hosts,
        selectedHostId: selectedHost.id,
        selectedHost,
        account: null,
        requiresOpenaiAuth: true,
        pendingLogin: null,
        error: publicError(error),
      };
    }
  }

  async function requireConnectedHost(hostId: string) {
    const hosts = await availableHosts();
    const host = hosts.find((candidate) => candidate.id === hostId);
    if (host === undefined)
      throw new Error("Selected Codex Host was not found.");
    if (host.status !== "connected") {
      throw new Error("Selected Codex Host is disconnected.");
    }
    return host;
  }

  bb.rpc.register(codexAccountRpcContract, {
    "status.get": ({ hostId }) => readStatus(hostId),
    async "host.select"({ hostId }) {
      const hosts = await availableHosts();
      if (!hosts.some((host) => host.id === hostId)) {
        throw new Error("Selected Codex Host was not found.");
      }
      await bb.storage.kv.set(SELECTED_HOST_KEY, hostId);
      return readStatus(hostId);
    },
    async "account.login.start"({ hostId }) {
      await requireConnectedHost(hostId);
      const login = await accountHost.call(
        "account/login/start",
        { type: "chatgpt" },
        { hostId },
      );
      return { hostId, login };
    },
    async "account.login.cancel"({ hostId, loginId }) {
      await requireConnectedHost(hostId);
      const result = await accountHost.call(
        "account/login/cancel",
        { loginId },
        { hostId },
      );
      return { hostId, status: result.status };
    },
    async "account.logout"({ hostId }) {
      await requireConnectedHost(hostId);
      await accountHost.call("account/logout", null, { hostId });
      return readStatus(hostId);
    },
  });

  const removeLoginSignal = accountHost.experimental_onSignal(
    "account/login/completed",
    ({ hostId, payload }) => {
      bb.realtime.publish(CODEX_ACCOUNT_CHANGED_CHANNEL, {
        hostId,
        kind: "login-completed",
        loginId: payload.loginId ?? null,
        success: payload.success,
        error: payload.error ?? null,
      });
    },
  );
  const removeAccountSignal = accountHost.experimental_onSignal(
    "account/updated",
    ({ hostId }) => {
      bb.realtime.publish(CODEX_ACCOUNT_CHANGED_CHANNEL, {
        hostId,
        kind: "account-updated",
      });
    },
  );
  bb.onDispose(() => {
    removeLoginSignal();
    removeAccountSignal();
  });

  bb.experimental_aiServices.register({
    id: "codex",
    displayName: "Codex (ChatGPT account or API key)",
    kinds: ["inference", "voice"],
  });

  bb.settings.define({
    memoryEnabled: {
      type: "boolean",
      label: "Codex memory",
      description:
        "Allow Codex to recall existing memories and generate new memories from bb threads.",
      default: true,
    },
    subagentsDisabled: {
      type: "boolean",
      label: "Disable provider subagents",
      description:
        "Prevent Codex from starting native subagents so agents use bb for delegation.",
      default: false,
    },
  });

  bb.providers.register({
    id: "codex",
    displayName: "Modified Codex",
    icon: "./icons/codex.svg",
    strings: {
      signInHint:
        "Open Settings → Modified Codex and sign in from this app.",
      expiredHint:
        "Your Modified Codex session expired. Open Settings → Modified Codex and sign in again.",
      installUrl: "https://developers.openai.com/codex/cli",
      brandPrefix: "GPT-",
    },
    models: { scope: "host" },
    ...CODEX_NATIVE_ROOTS_DECLARATION,
    maintenance: { health: true, usage: true, installation: true },
    capabilities: {
      supportsServiceTier: true,
      supportsNativeUserQuestion: false,
      fork: "checkpoint",
      supportsManualCompaction: true,
      supportsThreadArchive: true,
      supportsThreadRename: true,
      permissionModes: ["accept-edits", "auto", "full"],
      reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
    },
    reasoningLevels: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "Extra High" },
      { id: "max", label: "Max" },
      {
        id: "ultra",
        label: "Ultra",
        description: "Max effort plus automatic task delegation.",
      },
    ],
    serviceTiers: [
      { id: "default", label: "Default" },
      { id: "fast", label: "Fast" },
    ],
    composerActions: ["plan", "goal"],
    deriveProviderOptions(context) {
      return {
        memoryEnabled: context.settings.memoryEnabled !== false,
        providerSubagentsEnabled: context.settings.subagentsDisabled !== true,
      };
    },
    extensionKinds: codexExtensionKinds,
  });
}
