import { useEffect, useMemo, useState } from "react";
import "@bb/shared-ui/icon-extended";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { AppLocale, Host, PermissionMode } from "@bb/domain";
import { RETRY_ACTION_ICON } from "@bb/domain/update-state";
import type { HostPlatform } from "@bb/host-daemon-contract";
import { Button } from "@bb/shared-ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { Icon } from "@bb/shared-ui/icon";
import type { SshConnection } from "@bb/server-contract";
import { cn } from "@bb/shared-ui/lib/utils";
import { ResourceRowDetailChevron } from "@bb/shared-ui/resource-list";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@bb/shared-ui/tooltip";
import { AddMachineDialog } from "@/components/dialogs/AddMachineDialog";
import { ConfirmDeleteDialog } from "@/components/dialogs/ConfirmDeleteDialog";
import { appToast } from "@/components/ui/app-toast";
import { MachineStatusDot } from "@/components/machines/MachineStatusDot";
import { MachineRenameDialog } from "@/components/settings/MachineRenameDialog";
import {
  SettingsBadge,
  SettingsRow,
  SettingsRowList,
  SettingsSection,
} from "@/components/ui/settings-section";
import {
  useRemoveHost,
  useRenameHost,
  useRetryHostUpdate,
} from "@/hooks/mutations/host-mutations";
import {
  invalidateHostListQueries,
  invalidateSshConnectionQueries,
} from "@/hooks/cache-owners/mutation-cache-effects";
import { useHosts } from "@/hooks/queries/host-queries";
import { useSidebarNavigation } from "@/hooks/queries/sidebar-navigation-query";
import { useSystemConfig } from "@/hooks/queries/system-queries";
import { useHostDaemon } from "@/hooks/useHostDaemon";
import { sdk } from "@/lib/sdk";
import { getSettingsMachineRoutePath } from "@/lib/route-paths";
import { PERMISSION_MODE_OPTIONS } from "@/lib/permission-mode-options";
import { getMutationErrorMessage } from "@/lib/mutation-errors";
import { formatRelativeTime } from "@/lib/relative-time";
import { appSettingsMessage, localizeSettingsText } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import {
  formatSshHostProgress,
  sshHostIsPreparing,
  sshProgressRefetchIntervalMs,
} from "@/lib/ssh-host-progress";
import {
  formatHostUpdateStatus,
  hostCanRetryUpdate,
} from "@/lib/host-update-status";

const PERMISSION_MODE_PRESENTATION: Record<
  PermissionMode,
  (typeof PERMISSION_MODE_OPTIONS)[number]
> = Object.fromEntries(
  PERMISSION_MODE_OPTIONS.map((option) => [option.value, option]),
) as Record<PermissionMode, (typeof PERMISSION_MODE_OPTIONS)[number]>;

const MACHINES_SECTION_DESCRIPTION =
  "Computers that can run your tasks. Pair another computer, or add an SSH host from ~/.ssh/config.";

const SSH_REMOVE_DESCRIPTION =
  "This removes {name} from ThinkDeepWide. Project folders stay on its disk. ThinkDeepWide project records on this machine are deleted, and it can't run new work until you add it again.";

const PAIRED_REMOVE_DESCRIPTION =
  "This revokes {name}'s access to this server. Project checkouts stay on its disk, but its environments become read-only history and it can't run new work until it's paired again.";

const PRIMARY_REMOVE_DISABLED_REASON =
  "ThinkDeepWide's primary machine can't be removed.";

const MACHINE_MENU_ITEM_CLASS = "min-h-9 px-2.5 py-2";

const PLATFORM_LABELS: Record<HostPlatform, string | null> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
  wsl: "WSL",
  unknown: null,
};

