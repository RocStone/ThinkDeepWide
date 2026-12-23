import { describe, expect, it } from "vitest";
import {
  appEnglishCatalogHasNoChinese,
  appMessage,
  appMessagesComplete,
  appSettingsMessage,
  appSettingsMessageFromEnglish,
  localizeSettingsText,
  settingsEnglishCatalogHasNoChinese,
} from "./app-i18n";

describe("fork-owned App messages", () => {
  it("keeps English and Simplified Chinese catalogs complete", () => {
    expect(appMessagesComplete()).toBe(true);
    expect(appEnglishCatalogHasNoChinese()).toBe(true);
    expect(appMessage("en", "browseWorkspaceFiles")).toBe(
      "Browse workspace files",
    );
    expect(appMessage("zh-Hans", "browseWorkspaceFiles")).toBe(
      "浏览工作区文件",
    );
    expect(appMessage("en", "rocExtensions")).toBe("ThinkDeepWide extensions");
    expect(appMessage("zh-Hans", "rocExtensions")).toBe("ThinkDeepWide 扩展");
    expect(appSettingsMessage("en", "MCP servers")).toBe("MCP servers");
    expect(appSettingsMessage("zh-Hans", "MCP servers")).toBe("MCP 服务");
    expect(appSettingsMessage("en", "Unsupported bb features")).toBe(
      "Unsupported bb features",
    );
    expect(appSettingsMessage("zh-Hans", "Unsupported bb features")).toBe(
      "目前尚未支持的bb功能",
    );
    expect(settingsEnglishCatalogHasNoChinese()).toBe(true);
    expect(appSettingsMessage("en", "Modified Codex")).toBe("Modified Codex");
    expect(appSettingsMessage("zh-Hans", "Modified Codex")).toBe(
      "Codex 魔改版",
    );
    expect(appSettingsMessage("en", "Modified Grok")).toBe("Modified Grok");
    expect(appSettingsMessage("zh-Hans", "Modified Grok")).toBe("Grok 魔改版");
    expect(appSettingsMessage("zh-Hans", "Bundled engines")).toBe("内置引擎");
    expect(appSettingsMessage("zh-Hans", "Optional CLIs")).toBe("可选 CLI");
    expect(appSettingsMessage("zh-Hans", "Machine updates")).toBe("机器更新");
    expect(appSettingsMessage("zh-Hans", "Configuration")).toBe("配置");
    expect(
      appSettingsMessage("zh-Hans", "Installing Grok on {name}…", {
        name: "dev-box",
      }),
    ).toBe("正在把 Grok 安装到 dev-box…");
  });

  it("localizes catalogued Settings chrome and leaves uncatalogued proper names in English", () => {
    expect(localizeSettingsText("zh-Hans", "Modified Codex")).toBe(
      "Codex 魔改版",
    );
    expect(localizeSettingsText("en", "Modified Codex")).toBe("Modified Codex");
    expect(localizeSettingsText("zh-Hans", "Claude Code")).toBe("Claude Code");
    expect(localizeSettingsText("zh-Hans", "Keep Awake")).toBe("Keep Awake");
    expect(localizeSettingsText("en", "Codex 魔改版")).toBe("Modified Codex");
    expect(localizeSettingsText("zh-Hans", "Codex 魔改版")).toBe(
      "Codex 魔改版",
    );
    expect(
      localizeSettingsText("zh-Hans", "Open {name} settings", {
        name: "Codex 魔改版",
      }),
    ).toBe("打开 Codex 魔改版 设置");
  });

  it("interpolates runtime identity without translating user or provider data", () => {
    expect(
      appMessage("zh-Hans", "floatingPreview", { title: "README.md" }),
    ).toBe("README.md 浮动预览");
    expect(
      appMessage("en", "codexOfficialCurrentVersion", {
        version: "1.2.3",
      }),
    ).toBe("Official release 1.2.3 is current.");
  });

  it("translates typed Settings copy and rejects uncatalogued dynamic metadata", () => {
    expect(appSettingsMessage("zh-Hans", "Keyboard shortcuts")).toBe(
      "键盘快捷键",
    );
    expect(
      appSettingsMessage("zh-Hans", "Checked {time}", { time: "刚刚" }),
    ).toBe("检查于 刚刚");
    expect(() =>
      appSettingsMessageFromEnglish("zh-Hans", "uncatalogued setting"),
    ).toThrow("Missing zh-Hans settings translation");
  });
});
