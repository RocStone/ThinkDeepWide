import { BrowserWindow, ipcMain } from "electron";
import { escapeHtmlText } from "@bb/domain";
import {
  BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
  productionDataDialogChooseRequestSchema,
  type ProductionDataDialogChooseRequest,
} from "./production-data-dialog-ipc.js";

export type ProductionDataDialogChoice =
  ProductionDataDialogChooseRequest["choice"];

export interface OpenProductionDataDialogArgs {
  sourceDir: string;
  targetDir: string;
  failure: string | null;
  parentWindow: BrowserWindow | null;
  preloadPath: string;
}

export interface RenderProductionDataDialogHtmlArgs {
  sourceDir: string;
  targetDir: string;
  failure: string | null;
}

function renderPathRow(label: string, value: string): string {
  return `<div class="row"><span>${escapeHtmlText(label)}</span><code>${escapeHtmlText(value)}</code></div>`;
}

export function renderProductionDataDialogHtml(
  args: RenderProductionDataDialogHtmlArgs,
): string {
  const hasFailure = args.failure !== null;
  const title = hasFailure
    ? "旧数据导入未完成"
    : "导入旧版 ThinkDeepWide 数据？";
  const intro = hasFailure
    ? "旧数据已保留。处理问题后可以重试，也可以从空白开始。"
    : "发现旧数据目录。导入会复制会话和设置，并保留旧目录。已有项目和工作区继续使用原路径。请先退出使用旧目录的 ThinkDeepWide。";
  const importLabel = hasFailure ? "重试导入" : "导入旧数据";
  const failureHtml = hasFailure
    ? `<p class="error" role="alert">${escapeHtmlText(args.failure ?? "")}</p>`
    : "";

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>${escapeHtmlText(title)}</title>
  <style>
    :root {
      color-scheme: light dark;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    * {
      box-sizing: border-box;
    }

    html,
    body {
      min-width: 0;
      min-height: 100%;
    }

    body {
      background: Canvas;
      color: CanvasText;
      margin: 0;
      overflow: auto;
      padding: 20px;
    }

    h1 {
      font-size: 14px;
      font-weight: 600;
      margin: 0 0 4px;
    }

    p {
      color: color-mix(in srgb, CanvasText 70%, transparent);
      font-size: 12px;
      line-height: 1.45;
      margin: 0 0 12px;
    }

    .details {
      border: 1px solid color-mix(in srgb, CanvasText 14%, transparent);
      border-radius: 6px;
      max-height: 148px;
      overflow: auto;
      padding: 8px 10px;
    }

    .row {
      align-items: flex-start;
      display: flex;
      font-size: 12px;
      gap: 10px;
      line-height: 1.6;
      min-width: 0;
    }

    .row + .row {
      margin-top: 2px;
    }

    .row span {
      color: color-mix(in srgb, CanvasText 55%, transparent);
      flex: 0 0 76px;
    }

    .row code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      min-width: 0;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .error {
      color: #c0392b;
      margin: 10px 0 0;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: flex-end;
      margin-top: 14px;
    }

    button {
      background: color-mix(in srgb, CanvasText 8%, Canvas);
      border: 1px solid color-mix(in srgb, CanvasText 22%, transparent);
      border-radius: 6px;
      color: CanvasText;
      cursor: pointer;
      font-size: 13px;
      padding: 5px 14px;
    }

    button:focus-visible {
      outline: 2px solid AccentColor;
      outline-offset: 2px;
    }

    button[data-choice="import"] {
      background: AccentColor;
      border-color: AccentColor;
      color: AccentColorText;
    }
  </style>
</head>
<body>
  <h1>${escapeHtmlText(title)}</h1>
  <p>${escapeHtmlText(intro)}</p>
  <div class="details">
    ${renderPathRow("旧数据目录", args.sourceDir)}
    ${renderPathRow("新数据目录", args.targetDir)}
  </div>
  ${failureHtml}
  <div class="actions">
    <button type="button" data-choice="cancel">取消启动</button>
    <button type="button" data-choice="blank">从空白开始</button>
    <button type="button" data-choice="import">${escapeHtmlText(importLabel)}</button>
  </div>
</body>
</html>`;
}

export function openProductionDataDialog({
  sourceDir,
  targetDir,
  failure,
  parentWindow,
  preloadPath,
}: OpenProductionDataDialogArgs): Promise<ProductionDataDialogChoice> {
  let dialogWindow: BrowserWindow;
  try {
    dialogWindow = new BrowserWindow({
      fullscreenable: false,
      height: failure === null ? 308 : 350,
      maximizable: false,
      minimizable: false,
      modal: parentWindow !== null,
      parent: parentWindow ?? undefined,
      resizable: false,
      show: false,
      title: "ThinkDeepWide",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        preload: preloadPath,
        sandbox: true,
      },
      width: 520,
    });
  } catch {
    return Promise.resolve("cancel");
  }

  return new Promise<ProductionDataDialogChoice>((resolvePromise) => {
    let settled = false;

    function handleReadyToShow(): void {
      if (!dialogWindow.isDestroyed()) {
        dialogWindow.show();
      }
    }

    function handleClosed(): void {
      finish("cancel");
    }

    function finish(choice: ProductionDataDialogChoice): void {
      if (settled) {
        return;
      }
      settled = true;
      ipcMain.removeListener(
        BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
        handleChoose,
      );
      dialogWindow.removeListener("closed", handleClosed);
      dialogWindow.removeListener("ready-to-show", handleReadyToShow);
      if (!dialogWindow.isDestroyed()) {
        try {
          dialogWindow.close();
        } catch {
          // The choice has already been settled; a destroyed window is safe.
        }
      }
      resolvePromise(choice);
    }

    function handleChoose(
      event: { sender: { id: number } },
      payload: unknown,
    ): void {
      if (event.sender.id !== dialogWindow.webContents.id) {
        return;
      }
      const parsed = productionDataDialogChooseRequestSchema.safeParse(payload);
      if (!parsed.success) {
        return;
      }
      finish(parsed.data.choice);
    }

    ipcMain.on(BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL, handleChoose);
    dialogWindow.once("ready-to-show", handleReadyToShow);
    dialogWindow.once("closed", handleClosed);

    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(
      renderProductionDataDialogHtml({
        sourceDir,
        targetDir,
        failure,
      }),
    )}`;
    try {
      void dialogWindow.loadURL(dataUrl).catch(() => {
        finish("cancel");
      });
    } catch {
      finish("cancel");
    }
  });
}
