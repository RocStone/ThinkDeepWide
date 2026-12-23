import { useAtom } from "jotai";
import { Switch } from "@bb/shared-ui/switch";
import { SettingsWithControl } from "@/components/ui/settings-section";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import { independentNodeDraftsAtom } from "@/lib/tree-draft-preference";

export function NodeDraftSetting() {
  const locale = useAppLocale();
  const [independent, setIndependent] = useAtom(independentNodeDraftsAtom);
  const label = appSettingsMessage(
    locale,
    "Save drafts separately for each node",
  );
  return (
    <SettingsWithControl
      itemId="general.node-drafts"
      label={label}
      description={appSettingsMessage(
        locale,
        "When off, nodes in the same tree share a draft. Both modes keep their saved drafts on this device.",
      )}
    >
      <Switch
        aria-label={label}
        checked={independent}
        onCheckedChange={setIndependent}
      />
    </SettingsWithControl>
  );
}
