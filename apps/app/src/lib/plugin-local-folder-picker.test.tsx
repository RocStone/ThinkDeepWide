// @vitest-environment jsdom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePluginLocalFolderPicker } from "./plugin-local-folder-picker";

const mocks = vi.hoisted(() => ({
  localDaemonHostId: "host_mac" as string | null,
  pickFolder: vi.fn(),
  supportsNativeFolderPicker: true,
}));

vi.mock("@/hooks/useHostDaemon", () => ({
  useHostDaemon: () => ({
    localDaemonHostId: mocks.localDaemonHostId,
    supportsNativeFolderPicker: mocks.supportsNativeFolderPicker,
  }),
}));

vi.mock("@/lib/sdk", () => ({
  sdk: { hosts: { pickFolder: mocks.pickFolder } },
}));

beforeEach(() => {
  mocks.localDaemonHostId = "host_mac";
  mocks.supportsNativeFolderPicker = true;
  mocks.pickFolder.mockResolvedValue({ path: "/Users/me/exports" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("usePluginLocalFolderPicker", () => {
  it("selects on the App's local Host even when a Thread runs remotely", async () => {
    const { result } = renderHook(() => usePluginLocalFolderPicker());

    await expect(result.current.pick()).resolves.toEqual({
      hostId: "host_mac",
      path: "/Users/me/exports",
    });
    expect(mocks.pickFolder).toHaveBeenCalledWith({
      clientHostId: "host_mac",
      hostId: "host_mac",
    });
    expect(mocks.pickFolder).not.toHaveBeenCalledWith(
      expect.objectContaining({ hostId: "host_uts" }),
    );
  });

  it("returns null when the native picker is cancelled", async () => {
    mocks.pickFolder.mockResolvedValue({ path: null });
    const { result } = renderHook(() => usePluginLocalFolderPicker());

    await expect(result.current.pick()).resolves.toBeNull();
    expect(mocks.pickFolder).toHaveBeenCalledOnce();
  });

  it("is unavailable when the local Host lacks native picker support", async () => {
    mocks.supportsNativeFolderPicker = false;
    const { result } = renderHook(() => usePluginLocalFolderPicker());

    expect(result.current.available).toBe(false);
    await expect(result.current.pick()).rejects.toThrow(
      "A connected local machine with a folder picker is required.",
    );
    expect(mocks.pickFolder).not.toHaveBeenCalled();
  });

  it("is unavailable when no local daemon Host is connected", async () => {
    mocks.localDaemonHostId = null;
    const { result } = renderHook(() => usePluginLocalFolderPicker());

    expect(result.current.available).toBe(false);
    await expect(result.current.pick()).rejects.toThrow(
      "A connected local machine with a folder picker is required.",
    );
    expect(mocks.pickFolder).not.toHaveBeenCalled();
  });
});
