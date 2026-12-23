import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useAtomValue } from "jotai";
import "@bb/shared-ui/icon-extended";
import { PluginIcon } from "@/components/plugin/PluginIcon";
import {
  SectionSidebar,
  SectionSidebarIcon,
  SectionSidebarLabel,
  SectionSidebarActionRow,
  SectionSidebarRow,
} from "@/components/sidebar/SectionSidebar";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { canOpenNativeScreen, shellOpenNative } from "@/lib/native-shell";
import { getPluginConfigurationRoutePath } from "@/lib/route-paths";
import { useSettingsNavState } from "./settings-nav";
import type { SettingsNavState } from "./settings-nav";
import { getSettingsSectionRoutePath } from "./settings-sections";
import type { SettingsNavSection } from "./settings-sections";
import {
  filterSettingsPluginsForSurface,
  filterSettingsSectionsForSurface,
  settingsPluginLabel,
  withUnsupportedBbSettingsHref,
  type SettingsSurface,
} from "./settings-surface";
import {
  appSettingsMessage,
  appSettingsMessageFromEnglish,
} from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import { CHROME_SECTION_LABEL_CLASS } from "@bb/shared-ui/chrome-style-tokens";
import type { PluginSettingsEntry } from "./plugin-settings-entries";
import {
  SettingsSearchPanel,
  settingsSearchIsActive,
} from "./SettingsSearchPanel";
import { settingsSearchQueryAtom } from "./settings-search-catalog";

interface SettingsSidebarProps {
  onResizeMouseDown: (event: ReactMouseEvent<HTMLDivElement>) => void;
  isResizing: boolean;
  showTopReserve: boolean;
  appRoutePath: string;
  appRouteState?: unknown;
  mobileHosted?: boolean;
}

type SettingsSidebarNavigation = Pick<
  SettingsNavState,
  | "activePluginId"
  | "activeSection"
  | "pluginEntries"
  | "sections"
  | "settingsSurface"
>;

interface SettingsSidebarContentProps extends SettingsSidebarProps {
  navigation: SettingsSidebarNavigation;
  testIdPrefix?: string;
}

function settingsHref(path: string, surface: SettingsSurface): string {
  return surface === "unsupported-bb"
    ? withUnsupportedBbSettingsHref(path)
    : path;
}

function SettingsSurfaceTree({
  activePluginId,
  activeSection,
  archivedSections,
  pluginEntries,
  sections,
  settingsSurface,
  treeSurface,
}: {
  activePluginId: string | null;
  activeSection: SettingsNavState["activeSection"];
  archivedSections: readonly SettingsNavSection[];
  pluginEntries: readonly PluginSettingsEntry[];
  sections: readonly SettingsNavSection[];
  settingsSurface: SettingsSurface;
  treeSurface: SettingsSurface;
}) {
  const locale = useAppLocale();
  const visibleSections = sections.filter(
    (section) => section.id !== "archived",
  );
  const isTreeActive = settingsSurface === treeSurface;

  return (
    <>
      {visibleSections.length > 0 ? (
        <>
          <SectionSidebarLabel>
            {appSettingsMessage(locale, "Settings")}
          </SectionSidebarLabel>
          <div className="mt-1 space-y-0.5">
            {visibleSections.map((section) => (
              <SectionSidebarRow
                key={`${treeSurface}:${section.id}`}
                active={isTreeActive && activeSection === section.id}
                label={appSettingsMessageFromEnglish(locale, section.label)}
                to={settingsHref(
                  getSettingsSectionRoutePath(section.id),
                  treeSurface,
                )}
              >
                <SectionSidebarIcon name={section.icon} />
              </SectionSidebarRow>
            ))}
          </div>
        </>
      ) : null}
      {pluginEntries.length > 0 ? (
        <>
          <div className={visibleSections.length > 0 ? "mt-4" : undefined}>
            <SectionSidebarLabel>
              {appSettingsMessage(locale, "Plugins")}
            </SectionSidebarLabel>
          </div>
          <div className="mt-1 space-y-0.5">
            {pluginEntries.map((entry) => (
              <SectionSidebarRow
                key={`${treeSurface}:${entry.id}`}
                active={isTreeActive && activePluginId === entry.id}
                label={settingsPluginLabel(entry.id, entry.label, treeSurface)}
                to={settingsHref(
                  getPluginConfigurationRoutePath({ pluginId: entry.id }),
                  treeSurface,
                )}
              >
                <PluginIcon
                  pluginId={entry.id}
                  icon={entry.icon}
                  className="size-4 shrink-0"
                />
              </SectionSidebarRow>
            ))}
          </div>
        </>
      ) : null}
      {archivedSections.map((section) => (
        <div key={section.id} className="mt-4">
          <SectionSidebarLabel>
            {appSettingsMessage(locale, "Archived")}
          </SectionSidebarLabel>
          <div className="mt-1 space-y-0.5">
            <SectionSidebarRow
              active={isTreeActive && activeSection === section.id}
              label={appSettingsMessageFromEnglish(locale, section.label)}
              to={settingsHref(
                getSettingsSectionRoutePath(section.id),
                treeSurface,
              )}
            >
              <SectionSidebarIcon name={section.icon} />
            </SectionSidebarRow>
          </div>
        </div>
      ))}
    </>
  );
}

