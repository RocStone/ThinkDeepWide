import { describe, expect, it } from "vitest";
import { appSettingsMessageFromEnglish } from "@/lib/app-i18n";
import {
  collectSettingsSearchEntries,
  searchSettingsEntries,
  settingsSearchResultHref,
  STATIC_SETTINGS_SEARCH_ENTRIES,
} from "./settings-search-catalog";

describe("settings search catalog", () => {
  it("separates Grok account settings from the unsupported ACP configuration", () => {
    const entries = collectSettingsSearchEntries([
      { icon: null, id: "provider-acp", label: "ACP providers" },
    ]);
    const grok = entries.find((entry) => entry.title === "Grok provider");
    const acp = entries.find((entry) => entry.title === "ACP providers");
    expect(grok?.surface).toBe("product");
    expect(acp?.surface).toBe("unsupported-bb");
    expect(grok && settingsSearchResultHref(grok)).toBe(
      "/settings/plugins/provider-acp",
    );
    expect(acp && settingsSearchResultHref(acp)).toBe(
      "/settings/plugins/provider-acp?bb=1",
    );
  });
  it("localizes every static title in Simplified Chinese", () => {
    for (const entry of STATIC_SETTINGS_SEARCH_ENTRIES) {
      if (!entry.localizeTitle) continue;
      expect(() =>
        appSettingsMessageFromEnglish("zh-Hans", entry.title),
      ).not.toThrow();
    }
  });

  it("finds font settings from Chinese and English queries", () => {
    const chinese = searchSettingsEntries({
      entries: STATIC_SETTINGS_SEARCH_ENTRIES,
      locale: "en",
      query: "字体",
    });
    const english = searchSettingsEntries({
      entries: STATIC_SETTINGS_SEARCH_ENTRIES,
      locale: "zh-Hans",
      query: "font",
    });
    const chineseIds = chinese.map((hit) => hit.entry.id);
    const englishIds = english.map((hit) => hit.entry.id);
    expect(chineseIds).toContain("appearance.ui-font");
    expect(chineseIds).toContain("appearance.mono-font");
    expect(chineseIds).toContain("appearance.cjk-fallback");
    expect(englishIds).toContain("appearance.ui-font");
    expect(
      chinese.find((hit) => hit.entry.id === "appearance.ui-font")?.href,
    ).toBe("/settings/appearance#appearance.ui-font");
  });

  it("keeps PingFang queries on the CJK fallback control", () => {
    const hits = searchSettingsEntries({
      entries: STATIC_SETTINGS_SEARCH_ENTRIES,
      locale: "en",
      query: "PingFang",
    });
    expect(hits.some((hit) => hit.entry.id === "appearance.cjk-fallback")).toBe(
      true,
    );
  });

  it("returns no hits for an empty query", () => {
    expect(
      searchSettingsEntries({
        entries: STATIC_SETTINGS_SEARCH_ENTRIES,
        locale: "en",
        query: "   ",
      }),
    ).toEqual([]);
  });

  it("marks unsupported bb results and includes plugin pages", () => {
    const hits = searchSettingsEntries({
      entries: collectSettingsSearchEntries([
        { icon: null, id: "linear", label: "Linear" },
        { icon: null, id: "chat-tree", label: "Conversation tree" },
      ]),
      locale: "en",
      query: "Linear",
    });
    const linear = hits.find((hit) => hit.entry.id === "plugin:linear");
    expect(linear?.entry.surface).toBe("unsupported-bb");
    expect(linear?.href).toBe("/settings/plugins/linear?bb=1");
    expect(
      settingsSearchResultHref({
        aliases: [],
        id: "plugin:chat-tree",
        itemId: null,
        kind: "plugin",
        localizeTitle: false,
        pluginId: "chat-tree",
        sectionId: "plugins",
        surface: "product",
        title: "Conversation tree",
      }),
    ).toBe("/settings/plugins/chat-tree");
  });

  it("can jump to a whole Appearance page without a row id", () => {
    const hits = searchSettingsEntries({
      entries: STATIC_SETTINGS_SEARCH_ENTRIES,
      locale: "zh-Hans",
      query: "外观",
    });
    expect(
      hits.some((hit) => hit.entry.id === "section:appearance:product"),
    ).toBe(true);
    expect(
      hits.find((hit) => hit.entry.id === "section:appearance:product")?.href,
    ).toBe("/settings/appearance");
  });
});