interface MachineRowProps {
  host: Host;
  isPrimary: boolean;
  isThisMachine: boolean;
  showPrimaryBadge: boolean;
  platformLabel: string | null;
  projectCount: number;
  now: number;
  locale: AppLocale;
  onRename: () => void;
  onRemove: () => void;
  onRetryUpdate: () => void;
  onRestartSsh?: () => void;
  sshConnection?: SshConnection;
  retryUpdatePending: boolean;
}

function MachineRow({
  host,
  isPrimary,
  isThisMachine,
  showPrimaryBadge,
  platformLabel,
  projectCount,
  now,
  locale,
  onRename,
  onRemove,
  onRetryUpdate,
  onRestartSsh,
  sshConnection,
  retryUpdatePending,
}: MachineRowProps) {
  const permission = PERMISSION_MODE_PRESENTATION[host.maxPermissionMode];
  const projectLabel = appSettingsMessage(
    locale,
    projectCount === 1 ? "{count} project" : "{count} projects",
    { count: projectCount },
  );
  const sshConnecting = sshHostIsPreparing({ host, sshConnection });
  const sshProgress = formatSshHostProgress({
    host,
    locale,
    sshConnection,
  });
  const connectionLabel =
    sshProgress ??
    (host.status === "connected"
      ? appSettingsMessage(locale, "Online")
      : host.lastSeenAt === null
        ? appSettingsMessage(locale, "Offline")
        : appSettingsMessage(locale, "Offline · last seen {time}", {
            time: formatRelativeTime({ timestamp: host.lastSeenAt, now }),
          }));
  const updateStatus = formatHostUpdateStatus(host, locale);
  const removeItem = (
    <DropdownMenuItem
      variant="destructive"
      aria-disabled={isPrimary || undefined}
      className={cn(
        MACHINE_MENU_ITEM_CLASS,
        isPrimary && "cursor-not-allowed focus:bg-transparent",
      )}
      onSelect={(event) => {
        if (isPrimary) {
          event.preventDefault();
          return;
        }
        onRemove();
      }}
    >
      <Icon name="Trash2" aria-hidden />
      <span className="min-w-0 truncate">
        {appSettingsMessage(locale, "Remove machine")}
      </span>
    </DropdownMenuItem>
  );

  return (
    <SettingsRow>
      <div
        data-machine-row
        className="group group/machine -mx-2 flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 transition-colors hover:bg-state-hover focus-within:bg-state-hover"
      >
        <Link
          to={getSettingsMachineRoutePath(host.id)}
          aria-label={appSettingsMessage(locale, "Open {name}", {
            name: host.name,
          })}
          className="flex min-w-0 flex-1 items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-sm font-medium text-foreground">
                {host.name}
              </span>
              {isThisMachine ? (
                <SettingsBadge>
                  {appSettingsMessage(locale, "This machine")}
                </SettingsBadge>
              ) : null}
              {sshConnection ? <SettingsBadge>SSH</SettingsBadge> : null}
              {showPrimaryBadge ? (
                <SettingsBadge>
                  {appSettingsMessage(locale, "Primary")}
                </SettingsBadge>
              ) : null}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-subtle-foreground/75">
              <span
                className="inline-flex min-w-0 shrink-0 items-center gap-1.5"
                aria-live="polite"
              >
                {sshConnecting ? (
                  <Icon
                    name="Loading"
                    className="size-3 animate-spin text-muted-foreground"
                    aria-hidden
                  />
                ) : (
                  <MachineStatusDot connected={host.status === "connected"} />
                )}
                <span className="min-w-0 truncate">{connectionLabel}</span>
              </span>
              {platformLabel === null ? null : (
                <span className="truncate">{platformLabel}</span>
              )}
              <span className="shrink-0">{projectLabel}</span>
              <span
                className={cn(
                  "shrink-0",
                  permission.tone === "warning" && "text-warning-text",
                )}
              >
                {localizeSettingsText(locale, permission.label)}
              </span>
              {updateStatus === null ? null : (
                <span className="min-w-0 text-warning-text">
                  {updateStatus}
                </span>
              )}
            </div>
          </div>
        </Link>
        <div className="flex shrink-0 items-center gap-1">
          <TooltipProvider delayDuration={250}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0 data-[state=open]:bg-state-active data-[state=open]:text-foreground"
                  aria-label={appSettingsMessage(locale, "{name} actions", {
                    name: host.name,
                  })}
                >
                  <Icon name="MoreHorizontal" className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-max min-w-0">
                <DropdownMenuItem
                  className={MACHINE_MENU_ITEM_CLASS}
                  onSelect={onRename}
                >
                  <Icon name="Edit" aria-hidden />
                  <span className="min-w-0 truncate">
                    {appSettingsMessage(locale, "Rename")}
                  </span>
                </DropdownMenuItem>
                {onRestartSsh ? (
                  <DropdownMenuItem
                    className={MACHINE_MENU_ITEM_CLASS}
                    onSelect={onRestartSsh}
                  >
                    <Icon name="RotateCcw" aria-hidden />
                    <span className="min-w-0 truncate">
                      {appSettingsMessage(locale, "Restart")}
                    </span>
                  </DropdownMenuItem>
                ) : null}
                {hostCanRetryUpdate(host) ? (
                  <DropdownMenuItem
                    className={MACHINE_MENU_ITEM_CLASS}
                    disabled={retryUpdatePending}
                    onSelect={onRetryUpdate}
                  >
                    <Icon name={RETRY_ACTION_ICON} aria-hidden />
                    <span className="min-w-0 truncate">
                      {retryUpdatePending
                        ? appSettingsMessage(locale, "Retrying update…")
                        : appSettingsMessage(locale, "Retry update")}
                    </span>
                  </DropdownMenuItem>
                ) : null}
                {isPrimary ? (
                  <Tooltip>
                    <TooltipTrigger asChild>{removeItem}</TooltipTrigger>
                    <TooltipContent side="left">
                      {appSettingsMessage(
                        locale,
                        PRIMARY_REMOVE_DISABLED_REASON,
                      )}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  removeItem
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </TooltipProvider>
          <ResourceRowDetailChevron />
        </div>
      </div>
    </SettingsRow>
  );
}

export function MachinesSettingsSection() {
  const systemConfig = useSystemConfig();
  const hostsQuery = useHosts();
  const queryClient = useQueryClient();
  const { localDaemonHostId, platform: localDaemonPlatform } = useHostDaemon();
  const sidebarNavigationQuery = useSidebarNavigation();
  const renameHost = useRenameHost();
  const removeHost = useRemoveHost();
  const retryHostUpdate = useRetryHostUpdate();
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addSshOpen, setAddSshOpen] = useState(false);
  const [sshAlias, setSshAlias] = useState("");
  const [renameTarget, setRenameTarget] = useState<Host | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Host | null>(null);
  const locale = useAppLocale();
  const sshQuery = useQuery({
    queryKey: ["sshConnections"],
    queryFn: () => sdk.sshConnections.list(),
    staleTime: 5_000,
    refetchInterval: (query) =>
      sshProgressRefetchIntervalMs(query.state.data?.connections),
  });
  const sshByHostId = useMemo(() => {
    const map = new Map<string, SshConnection>();
    for (const connection of sshQuery.data?.connections ?? []) {
      map.set(connection.hostId, connection);
    }
    return map;
  }, [sshQuery.data]);
  const availableAliases = sshQuery.data?.availableAliases ?? [];
  const selectedSshAlias = availableAliases.includes(sshAlias)
    ? sshAlias
    : (availableAliases[0] ?? "");
  const addSshHost = useMutation({
    mutationFn: async (alias: string) => {
      const created = await sdk.sshConnections.create({ alias });
      return sdk.sshConnections.update({ id: created.id, enabled: true });
    },
    onSuccess: async (connection) => {
      setAddSshOpen(false);
      await invalidateSshConnectionQueries({ queryClient });
      appToast.success(
        appSettingsMessage(locale, "Connecting to {name}…", {
          name: connection.alias,
        }),
      );
    },
    onError: (error) => {
      appToast.error(
        getMutationErrorMessage({
          error,
          fallbackMessage: appSettingsMessage(
            locale,
            "Failed to start SSH connection.",
          ),
        }),
      );
    },
  });
  const restartSsh = useMutation({
    mutationFn: (id: string) => sdk.sshConnections.restart({ id }),
    onSettled: () => invalidateSshConnectionQueries({ queryClient }),
  });
  useEffect(() => {
    const waiting = (sshQuery.data?.connections ?? []).some((connection) => {
      if (!connection.enabled) return false;
      const bound = hostsQuery.data?.find(
        (host) => host.id === connection.hostId,
      );
      return bound?.status !== "connected";
    });
    if (!waiting) return;
    const timer = setInterval(() => {
      invalidateHostListQueries({ queryClient });
    }, 2_000);
    return () => clearInterval(timer);
  }, [hostsQuery.data, queryClient, sshQuery.data]);

  const hosts = hostsQuery.data;
  const serverPrimaryHostId = systemConfig.data?.primaryHostId ?? null;
  const projects = sidebarNavigationQuery.data?.projects;
  const projectCountByHostId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const project of projects ?? []) {
      const hostIds = new Set(project.sources.map((source) => source.hostId));
      for (const hostId of hostIds) {
        counts.set(hostId, (counts.get(hostId) ?? 0) + 1);
      }
    }
    return counts;
  }, [projects]);

  const now = Date.now();
  const primaryHostPlatform = systemConfig.data?.primaryHostPlatform ?? null;
  const showMachineIdentityBadges = (hosts?.length ?? 0) > 1;

  return (
    <>
      <SettingsSection
        title={appSettingsMessage(locale, "Machines")}
        description={appSettingsMessage(locale, MACHINES_SECTION_DESCRIPTION)}
        action={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline">
                <Icon name="Plus" className="size-3.5" />
                {appSettingsMessage(locale, "Add a machine")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setAddDialogOpen(true)}>
                {appSettingsMessage(locale, "Pair another computer")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={availableAliases.length === 0}
                onSelect={() => {
                  setSshAlias(availableAliases[0] ?? "");
                  setAddSshOpen(true);
                }}
              >
                {appSettingsMessage(locale, "Add SSH host")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        {hosts === undefined ? (
          <p className="text-sm text-muted-foreground">
            {appSettingsMessage(locale, "Loading…")}
          </p>
        ) : hosts.length === 0 ? (
          <p className="text-sm text-subtle-foreground">
            {appSettingsMessage(locale, "No machines yet.")}
          </p>
        ) : (
          <SettingsRowList>
            {hosts.map((host) => (
              <MachineRow
                key={host.id}
                host={host}
                locale={locale}
                isPrimary={host.id === serverPrimaryHostId}
                isThisMachine={
                  showMachineIdentityBadges && host.id === localDaemonHostId
                }
                showPrimaryBadge={
                  showMachineIdentityBadges && host.id === serverPrimaryHostId
                }
                platformLabel={
                  host.id === localDaemonHostId && localDaemonPlatform !== null
                    ? PLATFORM_LABELS[localDaemonPlatform]
                    : host.id === serverPrimaryHostId &&
                        primaryHostPlatform !== null
                      ? PLATFORM_LABELS[primaryHostPlatform]
                      : null
                }
                projectCount={projectCountByHostId.get(host.id) ?? 0}
                now={now}
                onRename={() => {
                  renameHost.reset();
                  setRenameTarget(host);
                }}
                onRemove={() => {
                  removeHost.reset();
                  setRemoveTarget(host);
                }}
                sshConnection={sshByHostId.get(host.id)}
                onRestartSsh={
                  sshByHostId.get(host.id)
                    ? () => restartSsh.mutate(sshByHostId.get(host.id)!.id)
                    : undefined
                }
                onRetryUpdate={() =>
                  retryHostUpdate.mutate(host.id, {
                    onSuccess: () => {
                      appToast.success(
                        appSettingsMessage(
                          locale,
                          "Update retry requested for {name}",
                          { name: host.name },
                        ),
                      );
                    },
                  })
                }
                retryUpdatePending={
                  retryHostUpdate.isPending &&
                  retryHostUpdate.variables === host.id
                }
              />
            ))}
          </SettingsRowList>
        )}
      </SettingsSection>

      <Dialog open={addSshOpen} onOpenChange={setAddSshOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {appSettingsMessage(locale, "Add SSH host")}
            </DialogTitle>
            <DialogDescription className="space-y-2">
              <span className="block">
                {appSettingsMessage(
                  locale,
                  "This computer will appear as {name}.",
                  { name: selectedSshAlias || "remote-host" },
                )}
              </span>
              <span className="block">
                {appSettingsMessage(
                  locale,
                  "The first connection can take a few minutes while Codex and Grok are installed there. You can keep using this Mac.",
                )}
              </span>
            </DialogDescription>
          </DialogHeader>
          <label className="block space-y-1 text-sm">
            <span>{appSettingsMessage(locale, "Choose an SSH host")}</span>
            <select
              className="h-8 w-full rounded-md border border-border bg-card px-2 text-sm"
              value={selectedSshAlias}
              onChange={(event) => setSshAlias(event.target.value)}
            >
              {availableAliases.map((hostAlias) => (
                <option key={hostAlias} value={hostAlias}>
                  {hostAlias}
                </option>
              ))}
            </select>
          </label>
          <DialogFooter>
            <Button
              disabled={selectedSshAlias.length === 0 || addSshHost.isPending}
              onClick={() => addSshHost.mutate(selectedSshAlias)}
            >
              {appSettingsMessage(locale, "Add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AddMachineDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        serverUrl={systemConfig.data?.serverUrl ?? null}
      />

      <MachineRenameDialog
        target={renameTarget}
        pending={renameHost.isPending}
        errorMessage={
          renameHost.isError
            ? getMutationErrorMessage({
                error: renameHost.error,
                fallbackMessage: appSettingsMessage(
                  locale,
                  "Couldn't rename the machine.",
                ),
              })
            : null
        }
        onOpenChange={(open) => {
          if (!open && !renameHost.isPending) setRenameTarget(null);
        }}
        onRename={(host, name) =>
          renameHost.mutate(
            { hostId: host.id, name },
            { onSuccess: () => setRenameTarget(null) },
          )
        }
      />

      <ConfirmDeleteDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !removeHost.isPending) setRemoveTarget(null);
        }}
      >
        {removeTarget ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {appSettingsMessage(locale, "Remove {name}?", {
                  name: removeTarget.name,
                })}
              </DialogTitle>
              <DialogDescription>
                {appSettingsMessage(
                  locale,
                  sshByHostId.has(removeTarget.id)
                    ? SSH_REMOVE_DESCRIPTION
                    : PAIRED_REMOVE_DESCRIPTION,
                  { name: removeTarget.name },
                )}
              </DialogDescription>
            </DialogHeader>
            {removeHost.isError ? (
              <p className="text-sm text-destructive" role="alert">
                {getMutationErrorMessage({
                  error: removeHost.error,
                  fallbackMessage: appSettingsMessage(
                    locale,
                    "Couldn't remove {name}.",
                    { name: removeTarget.name },
                  ),
                })}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="destructive"
                disabled={removeHost.isPending}
                onClick={() =>
                  removeHost.mutate(removeTarget.id, {
                    onSuccess: () => setRemoveTarget(null),
                  })
                }
              >
                {appSettingsMessage(locale, "Remove machine")}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </ConfirmDeleteDialog>
    </>
  );
}
