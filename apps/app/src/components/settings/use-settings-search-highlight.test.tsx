// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_SEARCH_HIGHLIGHT_ATTR } from "./use-settings-search-highlight";
import { useSettingsSearchHighlight } from "./use-settings-search-highlight";

function HighlightHost() {
  useSettingsSearchHighlight();
  return (
    <div>
      <div data-settings-item="appearance.ui-font" id="appearance.ui-font">
        Interface font
      </div>
    </div>
  );
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(cleanup);

describe("useSettingsSearchHighlight", () => {
  it("highlights and can clear the matching settings row from the hash", () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={["/settings/appearance#appearance.ui-font"]}>
        <Routes>
          <Route path="/settings/appearance" element={<HighlightHost />} />
        </Routes>
      </MemoryRouter>,
    );
    const row = document.getElementById("appearance.ui-font");
    expect(row?.getAttribute(SETTINGS_SEARCH_HIGHLIGHT_ATTR)).toBe("true");
    unmount();
    expect(document.getElementById("appearance.ui-font")).toBeNull();
  });
});