export function SettingsSidebarContent({
  onResizeMouseDown,
  isResizing,
  showTopReserve,
  appRoutePath,
  appRouteState,
  mobileHosted,
  navigation,
  testIdPrefix = "settings",
}: SettingsSidebarContentProps) {
  const {
    activePluginId,
    activeSection,
    pluginEntries,
    sections,
    settingsSurface,
  } = navigation;
  const locale = useAppLocale();
  const [unsupportedExpanded, setUnsupportedExpanded] = useState(
    settingsSurface === "unsupported-bb",
  );
  useEffect(() => {
    if (settingsSurface === "unsupported-bb") {
      setUnsupportedExpanded(true);
    }
  }, [settingsSurface]);

  const productSections = filterSettingsSectionsForSurface(sections, "product");
  const unsupportedSections = filterSettingsSectionsForSurface(
    sections,
    "unsupported-bb",
  );
  const productPlugins = filterSettingsPluginsForSurface(
    pluginEntries,
    "product",
  );
  const unsupportedPlugins = filterSettingsPluginsForSurface(
    pluginEntries,
    "unsupported-bb",
  );
  const productArchived = productSections.filter(
    (section) => section.id === "archived",
  );
  const productMain = productSections.filter(
    (section) => section.id !== "archived",
  );
  const searchQuery = useAtomValue(settingsSearchQueryAtom);
  const searching = settingsSearchIsActive(searchQuery);

  return (
    <SectionSidebar
      backLabel={appSettingsMessage(locale, "Back to app")}
      backTo={appRoutePath}
      backState={appRouteState}
      isResizing={isResizing}
      mobileHosted={mobileHosted}
      onResizeMouseDown={onResizeMouseDown}
      showTopReserve={showTopReserve}
      testIdPrefix={testIdPrefix}
    >
      <SettingsSearchPanel pluginEntries={pluginEntries} />
      {searching ? null : (
        <>
          <SettingsSurfaceTree
            activePluginId={activePluginId}
            activeSection={activeSection}
            archivedSections={productArchived}
            pluginEntries={productPlugins}
            sections={productMain}
            settingsSurface={settingsSurface}
            treeSurface="product"
          />
          {canOpenNativeScreen() ? (
            <>
              <div className="mt-4">
                <SectionSidebarLabel>
                  {appSettingsMessage(locale, "This phone")}
                </SectionSidebarLabel>
              </div>
              <div className="mt-1 space-y-0.5">
                <SectionSidebarActionRow
                  label={appSettingsMessage(locale, "This device")}
                  testId="settings-nav-native-device"
                  onClick={() => shellOpenNative("device-settings")}
                >
                  <SectionSidebarIcon name="Smartphone" />
                </SectionSidebarActionRow>
              </div>
            </>
          ) : null}
          {unsupportedSections.length > 0 || unsupportedPlugins.length > 0 ? (
            <div className="mt-4 border-t border-border pt-4">
              <button
                type="button"
                aria-expanded={unsupportedExpanded}
                className={cn(
                  CHROME_SECTION_LABEL_CLASS,
                  "flex w-full items-center gap-1 text-left",
                )}
                onClick={() => setUnsupportedExpanded((open) => !open)}
              >
                <Icon
                  name="ChevronRight"
                  className={cn(
                    "size-3 shrink-0 transition-transform",
                    unsupportedExpanded && "rotate-90",
                  )}
                />
                <span className="min-w-0 flex-1">
                  {appSettingsMessage(locale, "Unsupported bb features")}
                </span>
              </button>
              {unsupportedExpanded ? (
                <div className="mt-2">
                  <SettingsSurfaceTree
                    activePluginId={activePluginId}
                    activeSection={activeSection}
                    archivedSections={[]}
                    pluginEntries={unsupportedPlugins}
                    sections={unsupportedSections}
                    settingsSurface={settingsSurface}
                    treeSurface="unsupported-bb"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </SectionSidebar>
  );
}

export function SettingsSidebar({
  onResizeMouseDown,
  isResizing,
  showTopReserve,
  appRoutePath,
  appRouteState,
  mobileHosted,
}: SettingsSidebarProps) {
  const navigation = useSettingsNavState();

  return (
    <SettingsSidebarContent
      appRoutePath={appRoutePath}
      appRouteState={appRouteState}
      isResizing={isResizing}
      mobileHosted={mobileHosted}
      navigation={navigation}
      onResizeMouseDown={onResizeMouseDown}
      showTopReserve={showTopReserve}
    />
  );
}
