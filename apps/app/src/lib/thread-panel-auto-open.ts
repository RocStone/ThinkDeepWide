import type { PluginSignal } from "@bb/server-contract";
import type { PluginThreadSecondaryPanelSlot } from "./plugin-slots";

export interface ThreadPanelAutoOpenTarget {
  threadId: string;
  isFocused: boolean;
  panels: readonly PluginThreadSecondaryPanelSlot[];
  open(panel: { id: string; pluginId: string }): boolean;
}

export function createThreadPanelAutoOpenDispatcher() {
  const targets = new Set<() => ThreadPanelAutoOpenTarget>();
  const handled = new Set<string>();
  return {
    register(target: () => ThreadPanelAutoOpenTarget) {
      targets.add(target);
      return () => {
        targets.delete(target);
      };
    },
    receive(signal: PluginSignal) {
      const payload = signal.payload;
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("threadId" in payload) ||
        typeof payload.threadId !== "string" ||
        payload.threadId.trim() === ""
      )
        return;
      const current = [...targets].map((target) => target());
      const matches = current.flatMap((target) =>
        target.panels
          .filter(
            (panel) =>
              panel.pluginId === signal.pluginId &&
              panel.experimental_autoOpenSignal === signal.channel,
          )
          .map((panel) => ({ target, panel })),
      );
      if (matches.length === 0) return;
      const key = JSON.stringify([
        signal.pluginId,
        signal.channel,
        payload.threadId,
      ]);
      if (handled.has(key)) return;
      handled.add(key);
      const match = matches.find(
        ({ target }) =>
          target.isFocused && target.threadId === payload.threadId,
      );
      if (match !== undefined) match.target.open(match.panel);
    },
  };
}
