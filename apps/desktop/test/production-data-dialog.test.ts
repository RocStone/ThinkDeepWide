// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electronMock = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class FakeEmitter {
    private readonly listeners = new Map<string, Set<Listener>>();

    on(event: string, listener: Listener): this {
      const listeners = this.listeners.get(event) ?? new Set<Listener>();
      listeners.add(listener);
      this.listeners.set(event, listeners);
      return this;
    }

    once(event: string, listener: Listener): this {
      const wrapped: Listener = (...args) => {
        this.removeListener(event, wrapped);
        listener(...args);
      };
      return this.on(event, wrapped);
    }

    removeListener(event: string, listener: Listener): this {
      this.listeners.get(event)?.delete(listener);
      return this;
    }

    emit(event: string, ...args: unknown[]): boolean {
      const listeners = [...(this.listeners.get(event) ?? [])];
      for (const listener of listeners) listener(...args);
      return listeners.length > 0;
    }

    listenerCount(event: string): number {
      return this.listeners.get(event)?.size ?? 0;
    }

    removeAllListeners(): void {
      this.listeners.clear();
    }
  }

  class FakeBrowserWindow extends FakeEmitter {
    static readonly windows: FakeBrowserWindow[] = [];
    static loadError: Error | null = null;
    static nextWebContentsId = 1;

    readonly options: unknown;
    readonly webContents = { id: FakeBrowserWindow.nextWebContentsId++ };
    destroyed = false;
    closeCount = 0;
    showCount = 0;
    loadedUrl: string | null = null;

    constructor(options: unknown) {
      super();
      this.options = options;
      FakeBrowserWindow.windows.push(this);
    }

    isDestroyed(): boolean {
      return this.destroyed;
    }

    show(): void {
      this.showCount += 1;
    }

    close(): void {
      if (this.destroyed) return;
      this.destroyed = true;
      this.closeCount += 1;
      this.emit("closed");
    }

    loadURL(url: string): Promise<void> {
      this.loadedUrl = url;
      if (FakeBrowserWindow.loadError !== null) {
        return Promise.reject(FakeBrowserWindow.loadError);
      }
      return Promise.resolve();
    }
  }

  const ipcMain = new FakeEmitter();
  const ipcRenderer = {
    sends: [] as Array<{ channel: string; payload: unknown }>,
    send(channel: string, payload: unknown): void {
      ipcRenderer.sends.push({ channel, payload });
    },
  };

  return { BrowserWindow: FakeBrowserWindow, ipcMain, ipcRenderer };
});

vi.mock("electron", () => electronMock);

import {
  openProductionDataDialog,
  renderProductionDataDialogHtml,
} from "../src/production-data-dialog.js";
import {
  BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
  PRODUCTION_DATA_DIALOG_CHOICES,
} from "../src/production-data-dialog-ipc.js";
import { wireProductionDataDialog } from "../src/production-data-dialog-preload.js";

const { BrowserWindow, ipcMain, ipcRenderer } = electronMock;

const BASE_ARGS = {
  sourceDir: "/Users/example/.bb",
  targetDir: "/Users/example/.thinkdeepwide",
  failure: null,
  parentWindow: null,
  preloadPath: "/tmp/production-data-dialog-preload.cjs",
};

function latestWindow(): InstanceType<typeof BrowserWindow> {
  const dialogWindow = BrowserWindow.windows.at(-1);
  if (dialogWindow === undefined) throw new Error("dialog window missing");
  return dialogWindow;
}

beforeEach(() => {
  BrowserWindow.windows.length = 0;
  BrowserWindow.loadError = null;
  ipcMain.removeAllListeners();
  ipcRenderer.sends.length = 0;
  document.body.innerHTML = "";
});

afterEach(() => {
  ipcMain.removeAllListeners();
});

describe("renderProductionDataDialogHtml", () => {
  it("renders all actions and escapes paths and failures", () => {
    const html = renderProductionDataDialogHtml({
      sourceDir: '/tmp/<img src=x onerror="boom">',
      targetDir: "/tmp/target&next",
      failure: 'copy failed: <script>alert("boom")</script>',
    });

    for (const choice of PRODUCTION_DATA_DIALOG_CHOICES) {
      expect(html).toContain(`data-choice="${choice}"`);
    }
    expect(html).toContain(">重试导入<");
    expect(html).toContain(">从空白开始<");
    expect(html).toContain(">取消启动<");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;img");
    expect(html).toContain("&amp;next");
    expect(html).toContain("overflow-wrap: anywhere");
    expect(html).toContain("overflow: auto");
  });
});

describe("openProductionDataDialog", () => {
  it("accepts only a valid choice from the dialog window sender", async () => {
    const result = openProductionDataDialog(BASE_ARGS);
    const dialogWindow = latestWindow();

    ipcMain.emit(
      BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
      { sender: { id: dialogWindow.webContents.id + 1 } },
      { choice: "blank" },
    );
    ipcMain.emit(
      BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
      { sender: dialogWindow.webContents },
      { choice: "import", extra: true },
    );
    expect(
      ipcMain.listenerCount(BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL),
    ).toBe(1);

    ipcMain.emit(
      BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
      { sender: dialogWindow.webContents },
      { choice: "import" },
    );

    await expect(result).resolves.toBe("import");
    expect(dialogWindow.closeCount).toBe(1);
    expect(
      ipcMain.listenerCount(BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL),
    ).toBe(0);
  });

  it("maps a closed window to cancel and removes its listener", async () => {
    const result = openProductionDataDialog(BASE_ARGS);
    const dialogWindow = latestWindow();

    dialogWindow.close();

    await expect(result).resolves.toBe("cancel");
    expect(
      ipcMain.listenerCount(BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL),
    ).toBe(0);
  });

  it("maps a failed data URL load to cancel and cleans up", async () => {
    BrowserWindow.loadError = new Error("load failed");

    const result = openProductionDataDialog(BASE_ARGS);
    const dialogWindow = latestWindow();

    await expect(result).resolves.toBe("cancel");
    expect(dialogWindow.closeCount).toBe(1);
    expect(
      ipcMain.listenerCount(BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL),
    ).toBe(0);
  });

  it("settles once when repeated choices arrive", async () => {
    const result = openProductionDataDialog(BASE_ARGS);
    const dialogWindow = latestWindow();

    ipcMain.emit(
      BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
      { sender: dialogWindow.webContents },
      { choice: "import" },
    );
    ipcMain.emit(
      BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
      { sender: dialogWindow.webContents },
      { choice: "blank" },
    );

    await expect(result).resolves.toBe("import");
    expect(dialogWindow.closeCount).toBe(1);
  });
});

describe("wireProductionDataDialog", () => {
  it("sends button choices and Escape as cancel", () => {
    document.body.innerHTML = `
      <button data-choice="import">导入旧数据</button>
      <button data-choice="blank">从空白开始</button>
      <button data-choice="cancel">取消启动</button>
    `;

    wireProductionDataDialog();
    document
      .querySelector<HTMLButtonElement>('button[data-choice="blank"]')
      ?.click();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(ipcRenderer.sends).toEqual([
      {
        channel: BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
        payload: { choice: "blank" },
      },
      {
        channel: BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
        payload: { choice: "cancel" },
      },
    ]);
  });
});
