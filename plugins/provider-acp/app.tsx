import { useEffect, useMemo, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_useAppLocale,
  useRpc,
  type StandardSchemaV1InferOutput,
} from "@get-bb/plugin-sdk/app";
import type {
  grokAuthRpcContract,
  grokAuthViewSchema,
} from "./src/contract.js";

type GrokAuthView = StandardSchemaV1InferOutput<typeof grokAuthViewSchema>;
type GrokAuthHost = GrokAuthView["hosts"][number];

type UiMessages = {
  title: string;
  description: string;
  loading: string;
  retry: string;
  noHosts: string;
  host: string;
  online: string;
  offline: string;
  signedIn: string;
  signedInAs: (email: string) => string;
  waiting: string;
  failed: string;
  unavailable: string;
  notChecked: string;
  notSignedIn: string;
  openPrompt: string;
  openAuthorization: string;
  submitCode: string;
  codePlaceholder: string;
  cancelLogin: string;
  signOut: string;
  signIn: string;
  sharedWarning: string;
  noActiveLogin: string;
};

const MESSAGES: Record<"en" | "zh-Hans", UiMessages> = {
  en: {
    title: "Grok account",
    description:
      "Sign in to the modified Grok engine from ThinkDeepWide. Authorization opens in your browser; ThinkDeepWide never asks for or enters your password.",
    loading: "Loading Grok account status…",
    retry: "Retry",
    noHosts: "No ThinkDeepWide hosts are available.",
    host: "Host",
    online: "online",
    offline: "offline",
    signedIn: "Signed in",
    signedInAs: (email) => `Signed in as ${email}`,
    waiting: "Waiting for authorization",
    failed: "Login failed",
    unavailable: "Grok engine unavailable",
    notChecked: "Select this Host to check Grok status",
    notSignedIn: "Not signed in",
    openPrompt:
      "Open the authorization page, complete the sign-in, then return here.",
    openAuthorization: "Open authorization page",
    submitCode: "Submit code",
    codePlaceholder: "Authorization code",
    cancelLogin: "Cancel login",
    signOut: "Sign out",
    signIn: "Sign in with Grok",
    sharedWarning:
      "Signing out changes the shared Grok account on this host. It also affects the official Grok client and other processes that use the same GROK_HOME.",
    noActiveLogin: "There is no active Grok login.",
  },
  "zh-Hans": {
    title: "Grok 账号",
    description:
      "从 ThinkDeepWide 登录修改版 Grok 引擎。授权页面会在浏览器中打开；ThinkDeepWide 不会索要或代填密码。",
    loading: "正在加载 Grok 账号状态…",
    retry: "重试",
    noHosts: "没有可用的 ThinkDeepWide Host。",
    host: "Host",
    online: "在线",
    offline: "离线",
    signedIn: "已登录",
    signedInAs: (email) => `已登录：${email}`,
    waiting: "等待授权",
    failed: "登录失败",
    unavailable: "Grok 引擎不可用",
    notChecked: "请选择此 Host 检查 Grok 状态",
    notSignedIn: "未登录",
    openPrompt: "请打开授权页面完成登录，然后返回这里。",
    openAuthorization: "打开授权页面",
    submitCode: "提交代码",
    codePlaceholder: "授权代码",
    cancelLogin: "取消登录",
    signOut: "退出登录",
    signIn: "使用 Grok 登录",
    sharedWarning:
      "退出登录会修改此 Host 共享的 Grok 账号，也会影响官方 Grok 客户端和其他使用同一个 GROK_HOME 的进程。",
    noActiveLogin: "当前没有正在进行的 Grok 登录。",
  },
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stateLabel(host: GrokAuthHost, messages: UiMessages): string {
  if (host.connection === "disconnected") return messages.offline;
  switch (host.status.state) {
    case "authenticated":
      return host.status.email === null
        ? messages.signedIn
        : messages.signedInAs(host.status.email);
    case "authorizing":
      return messages.waiting;
    case "error":
      return messages.failed;
    case "unavailable":
      return messages.unavailable;
    case "unknown":
      return messages.notChecked;
    default:
      return messages.notSignedIn;
  }
}

function GrokAuthSettings() {
  const rpc = useRpc<typeof grokAuthRpcContract>();
  const locale = experimental_useAppLocale() === "zh-Hans" ? "zh-Hans" : "en";
  const messages = MESSAGES[locale];
  const [view, setView] = useState<GrokAuthView | null>(null);
  const [hostId, setHostId] = useState<string>("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const selectedHostRef = useRef<string>("");
  const requestRevisionRef = useRef(0);
  const actionRevisionRef = useRef(0);

  const applyView = (next: GrokAuthView): void => {
    setView(next);
    setMessage(null);
    const current = selectedHostRef.current;
    const selected = next.hosts.some((host) => host.id === current);
    if (!selected) {
      const firstConnected = next.hosts.find(
        (host) => host.connection === "connected",
      );
      const nextId = firstConnected?.id ?? next.hosts[0]?.id ?? "";
      selectedHostRef.current = nextId;
      setHostId(nextId);
    }
  };

  const refresh = async (): Promise<void> => {
    const revision = ++requestRevisionRef.current;
    const next = await rpc.call("grokAuth.get", {
      hostId: selectedHostRef.current === "" ? null : selectedHostRef.current,
    });
    if (revision !== requestRevisionRef.current) return;
    applyView(next);
  };

  useEffect(() => {
    let active = true;
    const revision = ++requestRevisionRef.current;
    void rpc
      .call("grokAuth.get", { hostId: null })
      .then((next) => {
        if (!active || revision !== requestRevisionRef.current) return;
        applyView(next);
      })
      .catch((error: unknown) => {
        if (active && revision === requestRevisionRef.current)
          setMessage(errorText(error));
      });
    return () => {
      active = false;
    };
  }, [rpc]);

  const selectedHost = useMemo(
    () => view?.hosts.find((host) => host.id === hostId) ?? null,
    [hostId, view],
  );

  useEffect(() => {
    if (selectedHost?.status.state !== "authorizing") return;
    const timer = window.setInterval(() => {
      void refresh().catch((error: unknown) => {
        if (selectedHostRef.current === hostId) setMessage(errorText(error));
      });
    }, 1_200);
    return () => window.clearInterval(timer);
  }, [hostId, selectedHost?.status.state]);

  async function call(
    method:
      | "grokAuth.start"
      | "grokAuth.submitCode"
      | "grokAuth.cancel"
      | "grokAuth.logout",
    input: { hostId: string; code?: string },
  ): Promise<void> {
    if (input.hostId === "") return;
    const revision = ++actionRevisionRef.current;
    const requestedHostId = input.hostId;
    setBusy(true);
    setMessage(null);
    try {
      const next =
        method === "grokAuth.submitCode"
          ? await rpc.call(method, {
              hostId: input.hostId,
              code: input.code ?? "",
            })
          : await rpc.call(method, { hostId: input.hostId });
      if (
        revision === actionRevisionRef.current &&
        selectedHostRef.current === requestedHostId
      ) {
        requestRevisionRef.current += 1;
        applyView(next);
        setCode("");
      }
    } catch (error) {
      if (
        revision === actionRevisionRef.current &&
        selectedHostRef.current === requestedHostId
      ) {
        setMessage(errorText(error));
      }
    } finally {
      if (
        revision === actionRevisionRef.current &&
        selectedHostRef.current === requestedHostId
      ) {
        setBusy(false);
      }
    }
  }

  if (view === null) {
    return (
      <div className="space-y-2 text-sm">
        {message === null ? <p role="status">{messages.loading}</p> : null}
        {message !== null ? (
          <>
            <p className="text-destructive" role="alert">
              {message}
            </p>
            <button
              type="button"
              className="rounded-md border border-border px-3 py-2"
              onClick={() => {
                setMessage(null);
                void refresh().catch((error: unknown) =>
                  setMessage(errorText(error)),
                );
              }}
            >
              {messages.retry}
            </button>
          </>
        ) : null}
      </div>
    );
  }

  const canUseHost = selectedHost?.connection === "connected";
  const authorizing = selectedHost?.status.state === "authorizing";
  const codeEntry =
    authorizing && selectedHost.status.mode?.includes("device") === true;

  return (
    <section className="space-y-4 text-sm" aria-label={messages.title}>
      <div>
        <h3 className="font-medium">{messages.title}</h3>
        <p className="text-muted-foreground">{messages.description}</p>
      </div>

      {view.hosts.length === 0 ? (
        <p className="rounded-md border border-border p-3" role="status">
          {messages.noHosts}
        </p>
      ) : (
        <>
          <label className="grid gap-1">
            <span className="font-medium">{messages.host}</span>
            <select
              aria-label="Grok host"
              className="rounded-md border border-border bg-background px-3 py-2"
              value={hostId}
              onChange={(event) => {
                const nextId = event.target.value;
                requestRevisionRef.current += 1;
                actionRevisionRef.current += 1;
                selectedHostRef.current = nextId;
                setHostId(nextId);
                setCode("");
                setMessage(null);
                setBusy(false);
              }}
            >
              {view.hosts.map((host) => (
                <option key={host.id} value={host.id}>
                  {host.name} (
                  {host.connection === "connected"
                    ? messages.online
                    : messages.offline}
                  )
                </option>
              ))}
            </select>
          </label>

          {selectedHost !== null ? (
            <div className="space-y-3 rounded-md border border-border p-3">
              <p role="status">{stateLabel(selectedHost, messages)}</p>
              {selectedHost.status.message !== null ? (
                <p className="text-destructive" role="alert">
                  {selectedHost.status.message}
                </p>
              ) : null}
              {selectedHost.status.authUrl !== null ? (
                <div className="space-y-2">
                  <p>{messages.openPrompt}</p>
                  <a
                    className="inline-flex rounded-md border border-border px-3 py-2 underline"
                    href={selectedHost.status.authUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {messages.openAuthorization}
                  </a>
                  <p className="break-all text-xs text-muted-foreground">
                    {selectedHost.status.authUrl}
                  </p>
                </div>
              ) : null}
              {codeEntry ? (
                <div className="flex gap-2">
                  <input
                    aria-label="Grok authorization code"
                    className="min-w-0 flex-1 rounded-md border border-border px-3 py-2"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    placeholder={messages.codePlaceholder}
                  />
                  <button
                    type="button"
                    className="rounded-md border border-border px-3 py-2 disabled:opacity-50"
                    disabled={busy || code.trim() === ""}
                    onClick={() =>
                      void call("grokAuth.submitCode", {
                        hostId,
                        code: code.trim(),
                      })
                    }
                  >
                    {messages.submitCode}
                  </button>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {selectedHost.status.state === "authenticated" ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {messages.sharedWarning}
                    </p>
                    <button
                      type="button"
                      className="rounded-md border border-border px-3 py-2 disabled:opacity-50"
                      disabled={busy || !canUseHost}
                      onClick={() => void call("grokAuth.logout", { hostId })}
                    >
                      {messages.signOut}
                    </button>
                  </div>
                ) : null}
                {authorizing ? (
                  <button
                    type="button"
                    className="rounded-md border border-border px-3 py-2 disabled:opacity-50"
                    disabled={busy}
                    onClick={() => void call("grokAuth.cancel", { hostId })}
                  >
                    {messages.cancelLogin}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="rounded-md border border-border px-3 py-2 disabled:opacity-50"
                    disabled={
                      busy ||
                      !canUseHost ||
                      selectedHost.status.state === "authenticated"
                    }
                    onClick={() => void call("grokAuth.start", { hostId })}
                  >
                    {messages.signIn}
                  </button>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}
      {message !== null ? (
        <p className="text-destructive" role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}

export default definePluginApp((app) => {
  app.slots.settingsSection({
    id: "grok-account",
    component: GrokAuthSettings,
  });
});
