import { useCallback, useEffect, useState } from "react";
import type { ThreadWorkspaceDirectoryEntry } from "@bb/server-contract";
import { Icon } from "@bb/shared-ui/icon";
import {
  COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
  COARSE_POINTER_TEXT_SM_CLASS,
} from "@bb/shared-ui/coarse-pointer-sizing";
import { cn } from "@bb/shared-ui/lib/utils";
import { Input } from "@bb/shared-ui/input";
import { appMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import { sdk } from "@/lib/sdk";
import type { FileSearchSelection } from "./useThreadFileTabs";

interface WorkspaceFilesExplorerProps {
  currentThreadId: string;
  environmentId: string | null;
  onSelect: (selection: FileSearchSelection) => void;
}

interface DirectoryListing {
  entries: readonly ThreadWorkspaceDirectoryEntry[];
  error: string | null;
  loading: boolean;
}

const INDENT_PX = 12;

export function WorkspaceFilesExplorer({
  currentThreadId,
  environmentId,
  onSelect,
}: WorkspaceFilesExplorerProps) {
  const locale = useAppLocale();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set([""]),
  );
  const [listings, setListings] = useState<Record<string, DirectoryListing>>(
    {},
  );
  const [query, setQuery] = useState("");

  const loadDirectory = useCallback(
    async (directory: string) => {
      if (!environmentId || currentThreadId.length === 0) return;
      setListings((current) => ({
        ...current,
        [directory]: {
          entries: current[directory]?.entries ?? [],
          error: null,
          loading: true,
        },
      }));
      try {
        const result = await sdk.threads.workspaceDirectory({
          threadId: currentThreadId,
          ...(directory.length > 0 ? { path: directory } : {}),
        });
        setListings((current) => ({
          ...current,
          [directory]: {
            entries: result.entries,
            error: null,
            loading: false,
          },
        }));
      } catch (error) {
        setListings((current) => ({
          ...current,
          [directory]: {
            entries: [],
            error:
              error instanceof Error ? error.message : "Could not load directory",
            loading: false,
          },
        }));
      }
    },
    [currentThreadId, environmentId],
  );

  useEffect(() => {
    void loadDirectory("");
  }, [loadDirectory]);

  const toggleDirectory = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else {
        next.add(path);
        if (listings[path] === undefined) void loadDirectory(path);
      }
      return next;
    });
  };

  if (!environmentId || currentThreadId.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-center">
        <p className={cn("text-muted-foreground", COARSE_POINTER_TEXT_SM_CLASS)}>
          {appMessage(locale, "taskHasNoConnectedWorkspace")}
        </p>
      </div>
    );
  }

  const filter = query.trim().toLowerCase();

  return (
    <section
      aria-label={appMessage(locale, "workspaceFiles")}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="shrink-0 px-2 pb-1 pt-2">
        <Input
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder={appMessage(locale, "filterFiles")}
          aria-label={appMessage(locale, "filterFiles")}
          className="h-7"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        <DirectoryRows
          directory=""
          expanded={expanded}
          filter={filter}
          listings={listings}
          onSelect={onSelect}
          onToggle={toggleDirectory}
          level={0}
        />
      </div>
    </section>
  );
}

function DirectoryRows({
  directory,
  expanded,
  filter,
  listings,
  onSelect,
  onToggle,
  level,
}: {
  directory: string;
  expanded: ReadonlySet<string>;
  filter: string;
  listings: Record<string, DirectoryListing>;
  onSelect: (selection: FileSearchSelection) => void;
  onToggle: (path: string) => void;
  level: number;
}) {
  const locale = useAppLocale();
  const listing = listings[directory];
  if (listing === undefined || listing.loading) {
    return (
      <p
        className={cn(
          "px-2 py-1.5 text-muted-foreground",
          COARSE_POINTER_TEXT_SM_CLASS,
        )}
      >
        {appMessage(locale, "loadingDirectory")}
      </p>
    );
  }
  if (listing.error !== null) {
    return (
      <p
        className={cn(
          "px-2 py-1.5 text-destructive",
          COARSE_POINTER_TEXT_SM_CLASS,
        )}
      >
        {listing.error}
      </p>
    );
  }
  if (listing.entries.length === 0) {
    return (
      <p
        className={cn(
          "px-2 py-1.5 text-muted-foreground",
          COARSE_POINTER_TEXT_SM_CLASS,
        )}
      >
        {appMessage(locale, "thisDirectoryEmpty")}
      </p>
    );
  }

  return (
    <>
      {listing.entries
        .filter(
          (entry) =>
            filter.length === 0 ||
            entry.name.toLowerCase().includes(filter) ||
            entry.kind === "directory",
        )
        .map((entry) => {
          const isDirectory = entry.kind === "directory";
          const isOpen = isDirectory && expanded.has(entry.path);
          return (
            <div key={`${entry.kind}:${entry.path}`}>
              <button
                type="button"
                className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded px-2 text-left hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                style={{ paddingLeft: 8 + level * INDENT_PX }}
                onClick={() =>
                  isDirectory
                    ? onToggle(entry.path)
                    : onSelect({ source: "workspace", path: entry.path })
                }
              >
                <span className="flex size-3 shrink-0 items-center justify-center text-muted-foreground">
                  {isDirectory ? (
                    <Icon
                      name="ChevronRight"
                      className={cn(
                        COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
                        isOpen && "rotate-90",
                      )}
                      aria-hidden
                    />
                  ) : null}
                </span>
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
                    "min-w-0 truncate",
                    COARSE_POINTER_TEXT_SM_CLASS,
                  )}
                >
                  {entry.name}
                </span>
              </button>
              {isDirectory && isOpen ? (
                <DirectoryRows
                  directory={entry.path}
                  expanded={expanded}
                  filter={filter}
                  listings={listings}
                  onSelect={onSelect}
                  onToggle={onToggle}
                  level={level + 1}
                />
              ) : null}
            </div>
          );
        })}
    </>
  );
}
