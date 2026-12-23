import { useMemo, useState, type ReactNode } from "react";
import {
  Navigate,
  useNavigate,
  useLocation,
  matchPath,
} from "react-router-dom";
import "@bb/shared-ui/icon-extended";
import {
  builtInThemes,
  defaultAppSettings,
  defaultAppTheme,
  defaultExperiments,
  managedBranchPrefixSchema,
  type AppTheme,
  type FaviconColorPreference,
  type LanguagePreference,
  type PluginThemeMeta,
} from "@bb/domain";
import type {
  WorkspaceOpenTarget,
  WorkspaceOpenTargetId,
} from "@bb/host-daemon-contract";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { Input } from "@bb/shared-ui/input";
import { Switch } from "@bb/shared-ui/switch";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { PageShell } from "@/components/ui/page-shell.js";
import {
  SettingsSection,
  SettingsWithControl,
} from "@/components/ui/settings-section.js";
import { WorkspaceOpenTargetIcon } from "@/components/workspace-open-target/WorkspaceOpenTargetIcon";
import {
  setPreferredTheme,
  useThemePreference,
  type ThemePreference,
} from "@/hooks/useTheme";
import { useHostDaemon, useLocalHostDaemonAccess } from "@/hooks/useHostDaemon";
import { UsageLimitsSettingsSection } from "@/components/settings/UsageLimitsSettingsSection";
import { ProvidersSettingsSection } from "@/components/settings/ProvidersSettingsSection";
import { CodeRendererSettings } from "@/components/settings/CodeRendererSettings";
import { SidebarThreadListSetting } from "@/components/settings/SidebarThreadListSetting";
import { SidebarNavigationSetting } from "@/components/settings/SidebarNavigationSetting";
import { FontSettings } from "@/components/settings/FontSettings";
import { NodeDraftSetting } from "@/components/settings/NodeDraftSetting";
import { MessageFontSizeSetting } from "@/components/settings/MessageFontSizeSetting";
import { SplitDimmingSetting } from "@/components/settings/SplitDimmingSetting";
import { useSettingsNavState } from "@/components/settings/settings-nav";
import { useSettingsSearchHighlight } from "@/components/settings/use-settings-search-highlight";
import type { SettingsSurface } from "@/components/settings/settings-surface";
import { PluginsOverview } from "@/components/plugin/PluginsOverview";
import { PluginDetailPaneView } from "@/views/ToolsView";
import { SETTINGS_PLUGIN_ROUTE_PATH } from "@/lib/route-paths";
import { PluginSettingsPage } from "@/components/plugin/PluginSettings";
import { FileOpenersSettingsSection } from "@/components/settings/FileOpenersSettingsSection";
import { VoiceInputSettingsSection } from "@/components/settings/VoiceInputSettingsSection";
import { CommunitySettingsSection } from "@/components/settings/CommunitySettingsSection";
import { UpdatesSettingsSection } from "@/components/settings/UpdatesSettingsSection";
import { KeyboardSettingsSection } from "@/components/settings/KeyboardSettingsSection";
import { MachinesSettingsSection } from "@/components/settings/MachinesSettingsSection";

import { ArchivedThreadsSettingsSection } from "@/components/settings/ArchivedThreadsSettingsSection";
import { CliSkillsSettingsSection } from "@/components/settings/CliSkillsSettingsSection";
import { MarketplacesSettingsSection } from "@/components/settings/MarketplacesSettingsSection";
import { McpSettingsSection } from "@/components/settings/McpSettingsSection";
import {
  useUpdateGeneralSettings,
  useUpdateAppearance,
  useUpdateExperiments,
} from "@/hooks/mutations/settings-mutations";
import { useSystemConfig } from "@/hooks/queries/system-queries";
import { useWorkspaceOpenTargets } from "@/hooks/useWorkspaceOpenTargets";
import { isDesktopBrowserAvailable } from "@/lib/bb-desktop";
import {
  FAVICON_COLOR_VALUES,
  getFaviconGlyphHref,
} from "@/lib/favicon-color-preference";
import { useOpenLinksInAppBrowserPreference } from "@/lib/in-app-browser-link-preference";
import { useRewriteLocalhostLinksPreference } from "@/lib/localhost-link-rewrite-preference";
import { useRichTextEditingPreference } from "@/lib/rich-text-editing-preference";
import {
  SETTINGS_ROUTE_PATH,
  getRootComposeRoutePath,
} from "@/lib/route-paths";
import { useNavigateToThreadAfterCreatePreference } from "@/lib/root-compose-create-preference";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  appMessage,
  appSettingsMessage,
  type AppSettingsMessageKey,
} from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import {
  resolvePreferredWorkspaceOpenTarget,
  supportsWorkspaceOpenTargetCapability,
  useFileOpenTargetPreference,
  useWorkspaceOpenTargetPreference,
  type StoredWorkspaceOpenTargetPreference,
  type WorkspaceOpenTargetCapability,
} from "@/lib/workspace-open-target-preference";
import { getWorkspaceOpenTargetFallbackLabel } from "@/components/workspace-open-target/workspace-open-target-display";
import type { LocalHostDaemonAccessState } from "@/lib/local-host-daemon-access";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";

const LOCAL_EDITOR_INTEGRATION_DOCS_URL =
  "https://github.com/RocStone/ThinkDeepWide/blob/main/docs/guides/multiple-devices.md#open-bb-from-another-browser";

interface ThemePreferenceOption {
  label: AppSettingsMessageKey;
  value: ThemePreference;
}

interface FaviconColorOption {
  label: AppSettingsMessageKey;
  value: FaviconColorPreference;
}

interface LocalOpenTargetPreferenceDefinition {
  capability: WorkspaceOpenTargetCapability;
  emptyDescription: AppSettingsMessageKey;
  label: AppSettingsMessageKey;
}

interface LocalOpenTargetPreferenceControlProps {
  definition: LocalOpenTargetPreferenceDefinition;
  onTargetChange: (targetId: WorkspaceOpenTargetId) => void;
  preferredTargetId: StoredWorkspaceOpenTargetPreference;
  targets: WorkspaceOpenTarget[];
}

export interface LocalOpenTargetSettingsSectionProps {
  accessState: LocalHostDaemonAccessState;
  directoryTargetId: StoredWorkspaceOpenTargetPreference;
  fileTargetId: StoredWorkspaceOpenTargetPreference;
  hasDaemon: boolean;
  onDirectoryTargetChange: (targetId: WorkspaceOpenTargetId) => void;
  onFileTargetChange: (targetId: WorkspaceOpenTargetId) => void;
  onRequestAccess: () => Promise<boolean>;
  targets: WorkspaceOpenTarget[];
}

