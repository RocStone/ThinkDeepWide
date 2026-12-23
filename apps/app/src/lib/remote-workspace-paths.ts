import {
  getProjectPathValidationMessage,
  normalizeProjectPathInput,
} from "@bb/domain";

const RECENT_REMOTE_WORKSPACE_PATHS_STORAGE_PREFIX = "bb.remoteWorkspacePaths";
const RECENT_REMOTE_WORKSPACE_PATHS_STORAGE_VERSION = "1";
const MAX_RECENT_REMOTE_WORKSPACE_PATHS = 12;

function getRecentRemoteWorkspacePathsStorageKey(hostId: string): string {
  return `${RECENT_REMOTE_WORKSPACE_PATHS_STORAGE_PREFIX}-${encodeURIComponent(
    hostId.trim(),
  )}-${RECENT_REMOTE_WORKSPACE_PATHS_STORAGE_VERSION}`;
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((entry) => typeof entry === "string")
  );
}

/**
 * Splits paths pasted into the remote-path field. This intentionally does not
 * expand `~/...`: expansion belongs to the selected Host, not the Mac running
 * the UI.
 */
export function parseRemoteWorkspacePaths(value: string): readonly string[] {
  const paths: string[] = [];
  const seenPaths = new Set<string>();

  for (const entry of value.split(/[\n,;]/u)) {
    const path = normalizeProjectPathInput(entry);
    if (!path || seenPaths.has(path)) continue;
    seenPaths.add(path);
    paths.push(path);
  }

  return paths;
}

/** Accept `~/...` without resolving it on the client; all other rules are shared. */
export function getRemoteWorkspacePathValidationMessage(
  path: string,
): string | null {
  const normalizedPath = normalizeProjectPathInput(path);
  if (normalizedPath.startsWith("~/")) {
    return null;
  }
  return getProjectPathValidationMessage(normalizedPath);
}

export function deriveRemoteWorkspaceProjectName(path: string): string {
  const normalizedPath = normalizeProjectPathInput(path);
  return normalizedPath.split("/").filter(Boolean).at(-1) ?? "";
}

export function readRecentRemoteWorkspacePaths(
  hostId: string,
): readonly string[] {
  if (typeof window === "undefined" || !hostId.trim()) return [];

  try {
    const storedValue = window.localStorage.getItem(
      getRecentRemoteWorkspacePathsStorageKey(hostId),
    );
    if (storedValue === null) return [];
    const parsedValue: unknown = JSON.parse(storedValue);
    return isStringArray(parsedValue)
      ? parseRemoteWorkspacePaths(parsedValue.join("\n"))
      : [];
  } catch {
    return [];
  }
}

/** Records only paths that the selected Host accepted successfully. */
export function recordRecentRemoteWorkspacePaths(
  hostId: string,
  paths: readonly string[],
): void {
  if (typeof window === "undefined" || !hostId.trim()) return;

  const recentPaths = parseRemoteWorkspacePaths(paths.join("\n"));
  if (recentPaths.length === 0) return;

  const nextPaths = [
    ...recentPaths,
    ...readRecentRemoteWorkspacePaths(hostId).filter(
      (path) => !recentPaths.includes(path),
    ),
  ].slice(0, MAX_RECENT_REMOTE_WORKSPACE_PATHS);

  try {
    window.localStorage.setItem(
      getRecentRemoteWorkspacePathsStorageKey(hostId),
      JSON.stringify(nextPaths),
    );
  } catch {
    // A full or unavailable browser store must not prevent workspace creation.
  }
}
