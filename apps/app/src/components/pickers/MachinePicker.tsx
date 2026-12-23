import { useMemo } from "react";
import type { Host } from "@bb/domain";
import type { SshConnection } from "@bb/server-contract";
import { Icon } from "@bb/shared-ui/icon";
import { Button } from "@bb/shared-ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import {
  COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
  COARSE_POINTER_COMPACT_ICON_SIZE_SHRINK_CLASS,
  COARSE_POINTER_ICON_SIZE_CLASS,
} from "@bb/shared-ui/coarse-pointer-sizing";
import { LIST_HOVER_TRANSITION } from "@bb/shared-ui/motion";
import { MachineStatusDot } from "@/components/machines/MachineStatusDot";
import { selectPrimaryHost } from "@/hooks/queries/host-queries";
import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@bb/shared-ui/lib/utils";
import { formatHostUpdateStatus } from "@/lib/host-update-status";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import {
  formatSshHostProgress,
  sshHostIsPreparing,
} from "@/lib/ssh-host-progress";
import {
  OPTION_BASE_CLASS_NAME,
  OPTION_INTERACTIVE_CLASS_NAME,
  OPTION_MENU_CONTENT_CLASS_NAME,
  OPTION_MUTED_CLASS_NAME,
  OPTION_TRIGGER_CONTENT_CLASS_NAME,
} from "@bb/shared-ui/option-display";

const MACHINE_BADGE_CLASS_NAME =
  "shrink-0 rounded-sm border border-border bg-muted/40 px-1.5 py-0.5 text-2xs leading-none text-subtle-foreground";

interface MachinePickerUIProps {
  hosts: readonly Host[];
  localDaemonHostId: string | null;
  primaryHostId: string | null;
  selectedHostId: string | null;
  onChange: (hostId: string) => void;
  sshConnections?: readonly SshConnection[];
  muted?: boolean;
  disabled?: boolean;
  className?: string;
  modal?: boolean;
}

export function MachinePickerUI({
  hosts,
  localDaemonHostId,
  primaryHostId,
  selectedHostId,
  onChange,
  sshConnections,
  muted,
  disabled = false,
  className,
  modal,
}: MachinePickerUIProps) {
  const locale = useAppLocale();
  const selectedHost = useMemo(
    () =>
      hosts.find((host) => host.id === selectedHostId) ??
      selectPrimaryHost(hosts, primaryHostId),
    [hosts, primaryHostId, selectedHostId],
  );
  const orderedHosts = useMemo(
    () =>
      [...hosts].sort(
        (left, right) =>
          Number(left.id !== localDaemonHostId) -
          Number(right.id !== localDaemonHostId),
      ),
    [hosts, localDaemonHostId],
  );
  const now = Date.now();

  return (
    <DropdownMenu modal={modal}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Machine"
          disabled={disabled}
          data-promptbox-icon-only-control=""
          className={cn(
            OPTION_BASE_CLASS_NAME,
            !disabled && OPTION_INTERACTIVE_CLASS_NAME,
            !disabled && LIST_HOVER_TRANSITION,
            muted && OPTION_MUTED_CLASS_NAME,
            disabled && "cursor-default disabled:opacity-100",
            className,
          )}
        >
          <span className={OPTION_TRIGGER_CONTENT_CLASS_NAME}>
            <Icon
              name="Laptop"
              className={COARSE_POINTER_COMPACT_ICON_SIZE_SHRINK_CLASS}
            />
            <span className="min-w-0 truncate">
              {selectedHost?.name ?? "Machine"}
            </span>
          </span>
          {disabled ? null : (
            <Icon
              name="ChevronDown"
              className={cn(
                "shrink-0 text-muted-foreground",
                COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
              )}
            />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className={cn(OPTION_MENU_CONTENT_CLASS_NAME, "max-w-80")}
        mobileTitle="Machine"
      >
        {orderedHosts.map((host) => {
          const connected = host.status === "connected";
          const sshConnection = sshConnections?.find(
            (connection) => connection.hostId === host.id,
          );
          const preparing = sshHostIsPreparing({ host, sshConnection });
          const sshProgress = formatSshHostProgress({
            host,
            locale,
            sshConnection,
          });
          return (
            <DropdownMenuItem
              key={host.id}
              disabled={!connected}
              onSelect={() => {
                if (!connected) return;
                onChange(host.id);
              }}
              className={cn(
                "flex items-center justify-between gap-3",
                LIST_HOVER_TRANSITION,
              )}
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {preparing ? (
                  <Icon
                    name="Loading"
                    className="size-3 animate-spin text-muted-foreground"
                    aria-hidden
                  />
                ) : (
                  <MachineStatusDot connected={connected} />
                )}
                <span className="min-w-0 truncate text-xs">{host.name}</span>
                {host.id === localDaemonHostId ? (
                  <span className={MACHINE_BADGE_CLASS_NAME}>
                    {appSettingsMessage(locale, "This machine")}
                  </span>
                ) : null}
              </span>
              {formatHostUpdateStatus(host, locale) !== null ? (
                <span className="shrink-0 text-2xs text-warning-foreground">
                  {formatHostUpdateStatus(host, locale)}
                </span>
              ) : sshProgress !== null ? (
                <span className="min-w-0 max-w-40 shrink-0 truncate text-2xs text-muted-foreground">
                  {sshProgress}
                </span>
              ) : !connected && host.lastSeenAt !== null ? (
                <span className="shrink-0 text-2xs text-muted-foreground">
                  last seen{" "}
                  {formatRelativeTime({ timestamp: host.lastSeenAt, now })}
                </span>
              ) : null}
              <Icon
                name="Check"
                className={cn(
                  COARSE_POINTER_ICON_SIZE_CLASS,
                  "shrink-0",
                  host.id === selectedHost?.id ? "opacity-100" : "opacity-0",
                )}
              />
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
