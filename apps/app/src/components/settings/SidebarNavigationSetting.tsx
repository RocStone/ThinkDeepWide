import { useAtom } from "jotai";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import { Button } from "@bb/shared-ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { SettingsWithControl } from "@/components/ui/settings-section";
import { sidebarNavigationProviderAtom } from "@/components/sidebar/sidebarNavigationProvider";
import {
  AUTOMATIC_REPLACEMENT_PROVIDER,
  BUILT_IN_REPLACEMENT_PROVIDER,
  replacementProviderKey,
} from "@/lib/plugin-replacement-preference";
import { usePluginSlots } from "@/lib/plugin-slots";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";

const BUILT_IN_OPTION = {
  key: BUILT_IN_REPLACEMENT_PROVIDER,
  title: "ThinkDeepWide (built-in)",
  description: "Native New thread, Search, Extensions, and plugin panels.",
} as const;

export function SidebarNavigationSetting() {
  const locale = useAppLocale();
  const { experimentalSidebarNavigations } = usePluginSlots();
  const [preference, setPreference] = useAtom(sidebarNavigationProviderAtom);

  const automaticProvider = experimentalSidebarNavigations[0];
  if (automaticProvider === undefined) return null;
  const options = [
    {
      key: AUTOMATIC_REPLACEMENT_PROVIDER,
      title: appSettingsMessage(locale, "Automatic"),
      description: appSettingsMessage(
        locale,
        "Currently using {title} from {pluginId}.",
        {
          title: automaticProvider.title,
          pluginId: automaticProvider.pluginId,
        },
      ),
    },
    {
      key: BUILT_IN_OPTION.key,
      title: appSettingsMessage(locale, BUILT_IN_OPTION.title),
      description: appSettingsMessage(locale, BUILT_IN_OPTION.description),
    },
    ...experimentalSidebarNavigations.map((slot) => ({
      key: replacementProviderKey(slot),
      title: slot.title,
      description:
        slot.description ??
        appSettingsMessage(locale, "From the {pluginId} plugin.", {
          pluginId: slot.pluginId,
        }),
    })),
  ];
  const selected =
    options.find((option) => option.key === preference) ??
    options.find((option) => option.key === BUILT_IN_REPLACEMENT_PROVIDER) ??
    options[0]!;

  return (
    <SettingsWithControl
      itemId="appearance.navigation"
      label={appSettingsMessage(locale, "Navigation")}
      description={appSettingsMessage(
        locale,
        "Choose who arranges the host-owned sidebar destinations on this device.",
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="min-w-40 justify-between"
            aria-label={appSettingsMessage(locale, "Sidebar navigation")}
          >
            <span className="min-w-0 truncate">{selected.title}</span>
            <Icon
              name="ChevronDown"
              className="size-3.5 text-muted-foreground"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {options.map((option) => (
            <DropdownMenuItem
              key={option.key}
              onSelect={() => setPreference(option.key)}
              className="flex items-start gap-2"
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{option.title}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {option.description}
                </span>
              </span>
              <Icon
                name="Check"
                className={cn(
                  "ml-auto mt-0.5",
                  selected.key !== option.key && "opacity-0",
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
