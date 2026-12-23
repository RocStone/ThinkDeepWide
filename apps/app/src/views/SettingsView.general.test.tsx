// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GeneralSettingsSection } from "./SettingsView";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";

afterEach(cleanup);

function renderSection() {
  return render(
    <GeneralSettingsSection
      settingsSurface="unsupported-bb"
      computerUseDisabled={false}
      computerUseEnabled={false}
      desktopBrowserAvailable={false}
      language="system"
      languageDisabled={false}
      managedBranchPrefix="bb/"
      managedBranchPrefixDisabled={false}
      navigateToThreadAfterCreate={false}
      onComputerUseEnabledChange={vi.fn()}
      onLanguageChange={vi.fn()}
      onManagedBranchPrefixChange={vi.fn()}
      onNavigateToThreadAfterCreateChange={vi.fn()}
      onOpenLinksInAppBrowserChange={vi.fn()}
      onRewriteLocalhostLinksChange={vi.fn()}
      onRichTextEditingChange={vi.fn()}
      onSteerActiveThreadOnEnterChange={vi.fn()}
      onStreamerModeChange={vi.fn()}
      openLinksInAppBrowser={false}
      rewriteLocalhostLinks={false}
      richTextEditing={false}
      steerActiveThreadOnEnter={false}
      steerActiveThreadOnEnterDisabled={false}
      streamerMode={false}
      streamerModeDisabled={false}
    />,
  );
}

