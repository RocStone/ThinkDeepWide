import { useCallback, useMemo } from "react";
import { useAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import type { PluginThreadSecondaryPanelSlot } from "./plugin-slots";

const DEFAULT_PANEL = "__default__";
const CLOSED_PANEL = "__closed__";
const activeThreadSecondaryPanelAtom = atomWithStorage<string>(
  "bb.experimental.threadSecondaryPanel.active",
  DEFAULT_PANEL,
  undefined,
  { getOnInit: true },
);

function panelKey(
  panel: Pick<PluginThreadSecondaryPanelSlot, "pluginId" | "id">,
): string {
  return `${panel.pluginId}/${panel.id}`;
}

export interface PluginThreadSecondaryPanelSelection {
  activePanel: PluginThreadSecondaryPanelSlot | null;
  close(): void;
  select(panel: PluginThreadSecondaryPanelSlot): void;
}

export function pluginThreadSecondaryPanelIsSelected(
  selected: Pick<PluginThreadSecondaryPanelSlot, "pluginId" | "id"> | null,
  visible: Pick<PluginThreadSecondaryPanelSlot, "pluginId" | "id"> | null,
): boolean {
  return (
    selected !== null &&
    visible !== null &&
    selected.pluginId === visible.pluginId &&
    selected.id === visible.id
  );
}

/**
 * Window-wide selection for fixed plugin Thread panels. The selected surface
 * follows route changes. Selecting Info or Diff closes this selection so the
 * persisted Thread tab can show; selecting the plugin shows it even while a
 * persisted Info/Diff tab remains the Thread-owned fallback.
 */
export function usePluginThreadSecondaryPanelSelection(
  panels: readonly PluginThreadSecondaryPanelSlot[],
): PluginThreadSecondaryPanelSelection {
  const [storedKey, setStoredKey] = useAtom(activeThreadSecondaryPanelAtom);
  const activePanel = useMemo(() => {
    if (storedKey === CLOSED_PANEL) return null;
    if (storedKey === DEFAULT_PANEL) {
      return panels.find((panel) => panel.defaultOpen) ?? null;
    }
    return panels.find((panel) => panelKey(panel) === storedKey) ?? null;
  }, [panels, storedKey]);
  const close = useCallback(() => setStoredKey(CLOSED_PANEL), [setStoredKey]);
  const select = useCallback(
    (panel: PluginThreadSecondaryPanelSlot) => setStoredKey(panelKey(panel)),
    [setStoredKey],
  );
  return useMemo(
    () => ({ activePanel, close, select }),
    [activePanel, close, select],
  );
}
