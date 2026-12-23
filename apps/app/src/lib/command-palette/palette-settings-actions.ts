import {
  getSettingsSectionRoutePath,
  type SettingsNavSection,
} from "@/components/settings/settings-sections";
import type { PluginSettingsEntry } from "@/components/settings/plugin-settings-entries";
import {
  isProductSettingsPlugin,
  isProductSettingsSection,
  settingsPluginLabel,
} from "@/components/settings/settings-surface";
import { getPluginConfigurationRoutePath } from "@/lib/route-paths";
import type { PaletteAction } from "./palette-action";
import type { AppLocale } from "@bb/domain";
import {
  appSettingsMessage,
  appSettingsMessageFromEnglish,
} from "@/lib/app-i18n";

interface BuildSettingsPaletteActionsArgs {
  locale: AppLocale;
  navigate: (path: string) => void;
  pluginEntries: readonly PluginSettingsEntry[];
  sections: readonly SettingsNavSection[];
}

export function buildSettingsPaletteActions(
  args: BuildSettingsPaletteActionsArgs,
): PaletteAction[] {
  return [
    ...args.sections
      .filter((section) => isProductSettingsSection(section.id))
      .map((section) => ({
        id: `settings:${section.id}`,
        group: "Settings",
        title: appSettingsMessage(args.locale, "{section} settings", {
          section: appSettingsMessageFromEnglish(args.locale, section.label),
        }),
        shortcut: null,
        run: () => args.navigate(getSettingsSectionRoutePath(section.id)),
      })),
    ...args.pluginEntries
      .filter((plugin) => isProductSettingsPlugin(plugin.id))
      .map((plugin) => ({
        id: `settings:plugin:${plugin.id}`,
        group: "Plugin settings",
        title: appSettingsMessage(args.locale, "{section} settings", {
          section: settingsPluginLabel(plugin.id, plugin.label, "product"),
        }),
        shortcut: null,
        run: () =>
          args.navigate(
            getPluginConfigurationRoutePath({ pluginId: plugin.id }),
          ),
      })),
  ];
}
