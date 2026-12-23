#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { app, BrowserWindow } = require("electron");
const { build } = require("esbuild");

const [appUrl, workspaceArg, ...flags] = process.argv.slice(2);
assert(
  appUrl && workspaceArg,
  "Usage: electron check-settings-tree-integration.mjs <app-url> <live-workspace> [--sidebar-only]",
);
const sidebarOnly = flags.includes("--sidebar-only");
assert(
  flags.every((flag) => flag === "--sidebar-only"),
  `Unknown flag: ${flags.join(" ")}`,
);
const parsedAppUrl = new URL(appUrl);
assert(
  ["localhost", "127.0.0.1"].includes(parsedAppUrl.hostname),
  "Use a local QA frontend",
);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const root = execFileSync(
  resolve(repo, "scripts/live-workspace"),
  ["check", workspaceArg],
  { encoding: "utf8" },
).trim();
const serverUrl = process.env.BB_QA_SERVER_URL ?? "http://127.0.0.1:26634";
const resultPath = join(
  root,
  sidebarOnly
    ? "settings-sidebar-result.json"
    : "settings-tree-integration-result.json",
);
const profile = join(root, "settings-tree-profile");
const projectPath = join(root, "project");
const children = new Set();
let window;
let projectId;
let threadId;
let installedQaPlugin = false;
let failure;
let result;
let restoreAutomaticAiConsolidation = false;

mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);

const pause = (ms) =>
  new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

async function eventually(fn, label, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await pause(100);
  }
  throw Error(`${label}: ${lastError?.message ?? "timed out"}`);
}

