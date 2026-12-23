// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { Host } from "@bb/domain";
import { makeHost } from "@bb/test-helpers/domain-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQuickCreateProject } from "./useQuickCreateProject";

const mocks = vi.hoisted(() => ({
  hosts: [] as Host[] | undefined,
  isLoadingHosts: false,
  mutate: vi.fn(),
  navigate: vi.fn(),
  onClose: vi.fn(),
  onOpen: vi.fn(),
  onOpenChange: vi.fn(),
  openPathEntry: vi.fn(),
  openPicker: vi.fn(),
  setRootComposeProjectId: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useLocation: () => ({ pathname: "/" }),
  useNavigate: () => mocks.navigate,
}));

vi.mock("@/hooks/mutations/project-mutations", () => ({
  useCreateProject: () => ({ isPending: false, mutate: mocks.mutate }),
}));

vi.mock("@/hooks/queries/host-queries", () => ({
  useHosts: () => ({ data: mocks.hosts, isPending: mocks.isLoadingHosts }),
}));

vi.mock("@/hooks/useHostDaemon", () => ({
  useHostDaemon: () => ({ localDaemonHostId: "host_atum" }),
}));

vi.mock("@/hooks/useLocalPathPicker", () => ({
  useLocalPathPicker: () => ({
    isAvailable: true,
    hostId: "host_atum",
    hostName: "atum",
    openPathEntry: mocks.openPathEntry,
    openPicker: mocks.openPicker,
    platform: "linux",
    projectPathDialog: {
      isOpen: false,
      onClose: mocks.onClose,
      onOpen: mocks.onOpen,
      onOpenChange: mocks.onOpenChange,
      target: null,
    },
    submitProjectPath: vi.fn(),
  }),
}));

vi.mock("@/lib/root-compose-selection", () => ({
  useSetRootComposeProjectId: () => mocks.setRootComposeProjectId,
}));

function host(
  id: string,
  name: string,
  status: Host["status"] = "connected",
): Host {
  return makeHost({
    id,
    name,
    status,
  });
}

beforeEach(() => {
  mocks.hosts = [host("host_atum", "atum")];
  mocks.isLoadingHosts = false;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useQuickCreateProject", () => {
  it("delegates opening to the shared path-entry surface", () => {
    const { result } = renderHook(() => useQuickCreateProject());

    act(() => result.current.openCreateDialog());

    expect(mocks.openPathEntry).toHaveBeenCalledWith({
      kind: "create",
      allowedHostIds: ["host_atum"],
    });
  });

  it("opens remote create on hosts that are not this machine", () => {
    mocks.hosts = [
      host("host_atum", "atum"),
      host("host_thoth", "Thoth", "disconnected"),
    ];
    const { result } = renderHook(() => useQuickCreateProject());

    act(() => result.current.openCreateRemoteDialog());

    expect(mocks.openPathEntry).toHaveBeenCalledWith({
      kind: "create",
      remote: true,
      allowedHostIds: ["host_thoth"],
    });
  });

  it("still opens remote create when this machine is the only host", () => {
    const { result } = renderHook(() => useQuickCreateProject());

    act(() => result.current.openCreateRemoteDialog());

    expect(mocks.openPathEntry).toHaveBeenCalledWith({
      kind: "create",
      remote: true,
      allowedHostIds: [],
    });
  });

  it("reports a remote host only when another machine exists", () => {
    const { result, rerender } = renderHook(() => useQuickCreateProject());
    expect(result.current.hasRemoteHost).toBe(false);

    mocks.hosts = [
      host("host_atum", "atum"),
      host("host_thoth", "Thoth"),
    ];
    rerender();
    expect(result.current.hasRemoteHost).toBe(true);
  });

  it("exposes the machine list for the dialog's picker", () => {
    mocks.hosts = [host("host_atum", "atum"), host("host_thoth", "Thoth")];
    const { result } = renderHook(() => useQuickCreateProject());

    expect(result.current.hosts.map((item) => item.id)).toEqual([
      "host_atum",
      "host_thoth",
    ]);
  });
});
