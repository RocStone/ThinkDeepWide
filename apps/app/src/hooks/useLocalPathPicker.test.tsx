// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { Host } from "@bb/domain";
import { makeHost } from "@bb/test-helpers/domain-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocalPathPicker } from "./useLocalPathPicker";

const mocks = vi.hoisted(() => ({
  hosts: undefined as Host[] | undefined,
  isLoadingHosts: false,
  pickFolder: vi.fn(),
  primaryHost: null as Host | null,
  supportsNativeFolderPicker: true,
}));

vi.mock("@/hooks/useHostDaemon", () => ({
  useHostDaemon: () => ({
    localDaemonHostId: "host_atum",
    localHostId: "host_atum",
    hasDaemon: true,
    supportsNativeFolderPicker: mocks.supportsNativeFolderPicker,
    platform: "linux",
    isLocalDaemonHost: (hostId: string | null) => hostId === "host_atum",
  }),
}));

vi.mock("@/hooks/queries/host-queries", () => ({
  useHosts: () => ({ data: mocks.hosts, isPending: mocks.isLoadingHosts }),
  usePrimaryHost: () => mocks.primaryHost,
}));

vi.mock("@/lib/sdk", () => ({
  sdk: { hosts: { pickFolder: mocks.pickFolder } },
}));

const atum = makeHost({
  id: "host_atum",
  name: "atum",
});

function host(
  id: string,
  name: string,
  status: Host["status"] = "connected",
): Host {
  return makeHost({ ...atum, id, name, status });
}

beforeEach(() => {
  mocks.primaryHost = atum;
  mocks.supportsNativeFolderPicker = true;
  mocks.hosts = [atum];
  mocks.isLoadingHosts = false;
  mocks.pickFolder.mockResolvedValue({ path: "/home/me/repo" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useLocalPathPicker", () => {
  it("drops a submit that carries no machine", async () => {
    const submit = vi.fn();
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit }),
    );

    await expect(
      result.current.submitProjectPath({ kind: "create" }, "/srv/thing", null),
    ).rejects.toThrow("Select a connected machine.");

    expect(submit).not.toHaveBeenCalled();
  });

  it("submits on the machine the dialog reports", () => {
    const submit = vi.fn();
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit }),
    );

    act(() => {
      result.current.submitProjectPath(
        { kind: "create" },
        "/srv/thing",
        "host_kunst",
      );
    });

    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ hostId: "host_kunst", path: "/srv/thing" }),
    );
  });

  it("lets a dialog submit close the path dialog", () => {
    const submit = vi.fn();
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit }),
    );

    act(() =>
      result.current.openPathEntry({
        kind: "create",
        remote: true,
        allowedHostIds: ["host_thoth"],
      }),
    );
    expect(result.current.projectPathDialog.isOpen).toBe(true);

    act(() => {
      result.current.submitProjectPath(
        { kind: "create", remote: true, allowedHostIds: ["host_thoth"] },
        "/srv/thing",
        "host_thoth",
      );
    });

    const closeDialog = submit.mock.calls[0]?.[0]?.closeDialog as
      | (() => void)
      | undefined;
    expect(closeDialog).toEqual(expect.any(Function));
    act(() => {
      closeDialog?.();
    });
    expect(result.current.projectPathDialog.isOpen).toBe(false);
  });

  it.each([
    { kind: "create" as const },
    { kind: "add-source" as const, projectId: "p1", projectName: "Project" },
    {
      kind: "update" as const,
      projectId: "p1",
      projectName: "Project",
      currentPath: "/home/me/repo",
    },
  ])("opens an in-app picker for $kind without submitting", (target) => {
    const submit = vi.fn();
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit }),
    );
    act(() => result.current.openPicker(target));
    expect(result.current.projectPathDialog.target).toEqual(target);
    expect(result.current.projectPathDialog.isOpen).toBe(true);
    expect(mocks.pickFolder).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    act(() => result.current.projectPathDialog.onClose());
    expect(result.current.projectPathDialog.isOpen).toBe(false);
    expect(submit).not.toHaveBeenCalled();
  });

  it("does not open another picker while a project update is pending", () => {
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: true, submit: vi.fn() }),
    );
    act(() => result.current.openPathEntry({ kind: "create" }));
    expect(result.current.projectPathDialog.isOpen).toBe(false);
    expect(mocks.pickFolder).not.toHaveBeenCalled();
  });
});

describe("useLocalPathPicker openPathEntry", () => {
  it("opens the dialog instead of the native picker when several machines exist", () => {
    mocks.hosts = [atum, host("host_thoth", "Thoth")];
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit: vi.fn() }),
    );

    act(() => result.current.openPathEntry({ kind: "create" }));

    expect(result.current.projectPathDialog.isOpen).toBe(true);
    expect(mocks.pickFolder).not.toHaveBeenCalled();
  });

  it("uses the in-app picker even when one machine supports a native picker", () => {
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit: vi.fn() }),
    );

    act(() => result.current.openPathEntry({ kind: "create" }));

    expect(mocks.pickFolder).not.toHaveBeenCalled();
    expect(result.current.projectPathDialog.isOpen).toBe(true);
  });

  it("keeps the in-app picker when the only other machine is offline", () => {
    mocks.hosts = [atum, host("host_dead", "Old laptop", "disconnected")];
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit: vi.fn() }),
    );

    act(() => result.current.openPathEntry({ kind: "create" }));

    expect(mocks.pickFolder).not.toHaveBeenCalled();
    expect(result.current.projectPathDialog.isOpen).toBe(true);
  });

  it("keeps the local-only constraint in the in-app picker", () => {
    mocks.hosts = [atum, host("host_thoth", "Thoth")];
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit: vi.fn() }),
    );

    act(() =>
      result.current.openPathEntry({
        kind: "create",
        allowedHostIds: ["host_atum"],
      }),
    );

    expect(mocks.pickFolder).not.toHaveBeenCalled();
    expect(result.current.projectPathDialog.isOpen).toBe(true);
  });

  it("opens the dialog for a remote-only create", () => {
    mocks.hosts = [atum, host("host_thoth", "Thoth")];
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit: vi.fn() }),
    );

    act(() =>
      result.current.openPathEntry({
        kind: "create",
        remote: true,
        allowedHostIds: ["host_thoth"],
      }),
    );

    expect(result.current.projectPathDialog.isOpen).toBe(true);
    expect(mocks.pickFolder).not.toHaveBeenCalled();
  });

  it("opens the remote create dialog when no remote host exists yet", () => {
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit: vi.fn() }),
    );

    act(() =>
      result.current.openPathEntry({
        kind: "create",
        remote: true,
        allowedHostIds: [],
      }),
    );

    expect(result.current.projectPathDialog.isOpen).toBe(true);
    expect(mocks.pickFolder).not.toHaveBeenCalled();
  });

  it("opens the dialog while the machine list is still loading", () => {
    mocks.hosts = undefined;
    mocks.isLoadingHosts = true;
    const { result } = renderHook(() =>
      useLocalPathPicker({ isPending: false, submit: vi.fn() }),
    );

    act(() => result.current.openPathEntry({ kind: "create" }));

    expect(result.current.projectPathDialog.isOpen).toBe(true);
    expect(mocks.pickFolder).not.toHaveBeenCalled();
  });
});
