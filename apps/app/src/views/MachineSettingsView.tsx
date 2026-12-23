import { useEffect, useMemo, useState, type ReactNode } from "react";
import "@bb/shared-ui/icon-extended";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SshConnection } from "@bb/server-contract";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { AppLocale, Host, PermissionMode } from "@bb/domain";
import type { HostPlatform } from "@bb/host-daemon-contract";
import { Button } from "@bb/shared-ui/button";
import { DialogFooter, DialogHeader, DialogTitle } from "@bb/shared-ui/dialog";
import { DialogDescription } from "@bb/shared-ui/dialog";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { Pill } from "@bb/shared-ui/pill";
import { ResourceOverflowMenu } from "@bb/shared-ui/resource-list";
import { ConfirmDeleteDialog } from "@/components/dialogs/ConfirmDeleteDialog";
import { MachineStatusDot } from "@/components/machines/MachineStatusDot";
import { PageShell } from "@/components/ui/page-shell.js";
import {
  SettingsBadge,
  SettingsRow,
  SettingsRowList,
  SettingsSection,
} from "@/components/ui/settings-section";
import { appToast } from "@/components/ui/app-toast";
import { MachineRenameDialog } from "@/components/settings/MachineRenameDialog";
import {
  useRemoveHost,
  useRenameHost,
  useRetryHostUpdate,
  useUpdateHostPermissionCeiling,
} from "@/hooks/mutations/host-mutations";
import {
  invalidateHostListQueries,
  invalidateSshConnectionQueries,
} from "@/hooks/cache-owners/mutation-cache-effects";
import { useHosts } from "@/hooks/queries/host-queries";
import { useSidebarNavigation } from "@/hooks/queries/sidebar-navigation-query";
import {
  useSystemConfig,
  useSystemProviders,
} from "@/hooks/queries/system-queries";
import { isProviderCliUpdateIssue } from "@/components/provider-cli/provider-cli-install";
import { useUpdateInventory } from "@/hooks/useUpdateInventory";
import { useHostDaemon } from "@/hooks/useHostDaemon";
import { sdk } from "@/lib/sdk";
import {
  formatHostUpdateStatus,
  hostCanRetryUpdate,
} from "@/lib/host-update-status";
import { getMutationErrorMessage } from "@/lib/mutation-errors";
import { PERMISSION_MODE_OPTIONS } from "@/lib/permission-mode-options";
import { formatRelativeTime } from "@/lib/relative-time";
import { ProviderIconMark } from "@/components/settings/ProviderIconMark";
import { getProviderIconInfo } from "@/lib/provider-icon";
import { isBundledEngineProvider } from "@/lib/bundled-engine-providers";
import { appSettingsMessage, localizeSettingsText } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import {
  formatSshHostProgress,
  sshHostIsPreparing,
  sshProgressRefetchIntervalMs,
} from "@/lib/ssh-host-progress";
import {
  getProjectSettingsRoutePath,
  getSettingsRoutePath,
} from "@/lib/route-paths";

const PERMISSION_LIMIT_DESCRIPTION =
  "Highest permission mode any thread on the selected machine may run with. Threads that ask for more resolve down to it, and a provider that supports nothing this low can't run here.";

const PLATFORM_LABELS: Record<HostPlatform, string | null> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
  wsl: "WSL",
  unknown: null,
};

interface MachineProject {
  id: string;
  name: string;
}

function headerMeta({
  host,
  platformLabel,
  now,
  sshConnection,
  locale,
}: {
  host: Host;
  platformLabel: string | null;
  now: number;
  sshConnection?: SshConnection;
  locale: AppLocale;
}): string {
  const sshProgress = formatSshHostProgress({
    host,
    locale,
    sshConnection,
  });
  const preparing = sshHostIsPreparing({ host, sshConnection });
  const parts: string[] = [
    sshProgress ??
      (host.status === "connected"
        ? appSettingsMessage(locale, "Online")
        : appSettingsMessage(locale, "Offline")),
  ];
  if (!preparing && host.status !== "connected" && host.lastSeenAt !== null) {
    parts.push(
      appSettingsMessage(locale, "last seen {time}", {
        time: formatRelativeTime({ timestamp: host.lastSeenAt, now }),
      }),
    );
  }
  if (platformLabel !== null) parts.push(platformLabel);
  parts.push(
    appSettingsMessage(locale, "paired {time}", {
      time: formatRelativeTime({ timestamp: host.createdAt, now }),
    }),
  );
  return parts.join(" · ");
}

