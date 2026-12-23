import { useCallback, useEffect, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_useAppLocale,
  useBbNavigate,
  useRealtime,
  useRpc,
  type PluginRpcResult,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@bb/shared-ui/button";
import { Input } from "@bb/shared-ui/input";
import {
  CODEX_ACCOUNT_CHANGED_CHANNEL,
  codexAccountRpcContract,
} from "./src/account-rpc.js";

type AccountSettingsStatus = PluginRpcResult<
  (typeof codexAccountRpcContract)["status.get"]
>;
type LoginStart = PluginRpcResult<
  (typeof codexAccountRpcContract)["account.login.start"]
>;

interface PendingLogin {
  hostId: string;
  loginId: string;
  authUrl: string;
  expiresAt: number;
}

interface AccountChangedEvent {
  hostId?: unknown;
  kind?: unknown;
  loginId?: unknown;
  success?: unknown;
  error?: unknown;
}

import { CODEX_ACCOUNT_LOGIN_TTL_MS as LOGIN_TTL_MS } from "./src/account-contract.js";

const MESSAGES = {
  en: {
    title: "Codex account",
    description:
      "Choose a Host, then complete ChatGPT authorization in your browser. Credentials stay on the selected Host.",
    loading: "Loading Codex account…",
    retry: "Retry",
    host: "Host",
    noHosts: "No Hosts",
    noHost: "Enroll a Host to manage its Codex account.",
    disconnected: (name: string) =>
      `${name} is disconnected. Select a connected Host to continue.`,
    current: "Current account",
    notSignedIn: "Not signed in",
    finish: "Finish signing in to Codex",
    openPrompt:
      "Open the authorization page in your browser, then return here.",
    expires: (minutes: number, seconds: string) =>
      `This link expires in ${minutes}:${seconds}.`,
    open: "Open authorization page",
    cancel: "Cancel",
    signIn: "Sign in to Codex",
    signInAgain: "Sign in again",
    signOut: "Sign out",
    confirmSignOut: "Confirm sign out",
    sharedWarning: (name: string) =>
      `Signing out removes the Codex credentials from ${name} for every Codex client using that Host's shared Codex home.`,
    couldNotOpen: "Could not open the Codex authorization page.",
    expired: "The Codex authorization link expired. Start again to retry.",
    loginFailed: "Codex login failed. Start again to retry.",
  },
  "zh-Hans": {
    title: "Codex 账号",
    description:
      "选择要登录的主机，然后在浏览器中完成 ChatGPT 授权。账号凭据保存在所选主机上。",
    loading: "正在加载 Codex 账号…",
    retry: "重试",
    host: "Host",
    noHosts: "没有可用的 Host",
    noHost: "请先注册 Host，才能管理 Codex 账号。",
    disconnected: (name: string) => `${name} 已断开连接，请选择已连接的 Host。`,
    current: "当前账号",
    notSignedIn: "未登录",
    finish: "完成 Codex 登录",
    openPrompt: "请在浏览器中打开授权页面完成登录，然后返回这里。",
    expires: (minutes: number, seconds: string) =>
      `授权链接将在 ${minutes}:${seconds} 后过期。`,
    open: "打开授权页面",
    cancel: "取消",
    signIn: "登录 Codex",
    signInAgain: "重新登录",
    signOut: "退出登录",
    confirmSignOut: "确认退出登录",
    sharedWarning: (name: string) =>
      `退出登录会移除 ${name} 的 Codex 凭据，并影响使用该 Host 共享 Codex 目录的所有 Codex 客户端。`,
    couldNotOpen: "无法打开 Codex 授权页面。",
    expired: "Codex 授权链接已过期，请重新开始。",
    loginFailed: "Codex 登录失败，请重新开始。",
  },
} as const;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function accountDescription(
  account: AccountSettingsStatus["account"],
): string | null {
  if (account === null) return null;
  if (account.type === "chatgpt") {
    const identity = account.email ?? "ChatGPT account";
    return account.planType === "unknown"
      ? identity
      : `${identity} · ${account.planType}`;
  }
  if (account.type === "apiKey") return "OpenAI API key";
  return "Amazon Bedrock account";
}

function isAccountChangedEvent(value: unknown): value is AccountChangedEvent {
  return typeof value === "object" && value !== null;
}

function CodexAccountSettings() {
  const rpc = useRpc<typeof codexAccountRpcContract>();
  const navigate = useBbNavigate();
  const locale = experimental_useAppLocale() === "zh-Hans" ? "zh-Hans" : "en";
  const messages = MESSAGES[locale];
  const requestRevisionRef = useRef(0);
  const actionRevisionRef = useRef(0);
  const selectedHostRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const refreshInFlightRef = useRef(false);
  const queuedRefreshRef = useRef(false);
  const [status, setStatus] = useState<AccountSettingsStatus | null>(null);
  const [pendingLogin, setPendingLogin] = useState<PendingLogin | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh =
    useCallback(async (): Promise<AccountSettingsStatus | null> => {
      const revision = ++requestRevisionRef.current;
      refreshInFlightRef.current = true;
      try {
        const next = await rpc.call("status.get", {
          hostId: selectedHostRef.current,
        });
        if (!mountedRef.current || revision !== requestRevisionRef.current)
          return null;
        setStatus(next);
        selectedHostRef.current = next.selectedHostId;
        if (next.selectedHostId !== null && next.pendingLogin !== null) {
          setPendingLogin({
            hostId: next.selectedHostId,
            ...next.pendingLogin,
          });
        }
        setError(null);
        return next;
      } catch (loadError) {
        if (mountedRef.current && revision === requestRevisionRef.current)
          setError(errorMessage(loadError));
        return null;
      } finally {
        if (revision === requestRevisionRef.current) {
          refreshInFlightRef.current = false;
          if (mountedRef.current) {
            setLoading(false);
            if (queuedRefreshRef.current) {
              queuedRefreshRef.current = false;
              void refresh();
            }
          }
        }
      }
    }, [rpc]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useRealtime(CODEX_ACCOUNT_CHANGED_CHANNEL, (payload) => {
    if (!isAccountChangedEvent(payload)) return;
    const login = pendingLogin;
    if (
      login !== null &&
      payload.hostId === login.hostId &&
      payload.kind === "login-completed" &&
      (payload.loginId === null || payload.loginId === login.loginId)
    ) {
      const loginError =
        payload.success === false
          ? typeof payload.error === "string" && payload.error.length > 0
            ? payload.error
            : messages.loginFailed
          : null;
      queuedRefreshRef.current = false;
      setPendingLogin(null);
      void refresh().then(() => {
        if (loginError !== null) setError(loginError);
      });
      return;
    }
    if (refreshInFlightRef.current) {
      queuedRefreshRef.current = true;
      return;
    }
    void refresh();
  });

  useEffect(() => {
    if (pendingLogin === null) return;
    const update = () =>
      setSecondsLeft(
        Math.max(0, Math.ceil((pendingLogin.expiresAt - Date.now()) / 1_000)),
      );
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, [pendingLogin]);

  const cancelLogin = useCallback(
    async (login: PendingLogin | null = pendingLogin): Promise<void> => {
      if (login === null) return;
      try {
        await rpc.call("account.login.cancel", {
          hostId: login.hostId,
          loginId: login.loginId,
        });
      } catch (cancelError) {
        setError(errorMessage(cancelError));
      } finally {
        setPendingLogin(null);
      }
    },
    [pendingLogin, rpc],
  );

  useEffect(() => {
    if (pendingLogin === null) return;
    let cancelled = false;
    let timer: number | null = null;
    const poll = async () => {
      const next = await refresh();
      if (cancelled) return;
      if (
        next?.selectedHostId === pendingLogin.hostId &&
        next.account !== null
      ) {
        setPendingLogin(null);
        return;
      }
      timer = window.setTimeout(() => void poll(), 2_000);
    };
    timer = window.setTimeout(() => void poll(), 2_000);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [pendingLogin, refresh]);

  useEffect(() => {
    if (pendingLogin === null) return;
    const timeout = window.setTimeout(
      () => {
        setError(messages.expired);
        void cancelLogin(pendingLogin);
      },
      Math.max(0, pendingLogin.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [cancelLogin, messages.expired, pendingLogin]);

  async function selectHost(hostId: string): Promise<void> {
    const actionRevision = ++actionRevisionRef.current;
    queuedRefreshRef.current = false;
    requestRevisionRef.current += 1;
    selectedHostRef.current = hostId;
    if (pendingLogin !== null) await cancelLogin(pendingLogin);
    setBusy("host");
    setError(null);
    try {
      const next = await rpc.call("host.select", { hostId });
      if (actionRevision !== actionRevisionRef.current) return;
      setStatus(next);
      selectedHostRef.current = next.selectedHostId;
      setConfirmLogout(false);
    } catch (selectError) {
      if (actionRevision === actionRevisionRef.current)
        setError(errorMessage(selectError));
    } finally {
      if (actionRevision === actionRevisionRef.current) setBusy(null);
    }
  }

  async function startLogin(): Promise<void> {
    const hostId = status?.selectedHostId;
    if (hostId === null || hostId === undefined) return;
    const actionRevision = ++actionRevisionRef.current;
    setBusy("login");
    setError(null);
    try {
      const started: LoginStart = await rpc.call("account.login.start", {
        hostId,
      });
      if (
        actionRevision !== actionRevisionRef.current ||
        selectedHostRef.current !== hostId
      )
        return;
      setPendingLogin({
        hostId: started.hostId,
        loginId: started.login.loginId,
        authUrl: started.login.authUrl,
        expiresAt: Date.now() + LOGIN_TTL_MS,
      });
    } catch (startError) {
      if (actionRevision === actionRevisionRef.current)
        setError(errorMessage(startError));
    } finally {
      if (actionRevision === actionRevisionRef.current) setBusy(null);
    }
  }

  async function logout(): Promise<void> {
    const hostId = status?.selectedHostId;
    if (hostId === null || hostId === undefined) return;
    const actionRevision = ++actionRevisionRef.current;
    queuedRefreshRef.current = false;
    requestRevisionRef.current += 1;
    setBusy("logout");
    setError(null);
    try {
      const next = await rpc.call("account.logout", { hostId });
      if (
        actionRevision !== actionRevisionRef.current ||
        selectedHostRef.current !== hostId
      )
        return;
      setStatus(next);
      setConfirmLogout(false);
    } catch (logoutError) {
      if (actionRevision === actionRevisionRef.current)
        setError(errorMessage(logoutError));
    } finally {
      if (actionRevision === actionRevisionRef.current) setBusy(null);
    }
  }

  if (loading && status === null) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {messages.loading}
      </p>
    );
  }

  if (status === null) {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-destructive" role="alert">
          {error ?? messages.loading}
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setLoading(true);
            void refresh();
          }}
        >
          {messages.retry}
        </Button>
      </div>
    );
  }

  const selectedHost = status?.selectedHost ?? null;
  const selectedConnected = selectedHost?.status === "connected";
  const accountLabel = accountDescription(status?.account ?? null);
  const accountUnavailable =
    status?.error !== null && status?.error !== undefined;

  return (
    <div className="w-full space-y-5">
      <div>
        <h3 className="text-sm font-medium text-foreground">
          {messages.title}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {messages.description}
        </p>
      </div>

      <label className="block space-y-1.5 text-sm">
        <span className="text-foreground">{messages.host}</span>
        <select
          aria-label="Codex Host"
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
          value={status?.selectedHostId ?? ""}
          disabled={busy !== null || status?.hosts.length === 0}
          onChange={(event) => void selectHost(event.target.value)}
        >
          {status?.hosts.length === 0 ? (
            <option value="">{messages.noHosts}</option>
          ) : null}
          {status?.hosts.map((host) => (
            <option key={host.id} value={host.id}>
              {host.name} · {host.status}
            </option>
          ))}
        </select>
      </label>

      {error !== null ? (
        <div
          className="rounded-md border border-destructive/40 bg-surface-destructive px-3 py-2 text-sm text-destructive-text"
          role="alert"
        >
          {error}
        </div>
      ) : accountUnavailable ? (
        <div className="rounded-md border border-border bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
          {status?.error}
        </div>
      ) : null}

      {selectedHost === null ? (
        <p className="text-sm text-muted-foreground">{messages.noHost}</p>
      ) : !selectedConnected ? (
        <p className="text-sm text-muted-foreground">
          {messages.disconnected(selectedHost.name)}
        </p>
      ) : accountUnavailable ? (
        <Button type="button" variant="outline" onClick={() => void refresh()}>
          {messages.retry}
        </Button>
      ) : (
        <div className="space-y-4">
          <div className="rounded-md border border-border bg-muted/20 px-3 py-3">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              {messages.current}
            </p>
            <p className="mt-1 text-sm font-medium text-foreground">
              {accountLabel ?? messages.notSignedIn}
            </p>
          </div>

          {pendingLogin !== null ? (
            <div className="space-y-3 rounded-md border border-border px-3 py-3">
              <p className="text-sm font-medium text-foreground">
                {messages.finish}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {messages.openPrompt}{" "}
                {messages.expires(
                  Math.floor(secondsLeft / 60),
                  String(secondsLeft % 60).padStart(2, "0"),
                )}
              </p>
              <Input
                aria-label="Codex authorization URL"
                value={pendingLogin.authUrl}
                readOnly
              />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (!navigate.openUrl(pendingLogin.authUrl)) {
                      setError(messages.couldNotOpen);
                    }
                  }}
                >
                  {messages.open}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => void cancelLogin()}
                >
                  {messages.cancel}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                disabled={busy !== null}
                onClick={() => void startLogin()}
              >
                {accountLabel === null ? messages.signIn : messages.signInAgain}
              </Button>
              {accountLabel !== null ? (
                confirmLogout ? (
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={busy !== null}
                    onClick={() => void logout()}
                  >
                    {messages.confirmSignOut}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => setConfirmLogout(true)}
                  >
                    {messages.signOut}
                  </Button>
                )
              ) : null}
            </div>
          )}

          {accountLabel !== null ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {messages.sharedWarning(selectedHost.name)}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.settingsSection({
    id: "account",
    component: CodexAccountSettings,
  });
});
