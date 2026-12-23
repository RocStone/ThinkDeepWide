import { useRef, type ReactNode } from "react";
import type { Location } from "react-router-dom";
import { cn } from "@bb/shared-ui/lib/utils";

export function locationFromRoutePath(
  routePath: string,
  key: string,
): Location {
  const hashIndex = routePath.indexOf("#");
  const hash = hashIndex >= 0 ? routePath.slice(hashIndex) : "";
  const withoutHash =
    hashIndex >= 0 ? routePath.slice(0, hashIndex) : routePath;
  const searchIndex = withoutHash.indexOf("?");
  const search = searchIndex >= 0 ? withoutHash.slice(searchIndex) : "";
  const pathname =
    searchIndex >= 0 ? withoutHash.slice(0, searchIndex) : withoutHash;
  return {
    hash,
    key,
    pathname: pathname.length > 0 ? pathname : "/",
    search,
    state: null,
  };
}

export function useKeepAliveBackgroundLocation(
  overlayOpen: boolean,
  location: Location,
  fallbackRoutePath: string,
): Location {
  const backgroundRef = useRef<Location | null>(overlayOpen ? null : location);
  if (!overlayOpen) {
    backgroundRef.current = location;
  }
  if (!overlayOpen) {
    return location;
  }
  return (
    backgroundRef.current ??
    locationFromRoutePath(fallbackRoutePath, location.key)
  );
}

export function KeepAliveRouteLayers({
  settingsOpen,
  settings,
  workspace,
}: {
  settingsOpen: boolean;
  settings: ReactNode;
  workspace: ReactNode;
}) {
  return (
    <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
      <div
        aria-hidden={settingsOpen}
        className={cn(
          "col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col",
          settingsOpen && "pointer-events-none invisible",
        )}
        data-testid="workspace-layer"
        inert={settingsOpen}
      >
        {workspace}
      </div>
      <div
        aria-hidden={!settingsOpen}
        className={cn(
          settingsOpen
            ? "relative col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col"
            : "hidden",
        )}
        data-testid="settings-layer"
        inert={!settingsOpen}
      >
        {settings}
      </div>
    </div>
  );
}
