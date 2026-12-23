// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";
import { TutorialButton, TutorialDialog } from "./Tutorial";

function mount() {
  return render(
    <Provider>
      <AppLocaleOverrideProvider locale="zh-Hans">
        <TutorialButton />
        <TutorialDialog />
      </AppLocaleOverrideProvider>
    </Provider>,
  );
}
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("首次教程", () => {
  it("继续识别旧版 ThinkDeepWide 改名前的教程状态", () => {
    localStorage.setItem("thinkdeepwide.tutorial.dismissed.v0", "true");
    mount();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Grok test: step 3 tells the user to open Tree in the right panel", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(
      screen.getByText(
        "在右侧面板打开 Tree，创建对话树。从已有节点分叉，就能尝试另一种思路，同时保留原来的讨论。",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/侧栏/)).toBeNull();
    expect(screen.queryByText(/More/)).toBeNull();
  });

  it("首次自动出现，完成后保持关闭，手动重开从第一步开始", () => {
    const view = mount();
    expect(
      screen.getByRole("heading", { name: "从一次对话开始" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(
      screen.getByRole("heading", { name: "选择账号与模型" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "上一步" }));
    expect(
      screen.getByRole("heading", { name: "从一次对话开始" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    fireEvent.click(screen.getByRole("button", { name: "开始体验" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    view.unmount();
    mount();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "教程" }));
    expect(
      screen.getByRole("heading", { name: "从一次对话开始" }),
    ).toBeTruthy();
  });

  it("跳过后刷新不会自动重开", () => {
    const view = mount();
    fireEvent.click(screen.getByRole("button", { name: "跳过教程" }));
    view.unmount();
    mount();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Escape退出也保存选择", () => {
    const view = mount();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    view.unmount();
    mount();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