interface FaviconColorSettingsControlProps {
  disabled: boolean;
  faviconColor: FaviconColorPreference;
  onFaviconColorChange: (faviconColor: FaviconColorPreference) => void;
}

interface AppearanceSettingsSectionProps {
  appearance: AppTheme;
  appearanceDisabled: boolean;
  customThemes: readonly string[];
  pluginThemes: readonly PluginThemeMeta[];
  faviconColor: FaviconColorPreference;
  onAppearanceThemeChange: (themeId: string) => void;
  onCreatePalette: () => void;
  onFaviconColorChange: (faviconColor: FaviconColorPreference) => void;
  onThemePreferenceChange: (themePreference: ThemePreference) => void;
  themePreference: ThemePreference;
}

interface GeneralSettingsSectionProps {
  computerUseDisabled: boolean;
  computerUseEnabled: boolean;
  desktopBrowserAvailable: boolean;
  language: LanguagePreference;
  settingsSurface?: SettingsSurface;
  languageDisabled: boolean;
  managedBranchPrefix: string;
  managedBranchPrefixDisabled: boolean;
  navigateToThreadAfterCreate: boolean;
  onComputerUseEnabledChange: (enabled: boolean) => void;
  onLanguageChange: (language: LanguagePreference) => void;
  onManagedBranchPrefixChange: (prefix: string) => Promise<void> | void;
  onNavigateToThreadAfterCreateChange: (enabled: boolean) => void;
  onOpenLinksInAppBrowserChange: (enabled: boolean) => void;
  onRewriteLocalhostLinksChange: (enabled: boolean) => void;
  onRichTextEditingChange: (enabled: boolean) => void;
  onSteerActiveThreadOnEnterChange: (enabled: boolean) => void;
  onStreamerModeChange: (enabled: boolean) => void;
  openLinksInAppBrowser: boolean;
  rewriteLocalhostLinks: boolean;
  richTextEditing: boolean;
  steerActiveThreadOnEnter: boolean;
  steerActiveThreadOnEnterDisabled: boolean;
  streamerMode: boolean;
  streamerModeDisabled: boolean;
}

interface DebugSettingsSectionProps {
  disabled: boolean;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
}

function appPaletteLabel(
  appearance: AppTheme,
  pluginThemes: readonly PluginThemeMeta[],
): string {
  const meta = builtInThemes.find((entry) => entry.id === appearance.themeId);
  return (
    meta?.name ??
    pluginThemes.find((entry) => entry.id === appearance.themeId)?.name ??
    appearance.themeId
  );
}

interface ExperimentsSettingsSectionProps {
  disabled: boolean;
  changelogPreviewEnabled: boolean;
  editMessagesEnabled: boolean;
  mobileAppEnabled: boolean;
  sidebarProgressiveDisclosureEnabled: boolean;
  timelineWindowingEnabled: boolean;
  onChangelogPreviewEnabledChange: (enabled: boolean) => void;
  onEditMessagesEnabledChange: (enabled: boolean) => void;
  onMobileAppEnabledChange: (enabled: boolean) => void;
  onSidebarProgressiveDisclosureEnabledChange: (enabled: boolean) => void;
  onTimelineWindowingEnabledChange: (enabled: boolean) => void;
}

