import type { AppLocale, Host } from "@bb/domain";
import type { SshConnection } from "@bb/server-contract";
import { appSettingsMessage, type AppSettingsMessageKey } from "@/lib/app-i18n";

const SSH_PROGRESS_MESSAGES = {
  "ssh-tunnel": "Opening SSH to {name}…",
  pin: "Checking engines on {name}…",
  "codex-app-server": "Installing Codex on {name}…",
  "codex-code-mode-host": "Installing Codex on {name}…",
  "xai-grok-pager": "Installing Grok on {name}…",
  "host-daemon": "Starting {name}…",
} as const satisfies Record<string, AppSettingsMessageKey>;

export function sshConnectionShowsProgress(
  connection: SshConnection,
): boolean {
  return (
    connection.enabled &&
    connection.status !== "error" &&
    (connection.status === "connecting" ||
      (connection.statusDetail !== null &&
        Object.hasOwn(SSH_PROGRESS_MESSAGES, connection.statusDetail)))
  );
}

export function sshProgressRefetchIntervalMs(
  connections: readonly SshConnection[] | undefined,
): number | false {
  return (connections ?? []).some(sshConnectionShowsProgress) ? 2_000 : false;
}

export function sshHostIsPreparing(args: {
  host: Host;
  sshConnection?: SshConnection;
}): boolean {
  return (
    args.sshConnection !== undefined &&
    args.sshConnection.enabled &&
    args.sshConnection.status !== "error" &&
    args.host.status !== "connected"
  );
}

export function formatSshHostProgress(args: {
  host: Host;
  locale: AppLocale;
  sshConnection?: SshConnection;
}): string | null {
  if (
    args.sshConnection === undefined ||
    !args.sshConnection.enabled ||
    args.host.status === "connected"
  ) {
    return null;
  }
  if (args.sshConnection.status === "error") {
    return appSettingsMessage(args.locale, "Couldn't connect to {name}", {
      name: args.host.name,
    });
  }
  const detail = args.sshConnection.statusDetail;
  const template =
    detail !== null &&
    detail !== undefined &&
    Object.hasOwn(SSH_PROGRESS_MESSAGES, detail)
      ? SSH_PROGRESS_MESSAGES[detail as keyof typeof SSH_PROGRESS_MESSAGES]
      : "Connecting to {name}…";
  return appSettingsMessage(args.locale, template, { name: args.host.name });
}