interface PermissionLimitCardProps {
  disabled: boolean;
  locale: AppLocale;
  onSelect: (permissionMode: PermissionMode) => void;
  value: PermissionMode;
}

function PermissionLimitCards({
  disabled,
  locale,
  onSelect,
  value,
}: PermissionLimitCardProps) {
  return (
    <div
      role="radiogroup"
      aria-label={appSettingsMessage(locale, "Permission limit")}
    >
      <SettingsRowList>
        {PERMISSION_MODE_OPTIONS.map((option) => {
          const selected = option.value === value;
          return (
            <SettingsRow key={option.value} className="items-start">
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => {
                  if (!selected) onSelect(option.value);
                }}
                className={cn(
                  "flex w-full items-start gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  disabled && "opacity-70",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                    selected ? "border-foreground" : "border-input",
                  )}
                >
                  {selected ? (
                    <span className="size-2 rounded-full bg-foreground" />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-foreground">
                    {localizeSettingsText(locale, option.label)}
                  </span>
                  {option.description ? (
                    <span className="mt-0.5 block text-xs leading-snug text-subtle-foreground/75">
                      {localizeSettingsText(locale, option.description)}
                    </span>
                  ) : null}
                </span>
              </button>
            </SettingsRow>
          );
        })}
      </SettingsRowList>
    </div>
  );
}

interface DetailRowProps {
  label: string;
  children: ReactNode;
}

function DetailRow({ label, children }: DetailRowProps) {
  return (
    <SettingsRow className="flex-col items-stretch gap-1.5 sm:flex-row sm:items-center sm:gap-3">
      <span className="shrink-0 text-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center justify-start gap-2 text-left text-subtle-foreground sm:ml-auto sm:justify-end sm:text-right">
        {children}
      </div>
    </SettingsRow>
  );
}

export function MachineSettingsView() {
  const locale = useAppLocale();
  const { hostId } = useParams<{ hostId: string }>();
  const navigate = useNavigate();
  const hostsQuery = useHosts();
  const systemConfig = useSystemConfig();
  const { localDaemonHostId, platform: localDaemonPlatform } = useHostDaemon();
  const sidebarNavigationQuery = useSidebarNavigation();
  const updateInventory = useUpdateInventory();
  const renameHost = useRenameHost();
  const removeHost = useRemoveHost();
  const retryHostUpdate = useRetryHostUpdate();
  const updatePermissionCeiling = useUpdateHostPermissionCeiling();
  const [renameOpen, setRenameOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const queryClient = useQueryClient();
  const sshQuery = useQuery({
    queryKey: ["sshConnections"],
    queryFn: () => sdk.sshConnections.list(),
    staleTime: 5_000,
    refetchInterval: (query) =>
      sshProgressRefetchIntervalMs(query.state.data?.connections),
  });
  const restartSsh = useMutation({
    mutationFn: (id: string) => sdk.sshConnections.restart({ id }),
    onSettled: () => invalidateSshConnectionQueries({ queryClient }),
  });

  const hosts = hostsQuery.data;
  const host = hosts?.find((candidate) => candidate.id === hostId) ?? null;
  const sshConnection: SshConnection | undefined = hostId
    ? sshQuery.data?.connections.find(
        (connection) => connection.hostId === hostId,
      )
    : undefined;
  const sshConnecting =
    host !== null && sshHostIsPreparing({ host, sshConnection });
  useEffect(() => {
    if (!sshConnecting) return;
    const timer = setInterval(() => {
      invalidateHostListQueries({ queryClient });
    }, 2_000);
    return () => clearInterval(timer);
  }, [queryClient, sshConnecting]);
  const primaryHostId = systemConfig.data?.primaryHostId ?? null;
  const isPrimary = host !== null && host.id === primaryHostId;
  const showMachineIdentityBadges = (hosts?.length ?? 0) > 1;
  const isThisMachine =
    showMachineIdentityBadges && host !== null && host.id === localDaemonHostId;

  const projects: MachineProject[] = useMemo(() => {
    const navigation = sidebarNavigationQuery.data?.projects ?? [];
    return navigation
      .filter((project) =>
        project.sources.some((source) => source.hostId === hostId),
      )
      .map((project) => ({ id: project.id, name: project.name }));
  }, [hostId, sidebarNavigationQuery.data]);

  const machine = updateInventory.machines.find(
    (candidate) => candidate.host.id === hostId,
  );
  const updateIssueCount = (machine?.issues ?? []).filter(
    isProviderCliUpdateIssue,
  ).length;
  const providerRoster = useSystemProviders().data;
  const installedProviders = useMemo(() => {
    const status = machine?.providerStatus;
    if (!status) return [];
    return Object.entries(status).flatMap(([providerId, entry]) => {
      if (!entry.installed) return [];
      const provider = providerRoster?.find(
        (candidate) => candidate.id === providerId,
      );
      return [
        {
          ...entry,
          providerId,
          provider,
          ProviderIcon: getProviderIconInfo(providerId, provider ?? null)?.icon,
        },
      ];
    });
  }, [machine?.providerStatus, providerRoster]);
  const bundledProviders = installedProviders.filter((entry) =>
    isBundledEngineProvider(entry.providerId),
  );
  const optionalProviders = installedProviders.filter(
    (entry) => !isBundledEngineProvider(entry.providerId),
  );

  const now = Date.now();
  const platformLabel =
    host !== null &&
    host.id === localDaemonHostId &&
    localDaemonPlatform !== null
      ? PLATFORM_LABELS[localDaemonPlatform]
      : isPrimary && systemConfig.data?.primaryHostPlatform
        ? PLATFORM_LABELS[systemConfig.data.primaryHostPlatform]
        : null;

  if (hosts === undefined) {
    return (
      <PageShell contentClassName="pt-4 md:pt-5">
        <div className="mx-auto w-full max-w-3xl">
          <p className="text-sm text-muted-foreground">
            {appSettingsMessage(locale, "Loading…")}
          </p>
        </div>
      </PageShell>
    );
  }

  if (host === null) {
    return (
      <PageShell contentClassName="pt-4 md:pt-5">
        <div className="mx-auto w-full max-w-3xl space-y-3">
          <Link
            to={getSettingsRoutePath("machines")}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <Icon name="ChevronLeft" className="size-3.5" />
            {appSettingsMessage(locale, "Machines")}
          </Link>
          <p className="text-sm text-muted-foreground">
            {appSettingsMessage(locale, "Machine is no longer paired.")}
          </p>
        </div>
      </PageShell>
    );
  }

  const updateStatus = formatHostUpdateStatus(host, locale);

  return (
    <PageShell contentClassName="pt-4 md:pt-5">
      <div className="mx-auto w-full max-w-3xl space-y-6 pb-10">
        <div className="space-y-3">
          <Link
            to={getSettingsRoutePath("machines")}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <Icon name="ChevronLeft" className="size-3.5" />
            {appSettingsMessage(locale, "Machines")}
          </Link>
          <div className="flex min-w-0 items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="min-w-0 truncate text-sm font-semibold text-foreground">
                  {host.name}
                </h1>
                {isThisMachine ? (
                  <SettingsBadge>
                    {appSettingsMessage(locale, "This machine")}
                  </SettingsBadge>
                ) : null}
                {sshConnection ? <SettingsBadge>SSH</SettingsBadge> : null}
                {showMachineIdentityBadges && isPrimary ? (
                  <SettingsBadge>
                    {appSettingsMessage(locale, "Primary")}
                  </SettingsBadge>
                ) : null}
              </div>
              <div
                className="mt-1 flex min-w-0 items-center gap-2"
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
                <p className="min-w-0 text-xs text-subtle-foreground/75">
                  {headerMeta({
                    host,
                    platformLabel,
                    now,
                    sshConnection,
                    locale,
                  })}
                </p>
              </div>
            </div>
            <ResourceOverflowMenu
              label={appSettingsMessage(locale, "{name} actions", {
                name: host.name,
              })}
              items={[
                {
                  label: appSettingsMessage(locale, "Rename"),
                  icon: "Edit",
                  onSelect: () => {
                    renameHost.reset();
                    setRenameOpen(true);
                  },
                },
                ...(sshConnection
                  ? [
                      {
                        label: appSettingsMessage(locale, "Restart"),
                        icon: "RotateCcw" as const,
                        onSelect: () => restartSsh.mutate(sshConnection.id),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        </div>

        <SettingsSection
          title={appSettingsMessage(locale, "Permission limit")}
          description={appSettingsMessage(locale, PERMISSION_LIMIT_DESCRIPTION)}
        >
          <PermissionLimitCards
            value={host.maxPermissionMode}
            locale={locale}
            disabled={updatePermissionCeiling.isPending}
            onSelect={(maxPermissionMode) =>
              updatePermissionCeiling.mutate(
                { hostId: host.id, maxPermissionMode },
                {
                  onError: (error) => {
                    appToast.error(
                      getMutationErrorMessage({
                        error,
                        fallbackMessage: appSettingsMessage(
                          locale,
                          "Couldn't change the permission limit for {name}.",
                          { name: host.name },
                        ),
                      }),
                    );
                  },
                },
              )
            }
          />
        </SettingsSection>

        <SettingsSection title={appSettingsMessage(locale, "Bundled engines")}>
          <SettingsRowList>
            <DetailRow label={appSettingsMessage(locale, "Installed")}>
              {host.status !== "connected" ? (
                <span>
                  {appSettingsMessage(locale, "Unavailable while offline")}
                </span>
              ) : machine?.statusPending ? (
                <span>{appSettingsMessage(locale, "Checking…")}</span>
              ) : machine?.statusError ? (
                <span>{appSettingsMessage(locale, "Status unavailable")}</span>
              ) : bundledProviders.length > 0 ? (
                <span className="flex min-w-0 flex-wrap items-center justify-start gap-x-3 gap-y-1 sm:justify-end">
                  {bundledProviders.map((entry) => (
                    <span
                      key={entry.providerId}
                      className="inline-flex min-w-0 items-center gap-1.5"
                    >
                      {entry.ProviderIcon ? (
                        <span
                          data-provider-icon={entry.providerId}
                          aria-hidden
                          className="flex size-3.5 shrink-0 items-center justify-center"
                        >
                          {entry.provider === undefined ? (
                            <entry.ProviderIcon className="size-3.5" />
                          ) : (
                            <ProviderIconMark
                              provider={entry.provider}
                              icon={entry.ProviderIcon}
                              className="size-3.5"
                            />
                          )}
                        </span>
                      ) : null}
                      <span>
                        {localizeSettingsText(locale, entry.displayName)}
                      </span>
                      {entry.currentVersion ? (
                        <span>{entry.currentVersion}</span>
                      ) : null}
                    </span>
                  ))}
                </span>
              ) : (
                <span>{appSettingsMessage(locale, "None installed")}</span>
              )}
            </DetailRow>
          </SettingsRowList>
        </SettingsSection>

        <SettingsSection title={appSettingsMessage(locale, "Optional CLIs")}>
          <SettingsRowList>
            <DetailRow label={appSettingsMessage(locale, "Installed")}>
              {host.status !== "connected" ? (
                <span>
                  {appSettingsMessage(locale, "Unavailable while offline")}
                </span>
              ) : machine?.statusPending ? (
                <span>{appSettingsMessage(locale, "Checking…")}</span>
              ) : machine?.statusError ? (
                <span>{appSettingsMessage(locale, "Status unavailable")}</span>
              ) : (
                <>
                  {optionalProviders.length > 0 ? (
                    <span className="flex min-w-0 flex-wrap items-center justify-start gap-x-3 gap-y-1 sm:justify-end">
                      {optionalProviders.map((entry) => (
                        <span
                          key={entry.providerId}
                          className="inline-flex min-w-0 items-center gap-1.5"
                        >
                          {entry.ProviderIcon ? (
                            <span
                              data-provider-icon={entry.providerId}
                              aria-hidden
                              className="flex size-3.5 shrink-0 items-center justify-center"
                            >
                              {entry.provider === undefined ? (
                                <entry.ProviderIcon className="size-3.5" />
                              ) : (
                                <ProviderIconMark
                                  provider={entry.provider}
                                  icon={entry.ProviderIcon}
                                  className="size-3.5"
                                />
                              )}
                            </span>
                          ) : null}
                          <span>
                            {localizeSettingsText(locale, entry.displayName)}
                          </span>
                          {entry.currentVersion ? (
                            <span>{entry.currentVersion}</span>
                          ) : null}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span>{appSettingsMessage(locale, "None installed")}</span>
                  )}
                  {updateIssueCount > 0 ? (
                    <Link
                      to={getSettingsRoutePath("updates")}
                      className="shrink-0 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    >
                      <Pill
                        variant="outline"
                        size="sm"
                        className="border-attention/50 bg-surface-attention text-warning-text transition-colors hover:border-attention hover:text-foreground"
                      >
                        {appSettingsMessage(locale, "{count} to fix", {
                          count: updateIssueCount,
                        })}
                      </Pill>
                    </Link>
                  ) : null}
                </>
              )}
            </DetailRow>
          </SettingsRowList>
        </SettingsSection>

        <SettingsSection
          title={appSettingsMessage(locale, "Machine information")}
        >
          <SettingsRowList>
            <DetailRow label={appSettingsMessage(locale, "Projects")}>
              {projects.length === 0 ? (
                <span>{appSettingsMessage(locale, "None")}</span>
              ) : (
                <span className="min-w-0 truncate">
                  {projects.map((project, index) => (
                    <span key={project.id}>
                      {index > 0 ? " · " : ""}
                      <Link
                        to={getProjectSettingsRoutePath(project.id)}
                        className="hover:text-foreground"
                      >
                        {project.name}
                      </Link>
                    </span>
                  ))}
                </span>
              )}
            </DetailRow>
            <DetailRow label={appSettingsMessage(locale, "Updates")}>
              <span>
                {updateStatus ?? appSettingsMessage(locale, "Up to date")}
              </span>
              {hostCanRetryUpdate(host) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  disabled={retryHostUpdate.isPending}
                  onClick={() =>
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
                >
                  {retryHostUpdate.isPending
                    ? appSettingsMessage(locale, "Retrying…")
                    : appSettingsMessage(locale, "Retry update")}
                </Button>
              ) : null}
            </DetailRow>
          </SettingsRowList>
        </SettingsSection>

        <SettingsSection
          title={appSettingsMessage(locale, "Danger zone")}
          description={
            isPrimary
              ? appSettingsMessage(
                  locale,
                  "ThinkDeepWide's primary machine can't be removed.",
                )
              : sshConnection
                ? appSettingsMessage(
                    locale,
                    "Removes {name} from ThinkDeepWide. Project folders stay on its disk. ThinkDeepWide project records on this machine are deleted.",
                    { name: host.name },
                  )
                : appSettingsMessage(
                    locale,
                    "Revokes {name}'s access to this server. Project checkouts stay on its disk.",
                    { name: host.name },
                  )
          }
        >
          <SettingsRowList>
            <SettingsRow>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={isPrimary}
                onClick={() => {
                  removeHost.reset();
                  setRemoveOpen(true);
                }}
              >
                {appSettingsMessage(locale, "Remove machine")}
              </Button>
            </SettingsRow>
          </SettingsRowList>
        </SettingsSection>
      </div>

      <MachineRenameDialog
        target={renameOpen ? host : null}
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
          if (!open && !renameHost.isPending) setRenameOpen(false);
        }}
        onRename={(target, name) =>
          renameHost.mutate(
            { hostId: target.id, name },
            { onSuccess: () => setRenameOpen(false) },
          )
        }
      />

      <ConfirmDeleteDialog
        open={removeOpen}
        onOpenChange={(open) => {
          if (!open && !removeHost.isPending) setRemoveOpen(false);
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {appSettingsMessage(locale, "Remove {name}?", { name: host.name })}
          </DialogTitle>
          <DialogDescription>
            {sshConnection
              ? appSettingsMessage(
                  locale,
                  "This removes {name} from ThinkDeepWide. Project folders stay on its disk. ThinkDeepWide project records on this machine are deleted, and it can't run new work until you add it again.",
                  { name: host.name },
                )
              : appSettingsMessage(
                  locale,
                  "This revokes {name}'s access to this server. Project checkouts stay on its disk, but its environments become read-only history and it can't run new work until it's paired again.",
                  { name: host.name },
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
                { name: host.name },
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
              removeHost.mutate(host.id, {
                onSuccess: () => {
                  setRemoveOpen(false);
                  navigate(getSettingsRoutePath("machines"));
                },
              })
            }
          >
            {appSettingsMessage(locale, "Remove machine")}
          </Button>
        </DialogFooter>
      </ConfirmDeleteDialog>
    </PageShell>
  );
}
