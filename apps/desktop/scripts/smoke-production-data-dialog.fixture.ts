import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { app, BrowserWindow, dialog } from "electron";
import { openProductionDataDialog } from "../src/production-data-dialog.js";
import { prepareProductionDataDirectory } from "../src/production-data-setup.js";

const root = process.argv[2]!;
app.setPath("userData", join(root, "electron-data"));
// Test-only: no credentials, provider processes, or OS credential UI are needed.
app.commandLine.appendSwitch("use-mock-keychain");
app.commandLine.appendSwitch("password-store", "basic");
BrowserWindow.prototype.show = function () {};
BrowserWindow.prototype.showInactive = function () {};
BrowserWindow.prototype.focus = function () {};
dialog.showMessageBox = (() => {
  throw Error("Native dialogs are forbidden in this GUI test");
}) as typeof dialog.showMessageBox;
process.on("SIGTERM", () => app.exit(1));
app.on("window-all-closed", () => {});
const results: unknown[] = [];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function loadedWindow(): Promise<BrowserWindow> {
  for (let i = 0; i < 100; i++) {
    const win = BrowserWindow.getAllWindows()[0];
    if (
      win &&
      !win.webContents.isLoadingMainFrame() &&
      (await win.webContents.executeJavaScript(
        "Boolean(document.querySelector('[data-choice]'))",
      ))
    )
      return win;
    await pause(20);
  }
  throw Error("Migration choice page did not load");
}
async function scenario(
  name: string,
  actions: ("import" | "blank" | "cancel" | "escape" | "close")[],
  blocked = false,
) {
  const base = join(root, name),
    sourceDir = join(base, "old"),
    targetDir = join(base, "new");
  await mkdir(sourceDir, { recursive: true });
  const db = new DatabaseSync(join(sourceDir, "bb.db"));
  db.exec(
    "CREATE TABLE qa_marker(value TEXT); INSERT INTO qa_marker VALUES ('retained')",
  );
  db.close();
  const before = await readFile(join(sourceDir, "bb.db"));
  if (blocked) await mkdir(join(sourceDir, "daemon.lock.lock"));
  const failures: (string | null)[] = [];
  const pending = prepareProductionDataDirectory({
    sourceDir,
    targetDir,
    choose: (failure) => {
      failures.push(failure);
      return openProductionDataDialog({
        sourceDir,
        targetDir,
        failure,
        parentWindow: null,
        preloadPath: join(root, "preload.cjs"),
      });
    },
  });
  for (const [index, action] of actions.entries()) {
    const win = await loadedWindow();
    assert.equal(win.isVisible(), false);
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    if (name === "import" || (blocked && index === 1))
      await writeFile(
        join(root, `${name}-${index}.png`),
        (await win.webContents.capturePage()).toPNG(),
      );
    if (blocked && index === 1) {
      assert(failures[1]);
      await rm(join(sourceDir, "daemon.lock.lock"), { recursive: true });
      assert.equal(
        await win.webContents.executeJavaScript(
          "document.querySelector('[data-choice=import]').textContent.trim()",
        ),
        "重试导入",
      );
    }
    if (action === "close") win.close();
    else if (action === "escape")
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    else
      await win.webContents.executeJavaScript(
        `document.querySelector('[data-choice=${action}]').click()`,
      );
    for (let i = 0; i < 100 && !win.isDestroyed(); i++) await pause(10);
    assert(win.isDestroyed());
  }
  const proceed = await pending;
  const imported = actions.at(-1) === "import";
  assert.equal(proceed, imported || actions.at(-1) === "blank");
  assert.equal(existsSync(targetDir), imported);
  assert.deepEqual(await readFile(join(sourceDir, "bb.db")), before);
  if (imported) {
    const target = new DatabaseSync(join(targetDir, "bb.db"));
    assert.equal(
      target.prepare("SELECT value FROM qa_marker").get()?.value,
      "retained",
    );
    target.close();
    assert.equal(
      await prepareProductionDataDirectory({
        sourceDir,
        targetDir,
        choose: async () => {
          throw Error("Repeated import reopened UI");
        },
      }),
      true,
    );
  }
  results.push({
    name,
    proceed,
    imported,
    sourcePreserved: true,
    dialogCount: failures.length,
    hidden: true,
  });
}
void (async () => {
  await app.whenReady();
  app.dock?.hide();
  await scenario("cancel", ["cancel"]);
  await scenario("escape", ["escape"]);
  await scenario("close", ["close"]);
  await scenario("blank", ["blank"]);
  await scenario("import", ["import"]);
  await scenario("retry", ["import", "import"], true);
  assert.equal(BrowserWindow.getAllWindows().length, 0);
  await writeFile(
    join(root, "result.json"),
    JSON.stringify(
      {
        status: "passed",
        results,
        remainingWindows: 0,
        mockKeychain: app.commandLine.hasSwitch("use-mock-keychain"),
      },
      null,
      2,
    ),
  );
})().then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  },
);
