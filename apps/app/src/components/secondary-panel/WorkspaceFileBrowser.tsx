import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { EmptyState } from "@bb/shared-ui/empty-state";
import {
  COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
  COARSE_POINTER_TEXT_SM_CLASS,
} from "@bb/shared-ui/coarse-pointer-sizing";
import type { ThreadWorkspaceDirectoryEntry } from "@bb/server-contract";
import { useThreadWorkspaceDirectory } from "@/hooks/queries/thread-queries";
import { appMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import type { FileSearchSelection } from "./useThreadFileTabs";

export interface WorkspaceFileBrowserProps {
  currentThreadId: string;
  environmentId: string | null;
  onBack: () => void;
  onSelect: (selection: FileSearchSelection) => void;
}

function breadcrumbSegments(directory: string) {
  return directory.length === 0 ? [] : directory.split("/");
}

function isDisconnectedError(error: Error | null): boolean {
  return (
    error !== null && /offline|disconnected|not connected/i.test(error.message)
  );
}

function BrowserMessage({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-28 items-center justify-center px-2 text-center">
      <div className="max-w-72 text-muted-foreground">
        <p className={COARSE_POINTER_TEXT_SM_CLASS}>{children}</p>
      </div>
    </div>
  );
}

/**
 * A deliberately shallow workspace navigator. It asks the host for exactly
 * the directory the user reached; descendant folders are never prefetched.
 */
export function WorkspaceFileBrowser({
  currentThreadId,
  environmentId,
  onBack,
  onSelect,
}: WorkspaceFileBrowserProps) {
  const locale = useAppLocale();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [directory, setDirectory] = useState("");
  const isAvailable = currentThreadId.length > 0 && environmentId !== null;
  const directoryQuery = useThreadWorkspaceDirectory(
    currentThreadId,
    environmentId,
    directory,
    { enabled: isAvailable },
  );
  // The query key contains all three identity axes. This additional equality
  // check makes a wrong-directory result impossible to render even if a future
  // query policy begins retaining previous data during a key transition.
  const listing =
    directoryQuery.data?.directory === directory
      ? directoryQuery.data
      : undefined;
  const crumbs = useMemo(() => breadcrumbSegments(directory), [directory]);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const navigateTo = (nextDirectory: string) => {
    setDirectory(nextDirectory);
  };

  const selectEntry = (entry: ThreadWorkspaceDirectoryEntry) => {
    if (entry.kind === "directory") {
      navigateTo(entry.path);
      return;
    }
    onSelect({ source: "workspace", path: entry.path });
  };

  let body: ReactNode;
  if (!isAvailable) {
    body = (
      <BrowserMessage>
        {appMessage(locale, "taskHasNoConnectedWorkspace")}
      </BrowserMessage>
    );
  } else if (directoryQuery.isError) {
    const error =
      directoryQuery.error instanceof Error ? directoryQuery.error : null;
    const disconnected = isDisconnectedError(error);
    body = (
      <div className="flex min-h-28 flex-col items-center justify-center gap-2 px-2 text-center">
        <Icon
          name={disconnected ? "ElectricPlugs" : "AlertCircle"}
          className="size-4 text-muted-foreground"
          aria-hidden
        />
        <p className={cn(COARSE_POINTER_TEXT_SM_CLASS, "text-destructive")}>
          {disconnected
            ? appMessage(locale, "workspaceHostDisconnected")
            : appMessage(locale, "couldNotLoadDirectory")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void directoryQuery.refetch()}
          disabled={directoryQuery.isFetching}
        >
          {directoryQuery.isFetching
            ? appMessage(locale, "retrying")
            : appMessage(locale, "retry")}
        </Button>
      </div>
    );
  } else if (!listing) {
    body = (
      <EmptyState
        icon="Spinner"
        iconClassName="animate-spin"
        message={appMessage(locale, "loadingDirectory")}
      />
    );
  } else if (listing.entries.length === 0) {
    body = <EmptyState message={appMessage(locale, "thisDirectoryEmpty")} />;
  } else {
    body = (
      <ul
        aria-label={appMessage(locale, "workspaceFiles")}
        className="flex min-w-0 flex-col gap-px"
      >
        {listing.entries.map((entry) => {
          const isDirectory = entry.kind === "directory";
          return (
            <li key={`${entry.kind}:${entry.path}`}>
              <button
                type="button"
                className="flex w-full min-w-0 items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                onClick={() => selectEntry(entry)}
              >
                <Icon
                  name={isDirectory ? "Folder" : "File"}
                  className={cn(
                    COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
                    "shrink-0 text-muted-foreground",
                  )}
                  aria-hidden
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    COARSE_POINTER_TEXT_SM_CLASS,
                  )}
                >
                  {entry.name}
                </span>
                {isDirectory ? (
                  <Icon
                    name="ChevronRight"
                    className={cn(
                      COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
                      "shrink-0 text-muted-foreground",
                    )}
                    aria-hidden
                  />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section
      className="flex min-h-full min-w-0 flex-col gap-3"
      aria-label={appMessage(locale, "browseWorkspaceFiles")}
    >
      <div className="flex min-w-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          aria-label={appMessage(locale, "backToFileSearch")}
          onClick={onBack}
        >
          <Icon name="ChevronLeft" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          aria-label={appMessage(locale, "goToParentDirectory")}
          disabled={!listing?.parent || directoryQuery.isFetching}
          onClick={() => {
            if (listing?.parent !== null && listing?.parent !== undefined) {
              navigateTo(listing.parent);
            }
          }}
        >
          <Icon name="ArrowUp" aria-hidden />
        </Button>
        <nav
          aria-label={appMessage(locale, "workspacePath")}
          className="flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap"
        >
          <button
            type="button"
            className={cn(
              "rounded px-1.5 py-1 text-left text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              COARSE_POINTER_TEXT_SM_CLASS,
            )}
            onClick={() => navigateTo("")}
          >
            {appMessage(locale, "workspace")}
          </button>
          {crumbs.map((segment, index) => {
            const path = crumbs.slice(0, index + 1).join("/");
            return (
              <span key={path} className="flex items-center">
                <Icon
                  name="ChevronRight"
                  className="size-3 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <button
                  type="button"
                  className={cn(
                    "rounded px-1.5 py-1 text-left text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                    COARSE_POINTER_TEXT_SM_CLASS,
                  )}
                  onClick={() => navigateTo(path)}
                >
                  {segment}
                </button>
              </span>
            );
          })}
        </nav>
      </div>
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {appMessage(locale, "browseWorkspaceFiles")}
      </h2>
      <div className="min-h-0 min-w-0 flex-1">{body}</div>
    </section>
  );
}
