// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";
import { FontSettings } from "./FontSettings";
import {
  APP_FONT_CJK_STYLE_ID,
  APP_FONT_MONO_CSS_VARIABLE,
  APP_FONT_SANS_CSS_VARIABLE,
  APP_FONTS_STORAGE_KEY,
  applyAppFonts,
  DEFAULT_APP_FONT_PREFERENCES,
} from "@/lib/app-fonts";

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(APP_FONTS_STORAGE_KEY);
  document.documentElement.style.removeProperty(APP_FONT_SANS_CSS_VARIABLE);
  document.documentElement.style.removeProperty(APP_FONT_MONO_CSS_VARIABLE);
  document.getElementById(APP_FONT_CJK_STYLE_ID)?.remove();
});

describe("FontSettings", () => {
  it("renders English font samples without Chinese and retains Chinese samples in Chinese mode", () => {
    const view = render(
      <Provider>
        <AppLocaleOverrideProvider locale="en">
          <FontSettings />
        </AppLocaleOverrideProvider>
      </Provider>,
    );
    expect(view.container.textContent).not.toMatch(/\p{Script=Han}/u);
    expect(screen.getByText("The quick brown fox Aa 12")).toBeTruthy();
    view.rerender(
      <Provider>
        <AppLocaleOverrideProvider locale="zh-Hans">
          <FontSettings />
        </AppLocaleOverrideProvider>
      </Provider>,
    );
    expect(screen.getByText("The quick brown fox 中英混排 Aa 12")).toBeTruthy();
  });
  it("defaults the interface font to the system stack", () => {
    render(
      <Provider>
        <FontSettings />
      </Provider>,
    );
    expect(screen.getByLabelText("Interface font").textContent).toContain(
      "System",
    );
  });

  it("injects a unicode-range CJK face ahead of the system stack", () => {
    applyAppFonts(DEFAULT_APP_FONT_PREFERENCES, "darwin");
    expect(
      document.documentElement.style.getPropertyValue(
        APP_FONT_SANS_CSS_VARIABLE,
      ),
    ).toMatch(/^bb-cjk,/);
    const css =
      document.getElementById(APP_FONT_CJK_STYLE_ID)?.textContent ?? "";
    expect(css).toContain('local("PingFang SC")');
    expect(css).toContain("unicode-range:");
  });

  it("applies PingFang SC when chosen as the interface font", async () => {
    render(
      <Provider>
        <FontSettings />
      </Provider>,
    );
    const trigger = screen.getByLabelText("Interface font");
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "PingFang SC" }),
    );
    expect(
      document.documentElement.style.getPropertyValue(
        APP_FONT_SANS_CSS_VARIABLE,
      ),
    ).toContain("PingFang SC");
  });
});
