const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

const [url, workspace] = process.argv.slice(2);
assert(
  url && workspace,
  "Usage: electron check-settings-overlay.cjs <app-url> <live-workspace>",
);
const root = execFileSync(
  resolve(__dirname, "../live-workspace"),
  ["check", workspace],
  { encoding: "utf8" },
).trim();
const parsed = new URL(url);
assert(
  ["localhost", "127.0.0.1"].includes(parsed.hostname),
  "Use a local QA frontend",
);
const profile = join(root, "settings-overlay-profile");
mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
let window;
let failure;
let evidence;
const timeout = setTimeout(() => {
  failure = new Error("Settings overlay regression timed out");
  app.exit(1);
}, 60_000);

async function evaluate(code) {
  return window.webContents.executeJavaScript(code);
}

async function until(code) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await evaluate(code)) return;
    await delay(100);
  }
  throw Error(`Condition did not become true: ${code}`);
}

async function toggle() {
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {
    key: ',', code: 'Comma', bubbles: true,
    metaKey: /Mac|iPhone|iPad|iPod/.test(navigator.platform),
    ctrlKey: !/Mac|iPhone|iPad|iPod/.test(navigator.platform)
  }))`);
}

app.whenReady().then(async () => {
  app.dock?.hide();
  window = new BrowserWindow({
    width: 1440,
    height: 1000,
    show: false,
    webPreferences: {
      backgroundThrottling: false,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  try {
    await window.loadURL(url);
    await until("!!document.querySelector('[data-testid=workspace-layer]')");
    await evaluate(
      `localStorage.setItem('thinkdeepwide.tutorial.dismissed', 'true')`,
    );
    await window.loadURL(url);
    await until("!!document.querySelector('[data-testid=workspace-layer]')");
    await evaluate(`(() => {
      const close = [...document.querySelectorAll('button')].find(button => /^(Skip|跳过)$/.test(button.textContent.trim()));
      close?.click();
    })()`);
    await delay(1000);
    await evaluate(`(() => {
      const workspace = document.querySelector('[data-testid=workspace-layer]');
      const content = workspace.querySelector('main') ?? workspace;
      const sample = () => {
        const rect = content.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      };
      window.__settingsProbe = { workspace, content, sample, before: sample(), frames: [], active: true };
      requestAnimationFrame(function frame() {
        const probe = window.__settingsProbe;
        probe.frames.push({ settings: location.pathname.startsWith('/settings'), ...sample() });
        if (probe.active) requestAnimationFrame(frame);
      });
    })()`);
    await toggle();
    await until("location.pathname.startsWith('/settings')");
    await delay(400);
    await toggle();
    await until(`location.pathname === ${JSON.stringify(parsed.pathname)}`);
    await delay(500);
    evidence = await evaluate(`(() => {
      const probe = window.__settingsProbe;
      probe.active = false;
      return { before: probe.before, after: probe.sample(), sameWorkspace: probe.workspace === document.querySelector('[data-testid=workspace-layer]'), connected: probe.content.isConnected, frames: probe.frames };
    })()`);
    assert(
      evidence.sameWorkspace && evidence.connected,
      "Workspace remounted across Settings",
    );
    assert(
      evidence.frames.some((frame) => frame.settings),
      "No Settings frames captured",
    );
    const changed = evidence.frames.filter(({ settings, ...frame }) =>
      Object.keys(evidence.before).some(
        (key) => Math.abs(frame[key] - evidence.before[key]) > 0.5,
      ),
    );
    evidence.changedFrames = changed.length;
    assert.equal(
      changed.length,
      0,
      "Settings changed the retained workspace geometry",
    );
  } catch (error) {
    failure = error;
  } finally {
    clearTimeout(timeout);
    writeFileSync(
      join(root, "settings-overlay-result.json"),
      JSON.stringify(
        { passed: !failure, error: failure?.message, evidence },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify({
        passed: !failure,
        error: failure?.message,
        before: evidence?.before,
        after: evidence?.after,
        changedFrames: evidence?.changedFrames,
        evidence: join(root, "settings-overlay-result.json"),
      }),
    );
    window?.destroy();
    app.exit(failure ? 1 : 0);
  }
});
