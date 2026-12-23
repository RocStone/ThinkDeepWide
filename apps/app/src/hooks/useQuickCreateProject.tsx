import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { deriveProjectNameFromPath, type Host } from "@bb/domain";
import type { HostPlatform } from "@bb/host-daemon-contract";
import { useCreateProject } from "@/hooks/mutations/project-mutations";
import { useHosts } from "@/hooks/queries/host-queries";
import { useHostDaemon } from "@/hooks/useHostDaemon";
import {
  useLocalPathPicker,
  type LocalPathSubmitParams,
} from "@/hooks/useLocalPathPicker";
import {
  APP_ROOT_ROUTE_PATH,
  getRootComposeRoutePath,
} from "@/lib/route-paths";
import { useSetRootComposeProjectId } from "@/lib/root-compose-selection";
import type {
  ProjectPathDialogSubmitHandler,
  ProjectPathDialogTarget,
} from "@/components/dialogs/ProjectPathDialog";

interface QuickCreateProjectDialogState {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  target: ProjectPathDialogTarget | null;
}

interface QuickCreateProjectController {
  isAvailable: boolean;
  isCreating: boolean;
  hasRemoteHost: boolean;
  openCreateDialog: () => void;
  openCreateRemoteDialog: () => void;
  platform: HostPlatform | null;
  hostId: string | null;
  hostName: string | null;
  hosts: readonly Host[];
  projectPathDialog: QuickCreateProjectDialogState;
  submitProjectPath: ProjectPathDialogSubmitHandler;
}

const quickCreateProjectContext =
  createContext<QuickCreateProjectController | null>(null);
const EMPTY_HOSTS: readonly Host[] = [];

export function useQuickCreateProject(): QuickCreateProjectController {
  const { mutateAsync, isPending } = useCreateProject();
  const hostsQuery = useHosts();
  const hosts = hostsQuery.data ?? EMPTY_HOSTS;
  const { localDaemonHostId } = useHostDaemon();
  const navigate = useNavigate();
  const location = useLocation();
  const setRootComposeProjectId = useSetRootComposeProjectId();
  const shouldReplaceRoute = location.pathname === APP_ROOT_ROUTE_PATH;

  const submit = useCallback(
    async ({ path, hostId, target, closeDialog }: LocalPathSubmitParams) => {
      if (target.kind !== "create") {
        throw new Error("This path entry cannot create a project.");
      }
      const name = deriveProjectNameFromPath(path).trim();
      if (!name) {
        throw new Error("Could not derive a project name from that path.");
      }

      const project = await mutateAsync({
        name,
        source: { type: "local_path", hostId, path },
      });
      closeDialog();
      setRootComposeProjectId(project.id);
      void navigate(getRootComposeRoutePath(), {
        replace: shouldReplaceRoute,
      });
    },
    [mutateAsync, navigate, setRootComposeProjectId, shouldReplaceRoute],
  );

  const controller = useLocalPathPicker({
    isPending,
    submit,
  });

  const openCreateDialog = useCallback(() => {
    controller.openPathEntry({
      kind: "create",
      ...(localDaemonHostId === null
        ? {}
        : { allowedHostIds: [localDaemonHostId] }),
    });
  }, [controller, localDaemonHostId]);

  const remoteHostIds = useMemo(
    () =>
      hosts
        .filter((host) => host.id !== localDaemonHostId)
        .map((host) => host.id),
    [hosts, localDaemonHostId],
  );

  const openCreateRemoteDialog = useCallback(() => {
    controller.openPathEntry({
      kind: "create",
      remote: true,
      allowedHostIds: remoteHostIds,
    });
  }, [controller, remoteHostIds]);

  return useMemo(
    () => ({
      isAvailable: controller.isAvailable,
      isCreating: isPending,
      hasRemoteHost: remoteHostIds.length > 0,
      openCreateDialog,
      openCreateRemoteDialog,
      platform: controller.platform,
      hostId: controller.hostId,
      hostName: controller.hostName,
      hosts,
      projectPathDialog: controller.projectPathDialog,
      submitProjectPath: controller.submitProjectPath,
    }),
    [
      controller,
      hosts,
      isPending,
      openCreateDialog,
      openCreateRemoteDialog,
      remoteHostIds.length,
    ],
  );
}

interface QuickCreateProjectProviderProps {
  children: ReactNode;
}

export function QuickCreateProjectProvider({
  children,
}: QuickCreateProjectProviderProps) {
  const quickCreateProject = useQuickCreateProject();

  return (
    <quickCreateProjectContext.Provider value={quickCreateProject}>
      {children}
    </quickCreateProjectContext.Provider>
  );
}

export function useQuickCreateProjectController(): QuickCreateProjectController {
  const quickCreateProject = useContext(quickCreateProjectContext);
  if (!quickCreateProject) {
    throw new Error("QuickCreateProjectProvider is required");
  }
  return quickCreateProject;
}
