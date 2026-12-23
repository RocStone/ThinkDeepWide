import { atom } from "jotai";
import { fuzzyMatchText } from "@bb/fuzzy-match";
import type { AppLocale } from "@bb/domain";
import {
  appSettingsMessageFromEnglish,
  type AppSettingsMessageKey,
} from "@/lib/app-i18n";
import { getPluginConfigurationRoutePath } from "@/lib/route-paths";
import {
  getSettingsSectionRoutePath,
  SETTINGS_NAV_SECTIONS,
  type SettingsSectionId,
} from "./settings-sections";
import {
  isProductSettingsPlugin,
  settingsPluginLabel,
  withUnsupportedBbSettingsHref,
  type SettingsSurface,
} from "./settings-surface";
import type { PluginSettingsEntry } from "./plugin-settings-entries";

export const SETTINGS_SEARCH_LIMIT = 40;

export const settingsSearchQueryAtom = atom("");

export type SettingsSearchKind = "section" | "control" | "plugin";

export interface SettingsSearchEntry {
  aliases: readonly string[];
  id: string;
  itemId: string | null;
  kind: SettingsSearchKind;
  localizeTitle: boolean;
  pluginId: string | null;
  sectionId: SettingsSectionId;
  surface: SettingsSurface;
  title: string;
}

export interface SettingsSearchHit {
  entry: SettingsSearchEntry;
  href: string;
  pathLabel: string;
  title: string;
}

interface ControlEntryArgs {
  aliases?: readonly string[];
  id: string;
  itemId?: string;
  sectionId: SettingsSectionId;
  surface?: SettingsSurface;
  title: string;
}

const SECTION_LABEL = Object.fromEntries(
  SETTINGS_NAV_SECTIONS.map((section) => [section.id, section.label]),
) as Record<SettingsSectionId, string>;

function sectionAliases(sectionId: SettingsSectionId): readonly string[] {
  const label = SECTION_LABEL[sectionId];
  const zh = appSettingsMessageFromEnglish("zh-Hans", label);
  return zh === label ? [label] : [label, zh];
}

function control(args: ControlEntryArgs): SettingsSearchEntry {
  return {
    aliases: args.aliases ?? [],
    id: args.id,
    itemId: args.itemId ?? args.id,
    kind: "control",
    localizeTitle: true,
    pluginId: null,
    sectionId: args.sectionId,
    surface: args.surface ?? "product",
    title: args.title,
  };
}

function section(args: {
  aliases?: readonly string[];
  sectionId: SettingsSectionId;
  surface?: SettingsSurface;
}): SettingsSearchEntry {
  const title = SECTION_LABEL[args.sectionId];
  return {
    aliases: args.aliases ?? [],
    id: `section:${args.sectionId}:${args.surface ?? "product"}`,
    itemId: null,
    kind: "section",
    localizeTitle: true,
    pluginId: null,
    sectionId: args.sectionId,
    surface: args.surface ?? "product",
    title,
  };
}

