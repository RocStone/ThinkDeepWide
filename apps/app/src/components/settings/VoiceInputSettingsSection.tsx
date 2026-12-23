import { Button } from "@bb/shared-ui/button";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@bb/shared-ui/tooltip";
import {
  SettingsSection,
  SettingsWithControl,
} from "@/components/ui/settings-section";
import {
  useAudioInputDevices,
  type AudioInputDeviceOption,
} from "@/hooks/useAudioInputDevices";
import {
  useAudioInputDevicePreference,
  type PreferredAudioInputDeviceId,
} from "@/lib/audio-input-device-preference";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";

interface VoiceInputSettingsSectionContentProps {
  devices: readonly AudioInputDeviceOption[];
  errorMessage: string | null;
  isLoading: boolean;
  isSupported: boolean;
  onDeviceChange: (deviceId: PreferredAudioInputDeviceId) => void;
  onRefresh: (requestPermission: boolean) => void;
  preferredDeviceId: PreferredAudioInputDeviceId;
}

const SETTINGS_DROPDOWN_TRIGGER_CLASS =
  "h-7 w-full justify-between border-border/60 bg-card px-2 text-xs sm:w-44";
const SETTINGS_DROPDOWN_CONTENT_CLASS =
  "min-w-[var(--radix-dropdown-menu-trigger-width)]";
const SYSTEM_DEFAULT_MICROPHONE_LABEL = "System default";
const MICROPHONE_SETTING_LABEL = "Microphone";

function selectedMicrophoneLabel({
  devices,
  isSupported,
  preferredDeviceId,
  locale,
}: {
  devices: readonly AudioInputDeviceOption[];
  isSupported: boolean;
  preferredDeviceId: PreferredAudioInputDeviceId;
  locale: ReturnType<typeof useAppLocale>;
}): string {
  if (!isSupported) {
    return appSettingsMessage(locale, "Unsupported");
  }
  if (preferredDeviceId === null) {
    return appSettingsMessage(locale, SYSTEM_DEFAULT_MICROPHONE_LABEL);
  }
  return (
    devices.find((device) => device.deviceId === preferredDeviceId)?.label ??
    appSettingsMessage(locale, "Unavailable microphone")
  );
}

function microphoneSettingDescription({
  devices,
  errorMessage,
  isLoading,
  isSupported,
  preferredDeviceId,
  locale,
}: {
  devices: readonly AudioInputDeviceOption[];
  errorMessage: string | null;
  isLoading: boolean;
  isSupported: boolean;
  preferredDeviceId: PreferredAudioInputDeviceId;
  locale: ReturnType<typeof useAppLocale>;
}): string {
  if (!isSupported) {
    return appSettingsMessage(
      locale,
      "This browser does not expose microphone devices.",
    );
  }
  if (isLoading) {
    return appSettingsMessage(locale, "Loading microphones.");
  }
  if (errorMessage !== null) {
    return errorMessage;
  }
  if (
    preferredDeviceId !== null &&
    devices.every((device) => device.deviceId !== preferredDeviceId)
  ) {
    return appSettingsMessage(locale, "Selected microphone is unavailable.");
  }
  if (devices.length === 0) {
    return appSettingsMessage(locale, "No microphones found.");
  }
  return appSettingsMessage(locale, "Used for prompt voice input.");
}

export function VoiceInputSettingsSectionContent({
  devices,
  errorMessage,
  isLoading,
  isSupported,
  onDeviceChange,
  onRefresh,
  preferredDeviceId,
}: VoiceInputSettingsSectionContentProps) {
  const locale = useAppLocale();
  const triggerLabel = selectedMicrophoneLabel({
    devices,
    isSupported,
    preferredDeviceId,
    locale,
  });

  return (
    <SettingsSection
      title={appSettingsMessage(locale, "Voice Input")}
      actionPlacement="inline"
      action={
        <Tooltip delayDuration={300} disableHoverableContent>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              disabled={!isSupported || isLoading}
              onClick={() => onRefresh(true)}
              aria-label={appSettingsMessage(
                locale,
                isLoading ? "Loading microphones" : "Load microphones",
              )}
            >
              <Icon
                name="RotateCcw"
                className={cn("size-3.5", isLoading && "animate-spin")}
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {appSettingsMessage(locale, "Load microphones")}
          </TooltipContent>
        </Tooltip>
      }
    >
      <SettingsWithControl
        itemId="general.microphone"
        label={appSettingsMessage(locale, MICROPHONE_SETTING_LABEL)}
        description={microphoneSettingDescription({
          devices,
          errorMessage,
          isLoading,
          isSupported,
          preferredDeviceId,
          locale,
        })}
      >
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) {
              onRefresh(false);
            }
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
              aria-label={appSettingsMessage(locale, MICROPHONE_SETTING_LABEL)}
              disabled={!isSupported}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Icon name="Mic" className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{triggerLabel}</span>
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
            mobileTitle={appSettingsMessage(locale, MICROPHONE_SETTING_LABEL)}
          >
            <DropdownMenuItem onSelect={() => onDeviceChange(null)}>
              {appSettingsMessage(locale, SYSTEM_DEFAULT_MICROPHONE_LABEL)}
              <Icon
                name="Check"
                className={cn(
                  "ml-auto",
                  preferredDeviceId !== null && "opacity-0",
                  COARSE_POINTER_ICON_SIZE_CLASS,
                )}
              />
            </DropdownMenuItem>
            {devices.length > 0 ? <DropdownMenuSeparator /> : null}
            {devices.map((device) => (
              <DropdownMenuItem
                key={device.deviceId}
                onSelect={() => onDeviceChange(device.deviceId)}
              >
                <span className="min-w-0 truncate">{device.label}</span>
                <Icon
                  name="Check"
                  className={cn(
                    "ml-auto",
                    preferredDeviceId !== device.deviceId && "opacity-0",
                    COARSE_POINTER_ICON_SIZE_CLASS,
                  )}
                />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SettingsWithControl>
    </SettingsSection>
  );
}

export function VoiceInputSettingsSection() {
  const [preferredDeviceId, setPreferredDeviceId] =
    useAudioInputDevicePreference();
  const { devices, errorMessage, isLoading, isSupported, refresh } =
    useAudioInputDevices();

  return (
    <VoiceInputSettingsSectionContent
      devices={devices}
      errorMessage={errorMessage}
      isLoading={isLoading}
      isSupported={isSupported}
      onDeviceChange={setPreferredDeviceId}
      onRefresh={(requestPermission) => {
        void refresh({ requestPermission });
      }}
      preferredDeviceId={preferredDeviceId}
    />
  );
}
