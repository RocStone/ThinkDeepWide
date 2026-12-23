import type { AppLocale, Host } from "@bb/domain";
import { HOST_DAEMON_PROTOCOL_VERSION } from "@bb/host-daemon-contract/protocol";
import { appSettingsMessage } from "@/lib/app-i18n";

const HOST_UPDATE_STALL_THRESHOLD_MS = 2 * 60 * 1000;

export function hostNeedsUpdate(host: Host): boolean {
  return (
    host.status === "disconnected" &&
    host.lastRejectedProtocolVersion !== null &&
    host.lastRejectedProtocolVersion !== HOST_DAEMON_PROTOCOL_VERSION
  );
}

export function hostCanRetryUpdate(host: Host): boolean {
  return (
    hostNeedsUpdate(host) &&
    host.lastRejectedProtocolVersion !== null &&
    host.lastRejectedProtocolVersion < HOST_DAEMON_PROTOCOL_VERSION
  );
}

export function hostUpdateIsStalled(host: Host, now: number): boolean {
  return (
    hostCanRetryUpdate(host) &&
    now - host.updatedAt >= HOST_UPDATE_STALL_THRESHOLD_MS
  );
}

export function formatHostUpdateStatus(
  host: Host,
  locale: AppLocale = "en",
): string | null {
  if (!hostNeedsUpdate(host)) {
    return null;
  }
  return appSettingsMessage(
    locale,
    "Needs update · daemon protocol {daemon} · server protocol {server}",
    {
      daemon: String(host.lastRejectedProtocolVersion),
      server: String(HOST_DAEMON_PROTOCOL_VERSION),
    },
  );
}
