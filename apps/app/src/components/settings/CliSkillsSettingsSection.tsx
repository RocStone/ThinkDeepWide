import { useState } from "react";
import type { AppLocale, Host } from "@bb/domain";
import type {
  CliSkillMachineStatus,
  SystemCliSkillsStatusResponse,
  SystemInstallCliSkillsResponse,
} from "@bb/server-contract";
import { Button } from "@bb/shared-ui/button";
import {
  SettingsSection,
  SettingsWithControl,
} from "@/components/ui/settings-section";
import { appToast } from "@/components/ui/app-toast";
import { InstallCliSkillsDialog } from "@/components/settings/InstallCliSkillsDialog";
import { useInstallCliSkills } from "@/hooks/mutations/settings-mutations";
import { useHosts } from "@/hooks/queries/host-queries";
import { useCliSkillsStatus } from "@/hooks/queries/system-queries";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";

const CLI_SKILLS_SETTING_LABEL = "ThinkDeepWide CLI skills" as const;

interface CliSkillsSettingsSectionContentProps {
  hasConnectedMachine: boolean;
  onOpenPicker: () => void;
  pending: boolean;
  statusBadge: string | null;
}

function installDescription(
  locale: AppLocale,
  hasConnectedMachine: boolean,
): string {
  return hasConnectedMachine
    ? appSettingsMessage(
        locale,
        "Install them into ~/.agents/skills and ~/.claude/skills so agents outside ThinkDeepWide can use the ThinkDeepWide CLI.",
      )
    : appSettingsMessage(
        locale,
        "Connect a machine to install them into ~/.agents/skills and ~/.claude/skills.",
      );
}

export function summarizeMachineStatuses(
  statuses: readonly CliSkillMachineStatus[],
  locale: AppLocale = "en",
): string | null {
  const known = statuses.filter((status) => status !== "unknown");
  if (known.length === 0) return null;
  const installed = known.filter((status) => status === "installed").length;
  if (installed === known.length) {
    return known.length > 1
      ? appSettingsMessage(locale, "Installed on {count} machines", {
          count: known.length,
        })
      : appSettingsMessage(locale, "Installed");
  }
  if (installed > 0) {
    return appSettingsMessage(
      locale,
      "Installed on {installed} of {total} machines",
      { installed, total: known.length },
    );
  }
  return known.some((status) => status === "outdated")
    ? appSettingsMessage(locale, "Out of date")
    : appSettingsMessage(locale, "Not installed");
}

export function CliSkillsSettingsSectionContent({
  hasConnectedMachine,
  onOpenPicker,
  pending,
  statusBadge,
}: CliSkillsSettingsSectionContentProps) {
  const locale = useAppLocale();
  const label = appSettingsMessage(locale, CLI_SKILLS_SETTING_LABEL);
  return (
    <SettingsSection title={appSettingsMessage(locale, "Skills")}>
      <SettingsWithControl
        label={label}
        {...(statusBadge === null ? {} : { labelBadge: statusBadge })}
        description={installDescription(locale, hasConnectedMachine)}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasConnectedMachine || pending}
          onClick={onOpenPicker}
          aria-label={appSettingsMessage(
            locale,
            "Install ThinkDeepWide CLI skills",
          )}
        >
          {pending
            ? appSettingsMessage(locale, "Installing…")
            : appSettingsMessage(locale, "Install")}
        </Button>
      </SettingsWithControl>
    </SettingsSection>
  );
}

function reportInstallResults(result: SystemInstallCliSkillsResponse): void {
  const installed = result.results.filter((entry) => entry.ok);
  const failed = result.results.filter((entry) => !entry.ok);
  if (installed.length > 0) {
    appToast.success(
      `Installed the ThinkDeepWide CLI skills on ${installed
        .map((entry) => entry.hostName)
        .join(", ")}`,
    );
  }
  for (const entry of failed) {
    appToast.error(`${entry.hostName}: ${entry.errorMessage}`);
  }
}

function statusByHostId(
  status: SystemCliSkillsStatusResponse | undefined,
): ReadonlyMap<string, CliSkillMachineStatus> {
  return new Map(
    (status?.machines ?? []).map((machine) => [machine.hostId, machine.status]),
  );
}

export function CliSkillsSettingsSection() {
  const locale = useAppLocale();
  const hostsQuery = useHosts();
  const statusQuery = useCliSkillsStatus();
  const installCliSkills = useInstallCliSkills();
  const [pickerOpen, setPickerOpen] = useState(false);
  const hosts: readonly Host[] = hostsQuery.data ?? [];
  const statuses = statusByHostId(statusQuery.data);

  return (
    <>
      <CliSkillsSettingsSectionContent
        hasConnectedMachine={hosts.some((host) => host.status === "connected")}
        pending={installCliSkills.isPending}
        statusBadge={summarizeMachineStatuses([...statuses.values()], locale)}
        onOpenPicker={() => setPickerOpen(true)}
      />
      <InstallCliSkillsDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        hosts={hosts}
        statusByHostId={statuses}
        pending={installCliSkills.isPending}
        onCancel={() => setPickerOpen(false)}
        onInstall={(hostIds) =>
          installCliSkills.mutate(
            { hostIds },
            {
              onSuccess: (result) => {
                setPickerOpen(false);
                reportInstallResults(result);
                void statusQuery.refetch();
              },
            },
          )
        }
      />
    </>
  );
}
