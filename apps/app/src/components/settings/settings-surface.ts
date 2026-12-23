import { isBundledEngineProvider } from "@/lib/bundled-engine-providers";
import type { SettingsSectionId } from "./settings-sections";

export type SettingsSurface = "product" | "unsupported-bb";

export const UNSUPPORTED_BB_SETTINGS_QUERY = "bb";
export const UNSUPPORTED_BB_SETTINGS_VALUE = "1";

const PRODUCT_SETTINGS_SECTION_IDS: ReadonlySet<SettingsSectionId> = new Set([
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

const UNSUPPORTED_BB_ONLY_SETTINGS_SECTION_IDS: ReadonlySet<SettingsSectionId> =
  new Set(["marketplaces", "experiments"]);

const SHARED_PROVIDER_SETTINGS_SECTION_IDS: ReadonlySet<SettingsSectionId> =
  new Set(["providers", "usage", "updates"]);

const PRODUCT_SETTINGS_PLUGIN_IDS: ReadonlySet<string> = new Set([
  "chat-tree",
  "keep-awake",
  "provider-acp",
  "provider-codex",
]);

export function isProductSettingsSection(
  sectionId: SettingsSectionId,
): boolean {
  return PRODUCT_SETTINGS_SECTION_IDS.has(sectionId);
}

export function isUnsupportedBbOnlySettingsSection(
  sectionId: SettingsSectionId,
): boolean {
  return UNSUPPORTED_BB_ONLY_SETTINGS_SECTION_IDS.has(sectionId);
}

export function isProductSettingsPlugin(pluginId: string): boolean {
  return PRODUCT_SETTINGS_PLUGIN_IDS.has(pluginId);
}

export function settingsPluginLabel(
  pluginId: string,
  label: string,
  surface: SettingsSurface,
): string {
  return pluginId === "provider-acp" && surface === "product"
    ? "Grok provider"
    : label;
}

export function hasUnsupportedBbSettingsQuery(search: string): boolean {
  const query = search.startsWith("?") ? search.slice(1) : search;
  return (
    new URLSearchParams(query).get(UNSUPPORTED_BB_SETTINGS_QUERY) ===
    UNSUPPORTED_BB_SETTINGS_VALUE
  );
}

export function withUnsupportedBbSettingsHref(path: string): string {
  const [pathname, existingSearch = ""] = path.split("?");
  const params = new URLSearchParams(existingSearch);
  params.set(UNSUPPORTED_BB_SETTINGS_QUERY, UNSUPPORTED_BB_SETTINGS_VALUE);
  const serialized = params.toString();
  return serialized.length > 0 ? `${pathname}?${serialized}` : pathname;
}

interface ResolveSettingsSurfaceArgs {
  pluginId: string | null;
  search: string;
  sectionId: SettingsSectionId | null;
}

export function resolveSettingsSurface(
  args: ResolveSettingsSurfaceArgs,
): SettingsSurface {
  if (hasUnsupportedBbSettingsQuery(args.search)) {
    return "unsupported-bb";
  }
  if (args.pluginId !== null) {
    return isProductSettingsPlugin(args.pluginId)
      ? "product"
      : "unsupported-bb";
  }
  if (
    args.sectionId !== null &&
    isUnsupportedBbOnlySettingsSection(args.sectionId)
  ) {
    return "unsupported-bb";
  }
  return "product";
}

export function filterSettingsSectionsForSurface<
  T extends { id: SettingsSectionId },
>(sections: readonly T[], surface: SettingsSurface): readonly T[] {
  if (surface === "product") {
    return sections.filter((section) => isProductSettingsSection(section.id));
  }
  return sections.filter(
    (section) =>
      section.id === "general" ||
      isUnsupportedBbOnlySettingsSection(section.id) ||
      SHARED_PROVIDER_SETTINGS_SECTION_IDS.has(section.id),
  );
}

export function filterProvidersForSettingsSurface<T extends { id: string }>(
  providers: readonly T[],
  surface: SettingsSurface,
): readonly T[] {
  return providers.filter((provider) =>
    surface === "product"
      ? isBundledEngineProvider(provider.id)
      : !isBundledEngineProvider(provider.id),
  );
}

export function filterSettingsPluginsForSurface<T extends { id: string }>(
  plugins: readonly T[],
  surface: SettingsSurface,
): readonly T[] {
  return plugins.filter((plugin) =>
    surface === "product"
      ? isProductSettingsPlugin(plugin.id)
      : plugin.id === "provider-acp" || !isProductSettingsPlugin(plugin.id),
  );
}
