import { describe, expect, it } from "vitest";
import { localizePluginMarketplaceOverview } from "./plugin-marketplace-localization";

describe("plugin marketplace overview localization", () => {
  it("uses localized copy for the bundled chat-tree plugin", () => {
    const entry = {
      pluginId: "chat-tree",
      source: "builtin:chat-tree",
      overview: "internal implementation details",
    };

    expect(localizePluginMarketplaceOverview("en", entry)).toContain(
      "Conversation tree",
    );
    expect(localizePluginMarketplaceOverview("zh-Hans", entry)).toContain(
      "对话树",
    );
  });

  it("keeps marketplace supplied copy for third-party plugins", () => {
    const entry = {
      pluginId: "example",
      source: "npm:example",
      overview: "Plugin supplied overview",
    };

    expect(localizePluginMarketplaceOverview("zh-Hans", entry)).toBe(
      "Plugin supplied overview",
    );
  });
});
