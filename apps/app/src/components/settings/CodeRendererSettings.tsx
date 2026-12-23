import { useAtom, type PrimitiveAtom } from "jotai";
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
import {
  diffRendererProviderAtom,
  sourceCodeRendererProviderAtom,
} from "@/components/code/codeRendererProvider";
import {
  AUTOMATIC_REPLACEMENT_PROVIDER,
  BUILT_IN_REPLACEMENT_PROVIDER,
  replacementProviderKey,
} from "@/lib/plugin-replacement-preference";
import { usePluginSlots } from "@/lib/plugin-slots";
import { appSettingsMessage, type AppSettingsMessageKey } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";

interface CodeRendererProviderSlot {
  pluginId: string;
  id: string;
  title: string;
  description?: string;
}

interface CodeRendererSettingProps {
  label: AppSettingsMessageKey;
  description: AppSettingsMessageKey;
  builtInDescription: AppSettingsMessageKey;
  itemId: string;
  preferenceAtom: PrimitiveAtom<string>;
  slots: readonly CodeRendererProviderSlot[];
}

function CodeRendererSetting({
  label,
  description,
  builtInDescription,
  itemId,
  preferenceAtom,
  slots,
}: CodeRendererSettingProps) {
  const locale = useAppLocale();
  const [preference, setPreference] = useAtom(preferenceAtom);
  const settingLabel = appSettingsMessage(locale, label);

  const automaticProvider = slots[0];
  if (automaticProvider === undefined) return null;
  const builtInOption = {
    key: BUILT_IN_REPLACEMENT_PROVIDER,
    title: appSettingsMessage(locale, "ThinkDeepWide (built-in)"),
    description: appSettingsMessage(locale, builtInDescription),
  };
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
    builtInOption,
    ...slots.map((slot) => ({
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
    options.find((option) => option.key === preference) ?? builtInOption;

  return (
    <SettingsWithControl
      itemId={itemId}
      label={settingLabel}
      description={appSettingsMessage(locale, description)}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="min-w-40 justify-between"
            aria-label={settingLabel}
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

export function CodeRendererSettings() {
  const { sourceCodeRenderers, diffRenderers } = usePluginSlots();
  return (
    <>
      <CodeRendererSetting
        itemId="appearance.source-code"
        label="Source code"
        description="Choose automatic activation, ThinkDeepWide's viewer, or a specific plugin on this device."
        builtInDescription="Syntax highlighting and gutters from the ThinkDeepWide code theme."
        preferenceAtom={sourceCodeRendererProviderAtom}
        slots={sourceCodeRenderers}
      />
      <CodeRendererSetting
        itemId="appearance.diffs"
        label="Diffs"
        description="Applies to file diffs in threads, the diff panel, and plugin views."
        builtInDescription="Unified and split diffs from the ThinkDeepWide code theme."
        preferenceAtom={diffRendererProviderAtom}
        slots={diffRenderers}
      />
    </>
  );
}
