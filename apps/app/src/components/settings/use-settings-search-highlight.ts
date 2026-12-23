import { useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";
import { parseSettingsSearchItemId } from "./settings-search-catalog";

export const SETTINGS_SEARCH_HIGHLIGHT_ATTR = "data-settings-highlight";

function findSettingsItem(itemId: string): HTMLElement | null {
  const byId = document.getElementById(itemId);
  if (byId instanceof HTMLElement) return byId;
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(itemId)
      : itemId.replaceAll(/["\\]/g, "\\$&");
  const byAttr = document.querySelector(`[data-settings-item="${escaped}"]`);
  return byAttr instanceof HTMLElement ? byAttr : null;
}

export function highlightSettingsItem(itemId: string): HTMLElement | null {
  const node = findSettingsItem(itemId);
  if (node === null) return null;
  node.setAttribute(SETTINGS_SEARCH_HIGHLIGHT_ATTR, "true");
  node.scrollIntoView({ block: "center", behavior: "smooth" });
  return node;
}

export function useSettingsSearchHighlight(): void {
  const location = useLocation();
  const itemId = parseSettingsSearchItemId(location.hash);

  useLayoutEffect(() => {
    if (itemId === null) return;
    let node = highlightSettingsItem(itemId);
    let frame = 0;
    if (node === null) {
      frame = window.requestAnimationFrame(() => {
        node = highlightSettingsItem(itemId);
      });
    }
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      const highlighted = findSettingsItem(itemId);
      highlighted?.removeAttribute(SETTINGS_SEARCH_HIGHLIGHT_ATTR);
    };
  }, [itemId, location.pathname, location.search]);
}