export const STATIC_SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
  section({ sectionId: "general", aliases: ["settings", "设置", "偏好"] }),
  control({
    id: "general.language",
    sectionId: "general",
    title: "Language",
    aliases: ["locale", "中文", "英语", "简体", "zh-Hans", "i18n"],
  }),
  control({
    id: "general.navigate-after-create",
    sectionId: "general",
    title: "Navigate to threads on creation",
  }),
  control({
    id: "general.rich-text",
    sectionId: "general",
    title: "Markdown formatting in prompt box",
    aliases: ["composer", "prompt", "输入框"],
  }),
  control({
    id: "general.node-drafts",
    sectionId: "general",
    title: "Save drafts separately for each node",
    aliases: ["draft", "node", "tree", "草稿", "节点"],
  }),
  control({
    id: "general.follow-up",
    sectionId: "general",
    title: "Default thread followup behavior",
    aliases: ["steer", "queue", "Enter", "排队", "引导"],
  }),
  control({
    id: "general.open-links",
    sectionId: "general",
    title: "Open links in the in-app browser",
  }),
  control({
    id: "general.rewrite-localhost",
    sectionId: "general",
    title: "Rewrite localhost links",
  }),
  control({
    id: "general.branch-prefix",
    sectionId: "general",
    title: "Worktree branch prefix",
    aliases: ["git", "branch", "分支"],
  }),
  control({
    id: "general.streamer-mode",
    sectionId: "general",
    title: "Streamer mode",
    aliases: ["privacy", "screen share", "隐私"],
  }),
  control({
    id: "general.computer-use",
    sectionId: "general",
    title: "Computer Use",
    aliases: ["Codex Desktop", "桌面控制"],
  }),
  control({
    id: "general.microphone",
    sectionId: "general",
    title: "Microphone",
    aliases: ["voice", "audio", "语音", "输入"],
  }),
  control({
    id: "general.debug-events",
    sectionId: "general",
    title: "Show unhandled provider events",
    aliases: ["debug", "诊断"],
  }),
  section({
    sectionId: "appearance",
    aliases: ["theme", "font", "colour", "color", "外观", "字体", "主题"],
  }),
  control({
    id: "appearance.sidebar",
    sectionId: "appearance",
    title: "Sidebar",
    aliases: ["thread list", "任务列表"],
  }),
  control({
    id: "appearance.navigation",
    sectionId: "appearance",
    title: "Navigation",
  }),
  control({
    id: "appearance.source-code",
    sectionId: "appearance",
    title: "Source code",
    aliases: ["monaco", "editor", "代码"],
  }),
  control({
    id: "appearance.diffs",
    sectionId: "appearance",
    title: "Diffs",
    aliases: ["diff", "差异"],
  }),
  control({
    id: "appearance.theme",
    sectionId: "appearance",
    title: "Theme",
    aliases: ["dark", "light", "system", "深色", "浅色"],
  }),
  control({
    id: "appearance.palette",
    sectionId: "appearance",
    title: "Palette",
    aliases: ["color", "colour", "配色"],
  }),
  control({
    id: "appearance.favicon",
    sectionId: "appearance",
    title: "Favicon color",
    aliases: ["tab", "icon"],
  }),
  control({
    id: "appearance.split-dimming",
    sectionId: "appearance",
    title: "Fade inactive splits",
    aliases: ["split", "分栏"],
  }),
  control({
    id: "appearance.ui-font",
    sectionId: "appearance",
    title: "Interface font",
    aliases: [
      "font",
      "typeface",
      "PingFang",
      "苹方",
      "Inter",
      "system-ui",
      "字体",
    ],
  }),
  control({
    id: "appearance.mono-font",
    sectionId: "appearance",
    title: "Monospace font",
    aliases: [
      "code font",
      "JetBrains",
      "Menlo",
      "等宽",
      "代码字体",
      "terminal",
      "终端",
    ],
  }),
  control({
    id: "appearance.cjk-fallback",
    sectionId: "appearance",
    title: "Chinese fallback",
    aliases: ["CJK", "PingFang SC", "苹方", "回退", "中文", "字体", "fallback"],
  }),
  control({
    id: "appearance.message-font-size",
    sectionId: "appearance",
    title: "Message text",
    aliases: ["font size", "字号", "大小"],
  }),
  section({ sectionId: "keyboard", aliases: ["shortcut", "快捷键", "热键"] }),
  control({
    id: "keyboard.hints",
    sectionId: "keyboard",
    title: "Show keyboard hints when holding CMD / Control",
  }),
  control({
    id: "keyboard.shortcuts",
    sectionId: "keyboard",
    itemId: "keyboard.shortcuts",
    title: "Keyboard shortcuts",
    aliases: ["keybinding", "remap", "快捷键"],
  }),
  section({
    sectionId: "providers",
    aliases: ["model", "Codex", "Grok", "模型"],
  }),
  section({
    sectionId: "usage",
    aliases: ["quota", "limit", "额度", "用量"],
  }),
  section({ sectionId: "files", aliases: ["editor", "open", "文件", "打开"] }),
  control({
    id: "files.local-editor",
    sectionId: "files",
    title: "Local editor integration",
  }),
  section({ sectionId: "machines", aliases: ["SSH", "host", "主机", "机器"] }),
  section({ sectionId: "updates", aliases: ["upgrade", "version", "更新"] }),
  section({
    sectionId: "plugins",
    aliases: ["extension", "installed", "插件"],
  }),
  section({ sectionId: "mcp", aliases: ["MCP", "server", "服务器"] }),
  section({
    sectionId: "community",
    aliases: ["Discord", "GitHub", "社区"],
  }),
  control({
    id: "community.discord",
    sectionId: "community",
    title: "Discord",
  }),
  control({
    id: "community.github",
    sectionId: "community",
    title: "GitHub",
  }),
  section({
    sectionId: "archived",
    aliases: ["archive", "归档"],
  }),
  section({
    sectionId: "marketplaces",
    surface: "unsupported-bb",
    aliases: ["marketplace", "市场"],
  }),
  section({
    sectionId: "experiments",
    surface: "unsupported-bb",
    aliases: ["flag", "实验"],
  }),
  control({
    id: "experiments.changelog",
    sectionId: "experiments",
    surface: "unsupported-bb",
    title: "Changelog preview",
  }),
  control({
    id: "experiments.edit-messages",
    sectionId: "experiments",
    surface: "unsupported-bb",
    title: "Edit messages",
  }),
  control({
    id: "experiments.mobile-app",
    sectionId: "experiments",
    surface: "unsupported-bb",
    title: "Mobile app",
  }),
  control({
    id: "experiments.sidebar-disclosure",
    sectionId: "experiments",
    surface: "unsupported-bb",
    title: "Sidebar progressive disclosure",
  }),
  control({
    id: "experiments.timeline-windowing",
    sectionId: "experiments",
    surface: "unsupported-bb",
    title: "Timeline windowing",
  }),
  section({
    sectionId: "providers",
    surface: "unsupported-bb",
    aliases: ["Claude", "Pi", "Cursor"],
  }),
  section({
    sectionId: "usage",
    surface: "unsupported-bb",
  }),
  section({
    sectionId: "updates",
    surface: "unsupported-bb",
  }),
  section({
    sectionId: "general",
    surface: "unsupported-bb",
  }),
];

