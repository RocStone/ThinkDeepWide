import { Switch } from "@bb/shared-ui/switch";
import { useAtom } from "jotai";
import { SettingsWithControl } from "@/components/ui/settings-section";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import { dimInactiveSplitsAtom } from "@/lib/split-layout/atoms";

export const SPLIT_DIMMING_SETTING_LABEL = "Fade inactive splits" as const;

export function SplitDimmingSetting() {
  const locale = useAppLocale();
  const [dimsInactiveSplits, setDimsInactiveSplits] = useAtom(
    dimInactiveSplitsAtom,
  );
  const label = appSettingsMessage(locale, SPLIT_DIMMING_SETTING_LABEL);

  return (
    <SettingsWithControl
      itemId="appearance.split-dimming"
      label={label}
      description={appSettingsMessage(
        locale,
        "Fade out splits that do not have focus.",
      )}
    >
      <Switch
        checked={dimsInactiveSplits}
        onCheckedChange={setDimsInactiveSplits}
        aria-label={label}
      />
    </SettingsWithControl>
  );
}
