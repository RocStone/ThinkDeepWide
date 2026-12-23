import {
  createContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  useContext,
} from "react";
import type { BbNavigate } from "@get-bb/plugin-sdk";

export type PluginThreadPanelOpenHandler = (
  options: Parameters<BbNavigate["openThreadPanel"]>[0] & {
    pluginId: string;
  },
) => boolean;

export type PluginThreadSecondaryPanelOpenHandler = (
  options: Parameters<
    BbNavigate["experimental_openThreadSecondaryPanel"]
  >[0] & {
    pluginId: string;
  },
) => boolean;

interface PluginThreadPanelNavigation {
  openThreadPanel: PluginThreadPanelOpenHandler;
  openThreadSecondaryPanel?: PluginThreadSecondaryPanelOpenHandler;
}

const PluginThreadPanelNavigationContext =
  createContext<PluginThreadPanelNavigation | null>(null);

export function PluginThreadPanelNavigationProvider({
  children,
  openThreadPanel,
  openThreadSecondaryPanel,
}: {
  children: ReactNode;
  openThreadPanel: PluginThreadPanelOpenHandler;
  openThreadSecondaryPanel?: PluginThreadSecondaryPanelOpenHandler;
}) {
  return (
    <PluginThreadPanelNavigationContext.Provider
      value={{ openThreadPanel, openThreadSecondaryPanel }}
    >
      {children}
    </PluginThreadPanelNavigationContext.Provider>
  );
}

export function usePluginThreadPanelOpenHandler(): PluginThreadPanelOpenHandler | null {
  return (
    useContext(PluginThreadPanelNavigationContext)?.openThreadPanel ?? null
  );
}

export function usePluginThreadSecondaryPanelOpenHandler(): PluginThreadSecondaryPanelOpenHandler | null {
  return (
    useContext(PluginThreadPanelNavigationContext)?.openThreadSecondaryPanel ??
    null
  );
}

const focusedOpeners = new Map<symbol, PluginThreadPanelOpenHandler>();

export function usePublishThreadPanelOpener(
  openThreadPanel: PluginThreadPanelOpenHandler,
  isActive: boolean,
): void {
  const handlerRef = useRef(openThreadPanel);
  useLayoutEffect(() => {
    handlerRef.current = openThreadPanel;
  }, [openThreadPanel]);
  const tokenRef = useRef<symbol | null>(null);
  tokenRef.current ??= Symbol("thread-panel-opener");
  useEffect(() => {
    const token = tokenRef.current;
    if (token === null || !isActive) return;
    focusedOpeners.set(token, (options) => handlerRef.current(options));
    return () => {
      focusedOpeners.delete(token);
    };
  }, [isActive]);
}

export function getActiveThreadPanelOpener(): PluginThreadPanelOpenHandler | null {
  let active: PluginThreadPanelOpenHandler | null = null;
  for (const opener of focusedOpeners.values()) active = opener;
  return active;
}

export function resetActiveThreadPanelOpenerForTest(): void {
  focusedOpeners.clear();
}