async function api(path, body, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(`${serverUrl}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  assert(
    response.ok,
    `${method} ${path}: ${response.status} ${text.slice(0, 800)}`,
  );
  return text.length === 0 ? null : JSON.parse(text);
}

async function page(code) {
  assert(window, "QA window is not ready");
  return window.webContents.executeJavaScript(code, true);
}

async function click(selector) {
  const rect = await page(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  assert(rect, `Missing ${selector}`);
  window.webContents.sendInputEvent({
    type: "mouseDown",
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    button: "left",
    clickCount: 1,
  });
  window.webContents.sendInputEvent({
    type: "mouseUp",
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    button: "left",
    clickCount: 1,
  });
}

async function toggleSettings() {
  await page(`document.dispatchEvent(new KeyboardEvent("keydown", {
    key: ",", code: "Comma", bubbles: true,
    metaKey: /Mac|iPhone|iPad|iPod/.test(navigator.platform),
    ctrlKey: !/Mac|iPhone|iPad|iPod/.test(navigator.platform),
  })); true`);
}

async function prepareQaPlugin() {
  const plugins = await api("/plugins");
  const existing = plugins.plugins.find(
    (plugin) => plugin.id === "qa-scripted",
  );
  if (existing) {
    assert.equal(
      existing.status,
      "running",
      `qa-scripted is ${existing.status}`,
    );
    return;
  }

  const pluginDir = join(root, "qa-provider");
  await mkdir(pluginDir, { recursive: true });
  const fixture = join(repo, "tests/scripted-echo-provider");
  let bridge = await readFile(join(fixture, "src/provider-bridge.ts"), "utf8");
  const longResponse =
    "\n\n" +
    Array.from(
      { length: 80 },
      (_, index) =>
        `### C4 offline section ${index + 1}\n\nA fixed paragraph for layout measurement. It wraps when the panel width changes.\n\n- First observation\n- Second observation\n`,
    ).join("\n");
  const responseAnchor = "      : text;";
  assert(bridge.includes(responseAnchor), "scripted provider response anchor");
  bridge = bridge.replace(
    responseAnchor,
    `      : text + (text.includes("C4 long") ? ${JSON.stringify(longResponse)} : "");`,
  );
  await build({
    stdin: { contents: bridge, resolveDir: fixture, loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: join(pluginDir, "host.mjs"),
  });
  await writeFile(
    join(pluginDir, "server.mjs"),
    `export default function(bb){bb.providers.register({id:"qa-scripted",displayName:"QA offline",icon:"Zap",maintenance:{health:true,usage:false,installation:false},capabilities:{supportsServiceTier:false,supportsNativeUserQuestion:false,fork:"checkpoint",supportsManualCompaction:false,supportsThreadArchive:false,supportsThreadRename:false,permissionModes:["auto","full"],reasoningLevels:["medium"]},composerActions:[],models:{fallback:[{id:"fake-model",displayName:"Offline fixture",description:"Offline UI regression",supportedReasoningEfforts:[{reasoningEffort:"medium",description:"Offline"}],defaultReasoningEffort:"medium",isDefault:true}]}})}`,
  );
  const manifest = JSON.parse(
    await readFile(join(fixture, "package.json"), "utf8"),
  );
  manifest.name = "bb-plugin-qa-scripted";
  manifest.bb = {
    ...manifest.bb,
    name: "QA offline",
    server: "./server.mjs",
    host: "./host.mjs",
  };
  delete manifest.dependencies;
  delete manifest.devDependencies;
  delete manifest.scripts;
  await writeFile(join(pluginDir, "package.json"), JSON.stringify(manifest));
  await api("/plugins/install", { source: pluginDir });
  installedQaPlugin = true;
  await eventually(async () => {
    const current = await api("/plugins");
    return (
      current.plugins.find((plugin) => plugin.id === "qa-scripted")?.status ===
      "running"
    );
  }, "qa-scripted plugin starts");
  await checkChatTreeReady();
}

async function checkChatTreeReady() {
  await eventually(async () => {
    const plugins = await api("/plugins");
    const chatTree = plugins.plugins.find(
      (plugin) => plugin.id === "chat-tree",
    );
    assert(chatTree, "chat-tree plugin is not installed");
    assert.equal(
      chatTree.status,
      "running",
      `chat-tree is ${chatTree.status}: ${chatTree.statusDetail ?? "no detail"}`,
    );
    const response = await fetch(
      `${serverUrl}/api/v1/plugins/chat-tree/rpc/listNodes`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ activeThreadId: "__settings_tree_readiness__" }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const text = await response.text();
    if (response.status === 500 && text.includes("Thread not found"))
      return true;
    if (response.status === 503 && text.includes("not loaded")) return false;
    throw Error(
      `chat-tree readiness probe: ${response.status} ${text.slice(0, 400)}`,
    );
  }, "chat-tree runtime loads");
}

async function listNodes() {
  const response = await api("/plugins/chat-tree/rpc/listNodes", {
    activeThreadId: threadId,
  });
  assert(response.ok, JSON.stringify(response));
  return response.result;
}

async function createLongTree() {
  await checkChatTreeReady();
  const settings = await api("/plugins/chat-tree/settings");
  if (settings.values.automaticAiConsolidation === true) {
    await api(
      "/plugins/chat-tree/settings",
      { values: { automaticAiConsolidation: false } },
      "PUT",
    );
    restoreAutomaticAiConsolidation = true;
  }
  await prepareQaPlugin();
  await mkdir(projectPath, { recursive: true });
  const config = await api("/system/config");
  const hostId = config.primaryHostId;
  await eventually(
    async () => (await api(`/hosts/${hostId}`)).status === "connected",
    "local host connects",
  );
  const project = await api("/projects", {
    name: "C4 long TreeView geometry QA",
    source: { hostId, type: "local_path", path: projectPath },
  });
  projectId = project.id;
  const thread = await api("/threads", {
    projectId,
    providerId: "qa-scripted",
    origin: "sdk",
    title: "C4 long TreeView geometry QA",
    input: [{ type: "text", text: "C4 long turn 0 delay:0" }],
    model: "fake-model",
    reasoningLevel: "medium",
    permissionMode: "full",
    environment: {
      type: "host",
      hostId,
      workspace: { type: "unmanaged", path: projectPath },
    },
  });
  threadId = thread.id;
  await eventually(
    async () => (await listNodes()).nodes?.[0]?.terminalStatus === "completed",
    "offline root completes",
  );
  for (let index = 1; index <= 8; index += 1) {
    await api(`/threads/${threadId}/send`, {
      input: [{ type: "text", text: `C4 long turn ${index} delay:0` }],
      mode: "auto",
    });
    await eventually(async () => {
      const tree = await listNodes();
      return (
        tree.nodes?.length === index + 1 &&
        tree.nodes.every((node) => node.terminalStatus === "completed")
      );
    }, `offline turn ${index} completes`);
  }
  const tree = await listNodes();
  assert.equal(tree.nodes.length, 9, "long fixture must contain nine nodes");
  return { project, thread, tree };
}

async function launch() {
  app.dock?.hide();
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    x: 80,
    y: 60,
    show: true,
    webPreferences: {
      backgroundThrottling: false,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setBackgroundThrottling(false);
  children.add(window);
}

async function runTreeGate() {
  const fixture = await createLongTree();
  const route = `${appUrl.replace(/\/$/u, "")}/projects/${fixture.project.id}/threads/${fixture.thread.id}`;
  await window.loadURL(route);
  await eventually(
    () => page("!!document.querySelector('[data-testid=workspace-layer]')"),
    "workspace layer renders",
  );
  await page(
    `localStorage.setItem("thinkdeepwide.tutorial.dismissed", "true")`,
  );
  await page(`location.reload(); true`);
  await eventually(
    () => page("!!document.querySelector('[data-tree-canvas-viewport]')"),
    "TreeView viewport renders",
  );
  await eventually(
    () =>
      page("document.querySelectorAll('[data-tree-canvas-card]').length === 9"),
    "nine TreeView cards render",
  );
  await page(`(() => {
    const close = [...document.querySelectorAll("button")].find((button) => /^(Skip|跳过)$/.test(button.textContent.trim()));
    close?.click();
    return true;
  })()`);
  await pause(500);

  await page(`(() => {
    document.querySelector('button[aria-label^="Show right panel"]')?.click();
    return true;
  })()`);
  await eventually(
    () =>
      page(`(() => {
    const viewport = document.querySelector('[data-tree-canvas-viewport]');
    if (!viewport) return false;
    const r = viewport.getBoundingClientRect();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return r.width > 100 && r.height > 100 && r.x >= 0 && r.right <= innerWidth + 1 && !!hit && viewport.contains(hit);
  })()`),
    "TreeView is open and visible inside the window",
  );
  await pause(400);

  const secondCard = await page(
    `document.querySelectorAll('[data-tree-canvas-card]')[1]?.getAttribute('data-tree-canvas-card')`,
  );
  assert(secondCard, "second TreeView card is present");
  const selectionSetup = await page(`(() => {
    const anchor = document.querySelector('[data-tree-canvas-card="${secondCard}"] [role="treeitem"]');
    const rect = anchor.getBoundingClientRect();
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const hit = document.elementFromPoint(center.x, center.y);
    const before = { center, viewport: { width: innerWidth, height: innerHeight }, centerHitsNode: !!hit && anchor.contains(hit) };
    anchor.click();
    return before;
  })()`);
  await eventually(
    () =>
      page(
        `document.querySelector('[data-tree-canvas-card="${secondCard}"] [role="treeitem"]')?.getAttribute('aria-selected') === 'true'`,
      ),
    "second TreeView node becomes selected",
  );
  await click('[data-promptbox-editor-content] [contenteditable="true"]');
  await page(
    `(() => { const editor = document.querySelector('[data-promptbox-editor-content] [contenteditable="true"]'); editor?.focus(); return true; })()`,
  );
  const draft = "C4 draft survives Cmd+, twice";
  const debuggerAttached = window.webContents.debugger.isAttached();
  if (!debuggerAttached) window.webContents.debugger.attach("1.3");
  await window.webContents.debugger.sendCommand("Input.insertText", {
    text: draft,
  });
  if (!debuggerAttached) window.webContents.debugger.detach();
  await eventually(
    () =>
      page(
        `document.querySelector('[data-promptbox-editor-content] [contenteditable="true"]')?.innerText.includes(${JSON.stringify(draft)})`,
      ),
    "draft is visible",
  );

  result = { phase: "selected-with-draft", selectionSetup };
  await eventually(
    () =>
      page(
        `!![...document.querySelectorAll('.thread-scrollbar')].find((element) => element.scrollHeight > element.clientHeight + 10 && element.querySelector('[data-timeline-row-list]'))`,
      ),
    "main timeline is scrollable",
  );
  await page("document.fonts.ready.then(() => true)");
  await pause(500);
  const scrollPoint = await page(`(() => {
    const element = [...document.querySelectorAll('.thread-scrollbar')].find((element) => element.scrollHeight > element.clientHeight + 10 && element.querySelector('[data-timeline-row-list]'));
    const rect = element.getBoundingClientRect();
    return { x: Math.round(Math.min(innerWidth - 20, rect.x + rect.width / 2)), y: Math.round(rect.y + rect.height / 2) };
  })()`);
  window.webContents.sendInputEvent({
    type: "mouseWheel",
    ...scrollPoint,
    deltaY: 1200,
    deltaX: 0,
  });
  await pause(500);
  const before = await page(`(() => {
    const rect = (element) => { if (!element) return null; const r = element.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; };
    const workspace = document.querySelector('[data-testid="workspace-layer"]');
    const viewport = document.querySelector('[data-tree-canvas-viewport]');
    const scroll = [...document.querySelectorAll('.thread-scrollbar')].find((element) => element.scrollHeight > element.clientHeight + 10 && element.querySelector('[data-timeline-row-list]')) ?? null;
    const selected = document.querySelector('[data-tree-canvas-card] [role="treeitem"][aria-selected="true"]')?.closest('[data-tree-canvas-card]') ?? null;
    const editor = document.querySelector('[data-promptbox-editor-content] [contenteditable="true"]');
    if (!scroll || !selected || !editor) return { error: 'required state missing', detailScrollAreas: document.querySelectorAll('.thread-scrollbar').length, cards: document.querySelectorAll('[data-tree-canvas-card]').length };
    return { workspace: rect(workspace), viewport: rect(viewport), selectedId: selected.getAttribute('data-tree-canvas-card'), cards: document.querySelectorAll('[data-tree-canvas-card]').length, scroll: { top: scroll.scrollTop, height: scroll.scrollHeight, clientHeight: scroll.clientHeight }, draft: editor.innerText, windowSize: { width: innerWidth, height: innerHeight } };
  })()`);
  result = {
    phase: "scrolled-before-settings",
    selectionSetup,
    scrollPoint,
    before,
  };
  assert(!before.error, JSON.stringify(before));
  assert(
    before.scroll.top > 0 &&
      before.scroll.top <
        before.scroll.height - before.scroll.clientHeight - 10,
    "trusted wheel establishes a reading position away from the bottom",
  );
  assert(
    before.scroll.height > before.scroll.clientHeight,
    "long fixture did not produce a scrollable timeline",
  );
  await page(`(() => {
    const probe = { before: ${JSON.stringify(before)}, frames: [], active: true };
    window.__c4SettingsTreeProbe = probe;
    const rect = (element) => { if (!element) return null; const r = element.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; };
    function frame() {
      const workspace = document.querySelector('[data-testid="workspace-layer"]');
      const viewport = document.querySelector('[data-tree-canvas-viewport]');
      const scroll = [...document.querySelectorAll('.thread-scrollbar')].find((element) => element.scrollHeight > element.clientHeight + 10 && element.querySelector('[data-timeline-row-list]')) ?? null;
      const selected = document.querySelector('[data-tree-canvas-card] [role="treeitem"][aria-selected="true"]')?.closest('[data-tree-canvas-card]') ?? null;
      const editor = document.querySelector('[data-promptbox-editor-content] [contenteditable="true"]');
      probe.frames.push({ settings: location.pathname.startsWith('/settings'), workspace: rect(workspace), viewport: rect(viewport), selectedId: selected?.getAttribute('data-tree-canvas-card') ?? null, cards: document.querySelectorAll('[data-tree-canvas-card]').length, scrollTop: scroll?.scrollTop ?? null, draft: editor?.innerText ?? null, windowSize: { width: innerWidth, height: innerHeight } });
      if (probe.active) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    return true;
  })()`);

  await toggleSettings();
  await eventually(
    () => page("location.pathname.startsWith('/settings')"),
    "first Cmd+, opens settings",
  );
  await pause(400);
  await toggleSettings();
  await eventually(
    () =>
      page(`location.pathname === ${JSON.stringify(new URL(route).pathname)}`),
    "second Cmd+, returns to conversation",
  );
  await pause(500);
  const after = await page(`(() => {
    const probe = window.__c4SettingsTreeProbe;
    probe.active = false;
    const rect = (element) => { if (!element) return null; const r = element.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; };
    const workspace = document.querySelector('[data-testid="workspace-layer"]');
    const viewport = document.querySelector('[data-tree-canvas-viewport]');
    const scroll = [...document.querySelectorAll('.thread-scrollbar')].find((element) => element.scrollHeight > element.clientHeight + 10 && element.querySelector('[data-timeline-row-list]')) ?? null;
    const selected = document.querySelector('[data-tree-canvas-card] [role="treeitem"][aria-selected="true"]')?.closest('[data-tree-canvas-card]') ?? null;
    const editor = document.querySelector('[data-promptbox-editor-content] [contenteditable="true"]');
    return { before: probe.before, after: { workspace: rect(workspace), viewport: rect(viewport), selectedId: selected?.getAttribute('data-tree-canvas-card') ?? null, cards: document.querySelectorAll('[data-tree-canvas-card]').length, scroll: scroll ? { top: scroll.scrollTop, height: scroll.scrollHeight, clientHeight: scroll.clientHeight } : null, draft: editor?.innerText ?? null, windowSize: { width: innerWidth, height: innerHeight } }, frames: probe.frames };
  })()`);
  result = { phase: "settings-returned", selectionSetup, ...after };
  const settingsFrames = after.frames.filter((frame) => frame.settings);
  assert(settingsFrames.length > 0, "no Settings frames captured");
  assert.equal(
    after.after.selectedId,
    before.selectedId,
    "selected TreeView node changed",
  );
  assert.equal(after.after.cards, before.cards, "TreeView card count changed");
  assert.equal(after.after.draft, before.draft, "composer draft changed");
  assert.equal(
    after.after.scroll.top,
    before.scroll.top,
    "timeline reading position changed",
  );
  assert.deepEqual(
    after.after.viewport,
    before.viewport,
    "TreeView viewport geometry changed",
  );
  assert.deepEqual(
    after.after.workspace,
    before.workspace,
    "workspace geometry changed",
  );
  assert.deepEqual(
    after.after.windowSize,
    before.windowSize,
    "window geometry changed",
  );
  const geometryChanges = settingsFrames.filter((frame) =>
    ["workspace", "viewport", "windowSize"].some(
      (key) => JSON.stringify(frame[key]) !== JSON.stringify(before[key]),
    ),
  );
  assert.equal(
    geometryChanges.length,
    0,
    `settings changed retained geometry in ${geometryChanges.length} frame(s)`,
  );
  return {
    route,
    fixture: {
      projectId,
      threadId,
      nodeCount: before.cards,
      summaryStates: fixture.tree.nodes.map((node) => node.quickSummaryState),
    },
    selectionSetup,
    before,
    after: { ...after, frames: undefined },
    settingsFrameCount: settingsFrames.length,
    geometryChanges: geometryChanges.length,
  };
}

async function injectSidebarProbe() {
  const source = await readFile(
    join(repo, "scripts/ui-perf/sidebar-probe.js"),
    "utf8",
  );
  const body = source.replace(
    "export class SidebarDragProbe",
    "class SidebarDragProbe",
  );
  await page(
    `(() => { ${body}\n window.__c4SidebarProbe = new SidebarDragProbe(window); window.__c4SidebarProbe.start(); return true; })()`,
  );
}

async function dragSidebar(distance) {
  const rect = await page(
    `(() => { const e = document.querySelector('[data-testid="app-sidebar-resize-handle"]'); if (!e) return null; const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`,
  );
  assert(rect, "app sidebar resize handle is missing");
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  window.webContents.sendInputEvent({
    type: "mouseMove",
    x,
    y,
    movementX: 0,
    movementY: 0,
  });
  window.webContents.sendInputEvent({
    type: "mouseDown",
    x,
    y,
    button: "left",
    clickCount: 1,
  });
  for (let index = 1; index <= 5; index += 1) {
    const nextX = x + Math.round((distance * index) / 5);
    window.webContents.sendInputEvent({
      type: "mouseMove",
      x: nextX,
      y,
      movementX: Math.round(distance / 5),
      movementY: 0,
    });
    await pause(20);
  }
  window.webContents.sendInputEvent({
    type: "mouseUp",
    x: x + distance,
    y,
    button: "left",
    clickCount: 1,
  });
  await pause(180);
  return page("window.__c4SidebarProbe.snapshot()");
}

async function runSidebarGate() {
  await window.loadURL(`${appUrl.replace(/\/$/u, "")}/`);
  await eventually(
    () => page("!!document.querySelector('[data-testid=workspace-layer]')"),
    "workspace layer renders",
  );
  await page(
    `localStorage.setItem("thinkdeepwide.tutorial.dismissed", "true")`,
  );
  await page(`location.reload(); true`);
  await eventually(
    () =>
      page(
        "!!document.querySelector('[data-testid=app-sidebar-resize-handle]')",
      ),
    "sidebar handle renders",
  );
  await injectSidebarProbe();
  const first = await dragSidebar(24);
  assert.equal(
    first.drags.length,
    1,
    "first trusted sidebar drag was not recorded",
  );
  const second = await dragSidebar(-24);
  assert.equal(
    second.drags.length,
    2,
    "second trusted sidebar drag was not recorded",
  );
  await page("window.__c4SidebarProbe.stop(); true");
  const drags = second.drags;
  return {
    handle: "[data-testid=app-sidebar-resize-handle]",
    attempts: 2,
    drags: drags.map((drag) => ({
      id: drag.id,
      outcome: drag.outcome,
      durationMs: drag.durationMs,
      mouseUpOffsetMs: drag.mouseUpOffsetMs,
      summary: drag.summary,
      environment: drag.environment,
    })),
    note: "SidebarDragProbe reports renderer rAF gaps, pointermove event age, and observed long tasks/long animation frames; it is not compositor input-to-paint latency.",
  };
}

async function cleanup() {
  if (threadId) {
    try {
      await api(
        `/threads/${threadId}`,
        { childThreadsConfirmed: true },
        "DELETE",
      );
    } catch (error) {
      failure ??= error;
    }
  }
  if (projectId) {
    try {
      await api(`/projects/${projectId}`, undefined, "DELETE");
    } catch (error) {
      failure ??= error;
    }
  }
  if (installedQaPlugin) {
    try {
      await api("/plugins/qa-scripted", undefined, "DELETE");
    } catch (error) {
      failure ??= error;
    }
  }
  if (restoreAutomaticAiConsolidation) {
    try {
      await api(
        "/plugins/chat-tree/settings",
        { values: { automaticAiConsolidation: true } },
        "PUT",
      );
      restoreAutomaticAiConsolidation = false;
    } catch (error) {
      failure ??= error;
    }
  }
  await pause(300);
}

async function main() {
  try {
    if (sidebarOnly) {
      await launch();
      result = await runSidebarGate();
    } else {
      await launch();
      result = await runTreeGate();
    }
  } catch (error) {
    failure = error;
  } finally {
    await cleanup();
    await writeFile(
      resultPath,
      JSON.stringify(
        { passed: !failure, error: failure?.message, result },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify(
        { passed: !failure, error: failure?.message, resultPath, result },
        null,
        2,
      ),
    );
    process.exitCode = failure ? 1 : 0;
    for (const child of children) {
      try {
        child.destroy();
      } catch {}
    }
    children.clear();
    try {
      app.exit(process.exitCode ?? 0);
    } catch {}
  }
}

app
  .whenReady()
  .then(() => {
    return main();
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
