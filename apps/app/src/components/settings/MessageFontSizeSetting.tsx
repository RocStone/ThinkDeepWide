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
  applyMessageFontSize,
  MESSAGE_FONT_SIZES,
  messageFontSizeAtom,
  type MessageFontSize,
} from "@/lib/message-font-size";

export const MESSAGE_FONT_SIZE_SETTING_LABEL = "Message text" as const;

const SIZE_LABELS: Record<MessageFontSize, "Default" | "Medium" | "Large" | "Extra large"> =
  {
    default: "Default",
    medium: "Medium",
    large: "Large",
    xl: "Extra large",
  };

export function MessageFontSizeSetting() {
  const locale = useAppLocale();
  const [size, setSize] = useAtom(messageFontSizeAtom);
  const label = appSettingsMessage(locale, MESSAGE_FONT_SIZE_SETTING_LABEL);

  return (
    <SettingsWithControl
      itemId="appearance.message-font-size"
      label={label}
      description={appSettingsMessage(
        locale,
        "Changes conversation text only. Window chrome stays the same size.",
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-full justify-between border-border/60 bg-card px-2 text-xs sm:w-36"
            aria-label={label}
          >
            {appSettingsMessage(locale, SIZE_LABELS[size])}
            <Icon
              name="ChevronDown"
              className="size-3.5 text-muted-foreground"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-[var(--radix-dropdown-menu-trigger-width)]"
        >
          {MESSAGE_FONT_SIZES.map((option) => (
            <DropdownMenuItem
              key={option}
              onSelect={() => {
                setSize(option);
                applyMessageFontSize(option);
              }}
            >
              {appSettingsMessage(locale, SIZE_LABELS[option])}
              <Icon
                name="Check"
                className={`ml-auto ${size !== option ? "opacity-0" : ""} ${COARSE_POINTER_ICON_SIZE_CLASS}`}
              />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsWithControl>
  );
}