export function pluginSettingsSearchEntry(
  plugin: PluginSettingsEntry,
  surface: SettingsSurface = isProductSettingsPlugin(plugin.id)
    ? "product"
    : "unsupported-bb",
): SettingsSearchEntry {
  return {
    aliases:
      plugin.id === "provider-acp" && surface === "product"
        ? ["Grok", "Grok account", "Grok 账号"]
        : [plugin.id],
    id: `plugin:${plugin.id}${plugin.id === "provider-acp" ? `:${surface}` : ""}`,
    itemId: null,
    kind: "plugin",
    localizeTitle: false,
    pluginId: plugin.id,
    sectionId: "plugins",
    surface,
    title: settingsPluginLabel(plugin.id, plugin.label, surface),
  };
}

export function settingsSearchResultHref(entry: SettingsSearchEntry): string {
  const path =
    entry.pluginId === null
      ? getSettingsSectionRoutePath(entry.sectionId)
      : getPluginConfigurationRoutePath({ pluginId: entry.pluginId });
  const withSurface =
    entry.surface === "unsupported-bb"
      ? withUnsupportedBbSettingsHref(path)
      : path;
  return entry.itemId === null ? withSurface : `${withSurface}#${entry.itemId}`;
}

function localizedTitle(locale: AppLocale, entry: SettingsSearchEntry): string {
  if (!entry.localizeTitle) return entry.title;
  return appSettingsMessageFromEnglish(
    locale,
    entry.title as AppSettingsMessageKey,
  );
}

function searchHaystack(entry: SettingsSearchEntry): readonly string[] {
  const sectionLabel = SECTION_LABEL[entry.sectionId];
  const titleZh = entry.localizeTitle
    ? appSettingsMessageFromEnglish("zh-Hans", entry.title)
    : entry.title;
  const sectionZh = appSettingsMessageFromEnglish("zh-Hans", sectionLabel);
  return [
    entry.title,
    titleZh,
    sectionLabel,
    sectionZh,
    ...entry.aliases,
    ...sectionAliases(entry.sectionId),
  ];
}

export function collectSettingsSearchEntries(
  plugins: readonly PluginSettingsEntry[],
): SettingsSearchEntry[] {
  return [
    ...STATIC_SETTINGS_SEARCH_ENTRIES,
    ...plugins.flatMap((plugin) =>
      plugin.id === "provider-acp"
        ? [
            pluginSettingsSearchEntry(plugin, "product"),
            pluginSettingsSearchEntry(plugin, "unsupported-bb"),
          ]
        : [pluginSettingsSearchEntry(plugin)],
    ),
  ];
}

export function searchSettingsEntries(args: {
  entries: readonly SettingsSearchEntry[];
  locale: AppLocale;
  query: string;
}): SettingsSearchHit[] {
  const query = args.query.trim();
  if (query.length === 0) return [];

  const matches = fuzzyMatchText({
    items: args.entries,
    query,
    getText: (entry) => localizedTitle(args.locale, entry),
    getAliases: (entry) => searchHaystack(entry),
    limit: SETTINGS_SEARCH_LIMIT,
  });

  return matches.map((match) => ({
    entry: match.item,
    href: settingsSearchResultHref(match.item),
    pathLabel: appSettingsMessageFromEnglish(
      args.locale,
      SECTION_LABEL[match.item.sectionId],
    ),
    title: localizedTitle(args.locale, match.item),
  }));
}

export function parseSettingsSearchItemId(hash: string): string | null {
  const itemId = hash.startsWith("#") ? hash.slice(1) : hash;
  return itemId.length > 0 ? decodeURIComponent(itemId) : null;
}
