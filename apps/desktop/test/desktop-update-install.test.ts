import { describe, expect, it, vi } from "vitest";
import { createDesktopUpdateInstaller } from "../src/desktop-update-install.js";

describe("desktop update installation confirmation", () => {
  it("does not stop the runtime on cancellation or before a verified download", async () => {
    const install = vi.fn(async () => {});
    const confirm = vi.fn(async () => ({
      response: 0,
      checkboxChecked: false,
    }));
    let ready = false;
    const request = createDesktopUpdateInstaller({
      locale: () => "en",
      isReady: () => ready,
      confirm,
      install,
    });
    await request();
    expect(confirm).not.toHaveBeenCalled();
    ready = true;
    await request();
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ defaultId: 0, cancelId: 0 }),
    );
    expect(install).not.toHaveBeenCalled();
  });

  it("shares one confirmation across windows and rechecks readiness after it", async () => {
    const install = vi.fn(async () => {});
    let resolveAnswer: (value: {
      response: number;
      checkboxChecked: boolean;
    }) => void = () => {};
    const answer = new Promise<{ response: number; checkboxChecked: boolean }>(
      (resolve) => {
        resolveAnswer = resolve;
      },
    );
    const confirm = vi.fn(() => answer);
    let ready = true;
    const request = createDesktopUpdateInstaller({
      locale: () => "zh-CN",
      isReady: () => ready,
      confirm,
      install,
    });
    const first = request();
    const second = request();
    expect(first).toBe(second);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: "重启并安装更新？" }),
    );
    ready = false;
    resolveAnswer({ response: 1, checkboxChecked: false });
    await first;
    expect(install).not.toHaveBeenCalled();
  });

  it("installs after confirmation and permits retry after a failed install", async () => {
    const install = vi
      .fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue(undefined);
    const request = createDesktopUpdateInstaller({
      locale: () => "en",
      isReady: () => true,
      confirm: async () => ({ response: 1, checkboxChecked: false }),
      install,
    });
    await expect(request()).rejects.toThrow("unavailable");
    await request();
    expect(install).toHaveBeenCalledTimes(2);
  });
});
