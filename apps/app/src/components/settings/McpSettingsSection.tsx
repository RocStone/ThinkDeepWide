import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ProviderMcpOperation,
  ProviderMcpServer,
} from "@bb/server-contract";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import {
  SettingsBadge,
  SettingsRow,
  SettingsRowList,
  SettingsSection,
  SettingsWithControl,
} from "@/components/ui/settings-section";
import { useHosts, selectPrimaryHost } from "@/hooks/queries/host-queries";
import {
  flattenMcpListPages,
  useMcpCancel,
  useMcpList,
  useMcpLogin,
  useMcpReload,
} from "@/hooks/queries/mcp-queries";
import { useSidebarNavigation } from "@/hooks/queries/sidebar-navigation-query";
import {
  useSystemConfig,
  useSystemProviders,
} from "@/hooks/queries/system-queries";
import { getMutationErrorMessage } from "@/lib/mutation-errors";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";
import { appSettingsMessage, localizeSettingsText } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";

type RuntimeStatus = NonNullable<ProviderMcpServer["runtimeStatus"]>;
type AuthStatus = ProviderMcpServer["authStatus"];
type OperationState = ProviderMcpOperation["state"];

function scopeThreadId(threadId: string | null): string | undefined {
  return threadId === null ? undefined : threadId;
}

function makeScopeKey(args: {
  hostId?: string | null;
  providerId?: string | null;
  threadId?: string | null;
}): string {
  return `${args.hostId ?? ""}:${args.providerId ?? ""}:${args.threadId ?? ""}`;
}

function runtimeStatusLabel(
  locale: Parameters<typeof appSettingsMessage>[0],
  status: ProviderMcpServer["runtimeStatus"],
): string {
  if (status === null) return appSettingsMessage(locale, "Not observed");
  const labels: Record<RuntimeStatus, string> = {
    notStarted: appSettingsMessage(locale, "Not started"),
    starting: appSettingsMessage(locale, "Starting"),
    connected: appSettingsMessage(locale, "Connected"),
    authenticationRequired: appSettingsMessage(
      locale,
      "Authentication required",
    ),
    failed: appSettingsMessage(locale, "Failed"),
    cancelled: appSettingsMessage(locale, "Cancelled"),
    disabled: appSettingsMessage(locale, "Disabled"),
  };
  return labels[status];
}

function authStatusLabel(
  locale: Parameters<typeof appSettingsMessage>[0],
  status: AuthStatus,
): string {
  const labels: Record<AuthStatus, string> = {
    unknown: appSettingsMessage(locale, "Unknown"),
    unsupported: appSettingsMessage(locale, "Unsupported"),
    notLoggedIn: appSettingsMessage(locale, "Not logged in"),
    bearerToken: appSettingsMessage(locale, "Bearer token"),
    oAuth: appSettingsMessage(locale, "OAuth"),
  };
  return labels[status];
}

function operationStateLabel(
  locale: Parameters<typeof appSettingsMessage>[0],
  state: OperationState,
): string {
  const labels: Record<OperationState, string> = {
    pending: appSettingsMessage(locale, "Pending"),
    succeeded: appSettingsMessage(locale, "Succeeded"),
    failed: appSettingsMessage(locale, "Failed"),
    cancelled: appSettingsMessage(locale, "Cancelled"),
    interrupted: appSettingsMessage(locale, "Interrupted"),
  };
  return labels[state];
}

function threadTitle(thread: {
  id: string;
  title: string | null;
  titleFallback: string | null;
}): string {
  return thread.title ?? thread.titleFallback ?? thread.id;
}

function hostStatusLabel(
  locale: Parameters<typeof appSettingsMessage>[0],
  connected: boolean,
): string {
  return appSettingsMessage(locale, connected ? "Connected" : "Offline");
}

interface McpSettingsSectionProps {
  visible?: boolean;
}

