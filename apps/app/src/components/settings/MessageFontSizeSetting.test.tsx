// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { createStore, Provider as JotaiProvider } from "jotai";
import { beforeEach, describe, expect, it } from "vitest";
import {
  MESSAGE_FONT_SIZE_STORAGE_KEY,
  messageFontSizeAtom,
} from "@/lib/message-font-size";
import {
  MESSAGE_FONT_SIZE_SETTING_LABEL,
  MessageFontSizeSetting,
} from "./MessageFontSizeSetting";

describe("MessageFontSizeSetting", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("saves message text size without changing the document root font size", async () => {
    const store = createStore();
    const rootFontSize = document.documentElement.style.fontSize;
    render(
      <JotaiProvider store={store}>
        <MessageFontSizeSetting />
      </JotaiProvider>,
    );

    const trigger = screen.getByRole("button", {
      name: MESSAGE_FONT_SIZE_SETTING_LABEL,
    });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Large" }));

    expect(store.get(messageFontSizeAtom)).toBe("large");
    expect(window.localStorage.getItem(MESSAGE_FONT_SIZE_STORAGE_KEY)).toBe(
      "large",
    );
    expect(document.documentElement.style.fontSize).toBe(rootFontSize);
    expect(
      document.documentElement.style.getPropertyValue("--bb-message-font-size"),
    ).toBe("1.25rem");
  });
});
