// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const browserWindow = window;
const panelKey = "bb.experimental.threadSecondaryPanel.active";
const tutorialKey = "thinkdeepwide.tutorial.dismissed";

async function boot(hostname: string, search: string) {
  vi.resetModules();
  vi.stubGlobal("window", {
    location: { hostname, search },
    addEventListener: browserWindow.addEventListener.bind(browserWindow),
  });
  await import("./film-mode-bootstrap");
}

afterEach(() => {
  browserWindow.dispatchEvent(new Event("pagehide"));
  vi.unstubAllGlobals();
  localStorage.clear();
  delete document.documentElement.dataset.filmMode;
  delete document.documentElement.dataset.filmTitle;
});

describe("本地演播启动", () => {
  it("只在显式本地演播覆盖展示标题，并在退出时恢复，不写入会话", async () => {
    await boot("example.com", "?film=thinkdeepwide-sample&filmTitle=English");
    expect(document.documentElement.dataset.filmTitle).toBeUndefined();
    await boot("127.0.0.1", "?filmTitle=English");
    expect(document.documentElement.dataset.filmTitle).toBeUndefined();
    document.documentElement.dataset.filmTitle = "Previous";
    await boot(
      "127.0.0.1",
      "?film=thinkdeepwide-sample&filmTitle=Checking%20the%20Loop",
    );
    expect(document.documentElement.dataset.filmTitle).toBe(
      "Checking the Loop",
    );
    browserWindow.dispatchEvent(new Event("pagehide"));
    expect(document.documentElement.dataset.filmTitle).toBe("Previous");
  });
  it("普通访问保留偏好且不启用演播", async () => {
    localStorage.setItem(panelKey, '"workspace-files"');
    await boot("127.0.0.1", "");
    expect(localStorage.getItem(panelKey)).toBe('"workspace-files"');
    expect(document.documentElement.dataset.filmMode).toBeUndefined();
  });

  it("远程页面即使传入参数也不启用演播", async () => {
    await boot("example.com", "?film=thinkdeepwide-sample");
    expect(localStorage.getItem(tutorialKey)).toBeNull();
    expect(document.documentElement.dataset.filmMode).toBeUndefined();
  });

  it("显式本地演播选中树，退出后恢复原偏好并删除临时项", async () => {
    localStorage.setItem(panelKey, '"workspace-files"');
    await boot("127.0.0.1", "?film=thinkdeepwide-sample");
    expect(document.documentElement.dataset.filmMode).toBe(
      "thinkdeepwide-sample",
    );
    expect(localStorage.getItem(panelKey)).toBe('"chat-tree/logical-tree"');
    expect(localStorage.getItem(tutorialKey)).toBe("true");
    browserWindow.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(panelKey)).toBe('"workspace-files"');
    expect(localStorage.getItem(tutorialKey)).toBeNull();
  });
});
