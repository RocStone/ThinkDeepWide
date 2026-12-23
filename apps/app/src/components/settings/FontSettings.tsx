import { useAtom } from "jotai";
import { Icon } from "@bb/shared-ui/icon";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import { Button } from "@bb/shared-ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { SettingsWithControl } from "@/components/ui/settings-section";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import {
  APP_FONT_CJK_PRESETS,
  APP_FONT_MONO_PRESETS,
  APP_FONT_UI_PRESETS,
  appFontPreferencesAtom,
  applyAppFonts,
  type AppFontCjkPresetId,
  type AppFontMonoPresetId,
  type AppFontPreferences,
  type AppFontUiPresetId,
} from "@/lib/app-fonts";

const DROPDOWN_TRIGGER_CLASS =
  "h-7 w-full justify-between border-border/60 bg-card px-2 text-xs sm:w-44";
const DROPDOWN_CONTENT_CLASS =
  "min-w-[var(--radix-dropdown-menu-trigger-width)]";

const TRANSLATED_FONT_LABELS = new Set(["System", "Platform", "System Mono"]);

function fontOptionLabel(
  locale: ReturnType<typeof useAppLocale>,
  label: string,
): string {
  if (!TRANSLATED_FONT_LABELS.has(label)) return label;
  return appSettingsMessage(
    locale,
    label as Parameters<typeof appSettingsMessage>[1],
  );
}

function FontPresetDropdown<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ id: T; label: string }>;
  onChange: (id: T) => void;
}) {
  const locale = useAppLocale();
  const selected =
    options.find((option) => option.id === value)?.label ?? value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={DROPDOWN_TRIGGER_CLASS}
          aria-label={label}
        >
          <span className="min-w-0 truncate">
            {fontOptionLabel(locale, selected)}
          </span>
          <Icon name="ChevronDown" className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={DROPDOWN_CONTENT_CLASS}>
        {options.map((option) => (
          <DropdownMenuItem
            key={option.id}
            onSelect={() => onChange(option.id)}
          >
            {fontOptionLabel(locale, option.label)}
            <Icon
              name="Check"
              className={`ml-auto ${value !== option.id ? "opacity-0" : ""} ${COARSE_POINTER_ICON_SIZE_CLASS}`}
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function FontSettings() {
  const locale = useAppLocale();
  const [preferences, setPreferences] = useAtom(appFontPreferencesAtom);

  const commit = (next: AppFontPreferences) => {
    setPreferences(next);
    applyAppFonts(next);
  };

  return (
    <div className="space-y-5">
      <SettingsWithControl
        itemId="appearance.ui-font"
        label={appSettingsMessage(locale, "Interface font")}
        description={appSettingsMessage(
          locale,
          "Latin UI uses the system stack. Chinese uses the fallback font.",
        )}
      >
        <FontPresetDropdown<AppFontUiPresetId>
          label={appSettingsMessage(locale, "Interface font")}
          value={preferences.ui}
          options={APP_FONT_UI_PRESETS}
          onChange={(ui) => commit({ ...preferences, ui })}
        />
      </SettingsWithControl>
      <SettingsWithControl
        itemId="appearance.mono-font"
        label={appSettingsMessage(locale, "Monospace font")}
        description={appSettingsMessage(
          locale,
          "Code, diffs, the editor, and the terminal.",
        )}
      >
        <FontPresetDropdown<AppFontMonoPresetId>
          label={appSettingsMessage(locale, "Monospace font")}
          value={preferences.mono}
          options={APP_FONT_MONO_PRESETS}
          onChange={(mono) => commit({ ...preferences, mono })}
        />
      </SettingsWithControl>
      <SettingsWithControl
        itemId="appearance.cjk-fallback"
        label={appSettingsMessage(locale, "Chinese fallback")}
        description={appSettingsMessage(
          locale,
          "Used when the interface or monospace font is missing a glyph.",
        )}
      >
        <FontPresetDropdown<AppFontCjkPresetId>
          label={appSettingsMessage(locale, "Chinese fallback")}
          value={preferences.cjk}
          options={APP_FONT_CJK_PRESETS}
          onChange={(cjk) => commit({ ...preferences, cjk })}
        />
      </SettingsWithControl>
      <div
        className="rounded-md border border-border bg-muted/30 px-3 py-2.5 text-sm leading-relaxed"
        data-settings-item="appearance.font-preview"
      >
        <p>{appSettingsMessage(locale, "The quick brown fox Aa 12")}</p>
        <p className="mt-1 font-mono text-xs">
          {appSettingsMessage(
            locale,
            "const alignment = [0, O, l, I, 1]; // Font preview",
          )}
        </p>
      </div>
    </div>
  );
}