describe("GeneralSettingsSection language and Computer Use", () => {
  it("selects and reports the persisted product language preference", async () => {
    const onLanguageChange = vi.fn();
    render(
      <GeneralSettingsSection
        computerUseDisabled={false}
        computerUseEnabled={false}
        desktopBrowserAvailable={false}
        language="system"
        languageDisabled={false}
        managedBranchPrefix="bb/"
        managedBranchPrefixDisabled={false}
        navigateToThreadAfterCreate={false}
        onComputerUseEnabledChange={vi.fn()}
        onLanguageChange={onLanguageChange}
        onManagedBranchPrefixChange={vi.fn()}
        onNavigateToThreadAfterCreateChange={vi.fn()}
        onOpenLinksInAppBrowserChange={vi.fn()}
        onRewriteLocalhostLinksChange={vi.fn()}
        onRichTextEditingChange={vi.fn()}
        onSteerActiveThreadOnEnterChange={vi.fn()}
        onStreamerModeChange={vi.fn()}
        openLinksInAppBrowser={false}
        rewriteLocalhostLinks={false}
        richTextEditing={false}
        steerActiveThreadOnEnter={false}
        steerActiveThreadOnEnterDisabled={false}
        streamerMode={false}
        streamerModeDisabled={false}
      />,
    );

    fireEvent.pointerDown(screen.getByRole("button", { name: "Language" }), {
      button: 0,
    });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Simplified Chinese" }),
    );

    expect(onLanguageChange).toHaveBeenCalledWith("zh-Hans");
  });

  it("renders the language setting itself in the selected Simplified Chinese locale", () => {
    render(
      <AppLocaleOverrideProvider locale="zh-Hans">
        <GeneralSettingsSection
          computerUseDisabled={false}
          computerUseEnabled={false}
          desktopBrowserAvailable={false}
          language="zh-Hans"
          languageDisabled={false}
          managedBranchPrefix="bb/"
          managedBranchPrefixDisabled={false}
          navigateToThreadAfterCreate={false}
          onComputerUseEnabledChange={vi.fn()}
          onLanguageChange={vi.fn()}
          onManagedBranchPrefixChange={vi.fn()}
          onNavigateToThreadAfterCreateChange={vi.fn()}
          onOpenLinksInAppBrowserChange={vi.fn()}
          onRewriteLocalhostLinksChange={vi.fn()}
          onRichTextEditingChange={vi.fn()}
          onSteerActiveThreadOnEnterChange={vi.fn()}
          onStreamerModeChange={vi.fn()}
          openLinksInAppBrowser={false}
          rewriteLocalhostLinks={false}
          richTextEditing={false}
          steerActiveThreadOnEnter={false}
          steerActiveThreadOnEnterDisabled={false}
          streamerMode={false}
          streamerModeDisabled={false}
        />
      </AppLocaleOverrideProvider>,
    );

    expect(screen.getByRole("button", { name: "语言" })).toBeTruthy();
    expect(
      screen.getByText("选择支持本地化的产品界面所使用的语言。"),
    ).toBeTruthy();
    expect(screen.getByText("通用")).toBeTruthy();
    expect(screen.getByText("主播模式")).toBeTruthy();
    expect(screen.getByText("创建后前往任务")).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "电脑操作" })).toBeNull();
  });

  it("hides Computer Use on the product settings tree", () => {
    render(
      <GeneralSettingsSection
        computerUseDisabled={false}
        computerUseEnabled={false}
        desktopBrowserAvailable={false}
        language="en"
        languageDisabled={false}
        managedBranchPrefix="bb/"
        managedBranchPrefixDisabled={false}
        navigateToThreadAfterCreate={false}
        onComputerUseEnabledChange={vi.fn()}
        onLanguageChange={vi.fn()}
        onManagedBranchPrefixChange={vi.fn()}
        onNavigateToThreadAfterCreateChange={vi.fn()}
        onOpenLinksInAppBrowserChange={vi.fn()}
        onRewriteLocalhostLinksChange={vi.fn()}
        onRichTextEditingChange={vi.fn()}
        onSteerActiveThreadOnEnterChange={vi.fn()}
        onStreamerModeChange={vi.fn()}
        openLinksInAppBrowser={false}
        rewriteLocalhostLinks={false}
        richTextEditing={false}
        steerActiveThreadOnEnter={false}
        steerActiveThreadOnEnterDisabled={false}
        streamerMode={false}
        streamerModeDisabled={false}
      />,
    );

    expect(screen.queryByRole("switch", { name: "Computer Use" })).toBeNull();
    expect(screen.getByRole("button", { name: "Language" })).toBeTruthy();
  });

  it("keeps English Computer Use copy free of Chinese", () => {
    renderSection();
    expect(screen.getByRole("switch", { name: "Computer Use" })).toBeTruthy();
    expect(
      screen.getByText(
        "Borrow Computer Use from Codex Desktop installed on this Host. Turning this on searches for that app and authorizes ThinkDeepWide to use it.",
      ),
    ).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(
      /[\u3400-\u9FFF\uF900-\uFAFF]/u,
    );
  });

  it("reports Computer Use authorization when the switch is turned on", () => {
    const onComputerUseEnabledChange = vi.fn();
    render(
      <GeneralSettingsSection
        settingsSurface="unsupported-bb"
        computerUseDisabled={false}
        computerUseEnabled={false}
        desktopBrowserAvailable={false}
        language="en"
        languageDisabled={false}
        managedBranchPrefix="bb/"
        managedBranchPrefixDisabled={false}
        navigateToThreadAfterCreate={false}
        onComputerUseEnabledChange={onComputerUseEnabledChange}
        onLanguageChange={vi.fn()}
        onManagedBranchPrefixChange={vi.fn()}
        onNavigateToThreadAfterCreateChange={vi.fn()}
        onOpenLinksInAppBrowserChange={vi.fn()}
        onRewriteLocalhostLinksChange={vi.fn()}
        onRichTextEditingChange={vi.fn()}
        onSteerActiveThreadOnEnterChange={vi.fn()}
        onStreamerModeChange={vi.fn()}
        openLinksInAppBrowser={false}
        rewriteLocalhostLinks={false}
        richTextEditing={false}
        steerActiveThreadOnEnter={false}
        steerActiveThreadOnEnterDisabled={false}
        streamerMode={false}
        streamerModeDisabled={false}
      />,
    );

    fireEvent.click(screen.getByRole("switch", { name: "Computer Use" }));
    expect(onComputerUseEnabledChange).toHaveBeenCalledWith(true);
  });
});
