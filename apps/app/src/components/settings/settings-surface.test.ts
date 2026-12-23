import { describe, expect, it } from "vitest";
import { SETTINGS_NAV_SECTIONS } from "./settings-sections";
import {
  filterProvidersForSettingsSurface,
  filterSettingsPluginsForSurface,
  filterSettingsSectionsForSurface,
  hasUnsupportedBbSettingsQuery,
  resolveSettingsSurface,
  withUnsupportedBbSettingsHref,
} from "./settings-surface";

describe("settings surface", () => {
  it("keeps product sections and shares provider surfaces with the unsupported tree", () => {
    const product = filterSettingsSectionsForSurface(
      SETTINGS_NAV_SECTIONS,
      "product",
    ).map((section) => section.id);
    const unsupported = filterSettingsSectionsForSurface(
      SETTINGS_NAV_SECTIONS,
      "unsupported-bb",
    ).map((section) => section.id);

    expect(product).toEqual([
      "general",
      "providers",
      "appearance",
      "keyboard",
      "usage",
      "files",
      "machines",
      "updates",
      "plugins",
      "mcp",
      "community",
      "archived",
    ]);
    expect(unsupported).toEqual([
      "general",
      "providers",
      "usage",
      "updates",
      "marketplaces",
      "experiments",
    ]);
  });

  it("puts unknown plugins on the unsupported bb tree", () => {
    const plugins = [
      { id: "chat-tree" },
      { id: "provider-codex" },
      { id: "provider-acp" },
      { id: "keep-awake" },
      { id: "provider-claude-code" },
      { id: "connect" },
    ];

    expect(
      filterSettingsPluginsForSurface(plugins, "product").map(
        (plugin) => plugin.id,
      ),
    ).toEqual([
      "chat-tree",
      "provider-codex",
      "provider-acp",
      "keep-awake",
    ]);
    expect(
      filterSettingsPluginsForSurface(plugins, "unsupported-bb").map(
        (plugin) => plugin.id,
      ),
    ).toEqual(["provider-acp", "provider-claude-code", "connect"]);
  });

  it("treats the bb query and unsupported-only routes as the second tree", () => {
    expect(hasUnsupportedBbSettingsQuery("?bb=1")).toBe(true);
    expect(withUnsupportedBbSettingsHref("/settings")).toBe("/settings?bb=1");
    expect(
      resolveSettingsSurface({
        pluginId: null,
        search: "",
        sectionId: "general",
      }),
    ).toBe("product");
    expect(
      resolveSettingsSurface({
        pluginId: null,
        search: "?bb=1",
        sectionId: "general",
      }),
    ).toBe("unsupported-bb");
    expect(
      resolveSettingsSurface({
        pluginId: null,
        search: "",
        sectionId: "experiments",
      }),
    ).toBe("unsupported-bb");
    expect(
      resolveSettingsSurface({
        pluginId: "keep-awake",
        search: "",
        sectionId: null,
      }),
    ).toBe("product");
    expect(
      resolveSettingsSurface({
        pluginId: "connect",
        search: "",
        sectionId: null,
      }),
    ).toBe("unsupported-bb");
  });

  it("keeps bundled engines on the product tree and optional CLIs on the unsupported tree", () => {
    const providers = [
      { id: "codex" },
      { id: "grok" },
      { id: "claude-code" },
      { id: "acp-cursor" },
    ];
    expect(
      filterProvidersForSettingsSurface(providers, "product").map(
        (provider) => provider.id,
      ),
    ).toEqual(["codex", "grok"]);
    expect(
      filterProvidersForSettingsSurface(providers, "unsupported-bb").map(
        (provider) => provider.id,
      ),
    ).toEqual(["claude-code", "acp-cursor"]);
  });
});
