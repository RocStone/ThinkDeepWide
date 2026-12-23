import { useCallback } from "react";
import type { ExperimentalLocalFolderPicker } from "@get-bb/plugin-sdk";
import { useHostDaemon } from "@/hooks/useHostDaemon";
import { sdk } from "@/lib/sdk";

export function usePluginLocalFolderPicker(): ExperimentalLocalFolderPicker {
  const { localDaemonHostId, supportsNativeFolderPicker } = useHostDaemon();
  const available = localDaemonHostId !== null && supportsNativeFolderPicker;
  const pick = useCallback(async () => {
    if (!available || localDaemonHostId === null) {
      throw new Error(
        "A connected local machine with a folder picker is required.",
      );
    }
    const result = await sdk.hosts.pickFolder({
      hostId: localDaemonHostId,
      clientHostId: localDaemonHostId,
    });
    return result.path === null
      ? null
      : { hostId: localDaemonHostId, path: result.path };
  }, [available, localDaemonHostId]);
  return { available, pick };
}