export function McpSettingsSection({
  visible = true,
}: McpSettingsSectionProps = {}) {
  const locale = useAppLocale();
  const hostsQuery = useHosts();
  const systemConfigQuery = useSystemConfig();
  const [hostId, setHostId] = useState<string | null>(null);
  const [providerId, setProviderId] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const providersQuery = useSystemProviders({
    hostId: hostId ?? "__mcp_unselected__",
    enabled: hostId !== null,
  });
  const sidebarNavigationQuery = useSidebarNavigation();
  const [authorizationUrls, setAuthorizationUrls] = useState<
    Readonly<Record<string, string>>
  >({});
  const [loginErrors, setLoginErrors] = useState<
    Readonly<Record<string, string>>
  >({});
  const [cancellingOperationIds, setCancellingOperationIds] = useState<
    ReadonlySet<string>
  >(new Set());
  const [interruptedOperations, setInterruptedOperations] = useState<
    readonly ProviderMcpOperation[]
  >([]);
  const [authoritativeOperations, setAuthoritativeOperations] = useState<
    ReadonlyMap<string, ProviderMcpOperation>
  >(new Map());
  const [reloadMessage, setReloadMessage] = useState<string | null>(null);
  const observedPendingOperations = useRef(
    new Map<string, ProviderMcpOperation>(),
  );
  const terminalOperationIds = useRef(new Set<string>());
  const lastProcessedData =
    useRef<ReturnType<typeof useMcpList>["data"]>(undefined);
  const scopeKey = `${hostId ?? ""}:${providerId ?? ""}:${threadId ?? ""}`;
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const mountedRef = useRef(true);
  const previousScopeKey = useRef(scopeKey);

  const beginScopeTransition = (nextScopeKey: string) => {
    if (scopeKeyRef.current === nextScopeKey) return;
    // Invalidate continuations before React commits the next render. A
    // resolved mutation can otherwise run between an input event and the
    // state update that changes the query key.
    scopeKeyRef.current = nextScopeKey;
    observedPendingOperations.current.clear();
    terminalOperationIds.current.clear();
    lastProcessedData.current = undefined;
    setInterruptedOperations([]);
    setAuthoritativeOperations(new Map());
    setCancellingOperationIds(new Set());
    setAuthorizationUrls({});
    setLoginErrors({});
    setReloadMessage(null);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hosts = useMemo(() => hostsQuery.data ?? [], [hostsQuery.data]);
  const primaryHostId = systemConfigQuery.data?.primaryHostId ?? null;
  useEffect(() => {
    if (hosts.length === 0) {
      if (hostId !== null) {
        beginScopeTransition(
          makeScopeKey({ hostId: null, providerId: null, threadId: null }),
        );
        setHostId(null);
        setProviderId(null);
        setThreadId(null);
      }
      return;
    }
    if (hostId === null || !hosts.some((host) => host.id === hostId)) {
      const nextHostId =
        selectPrimaryHost(hosts, primaryHostId)?.id ?? hosts[0].id;
      beginScopeTransition(
        makeScopeKey({
          hostId: nextHostId,
          providerId: null,
          threadId: null,
        }),
      );
      setHostId(nextHostId);
      setProviderId(null);
      setThreadId(null);
    }
  }, [hostId, hosts, primaryHostId]);

  useEffect(() => {
    if (previousScopeKey.current === scopeKey) return;
    previousScopeKey.current = scopeKey;
    beginScopeTransition(scopeKey);
  }, [scopeKey]);

  const selectedHost = hosts.find((host) => host.id === hostId) ?? null;
  const providers = useMemo(
    () => providersQuery.data ?? [],
    [providersQuery.data],
  );
  const selectedProvider = providers.find(
    (provider) => provider.id === providerId,
  );

  useEffect(() => {
    if (
      hostId === null ||
      providersQuery.data === undefined ||
      systemConfigQuery.data === undefined ||
      (providerId !== null &&
        providers.some((provider) => provider.id === providerId))
    ) {
      return;
    }
    const configuredProviderId =
      systemConfigQuery.data.generalSettings.defaultProviderId;
    const nextProviderId =
      (configuredProviderId !== null &&
      providers.some((provider) => provider.id === configuredProviderId)
        ? configuredProviderId
        : providers[0]?.id) ?? null;
    beginScopeTransition(
      makeScopeKey({
        hostId,
        providerId: nextProviderId,
        threadId: null,
      }),
    );
    setProviderId(nextProviderId);
    setThreadId(null);
  }, [
    hostId,
    providerId,
    providers,
    providersQuery.data,
    systemConfigQuery.data,
  ]);

  const threadOptions = useMemo(() => {
    const navigation = sidebarNavigationQuery.data;
    if (navigation === undefined || hostId === null) return [];
    const threads = [
      ...navigation.projects.flatMap((project) => project.threads),
      ...navigation.personalProject.threads,
    ];
    return threads
      .filter(
        (thread) =>
          thread.environmentHostId === hostId &&
          thread.providerId === providerId &&
          thread.archivedAt === null,
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [hostId, providerId, sidebarNavigationQuery.data]);

  useEffect(() => {
    if (
      threadId !== null &&
      !threadOptions.some((thread) => thread.id === threadId)
    ) {
      beginScopeTransition(
        makeScopeKey({ hostId, providerId, threadId: null }),
      );
      setThreadId(null);
    }
  }, [hostId, providerId, threadId, threadOptions]);

  const mcpQuery = useMcpList({
    hostId,
    providerId,
    threadId,
    enabled: hostId !== null,
    visible,
  });
  const mcpList = flattenMcpListPages(mcpQuery.data?.pages);
  const loginMutation = useMcpLogin();
  const cancelMutation = useMcpCancel();
  const reloadMutation = useMcpReload();

  const recordAuthoritativeOperation = (operation: ProviderMcpOperation) => {
    if (operation.state !== "pending") {
      observedPendingOperations.current.delete(operation.id);
      terminalOperationIds.current.add(operation.id);
    }
    setAuthoritativeOperations((previous) => {
      const existing = previous.get(operation.id);
      if (
        existing !== undefined &&
        existing.state !== "pending" &&
        operation.state === "pending"
      ) {
        return previous;
      }
      const next = new Map(previous);
      next.set(operation.id, operation);
      return next;
    });
  };

  useEffect(() => {
    if (
      !mountedRef.current ||
      !mcpQuery.isSuccess ||
      mcpQuery.isFetching ||
      !mcpList.supported ||
      mcpQuery.data === lastProcessedData.current
    ) {
      return;
    }
    lastProcessedData.current = mcpQuery.data;

    const currentOperations = new Map(
      mcpList.operations.map((operation) => [operation.id, operation]),
    );
    const terminalOperationIdsToClear = new Set<string>();
    for (const operation of mcpList.operations) {
      if (operation.state === "pending") {
        if (!terminalOperationIds.current.has(operation.id)) {
          observedPendingOperations.current.set(operation.id, operation);
        }
      } else {
        observedPendingOperations.current.delete(operation.id);
        terminalOperationIds.current.add(operation.id);
        terminalOperationIdsToClear.add(operation.id);
      }
    }
    setAuthoritativeOperations((previous) => {
      let next: Map<string, ProviderMcpOperation> | null = null;
      for (const operation of mcpList.operations) {
        if (previous.get(operation.id)?.state === "pending") {
          next ??= new Map(previous);
          next.delete(operation.id);
        }
      }
      return next ?? previous;
    });
    const observedOperationIds = new Set(
      mcpList.operations.map((operation) => operation.id),
    );
    if (observedOperationIds.size > 0) {
      setInterruptedOperations((previous) => {
        const next = previous.filter(
          (operation) => !observedOperationIds.has(operation.id),
        );
        return next.length === previous.length ? previous : next;
      });
    }
    const missingPending: ProviderMcpOperation[] = [];
    for (const [operationId, operation] of observedPendingOperations.current) {
      if (!currentOperations.has(operationId) && !mcpQuery.hasNextPage) {
        missingPending.push({ ...operation, state: "interrupted" });
        observedPendingOperations.current.delete(operationId);
        terminalOperationIdsToClear.add(operationId);
      }
    }
    if (terminalOperationIdsToClear.size > 0) {
      setCancellingOperationIds((previous) => {
        let next: Set<string> | null = null;
        for (const operationId of terminalOperationIdsToClear) {
          if (previous.has(operationId)) {
            next ??= new Set(previous);
            next.delete(operationId);
          }
        }
        return next ?? previous;
      });
    }
    if (missingPending.length > 0 && !mcpQuery.hasNextPage) {
      setInterruptedOperations((previous) => {
        const seen = new Set(previous.map((operation) => operation.id));
        return [
          ...previous,
          ...missingPending.filter((operation) => !seen.has(operation.id)),
        ];
      });
    }
  }, [
    mcpList.operations,
    mcpList.supported,
    mcpQuery.data,
    mcpQuery.hasNextPage,
    mcpQuery.isFetching,
    mcpQuery.isSuccess,
  ]);

  const canOperate = hostId !== null && providerId !== null;
  const reloadPending =
    reloadMutation.isPending &&
    makeScopeKey(reloadMutation.variables ?? {}) === scopeKey;

  const startLogin = async (serverName: string) => {
    if (!canOperate || hostId === null) return;
    const requestScopeKey = scopeKey;
    const isCurrentRequest = () =>
      mountedRef.current && scopeKeyRef.current === requestScopeKey;
    setLoginErrors((previous) => {
      const next = { ...previous };
      delete next[serverName];
      return next;
    });
    setInterruptedOperations((previous) =>
      previous.filter((operation) => operation.serverName !== serverName),
    );
    try {
      const result = await loginMutation.mutateAsync({
        hostId,
        providerId,
        threadId: scopeThreadId(threadId),
        name: serverName,
      });
      if (!isCurrentRequest()) return;
      if (!result.supported) {
        setLoginErrors((previous) => ({
          ...previous,
          [serverName]: appSettingsMessage(
            locale,
            "This provider does not support MCP servers.",
          ),
        }));
        return;
      }
      setAuthorizationUrls((previous) => ({
        ...previous,
        [result.operation.id]: result.authorizationUrl,
      }));
      recordAuthoritativeOperation(result.operation);
      void mcpQuery
        .refetch()
        .then((refreshed) => {
          if (
            !isCurrentRequest() ||
            !refreshed.isSuccess ||
            refreshed.isFetching
          )
            return;
          const list = flattenMcpListPages(refreshed.data?.pages);
          if (
            !list.supported ||
            list.nextCursor !== null ||
            list.operations.some(
              (operation) => operation.id === result.operation.id,
            )
          )
            return;
          setAuthoritativeOperations((previous) => {
            if (previous.get(result.operation.id)?.state !== "pending")
              return previous;
            const next = new Map(previous);
            next.set(result.operation.id, {
              ...result.operation,
              state: "interrupted",
            });
            return next;
          });
        })
        .catch(() => undefined);
    } catch (error) {
      if (!isCurrentRequest()) return;
      setLoginErrors((previous) => ({
        ...previous,
        [serverName]: getMutationErrorMessage({
          error,
          fallbackMessage: appSettingsMessage(locale, "Could not start login."),
        }),
      }));
    }
  };

  const cancelLogin = async (operation: ProviderMcpOperation) => {
    if (!canOperate || hostId === null) return;
    const requestScopeKey = scopeKey;
    const isCurrentRequest = () =>
      mountedRef.current && scopeKeyRef.current === requestScopeKey;
    setCancellingOperationIds((previous) => {
      const next = new Set(previous);
      next.add(operation.id);
      return next;
    });
    try {
      const result = await cancelMutation.mutateAsync({
        hostId,
        providerId,
        threadId: scopeThreadId(threadId),
        operationId: operation.id,
      });
      if (!isCurrentRequest()) return;
      if (result.supported) {
        recordAuthoritativeOperation(result.operation);
      }
      void mcpQuery.refetch().catch(() => undefined);
    } catch (error) {
      if (!isCurrentRequest()) return;
      setLoginErrors((previous) => ({
        ...previous,
        [operation.serverName]: getMutationErrorMessage({
          error,
          fallbackMessage: appSettingsMessage(
            locale,
            "Could not cancel login.",
          ),
        }),
      }));
      setCancellingOperationIds((previous) => {
        const next = new Set(previous);
        next.delete(operation.id);
        return next;
      });
    }
  };

  const reloadConfiguration = async () => {
    if (!canOperate || hostId === null) return;
    const requestScopeKey = scopeKey;
    const isCurrentRequest = () =>
      mountedRef.current && scopeKeyRef.current === requestScopeKey;
    setReloadMessage(null);
    try {
      const result = await reloadMutation.mutateAsync({
        hostId,
        providerId,
        threadId: scopeThreadId(threadId),
      });
      if (!isCurrentRequest()) return;
      setReloadMessage(
        result.supported
          ? appSettingsMessage(
              locale,
              "MCP configuration reloaded for {count} threads.",
              {
                count: result.reloadedThreadCount,
              },
            )
          : appSettingsMessage(
              locale,
              "This provider does not support MCP servers.",
            ),
      );
      void mcpQuery.refetch().catch(() => undefined);
    } catch (error) {
      if (!isCurrentRequest()) return;
      setReloadMessage(
        getMutationErrorMessage({
          error,
          fallbackMessage: appSettingsMessage(
            locale,
            "Could not reload MCP configuration.",
          ),
        }),
      );
    }
  };

  const operationsById = new Map<string, ProviderMcpOperation>();
  for (const operation of mcpList.operations) {
    operationsById.set(operation.id, operation);
  }
  for (const operation of interruptedOperations) {
    if (!operationsById.has(operation.id)) {
      operationsById.set(operation.id, operation);
    }
  }
  for (const operation of authoritativeOperations.values()) {
    const observedOperation = operationsById.get(operation.id);
    if (
      observedOperation === undefined ||
      operation.state !== "pending" ||
      observedOperation.state === "pending" ||
      observedOperation.state === "interrupted"
    ) {
      operationsById.set(operation.id, operation);
    }
  }
  const operations = [...operationsById.values()];
  const operationsByServer = new Map<string, ProviderMcpOperation[]>();
  for (const operation of operations) {
    const current = operationsByServer.get(operation.serverName) ?? [];
    current.push(operation);
    operationsByServer.set(operation.serverName, current);
  }

  return (
    <SettingsSection
      title={appSettingsMessage(locale, "MCP servers")}
      description={appSettingsMessage(
        locale,
        "Manage Model Context Protocol servers on each Host.",
      )}
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 px-2.5 text-xs"
          disabled={!canOperate || reloadPending}
          onClick={() => void reloadConfiguration()}
        >
          <Icon name="RotateCcw" className="size-3.5" aria-hidden />
          {reloadPending
            ? appSettingsMessage(locale, "Reloading MCP configuration…")
            : appSettingsMessage(locale, "Reload MCP configuration")}
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="space-y-3">
          <SettingsWithControl
            label={appSettingsMessage(locale, "Host")}
            description={
              selectedHost === null
                ? appSettingsMessage(locale, "No Host available.")
                : hostStatusLabel(locale, selectedHost.status === "connected")
            }
          >
            <select
              aria-label={appSettingsMessage(locale, "Select a Host")}
              className="h-8 min-w-48 max-w-full rounded-md border border-border bg-card px-2 text-sm"
              disabled={hostsQuery.isLoading || hosts.length === 0}
              value={hostId ?? ""}
              onChange={(event) => {
                const nextHostId = event.target.value || null;
                beginScopeTransition(
                  makeScopeKey({
                    hostId: nextHostId,
                    providerId: null,
                    threadId: null,
                  }),
                );
                setHostId(nextHostId);
                setProviderId(null);
                setThreadId(null);
              }}
            >
              <option value="">
                {appSettingsMessage(locale, "Select a Host")}
              </option>
              {hosts.map((host) => (
                <option key={host.id} value={host.id}>
                  {host.name} ·{" "}
                  {hostStatusLabel(locale, host.status === "connected")}
                </option>
              ))}
            </select>
          </SettingsWithControl>

          <SettingsWithControl label={appSettingsMessage(locale, "Provider")}>
            <select
              aria-label={appSettingsMessage(locale, "Select a provider")}
              className="h-8 min-w-48 max-w-full rounded-md border border-border bg-card px-2 text-sm"
              disabled={!canOperate || providersQuery.isLoading}
              value={providerId ?? ""}
              onChange={(event) => {
                const nextProviderId = event.target.value;
                beginScopeTransition(
                  makeScopeKey({
                    hostId,
                    providerId: nextProviderId,
                    threadId: null,
                  }),
                );
                setProviderId(nextProviderId);
                setThreadId(null);
              }}
            >
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {localizeSettingsText(locale, provider.displayName)}
                  {provider.available === false
                    ? ` · ${appSettingsMessage(locale, "Unsupported")}`
                    : ""}
                </option>
              ))}
            </select>
            {selectedProvider === undefined && providerId !== null ? (
              <p className="mt-1 text-xs text-warning-text">
                {appSettingsMessage(
                  locale,
                  "This provider does not support MCP servers.",
                )}
              </p>
            ) : null}
          </SettingsWithControl>

          <SettingsWithControl
            label={appSettingsMessage(locale, "Thread")}
            description={appSettingsMessage(
              locale,
              threadId === null
                ? "Default Host scope reads configuration and authentication; runtime status is not observed."
                : "Runtime status is only observed for a selected thread.",
            )}
          >
            <select
              aria-label={appSettingsMessage(locale, "Select a thread")}
              className="h-8 min-w-48 max-w-full rounded-md border border-border bg-card px-2 text-sm"
              disabled={!canOperate || sidebarNavigationQuery.isLoading}
              value={threadId ?? ""}
              onChange={(event) => {
                const nextThreadId = event.target.value || null;
                beginScopeTransition(
                  makeScopeKey({ hostId, providerId, threadId: nextThreadId }),
                );
                setThreadId(nextThreadId);
              }}
            >
              <option value="">
                {appSettingsMessage(locale, "Host configuration")}
              </option>
              {threadOptions.map((thread) => (
                <option key={thread.id} value={thread.id}>
                  {threadTitle(thread)}
                </option>
              ))}
            </select>
          </SettingsWithControl>
        </div>

        {reloadMessage ? (
          <p className="text-xs text-subtle-foreground" role="status">
            {reloadMessage}
          </p>
        ) : null}

        {!canOperate ? (
          <p className="text-sm text-muted-foreground">
            {appSettingsMessage(
              locale,
              "Choose a Host and provider to inspect MCP servers.",
            )}
          </p>
        ) : mcpQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">
            {appSettingsMessage(locale, "Loading MCP servers…")}
          </p>
        ) : mcpQuery.isError && mcpQuery.data === undefined ? (
          <div className="space-y-2">
            <p className="text-sm text-destructive">
              {appSettingsMessage(locale, "Could not load MCP servers.")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void mcpQuery.refetch()}
            >
              {appSettingsMessage(locale, "Retry")}
            </Button>
          </div>
        ) : !mcpList.supported ? (
          <p className="text-sm text-muted-foreground">
            {appSettingsMessage(
              locale,
              "This provider does not support MCP servers.",
            )}
          </p>
        ) : mcpList.servers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {appSettingsMessage(locale, "No MCP servers configured.")}
          </p>
        ) : (
          <SettingsRowList>
            {mcpList.servers.map((server) => {
              const serverOperations =
                operationsByServer.get(server.name) ?? [];
              const pendingOperation = serverOperations.find(
                (operation) => operation.state === "pending",
              );
              const loginPending =
                loginMutation.isPending &&
                makeScopeKey(loginMutation.variables ?? {}) === scopeKey &&
                loginMutation.variables?.name === server.name;
              const canLogin =
                server.authStatus === "notLoggedIn" ||
                server.authStatus === "unknown";
              return (
                <SettingsRow
                  key={server.name}
                  className="items-start gap-4 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="min-w-0 truncate font-medium text-foreground">
                        {server.name}
                      </span>
                      {server.pluginId ? (
                        <SettingsBadge>{server.pluginId}</SettingsBadge>
                      ) : null}
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle-foreground/75">
                      <span>
                        {appSettingsMessage(locale, "Authentication")}:{" "}
                        {authStatusLabel(locale, server.authStatus)}
                      </span>
                      <span>
                        {appSettingsMessage(locale, "Runtime status")}:{" "}
                        {runtimeStatusLabel(locale, server.runtimeStatus)}
                      </span>
                      <span>
                        {appSettingsMessage(locale, "Tools")}:{" "}
                        {server.toolNames.length}
                      </span>
                      <span>
                        {appSettingsMessage(locale, "Resources")}:{" "}
                        {server.resourceCount}
                      </span>
                      <span>
                        {appSettingsMessage(locale, "Templates")}:{" "}
                        {server.resourceTemplateCount}
                      </span>
                    </div>
                    {loginErrors[server.name] ? (
                      <p className="text-xs text-destructive" role="alert">
                        {loginErrors[server.name]}
                      </p>
                    ) : null}
                  </div>
                  {pendingOperation ? (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      {authorizationUrls[pendingOperation.id] ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => {
                            const authorizationUrl =
                              authorizationUrls[pendingOperation.id];
                            if (authorizationUrl)
                              openUrlInExternalBrowser(authorizationUrl);
                          }}
                        >
                          {appSettingsMessage(
                            locale,
                            "Open authorization page",
                          )}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {loginPending
                            ? appSettingsMessage(
                                locale,
                                "Waiting for authorization…",
                              )
                            : appSettingsMessage(
                                locale,
                                "Authorization link unavailable after refresh. Start login again.",
                              )}
                        </span>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={cancellingOperationIds.has(
                          pendingOperation.id,
                        )}
                        onClick={() => void cancelLogin(pendingOperation)}
                      >
                        {cancellingOperationIds.has(pendingOperation.id)
                          ? appSettingsMessage(locale, "Cancelling…")
                          : appSettingsMessage(locale, "Cancel login")}
                      </Button>
                    </div>
                  ) : canLogin ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 px-2.5 text-xs"
                      disabled={loginPending}
                      onClick={() => void startLogin(server.name)}
                    >
                      {loginPending
                        ? appSettingsMessage(
                            locale,
                            "Waiting for authorization…",
                          )
                        : appSettingsMessage(locale, "Log in")}
                    </Button>
                  ) : null}
                </SettingsRow>
              );
            })}
          </SettingsRowList>
        )}

        {operations.length > 0 ? (
          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="text-sm font-medium text-foreground">
              {appSettingsMessage(locale, "Operation")}
            </h3>
            <div className="space-y-2">
              {operations.map((operation) => {
                const isInterrupted = operation.state === "interrupted";
                const authorizationUrl = authorizationUrls[operation.id];
                return (
                  <div
                    key={operation.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-foreground">
                        {operation.serverName}
                      </span>
                      <span className="ml-2 text-subtle-foreground/75">
                        {operationStateLabel(locale, operation.state)}
                      </span>
                      {operation.error &&
                      (operation.state === "failed" ||
                        operation.state === "interrupted") ? (
                        <span className="ml-2 text-destructive">
                          {appSettingsMessage(
                            locale,
                            "Operation failed: {error}",
                            {
                              error: operation.error,
                            },
                          )}
                        </span>
                      ) : null}
                      {isInterrupted ? (
                        <span className="ml-2 text-warning-text">
                          {appSettingsMessage(
                            locale,
                            "Operation interrupted. Try again.",
                          )}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {operation.state === "pending" && authorizationUrl ? (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-7 px-1 text-xs"
                          onClick={() =>
                            openUrlInExternalBrowser(authorizationUrl)
                          }
                        >
                          {appSettingsMessage(
                            locale,
                            "Open authorization page",
                          )}
                        </Button>
                      ) : null}
                      {operation.state === "pending" ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-1 text-xs"
                          disabled={cancellingOperationIds.has(operation.id)}
                          onClick={() => void cancelLogin(operation)}
                        >
                          {cancellingOperationIds.has(operation.id)
                            ? appSettingsMessage(locale, "Cancelling…")
                            : appSettingsMessage(locale, "Cancel login")}
                        </Button>
                      ) : isInterrupted ||
                        operation.state === "failed" ||
                        operation.state === "cancelled" ? (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-7 px-1 text-xs"
                          onClick={() => void startLogin(operation.serverName)}
                        >
                          {appSettingsMessage(locale, "Retry login")}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {mcpQuery.hasNextPage ? (
          <Button
            type="button"
            variant="ghost"
            className="h-9 w-full text-sm font-normal text-muted-foreground"
            disabled={mcpQuery.isFetchingNextPage}
            onClick={() => void mcpQuery.fetchNextPage()}
          >
            {mcpQuery.isFetchingNextPage
              ? appSettingsMessage(locale, "Loading…")
              : appSettingsMessage(locale, "Load more")}
          </Button>
        ) : null}
      </div>
    </SettingsSection>
  );
}