const THEME_PREFERENCE_OPTIONS: ReadonlyArray<ThemePreferenceOption> = [
  { label: "System", value: "system" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];

const THEME_PREFERENCE_LABELS: Record<ThemePreference, AppSettingsMessageKey> =
  {
    dark: "Dark",
    light: "Light",
    system: "System",
  };

const FAVICON_COLOR_OPTIONS: ReadonlyArray<FaviconColorOption> = [
  { label: "Default", value: "default" },
  { label: "Red", value: "red" },
  { label: "Orange", value: "orange" },
  { label: "Yellow", value: "yellow" },
  { label: "Green", value: "green" },
  { label: "Teal", value: "teal" },
  { label: "Blue", value: "blue" },
  { label: "Purple", value: "purple" },
  { label: "Pink", value: "pink" },
];

const FAVICON_COLOR_LABELS: Record<
  FaviconColorPreference,
  AppSettingsMessageKey
> = {
  blue: "Blue",
  default: "Default",
  green: "Green",
  orange: "Orange",
  pink: "Pink",
  purple: "Purple",
  red: "Red",
  teal: "Teal",
  yellow: "Yellow",
};

const SETTINGS_DROPDOWN_TRIGGER_CLASS =
  "h-7 w-full justify-between border-border/60 bg-card px-2 text-xs sm:w-36";
const SETTINGS_DROPDOWN_CONTENT_CLASS =
  "min-w-[var(--radix-dropdown-menu-trigger-width)]";

const CREATE_CUSTOM_PALETTE_PROMPT =
  "Create a custom ThinkDeepWide palette. First run `bb theme dir` to find the custom theme directory. Ask me for the palette name and visual direction, then create `<theme-dir>/<name>/theme.css` with light and dark theme variables compatible with ThinkDeepWide's theme tokens.";
const PALETTE_SETTING_DESCRIPTION =
  "Palettes change ThinkDeepWide's colors, including syntax colors in diffs and file previews. Choose a built-in palette or create one from a prompt." as const;

function FaviconColorPreview({ value }: { value: FaviconColorPreference }) {
  return (
    <span
      aria-hidden
      className={cn("size-4 shrink-0", value === "default" && "bg-foreground")}
      style={{
        mask: `url("${getFaviconGlyphHref()}") center / contain no-repeat`,
        ...(value === "default"
          ? undefined
          : { backgroundColor: FAVICON_COLOR_VALUES[value] }),
      }}
    />
  );
}

function FaviconColorSettingsControl({
  disabled,
  faviconColor,
  onFaviconColorChange,
}: FaviconColorSettingsControlProps) {
  const locale = useAppLocale();
  return (
    <SettingsWithControl
      itemId="appearance.favicon"
      label={appSettingsMessage(locale, "Favicon color")}
      description={appSettingsMessage(
        locale,
        "Tint browser tabs to tell instances apart.",
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
            aria-label={appSettingsMessage(locale, "Favicon color")}
            disabled={disabled}
          >
            <span className="flex min-w-0 items-center gap-2">
              <FaviconColorPreview value={faviconColor} />
              <span className="min-w-0 truncate">
                {appSettingsMessage(locale, FAVICON_COLOR_LABELS[faviconColor])}
              </span>
            </span>
            <Icon
              name="ChevronDown"
              className="size-3.5 text-muted-foreground"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className={SETTINGS_DROPDOWN_CONTENT_CLASS}
        >
          {FAVICON_COLOR_OPTIONS.map((option) => (
            <DropdownMenuItem
              key={option.value}
              onSelect={() => onFaviconColorChange(option.value)}
            >
              <FaviconColorPreview value={option.value} />
              {appSettingsMessage(locale, option.label)}
              <Icon
                name="Check"
                className={cn(
                  "ml-auto",
                  faviconColor !== option.value && "opacity-0",
                  COARSE_POINTER_ICON_SIZE_CLASS,
                )}
              />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsWithControl>
  );
}

const DIRECTORY_TARGET_PREFERENCE: LocalOpenTargetPreferenceDefinition = {
  capability: "openDirectory",
  emptyDescription: "No local app can open directories.",
  label: "Directory default",
};

const FILE_TARGET_PREFERENCE: LocalOpenTargetPreferenceDefinition = {
  capability: "openFile",
  emptyDescription: "No local app can open files.",
  label: "File default",
};

function LocalOpenTargetPreferenceControl({
  definition,
  onTargetChange,
  preferredTargetId,
  targets,
}: LocalOpenTargetPreferenceControlProps) {
  const locale = useAppLocale();
  const compatibleTargets = useMemo(
    () =>
      targets.filter((target) =>
        supportsWorkspaceOpenTargetCapability({
          capability: definition.capability,
          target,
        }),
      ),
    [definition.capability, targets],
  );
  const resolvedTarget = useMemo(
    () =>
      resolvePreferredWorkspaceOpenTarget({
        capability: definition.capability,
        preferredTargetId,
        targets,
      }),
    [definition.capability, preferredTargetId, targets],
  );
  const unavailableMessage =
    compatibleTargets.length === 0
      ? appSettingsMessage(locale, definition.emptyDescription)
      : null;
  const selectedTargetId = resolvedTarget?.id ?? preferredTargetId;
  const buttonLabel =
    resolvedTarget?.label ??
    (preferredTargetId
      ? getWorkspaceOpenTargetFallbackLabel(preferredTargetId)
      : appSettingsMessage(locale, "Unavailable"));
  const label = appSettingsMessage(locale, definition.label);

  return (
    <SettingsWithControl label={label}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
            aria-label={label}
          >
            <span className="flex min-w-0 items-center gap-2">
              {selectedTargetId ? (
                <WorkspaceOpenTargetIcon
                  {...(resolvedTarget
                    ? { target: resolvedTarget }
                    : { targetId: selectedTargetId })}
                  className="size-5"
                />
              ) : null}
              <span className="min-w-0 truncate">{buttonLabel}</span>
            </span>
            <Icon
              name="ChevronDown"
              className="size-3.5 text-muted-foreground"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className={SETTINGS_DROPDOWN_CONTENT_CLASS}
        >
          {unavailableMessage ? (
            <div
              role="note"
              className="px-2 py-[0.3125rem] text-xs leading-snug text-foreground"
            >
              {unavailableMessage}
            </div>
          ) : (
            compatibleTargets.map((target) => (
              <DropdownMenuItem
                key={target.id}
                onSelect={() => onTargetChange(target.id)}
              >
                <WorkspaceOpenTargetIcon target={target} className="size-5" />
                <span className="min-w-0 truncate">{target.label}</span>
                <Icon
                  name="Check"
                  className={cn(
                    "ml-auto",
                    resolvedTarget?.id !== target.id && "opacity-0",
                    COARSE_POINTER_ICON_SIZE_CLASS,
                  )}
                />
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsWithControl>
  );
}

export function LocalOpenTargetSettingsSection({
  accessState,
  directoryTargetId,
  fileTargetId,
  hasDaemon,
  onDirectoryTargetChange,
  onFileTargetChange,
  onRequestAccess,
  targets,
}: LocalOpenTargetSettingsSectionProps) {
  const locale = useAppLocale();
  const [accessRequestPending, setAccessRequestPending] = useState(false);

  if (accessState === "unavailable") {
    return null;
  }

  const handleRequestAccess = async () => {
    setAccessRequestPending(true);
    try {
      await onRequestAccess();
    } finally {
      setAccessRequestPending(false);
    }
  };

  if (!hasDaemon) {
    const accessDenied = accessState === "denied";
    const accessAvailable = accessState === "available";
    const descriptionText = accessDenied
      ? appSettingsMessage(
          locale,
          "Your browser blocked access to ThinkDeepWide on this device. Allow local network access for this site in browser settings, then reload ThinkDeepWide.",
        )
      : accessAvailable
        ? appSettingsMessage(
            locale,
            "ThinkDeepWide couldn’t connect to its local editor helper. Make sure the ThinkDeepWide desktop app or CLI is running on this device, then retry. If it is already running, a remote browser origin may need to be configured.",
          )
        : appSettingsMessage(
            locale,
            "Connect this browser to ThinkDeepWide on this device so it can discover installed editors. ThinkDeepWide only contacts the local helper after you choose Enable; your browser may ask for local network access.",
          );
    const buttonLabel = accessRequestPending
      ? accessAvailable
        ? appSettingsMessage(locale, "Retrying…")
        : appSettingsMessage(locale, "Enabling…")
      : accessDenied
        ? appSettingsMessage(locale, "Blocked")
        : accessAvailable
          ? appSettingsMessage(locale, "Retry")
          : appSettingsMessage(locale, "Enable");

    return (
      <SettingsSection title={appSettingsMessage(locale, "File Preferences")}>
        <SettingsWithControl
          itemId="files.local-editor"
          label={appSettingsMessage(locale, "Local editor integration")}
          description={
            <>
              {descriptionText}{" "}
              <a
                href={LOCAL_EDITOR_INTEGRATION_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                onClick={(event) => {
                  event.preventDefault();
                  openUrlInExternalBrowser(LOCAL_EDITOR_INTEGRATION_DOCS_URL);
                }}
              >
                {appSettingsMessage(locale, "Setup guide")}
                <Icon
                  name="ExternalLink"
                  className="size-3 shrink-0"
                  aria-hidden
                />
              </a>
            </>
          }
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={accessRequestPending || accessDenied}
            onClick={handleRequestAccess}
          >
            {buttonLabel}
          </Button>
        </SettingsWithControl>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title={appSettingsMessage(locale, "File Preferences")}>
      <div className="space-y-5">
        <LocalOpenTargetPreferenceControl
          definition={DIRECTORY_TARGET_PREFERENCE}
          onTargetChange={onDirectoryTargetChange}
          preferredTargetId={directoryTargetId}
          targets={targets}
        />
        <LocalOpenTargetPreferenceControl
          definition={FILE_TARGET_PREFERENCE}
          onTargetChange={onFileTargetChange}
          preferredTargetId={fileTargetId}
          targets={targets}
        />
      </div>
    </SettingsSection>
  );
}

const IN_APP_BROWSER_LINK_SETTING_LABEL =
  "Open links in the in-app browser" as const;
const REWRITE_LOCALHOST_LINKS_SETTING_LABEL =
  "Rewrite localhost links" as const;
const NAVIGATE_TO_THREAD_AFTER_CREATE_SETTING_LABEL =
  "Navigate to threads on creation" as const;
const RICH_TEXT_EDITING_SETTING_LABEL =
  "Markdown formatting in prompt box" as const;
const UNHANDLED_PROVIDER_EVENTS_SETTING_LABEL =
  "Show unhandled provider events" as const;
const FOLLOW_UP_BEHAVIOR_SETTING_LABEL =
  "Default thread followup behavior" as const;
const FOLLOW_UP_BEHAVIOR_OPTIONS = [
  {
    steerOnEnter: false,
    label: "Queue",
    description:
      "Enter adds a follow-up. It runs when the agent stops. Command+Enter steers the run.",
  },
  {
    steerOnEnter: true,
    label: "Steer",
    description:
      "Enter steers the run now. Command+Enter adds a follow-up for later.",
  },
] as const;
const STREAMER_MODE_SETTING_LABEL = "Streamer mode" as const;
const MANAGED_BRANCH_PREFIX_SETTING_LABEL = "Worktree branch prefix" as const;
const MANAGED_BRANCH_PREFIX_EXAMPLE_SLUG = "fix-login-flow-thr_ab12cd34ef";

interface ManagedBranchPrefixSettingProps {
  disabled: boolean;
  onChange: (prefix: string) => Promise<void> | void;
  value: string;
}

function ManagedBranchPrefixSetting({
  disabled,
  onChange,
  value,
}: ManagedBranchPrefixSettingProps) {
  const locale = useAppLocale();
  const [draft, setDraft] = useState(value);
  const [committedValue, setCommittedValue] = useState(value);
  if (value !== committedValue) {
    setCommittedValue(value);
    setDraft(value);
  }

  const valid = managedBranchPrefixSchema.safeParse(draft).success;
  const commit = () => {
    if (!valid) {
      setDraft(value);
      return;
    }
    if (draft !== value) {
      void Promise.resolve(onChange(draft)).catch(() => setDraft(value));
    }
  };

  return (
    <SettingsWithControl
      itemId="general.branch-prefix"
      label={appSettingsMessage(locale, MANAGED_BRANCH_PREFIX_SETTING_LABEL)}
      description={
        valid ? (
          appSettingsMessage(
            locale,
            "ThinkDeepWide puts this in front of every branch it creates for a worktree, such as {example}. Leave it empty for no prefix.",
            { example: `${draft}${MANAGED_BRANCH_PREFIX_EXAMPLE_SLUG}` },
          )
        ) : (
          <span className="text-destructive" role="alert">
            {appSettingsMessage(
              locale,
              "This prefix cannot start a valid git branch name.",
            )}
          </span>
        )
      }
      controlPlacement="below"
    >
      <Input
        value={draft}
        aria-label={appSettingsMessage(
          locale,
          MANAGED_BRANCH_PREFIX_SETTING_LABEL,
        )}
        aria-invalid={!valid}
        disabled={disabled}
        placeholder={appSettingsMessage(locale, "No prefix")}
        className={cn(
          "h-8 font-mono text-xs",
          !valid && "border-destructive focus-visible:ring-destructive",
        )}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            setDraft(value);
          }
        }}
      />
    </SettingsWithControl>
  );
}

export function AppearanceSettingsSection({
  appearance,
  appearanceDisabled,
  customThemes,
  pluginThemes,
  faviconColor,
  onAppearanceThemeChange,
  onFaviconColorChange,
  onCreatePalette,
  onThemePreferenceChange,
  themePreference,
}: AppearanceSettingsSectionProps) {
  const locale = useAppLocale();
  return (
    <SettingsSection title={appSettingsMessage(locale, "Appearance")}>
      <div className="space-y-5">
        <SidebarThreadListSetting />
        <SidebarNavigationSetting />
        <CodeRendererSettings />
        <SettingsWithControl
          itemId="appearance.theme"
          label={appSettingsMessage(locale, "Theme")}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
                aria-label={appSettingsMessage(locale, "Theme")}
              >
                {appSettingsMessage(
                  locale,
                  THEME_PREFERENCE_LABELS[themePreference],
                )}
                <Icon
                  name="ChevronDown"
                  className="size-3.5 text-muted-foreground"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className={SETTINGS_DROPDOWN_CONTENT_CLASS}
            >
              {THEME_PREFERENCE_OPTIONS.map((option) => (
                <DropdownMenuItem
                  key={option.value}
                  onSelect={() => onThemePreferenceChange(option.value)}
                >
                  {appSettingsMessage(locale, option.label)}
                  <Icon
                    name="Check"
                    className={cn(
                      "ml-auto",
                      themePreference !== option.value && "opacity-0",
                      COARSE_POINTER_ICON_SIZE_CLASS,
                    )}
                  />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </SettingsWithControl>

        <SettingsWithControl
          itemId="appearance.palette"
          label={appSettingsMessage(locale, "Palette")}
          description={appSettingsMessage(locale, PALETTE_SETTING_DESCRIPTION)}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
                aria-label={appSettingsMessage(locale, "Palette")}
                disabled={appearanceDisabled}
              >
                <span className="min-w-0 truncate">
                  {appPaletteLabel(appearance, pluginThemes)}
                </span>
                <Icon
                  name="ChevronDown"
                  className="size-3.5 text-muted-foreground"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className={SETTINGS_DROPDOWN_CONTENT_CLASS}
            >
              {builtInThemes.map((entry) => (
                <DropdownMenuItem
                  key={entry.id}
                  onSelect={() => onAppearanceThemeChange(entry.id)}
                >
                  {entry.name}
                  <Icon
                    name="Check"
                    className={cn(
                      "ml-auto",
                      appearance.themeId !== entry.id && "opacity-0",
                      COARSE_POINTER_ICON_SIZE_CLASS,
                    )}
                  />
                </DropdownMenuItem>
              ))}
              {customThemes.map((name) => (
                <DropdownMenuItem
                  key={`custom:${name}`}
                  onSelect={() => onAppearanceThemeChange(name)}
                >
                  {name}
                  <Icon
                    name="Check"
                    className={cn(
                      "ml-auto",
                      appearance.themeId !== name && "opacity-0",
                      COARSE_POINTER_ICON_SIZE_CLASS,
                    )}
                  />
                </DropdownMenuItem>
              ))}
              {pluginThemes.map((theme) => (
                <DropdownMenuItem
                  key={theme.id}
                  onSelect={() => onAppearanceThemeChange(theme.id)}
                >
                  {theme.name}
                  <span className="text-muted-foreground">
                    ({theme.pluginId})
                  </span>
                  <Icon
                    name="Check"
                    className={cn(
                      "ml-auto",
                      appearance.themeId !== theme.id && "opacity-0",
                      COARSE_POINTER_ICON_SIZE_CLASS,
                    )}
                  />
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onCreatePalette}>
                <Icon name="Plus" className={COARSE_POINTER_ICON_SIZE_CLASS} />
                {appSettingsMessage(locale, "Create")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SettingsWithControl>

        <FaviconColorSettingsControl
          disabled={appearanceDisabled}
          faviconColor={faviconColor}
          onFaviconColorChange={onFaviconColorChange}
        />
        <SplitDimmingSetting />
        <FontSettings />
        <MessageFontSizeSetting />
      </div>
    </SettingsSection>
  );
}

function LanguageSettingsControl({
  disabled,
  language,
  onLanguageChange,
}: {
  disabled: boolean;
  language: LanguagePreference;
  onLanguageChange: (language: LanguagePreference) => void;
}) {
  const locale = useAppLocale();
  const languageOptions: ReadonlyArray<{
    label: string;
    value: LanguagePreference;
  }> = [
    { label: appMessage(locale, "followSystem"), value: "system" },
    { label: appMessage(locale, "english"), value: "en" },
    {
      label: appMessage(locale, "simplifiedChinese"),
      value: "zh-Hans",
    },
  ];
  const label =
    languageOptions.find((option) => option.value === language)?.label ??
    appMessage(locale, "followSystem");
  return (
    <SettingsWithControl
      itemId="general.language"
      label={appMessage(locale, "language")}
      description={appMessage(locale, "languageDescription")}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={appMessage(locale, "language")}
            className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
            disabled={disabled}
            size="sm"
            variant="outline"
          >
            <span className="min-w-0 truncate">{label}</span>
            <Icon
              aria-hidden
              className="size-3.5 text-muted-foreground"
              name="ChevronDown"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className={SETTINGS_DROPDOWN_CONTENT_CLASS}
        >
          {languageOptions.map((option) => (
            <DropdownMenuItem
              key={option.value}
              onSelect={() => onLanguageChange(option.value)}
            >
              {option.label}
              <Icon
                aria-hidden
                className={cn(
                  "ml-auto",
                  language !== option.value && "opacity-0",
                  COARSE_POINTER_ICON_SIZE_CLASS,
                )}
                name="Check"
              />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsWithControl>
  );
}

export function GeneralSettingsSection({
  computerUseDisabled,
  computerUseEnabled,
  desktopBrowserAvailable,
  language,
  languageDisabled,
  managedBranchPrefix,
  managedBranchPrefixDisabled,
  navigateToThreadAfterCreate,
  onComputerUseEnabledChange,
  onLanguageChange,
  onManagedBranchPrefixChange,
  onNavigateToThreadAfterCreateChange,
  onOpenLinksInAppBrowserChange,
  onRewriteLocalhostLinksChange,
  onRichTextEditingChange,
  onSteerActiveThreadOnEnterChange,
  onStreamerModeChange,
  openLinksInAppBrowser,
  rewriteLocalhostLinks,
  richTextEditing,
  steerActiveThreadOnEnter,
  steerActiveThreadOnEnterDisabled,
  streamerMode,
  streamerModeDisabled,
  settingsSurface = "product",
}: GeneralSettingsSectionProps) {
  const locale = useAppLocale();
  const computerUseControl = (
    <SettingsWithControl
      itemId="general.computer-use"
      label={appMessage(locale, "computerUseSetting")}
      description={appMessage(locale, "computerUseSettingDescription")}
    >
      <Switch
        aria-label={appMessage(locale, "computerUseSetting")}
        checked={computerUseEnabled}
        disabled={computerUseDisabled}
        onCheckedChange={onComputerUseEnabledChange}
      />
    </SettingsWithControl>
  );
  if (settingsSurface === "unsupported-bb") {
    return (
      <SettingsSection title={appSettingsMessage(locale, "General")}>
        <div className="space-y-5">{computerUseControl}</div>
      </SettingsSection>
    );
  }
  return (
    <SettingsSection title={appSettingsMessage(locale, "General")}>
      <div className="space-y-5">
        <LanguageSettingsControl
          disabled={languageDisabled}
          language={language}
          onLanguageChange={onLanguageChange}
        />

        <SettingsWithControl
          itemId="general.navigate-after-create"
          label={appSettingsMessage(
            locale,
            NAVIGATE_TO_THREAD_AFTER_CREATE_SETTING_LABEL,
          )}
        >
          <Switch
            checked={navigateToThreadAfterCreate}
            onCheckedChange={onNavigateToThreadAfterCreateChange}
            aria-label={appSettingsMessage(
              locale,
              NAVIGATE_TO_THREAD_AFTER_CREATE_SETTING_LABEL,
            )}
          />
        </SettingsWithControl>

        <NodeDraftSetting />

        <SettingsWithControl
          itemId="general.rich-text"
          label={appSettingsMessage(locale, RICH_TEXT_EDITING_SETTING_LABEL)}
        >
          <Switch
            checked={richTextEditing}
            onCheckedChange={onRichTextEditingChange}
            aria-label={appSettingsMessage(
              locale,
              RICH_TEXT_EDITING_SETTING_LABEL,
            )}
          />
        </SettingsWithControl>

        <SettingsWithControl
          itemId="general.follow-up"
          label={appSettingsMessage(locale, FOLLOW_UP_BEHAVIOR_SETTING_LABEL)}
          description={appSettingsMessage(
            locale,
            "What Enter does in the prompt box while the thread runs.",
          )}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
                disabled={steerActiveThreadOnEnterDisabled}
                aria-label={appSettingsMessage(
                  locale,
                  FOLLOW_UP_BEHAVIOR_SETTING_LABEL,
                )}
              >
                {appSettingsMessage(
                  locale,
                  steerActiveThreadOnEnter ? "Steer" : "Queue",
                )}
                <Icon
                  name="ChevronDown"
                  className="size-3.5 text-muted-foreground"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className={cn(SETTINGS_DROPDOWN_CONTENT_CLASS, "max-w-72")}
            >
              {FOLLOW_UP_BEHAVIOR_OPTIONS.map((option) => (
                <DropdownMenuItem
                  key={option.label}
                  className="items-start"
                  onSelect={() =>
                    onSteerActiveThreadOnEnterChange(option.steerOnEnter)
                  }
                >
                  <span className="min-w-0">
                    <span className="block">
                      {appSettingsMessage(locale, option.label)}
                    </span>
                    <span className="block text-2xs leading-snug text-subtle-foreground">
                      {appSettingsMessage(locale, option.description)}
                    </span>
                  </span>
                  <Icon
                    name="Check"
                    className={cn(
                      "ml-auto",
                      steerActiveThreadOnEnter !== option.steerOnEnter &&
                        "opacity-0",
                      COARSE_POINTER_ICON_SIZE_CLASS,
                    )}
                  />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </SettingsWithControl>

        {desktopBrowserAvailable ? (
          <SettingsWithControl
            itemId="general.open-links"
            label={appSettingsMessage(
              locale,
              IN_APP_BROWSER_LINK_SETTING_LABEL,
            )}
            description={appSettingsMessage(
              locale,
              "Open web links inside ThinkDeepWide.",
            )}
          >
            <Switch
              checked={openLinksInAppBrowser}
              onCheckedChange={onOpenLinksInAppBrowserChange}
              aria-label={appSettingsMessage(
                locale,
                IN_APP_BROWSER_LINK_SETTING_LABEL,
              )}
            />
          </SettingsWithControl>
        ) : null}

        <SettingsWithControl
          itemId="general.rewrite-localhost"
          label={appSettingsMessage(
            locale,
            REWRITE_LOCALHOST_LINKS_SETTING_LABEL,
          )}
          description={appSettingsMessage(
            locale,
            "Point localhost links at this host.",
          )}
        >
          <Switch
            checked={rewriteLocalhostLinks}
            onCheckedChange={onRewriteLocalhostLinksChange}
            aria-label={appSettingsMessage(
              locale,
              REWRITE_LOCALHOST_LINKS_SETTING_LABEL,
            )}
          />
        </SettingsWithControl>

        <ManagedBranchPrefixSetting
          value={managedBranchPrefix}
          disabled={managedBranchPrefixDisabled}
          onChange={onManagedBranchPrefixChange}
        />

        <SettingsWithControl
          itemId="general.streamer-mode"
          label={appSettingsMessage(locale, STREAMER_MODE_SETTING_LABEL)}
          description={appSettingsMessage(
            locale,
            "Hide the custom models from config.json in every model picker, so a screen share does not show them.",
          )}
        >
          <Switch
            checked={streamerMode}
            disabled={streamerModeDisabled}
            onCheckedChange={onStreamerModeChange}
            aria-label={appSettingsMessage(locale, STREAMER_MODE_SETTING_LABEL)}
          />
        </SettingsWithControl>
      </div>
    </SettingsSection>
  );
}

export function DebugSettingsSection({
  disabled,
  enabled,
  onEnabledChange,
}: DebugSettingsSectionProps) {
  const locale = useAppLocale();
  return (
    <SettingsSection title={appSettingsMessage(locale, "Debug")}>
      <SettingsWithControl
        itemId="general.debug-events"
        label={appSettingsMessage(
          locale,
          UNHANDLED_PROVIDER_EVENTS_SETTING_LABEL,
        )}
        description={appSettingsMessage(
          locale,
          "Show raw provider events ThinkDeepWide does not recognize. Development builds always show these events.",
        )}
      >
        <Switch
          checked={enabled}
          disabled={disabled}
          onCheckedChange={onEnabledChange}
          aria-label={appSettingsMessage(
            locale,
            UNHANDLED_PROVIDER_EVENTS_SETTING_LABEL,
          )}
        />
      </SettingsWithControl>
    </SettingsSection>
  );
}

const CHANGELOG_PREVIEW_EXPERIMENT_LABEL = "Changelog preview" as const;
const EDIT_MESSAGES_EXPERIMENT_LABEL = "Edit messages" as const;
const MOBILE_APP_EXPERIMENT_LABEL = "Mobile app" as const;
const SIDEBAR_PROGRESSIVE_DISCLOSURE_EXPERIMENT_LABEL =
  "Sidebar progressive disclosure";
const TIMELINE_WINDOWING_EXPERIMENT_LABEL = "Timeline windowing" as const;
export function ExperimentsSettingsSection({
  changelogPreviewEnabled,
  disabled,
  editMessagesEnabled,
  mobileAppEnabled,
  sidebarProgressiveDisclosureEnabled,
  timelineWindowingEnabled,
  onChangelogPreviewEnabledChange,
  onEditMessagesEnabledChange,
  onMobileAppEnabledChange,
  onSidebarProgressiveDisclosureEnabledChange,
  onTimelineWindowingEnabledChange,
}: ExperimentsSettingsSectionProps) {
  const locale = useAppLocale();
  return (
    <SettingsSection
      title={appSettingsMessage(locale, "Experiments")}
      description={appSettingsMessage(
        locale,
        "Early features that are off by default. Opt in to try them.",
      )}
    >
      <div className="space-y-5">
        <SettingsWithControl
          itemId="experiments.changelog"
          label={appSettingsMessage(locale, CHANGELOG_PREVIEW_EXPERIMENT_LABEL)}
          description={appSettingsMessage(
            locale,
            "Show the latest release notes as a compact preview on the Updates page.",
          )}
        >
          <Switch
            checked={changelogPreviewEnabled}
            disabled={disabled}
            onCheckedChange={onChangelogPreviewEnabledChange}
            aria-label={appSettingsMessage(
              locale,
              CHANGELOG_PREVIEW_EXPERIMENT_LABEL,
            )}
          />
        </SettingsWithControl>

        <SettingsWithControl
          itemId="experiments.edit-messages"
          label={appSettingsMessage(locale, EDIT_MESSAGES_EXPERIMENT_LABEL)}
          description={appSettingsMessage(
            locale,
            "Edit a sent message and replace the conversation from that point. Workspace changes are kept.",
          )}
        >
          <Switch
            checked={editMessagesEnabled}
            disabled={disabled}
            onCheckedChange={onEditMessagesEnabledChange}
            aria-label={appSettingsMessage(
              locale,
              EDIT_MESSAGES_EXPERIMENT_LABEL,
            )}
          />
        </SettingsWithControl>

        <SettingsWithControl
          itemId="experiments.mobile-app"
          label={appSettingsMessage(locale, MOBILE_APP_EXPERIMENT_LABEL)}
          description={appSettingsMessage(
            locale,
            "Pair the bb mobile app over bb connect: shows Add mobile device under Remote access and enables bb connect machine-code.",
          )}
        >
          <Switch
            checked={mobileAppEnabled}
            disabled={disabled}
            onCheckedChange={onMobileAppEnabledChange}
            aria-label={appSettingsMessage(locale, MOBILE_APP_EXPERIMENT_LABEL)}
          />
        </SettingsWithControl>

        <SettingsWithControl
          itemId="experiments.sidebar-disclosure"
          label={appSettingsMessage(
            locale,
            SIDEBAR_PROGRESSIVE_DISCLOSURE_EXPERIMENT_LABEL,
          )}
          description={appSettingsMessage(
            locale,
            "In By project and By machine, show the first five groups in the current sort order, keep attention groups visible, and reveal ten more per click. Manually is unchanged.",
          )}
        >
          <Switch
            checked={sidebarProgressiveDisclosureEnabled}
            disabled={disabled}
            onCheckedChange={onSidebarProgressiveDisclosureEnabledChange}
            aria-label={appSettingsMessage(
              locale,
              SIDEBAR_PROGRESSIVE_DISCLOSURE_EXPERIMENT_LABEL,
            )}
          />
        </SettingsWithControl>

        <SettingsWithControl
          itemId="experiments.timeline-windowing"
          label={appSettingsMessage(
            locale,
            TIMELINE_WINDOWING_EXPERIMENT_LABEL,
          )}
          description={appSettingsMessage(
            locale,
            "Mount only nearby rows in long timelines and expanded timeline details.",
          )}
        >
          <Switch
            checked={timelineWindowingEnabled}
            disabled={disabled}
            onCheckedChange={onTimelineWindowingEnabledChange}
            aria-label={appSettingsMessage(
              locale,
              TIMELINE_WINDOWING_EXPERIMENT_LABEL,
            )}
          />
        </SettingsWithControl>
      </div>
    </SettingsSection>
  );
}

export function SettingsView() {
  const navigate = useNavigate();
  const themePreference = useThemePreference();
  const systemConfigQuery = useSystemConfig();
  const { hasDaemon } = useHostDaemon();
  const { accessState, requestAccess } = useLocalHostDaemonAccess();
  const { workspaceOpenTargets } = useWorkspaceOpenTargets({
    enabled: hasDaemon,
  });
  const [directoryTargetId, setDirectoryTargetId] =
    useWorkspaceOpenTargetPreference(workspaceOpenTargets);
  const [fileTargetId, setFileTargetId] =
    useFileOpenTargetPreference(workspaceOpenTargets);
  const [openLinksInAppBrowser, setOpenLinksInAppBrowser] =
    useOpenLinksInAppBrowserPreference();
  const [rewriteLocalhostLinks, setRewriteLocalhostLinks] =
    useRewriteLocalhostLinksPreference();
  const [navigateToThreadAfterCreate, setNavigateToThreadAfterCreate] =
    useNavigateToThreadAfterCreatePreference();
  const [richTextEditing, setRichTextEditing] = useRichTextEditingPreference();
  const [desktopBrowserAvailable] = useState(isDesktopBrowserAvailable);
  const experiments = systemConfigQuery.data?.experiments ?? defaultExperiments;
  const updateExperimentsMutation = useUpdateExperiments();
  const generalSettings =
    systemConfigQuery.data?.generalSettings ?? defaultAppSettings;
  const updateGeneralSettingsMutation = useUpdateGeneralSettings();
  const appearance = systemConfigQuery.data?.appearance ?? defaultAppTheme;
  const updateAppearanceMutation = useUpdateAppearance();
  const location = useLocation();
  const { activePluginId, activeSection, hasUnknownSection, settingsSurface } =
    useSettingsNavState();
  useSettingsSearchHighlight();
  if (hasUnknownSection) {
    return <Navigate to={SETTINGS_ROUTE_PATH} replace />;
  }

  if (activeSection === "plugins") {
    const pluginId = matchPath(SETTINGS_PLUGIN_ROUTE_PATH, location.pathname)
      ?.params.pluginId;
    return (
      <div className="-mx-4 -mt-4 flex min-h-0 flex-1 flex-col overflow-hidden pt-4 md:-mx-5 md:-mt-5 md:pt-5">
        {pluginId ? (
          <PluginDetailPaneView pluginId={pluginId} />
        ) : (
          <PluginsOverview />
        )}
      </div>
    );
  }

  let content: ReactNode = null;
  if (activePluginId !== null) {
    content = <PluginSettingsPage pluginId={activePluginId} />;
  } else if (activeSection === "providers") {
    content = (
      <ProvidersSettingsSection
        disabled={
          systemConfigQuery.data === undefined ||
          updateGeneralSettingsMutation.isPending
        }
        generalSettings={generalSettings}
        onGeneralSettingsChange={(next) =>
          updateGeneralSettingsMutation.mutateAsync(next)
        }
        settingsSurface={settingsSurface}
      />
    );
  } else if (activeSection === "appearance") {
    content = (
      <AppearanceSettingsSection
        appearance={appearance}
        appearanceDisabled={
          systemConfigQuery.data === undefined ||
          updateAppearanceMutation.isPending
        }
        customThemes={systemConfigQuery.data?.customThemes ?? []}
        pluginThemes={systemConfigQuery.data?.pluginThemes ?? []}
        faviconColor={appearance.faviconColor}
        themePreference={themePreference}
        onAppearanceThemeChange={(themeId) =>
          updateAppearanceMutation.mutate({
            themeId,
            faviconColor: appearance.faviconColor,
          })
        }
        onCreatePalette={() =>
          navigate(getRootComposeRoutePath(), {
            state: {
              focusPrompt: true,
              initialPrompt: CREATE_CUSTOM_PALETTE_PROMPT,
            },
          })
        }
        onFaviconColorChange={(faviconColor) =>
          updateAppearanceMutation.mutate({
            themeId: appearance.themeId,
            faviconColor,
          })
        }
        onThemePreferenceChange={setPreferredTheme}
      />
    );
  } else if (activeSection === "usage") {
    content = <UsageLimitsSettingsSection settingsSurface={settingsSurface} />;
  } else if (activeSection === "keyboard") {
    content = <KeyboardSettingsSection />;
  } else if (activeSection === "files") {
    content = (
      <>
        <LocalOpenTargetSettingsSection
          accessState={accessState}
          directoryTargetId={directoryTargetId}
          fileTargetId={fileTargetId}
          hasDaemon={hasDaemon}
          onDirectoryTargetChange={setDirectoryTargetId}
          onFileTargetChange={setFileTargetId}
          onRequestAccess={requestAccess}
          targets={workspaceOpenTargets}
        />
        <FileOpenersSettingsSection />
      </>
    );
  } else if (activeSection === "machines") {
    content = <MachinesSettingsSection />;
  } else if (activeSection === "mcp") {
    content = <McpSettingsSection />;
  } else if (activeSection === "updates") {
    content = (
      <UpdatesSettingsSection
        settingsSurface={settingsSurface}
        showChangelogPreview={experiments.changelogPreview}
      />
    );
  } else if (activeSection === "experiments") {
    content = (
      <ExperimentsSettingsSection
        changelogPreviewEnabled={experiments.changelogPreview}
        disabled={
          systemConfigQuery.data === undefined ||
          updateExperimentsMutation.isPending
        }
        onChangelogPreviewEnabledChange={(enabled) =>
          updateExperimentsMutation.mutate({
            ...experiments,
            changelogPreview: enabled,
          })
        }
        editMessagesEnabled={experiments.editMessages}
        onEditMessagesEnabledChange={(enabled) =>
          updateExperimentsMutation.mutate({
            ...experiments,
            editMessages: enabled,
          })
        }
        mobileAppEnabled={experiments.mobileApp}
        onMobileAppEnabledChange={(enabled) =>
          updateExperimentsMutation.mutate({
            ...experiments,
            mobileApp: enabled,
          })
        }
        sidebarProgressiveDisclosureEnabled={
          experiments.sidebarProgressiveDisclosure
        }
        onSidebarProgressiveDisclosureEnabledChange={(enabled) =>
          updateExperimentsMutation.mutate({
            ...experiments,
            sidebarProgressiveDisclosure: enabled,
          })
        }
        timelineWindowingEnabled={experiments.timelineWindowing}
        onTimelineWindowingEnabledChange={(enabled) =>
          updateExperimentsMutation.mutate({
            ...experiments,
            timelineWindowing: enabled,
          })
        }
      />
    );
  } else if (activeSection === "marketplaces") {
    content = <MarketplacesSettingsSection />;
  } else if (activeSection === "community") {
    content = <CommunitySettingsSection />;
  } else if (activeSection === "archived") {
    content = <ArchivedThreadsSettingsSection />;
  } else {
    content = (
      <>
        <GeneralSettingsSection
          settingsSurface={settingsSurface}
          computerUseDisabled={
            systemConfigQuery.data === undefined ||
            updateGeneralSettingsMutation.isPending
          }
          computerUseEnabled={generalSettings.computerUseEnabled}
          desktopBrowserAvailable={desktopBrowserAvailable}
          language={generalSettings.language}
          languageDisabled={
            systemConfigQuery.data === undefined ||
            updateGeneralSettingsMutation.isPending
          }
          managedBranchPrefix={generalSettings.managedBranchPrefix}
          managedBranchPrefixDisabled={
            systemConfigQuery.data === undefined ||
            updateGeneralSettingsMutation.isPending
          }
          onComputerUseEnabledChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              ...generalSettings,
              computerUseEnabled: enabled,
            })
          }
          onLanguageChange={(nextLanguage) =>
            updateGeneralSettingsMutation.mutate({
              ...generalSettings,
              language: nextLanguage,
            })
          }
          onManagedBranchPrefixChange={async (prefix) => {
            await updateGeneralSettingsMutation.mutateAsync({
              ...generalSettings,
              managedBranchPrefix: prefix,
            });
          }}
          navigateToThreadAfterCreate={navigateToThreadAfterCreate}
          openLinksInAppBrowser={openLinksInAppBrowser}
          rewriteLocalhostLinks={rewriteLocalhostLinks}
          richTextEditing={richTextEditing}
          steerActiveThreadOnEnter={generalSettings.steerActiveThreadOnEnter}
          steerActiveThreadOnEnterDisabled={
            systemConfigQuery.data === undefined ||
            updateGeneralSettingsMutation.isPending
          }
          onNavigateToThreadAfterCreateChange={setNavigateToThreadAfterCreate}
          onOpenLinksInAppBrowserChange={setOpenLinksInAppBrowser}
          onRewriteLocalhostLinksChange={setRewriteLocalhostLinks}
          onRichTextEditingChange={setRichTextEditing}
          onSteerActiveThreadOnEnterChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              ...generalSettings,
              steerActiveThreadOnEnter: enabled,
            })
          }
          streamerMode={generalSettings.streamerMode}
          streamerModeDisabled={
            systemConfigQuery.data === undefined ||
            updateGeneralSettingsMutation.isPending
          }
          onStreamerModeChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              ...generalSettings,
              streamerMode: enabled,
            })
          }
        />
        {settingsSurface === "unsupported-bb" ? (
          <CliSkillsSettingsSection />
        ) : (
          <>
            <VoiceInputSettingsSection />
            <DebugSettingsSection
              enabled={generalSettings.showUnhandledProviderEvents}
              disabled={
                systemConfigQuery.data === undefined ||
                updateGeneralSettingsMutation.isPending
              }
              onEnabledChange={(enabled) =>
                updateGeneralSettingsMutation.mutate({
                  ...generalSettings,
                  showUnhandledProviderEvents: enabled,
                })
              }
            />
          </>
        )}
      </>
    );
  }

  return (
    <PageShell contentClassName="pt-4 md:pt-5">
      <div className="mx-auto w-full max-w-3xl space-y-10">{content}</div>
    </PageShell>
  );
}
