import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import {
  getRootComposeRoutePath,
  getPluginsRoutePath,
  isGlobalSettingsPath,
  isToolsRoutePath,
  SETTINGS_ROUTE_PATH,
} from "@/lib/route-paths";

interface AppSettingsRouteMemory {
  appRoutePath: string;
  appRouteState: unknown;
  settingsRoutePath: string;
  toolsRoutePath: string;
  toolsBackRoutePath: string;
  toolsBackRouteState: unknown;
}

function getLocationRoutePath(location: {
  pathname: string;
  search: string;
  hash: string;
}): string {
  return `${location.pathname}${location.search}${location.hash}`;
}

export function useAppSettingsRouteMemory(): AppSettingsRouteMemory {
  const location = useLocation();
  const currentRoutePath = getLocationRoutePath(location);
  const isSettingsRoute = isGlobalSettingsPath(location.pathname);
  const isCurrentToolsRoute = isToolsRoutePath(location.pathname);
  const lastAppRoutePathRef = useRef(
    isSettingsRoute ? getRootComposeRoutePath() : currentRoutePath,
  );
  const lastCoreAppRoutePathRef = useRef(
    isSettingsRoute || isCurrentToolsRoute
      ? getRootComposeRoutePath()
      : currentRoutePath,
  );
  const lastAppRouteStateRef = useRef<unknown>(
    isSettingsRoute ? null : location.state,
  );
  const lastCoreAppRouteStateRef = useRef<unknown>(
    isSettingsRoute || isCurrentToolsRoute ? null : location.state,
  );
  const lastSettingsRoutePathRef = useRef(
    isSettingsRoute ? currentRoutePath : SETTINGS_ROUTE_PATH,
  );

  useEffect(() => {
    if (isSettingsRoute) {
      lastSettingsRoutePathRef.current = currentRoutePath;
      return;
    }
    lastAppRoutePathRef.current = currentRoutePath;
    lastAppRouteStateRef.current = location.state;
    if (isCurrentToolsRoute) {
      return;
    }
    lastCoreAppRoutePathRef.current = currentRoutePath;
    lastCoreAppRouteStateRef.current = location.state;
  }, [currentRoutePath, isCurrentToolsRoute, isSettingsRoute, location.state]);

  return {
    appRoutePath: isSettingsRoute
      ? lastAppRoutePathRef.current
      : currentRoutePath,
    appRouteState: isSettingsRoute
      ? lastAppRouteStateRef.current
      : location.state,
    settingsRoutePath: isSettingsRoute
      ? currentRoutePath
      : lastSettingsRoutePathRef.current,
    toolsRoutePath: isCurrentToolsRoute
      ? currentRoutePath
      : getPluginsRoutePath(),
    toolsBackRouteState: isCurrentToolsRoute
      ? lastCoreAppRouteStateRef.current
      : location.state,
    toolsBackRoutePath: isCurrentToolsRoute
      ? lastCoreAppRoutePathRef.current
      : currentRoutePath,
  };
}
