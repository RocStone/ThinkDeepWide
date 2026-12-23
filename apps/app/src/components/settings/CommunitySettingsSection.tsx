import { Button } from "@bb/shared-ui/button";
import { Icon, type IconName } from "@bb/shared-ui/icon";
import {
  SettingsSection,
  SettingsWithControl,
} from "@/components/ui/settings-section.js";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";

const GITHUB_REPO_URL = "https://github.com/RocStone/ThinkDeepWide";

interface CommunityLinkRowProps {
  description: string;
  href: string;
  icon: IconName;
  itemId: string;
  label: string;
  openLabel: string;
}

function CommunityLinkRow({
  description,
  href,
  icon,
  itemId,
  label,
  openLabel,
}: CommunityLinkRowProps) {
  return (
    <SettingsWithControl
      itemId={itemId}
      label={label}
      description={description}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 gap-1.5 px-2.5 text-xs"
        aria-label={openLabel}
        onClick={() => {
          openUrlInExternalBrowser(href);
        }}
      >
        <Icon name={icon} className="size-3.5 shrink-0" />
        {openLabel}
        <Icon
          name="ExternalLink"
          className="size-3 shrink-0 text-muted-foreground"
        />
      </Button>
    </SettingsWithControl>
  );
}

export function CommunitySettingsSection() {
  const locale = useAppLocale();
  return (
    <SettingsSection
      title={appSettingsMessage(locale, "Community")}
      description={appSettingsMessage(
        locale,
        "Follow development, report issues, and view releases on GitHub.",
      )}
    >
      <div className="space-y-5">
        <CommunityLinkRow
          itemId="community.github"
          label={appSettingsMessage(locale, "GitHub")}
          description={appSettingsMessage(
            locale,
            "Source code, issues, and releases for ThinkDeepWide.",
          )}
          href={GITHUB_REPO_URL}
          icon="Github"
          openLabel={appSettingsMessage(locale, "View on GitHub")}
        />
      </div>
    </SettingsSection>
  );
}
