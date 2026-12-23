import type { AppFixedTabDestination } from "@/lib/app-fixed-tab-navigation";
import type { AppFixedTabReference } from "@/lib/app-navigation-host";

export const WORKSPACE_FILES_FIXED_TAB_REFERENCE: AppFixedTabReference = {
  ownerId: "core:workspace-files",
  tabId: "files",
};

export function createWorkspaceFilesFixedTabDestination(
  open: () => void,
): AppFixedTabDestination {
  return {
    tab: WORKSPACE_FILES_FIXED_TAB_REFERENCE,
    open(target) {
      if (target !== undefined) return false;
      open();
      return true;
    },
  };
}
