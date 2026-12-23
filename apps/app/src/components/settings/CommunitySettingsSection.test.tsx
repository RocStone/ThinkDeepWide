// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";
import { CommunitySettingsSection } from "./CommunitySettingsSection";

afterEach(() => {
  cleanup();
});

describe("Grok test: Community copy names ThinkDeepWide", () => {
  it("does not describe this product as official bb", () => {
    render(
      <AppLocaleOverrideProvider locale="en">
        <CommunitySettingsSection />
      </AppLocaleOverrideProvider>,
    );
    expect(
      screen.getByText(
        "Follow development, report issues, and view releases on GitHub.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Source code, issues, and releases for ThinkDeepWide."),
    ).toBeTruthy();
    expect(screen.queryByText(/bb users/)).toBeNull();
    expect(screen.queryByText(/bb project/)).toBeNull();
  });
});
