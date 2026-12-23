import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, readFile, rename, writeFile, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { userInfo } from "node:os";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { areDiagnosticsHidden } from "../../../scripts/desktop-handoff.mjs";
import {
  assertBuildOutputUnused,
  readBuildProcesses,
} from "./build-output-safety.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
assert.equal(
  process.platform,
  "darwin",
  "This packaged startup regression currently targets macOS",
);
const [sourceApp, workspaceArg, scenario] = process.argv.slice(2);
assert(
  scenario === undefined ||
    scenario === "--tutorial" ||
    scenario === "--conversation-ui" ||
    scenario === "--tree-selection-ui",
  "Unknown scenario",
);
assert(
  sourceApp && workspaceArg,
  "Usage: smoke-packaged-startup.mjs <app-bundle> <live-workspace>",
);
const root = execFileSync(
  join(repo, "scripts/live-workspace"),
  ["check", workspaceArg],
  { encoding: "utf8" },
).trim();
const home = await realpath(userInfo().homedir);
assert.equal(
  await realpath(process.env.HOME ?? ""),
  home,
  "GUI tests must preserve the real HOME",
);
const runtime = join(root, "runtime");
await mkdir(runtime, { recursive: true });
await mkdir(join(root, "codex-auth"), { recursive: true });
await mkdir(join(root, "grok-auth"), { recursive: true });
const appPath = join(runtime, "ThinkDeepWide.app");
execFileSync("ditto", [resolve(sourceApp), appPath]);
const binary = join(appPath, "Contents/MacOS/ThinkDeepWide");
const assets = join(
  appPath,
  "Contents/Resources/app.asar.unpacked/node_modules/bb-app/app/dist",
);
const evidence = join(root, "evidence");
await mkdir(evidence, { recursive: true });
const children = [];
const checks = [];
let movedAssets = false;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function port() {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const n = s.address().port;
  await new Promise((r) => s.close(r));
  return n;
}
async function eventually(fn, label, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const result = await fn();
      last = undefined;
      if (result) return result;
    } catch (e) {
      last = e;
    }
    await pause(100);
  }
  throw Error(
    `${label}: ${last?.message ?? "timed out"}${last?.cause ? ` (${last.cause.message})` : ""}`,
  );
}
async function launch(name, serverPort, hostPort) {
  const inspectPort = await port();
  const rendererPort = await port();
  const userData = join(root, name);
  await mkdir(userData, { recursive: true });
  const launchBinary =
    name === "owner"
      ? binary
      : join(resolve(sourceApp), "Contents/MacOS/ThinkDeepWide");
  const child = spawn(
    launchBinary,
    [
      `--inspect-brk=${inspectPort}`,
      `--remote-debugging-port=${rendererPort}`,
      `--user-data-dir=${userData}`,
      "--use-mock-keychain",
      "--password-store=basic",
    ],
    {
      cwd: root,
      env: {
        HOME: home,
        USER: process.env.USER,
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        TMPDIR: process.env.TMPDIR,
        LANG: "en_US.UTF-8",
        BB_DATA_DIR: join(root, "data"),
        BB_SERVER_PORT: String(serverPort),
        BB_HOST_DAEMON_PORT: String(hostPort),
        CODEX_HOME: join(root, "codex-auth"),
        GROK_HOME: join(root, "grok-auth"),
        BB_DESKTOP_OPEN_DEVTOOLS: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const item = { child, name, rendererPort };
  children.push(item);
  let logs = "";
  child.stdout.on("data", (b) => (logs = (logs + b).slice(-8000)));
  child.stderr.on("data", (b) => (logs = (logs + b).slice(-8000)));
  const target = await eventually(async () => {
    if (child.exitCode !== null)
      throw Error(`${name} exited ${child.exitCode}`);
    return (
      await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
    )[0];
  }, "inspector startup");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  item.ws = ws;
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let next = 0;
  const pending = new Map();
  const send = (method, params = {}) =>
    new Promise((r, j) => {
      const id = ++next;
      const timer = setTimeout(() => {
        pending.delete(id);
        j(Error(`${name}: inspector request timed out (${method})`));
      }, 30000);
      pending.set(id, {
        r: (value) => {
          clearTimeout(timer);
          r(value);
        },
        j: (error) => {
          clearTimeout(timer);
          j(error);
        },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  ws.onclose = () => {
    for (const request of pending.values())
      request.j(Error(`${name}: inspector closed`));
    pending.clear();
  };
  let ready, failed;
  const instrumented = new Promise((r, j) => {
    ready = r;
    failed = j;
  });
  ws.onmessage = async (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const p = pending.get(message.id);
      pending.delete(message.id);
      if (p)
        message.error ? p.j(Error(message.error.message)) : p.r(message.result);
      return;
    }
    if (message.method === "Debugger.paused")
      try {
        const result = await send("Debugger.evaluateOnCallFrame", {
          callFrameId: message.params.callFrames[0].callFrameId,
          expression:
            "(()=>{const e=require('electron');globalThis.__startupQa=e;globalThis.__qaOriginalShow=e.BrowserWindow.prototype.show;globalThis.__qaWindowEvents=[];for(const event of ['before-quit','will-quit','quit','window-all-closed'])e.app.on(event,()=>{if(event==='before-quit')globalThis.__qaBeforeQuit=true;console.log('[startup-qa] '+event+' '+Date.now());});e.app.on('browser-window-created',(_,w)=>{w.webContents.setBackgroundThrottling(false);for(const event of ['dom-ready','did-finish-load','did-fail-load','render-process-gone','destroyed'])w.webContents.on(event,()=>__qaWindowEvents.push({id:w.id,event,time:Date.now()}));});e.BrowserWindow.prototype.show=function(){};e.BrowserWindow.prototype.showInactive=function(){};e.BrowserWindow.prototype.focus=function(){};e.app.whenReady().then(()=>e.app.dock?.hide());e.dialog.showMessageBox=()=>{throw Error('Unexpected native dialog in hidden startup QA');};return true;})()",
          returnByValue: true,
        });
        if (result.exceptionDetails)
          throw Error("Unable to instrument hidden QA windows");
        if (scenario === "--tree-selection-ui") {
          const isolated = await send("Debugger.evaluateOnCallFrame", {
            callFrameId: message.params.callFrames[0].callFrameId,
            expression: `(() => {
              const electron = require('electron');
              globalThis.__qaBlockedNetworkOrigins = [];
              const allowed = (input) => {
                const url = new URL(typeof input === 'string' ? input : input.url ?? input.toString());
                const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
                const valid = !['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || local;
                if (!valid) globalThis.__qaBlockedNetworkOrigins.push(url.origin);
                return valid;
              };
              const fetch = globalThis.fetch;
              globalThis.fetch = (input, init) => allowed(input)
                ? fetch(input, init)
                : Promise.reject(new Error('External network blocked in read-only tree QA'));
              const netFetch = electron.net.fetch.bind(electron.net);
              electron.net.fetch = (input, init) => allowed(input)
                ? netFetch(input, init)
                : Promise.reject(new Error('External network blocked in read-only tree QA'));
              electron.app.on('session-created', session => {
                session.webRequest.onBeforeRequest((details, callback) => callback({cancel: !allowed(details.url)}));
              });
              return true;
            })()`,
            returnByValue: true,
          });
          if (isolated.exceptionDetails)
            throw Error("Unable to isolate external network in tree QA");
        }
        await send("Debugger.resume");
        ready();
      } catch (error) {
        failed(error);
      }
  };
  await send("Debugger.enable");
  await send("Runtime.runIfWaitingForDebugger");
  await instrumented;
  item.eval = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression: `globalThis.__qaPending = (${expression})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails)
      throw Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text,
      );
    return result.result.value;
  };
  const rendererClients = new Map();
  item.networkFailures = () =>
    [...rendererClients.values()].flatMap((client) => client.failures);
  item.networkRequests = () =>
    [...rendererClients.values()].flatMap((client) => client.requests);
  item.closeRenderers = () => {
    for (const client of rendererClients.values()) client.close();
    rendererClients.clear();
  };
  async function pageClient() {
    const targets = await (
      await fetch(`http://127.0.0.1:${rendererPort}/json/list`)
    ).json();
    const target =
      targets.find(
        (t) =>
          t.type === "page" && t.title === "ThinkDeepWide is already running",
      ) ??
      targets.find(
        (t) =>
          t.type === "page" &&
          t.url.startsWith(`http://127.0.0.1:${serverPort}/`),
      ) ??
      targets.find((t) => t.type === "page" && t.title === "ThinkDeepWide");
    if (!target) return undefined;
    if (!rendererClients.has(target.id)) {
      const client = await openRendererClient(target.webSocketDebuggerUrl);
      rendererClients.set(target.id, client);
      await client.send("Network.enable", {});
    }
    return rendererClients.get(target.id);
  }
  item.page = async (expression) => {
    const client = await pageClient();
    if (!client) return undefined;
    const result = await client.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.text);
    return result.result.value;
  };
  item.pageCommand = async (method, params = {}) => {
    const client = await pageClient();
    assert(client, "Renderer target must be present");
    return client.send(method, params);
  };
  item.snapshot = async (file) => {
    await item.page(
      "document.getAnimations().forEach(a=>{if(Number.isFinite(a.effect.getComputedTiming().endTime))a.finish()}); true",
    );
    const client = await pageClient();
    assert(client, "Screenshot target must be present");
    const capture = await client.send("Page.captureScreenshot", {
      format: "png",
    });
    await writeFile(join(evidence, file), Buffer.from(capture.data, "base64"));
  };
  item.logs = () => logs;
  return item;
}
async function openRendererClient(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 0;
  const failures = [];
  const requests = [];
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.method === "Network.requestWillBeSent") {
      const { method, url } = message.params.request;
      requests.push({ method, url });
    }
    if (
      message.method === "Network.responseReceived" &&
      message.params.response.status >= 400
    )
      failures.push({
        url: message.params.response.url,
        status: message.params.response.status,
      });
    if (message.method === "Network.loadingFailed")
      failures.push({
        error: message.params.errorText,
        type: message.params.type,
      });
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    message.error
      ? request.reject(Error(message.error.message))
      : request.resolve(message.result);
  };
  ws.onclose = () => {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(Error("Renderer inspector closed"));
    }
    pending.clear();
  };
  return {
    failures,
    requests,
    close: () => ws.close(),
    send: (method, params) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(Error(`Renderer request timed out: ${method}`));
        }, 10000);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params }));
      }),
  };
}
async function stop(item) {
  item.closeRenderers?.();
  if (item.child.exitCode !== null) return;
  try {
    await item.eval("(()=>{__startupQa.app.quit();return true})()");
    item.ws?.close();
    await eventually(
      () => item.child.exitCode !== null || item.child.signalCode !== null,
      "owned QA exit",
      15000,
    );
  } catch (error) {
    if (item.child.pid && item.child.exitCode === null) {
      try {
        execFileSync(
          "/usr/bin/sample",
          [
            String(item.child.pid),
            "1",
            "-file",
            join(evidence, `${item.name}-exit-sample.txt`),
          ],
          { timeout: 5000, stdio: "ignore" },
        );
      } catch {}
    }
    item.child.kill("SIGTERM");
    throw error;
  }
}
async function welcome(item) {
  await eventually(
    () =>
      item.page(
        "Boolean(document.querySelector('#root img[alt=\"ThinkDeepWide\"]') && document.body.innerText.includes('Learn what ThinkDeepWide can do'))",
      ),
    "application welcome",
  );
  assert.equal(
    await item.eval(
      "__startupQa.BrowserWindow.getAllWindows().some(w=>w.isVisible())",
    ),
    false,
  );
}
async function tutorial(owner, serverPort, hostPort) {
  const click = async (item, label) => {
    assert.equal(
      await item.page(
        `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`,
      ),
      true,
    );
  };
  const heading = (item, text) =>
    eventually(
      () =>
        item.page(
          `Boolean([...document.querySelectorAll('[role=dialog] h2')].find(e=>e.textContent===${JSON.stringify(text)}))`,
        ),
      text,
    );
  const reload = async (item) => {
    await item.page(
      "globalThis.__startupQaReloadPending=true;setTimeout(()=>location.reload(),0);true",
    );
    await eventually(
      () =>
        item.page(
          "globalThis.__startupQaReloadPending !== true && Boolean(document.querySelector('[data-tutorial-trigger]'))",
        ),
      "tutorial fresh document",
    );
  };
  await heading(owner, "Start with a conversation");
  await owner.snapshot("tutorial-first-en.png");
  await click(owner, "Next");
  await heading(owner, "Choose an account and model");
  await click(owner, "Back");
  await heading(owner, "Start with a conversation");
  await click(owner, "Skip tutorial");
  await eventually(
    () => owner.page("!document.querySelector('[role=dialog]')"),
    "skip closed",
  );
  await reload(owner);
  assert.equal(
    await owner.page("Boolean(document.querySelector('[role=dialog]'))"),
    false,
  );
  checks.push("first run, forward/back and skip persist through refresh");
  await stop(owner);
  const restarted = await launch(owner.name, serverPort, hostPort);
  await eventually(
    () =>
      restarted.page(
        "Boolean(document.querySelector('[data-tutorial-trigger]'))",
      ),
    "restarted tutorial entry",
  );
  assert.equal(
    await restarted.page("Boolean(document.querySelector('[role=dialog]'))"),
    false,
  );
  await click(restarted, "Tutorial");
  await heading(restarted, "Start with a conversation");
  await click(restarted, "Next");
  await click(restarted, "Next");
  await heading(restarted, "Explore different directions with a tree");
  await restarted.snapshot("tutorial-last-en.png");
  await click(restarted, "Start exploring");
  await eventually(
    () => restarted.page("!document.querySelector('[role=dialog]')"),
    "completion closed",
  );
  checks.push("restart keeps dismissal and manual reopen starts at first step");
  assert.equal(
    await restarted.page(
      `(async()=>{const config=await(await fetch('/api/v1/system/config')).json();const r=await fetch('/api/v1/settings/general',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({...config.generalSettings,language:'zh-Hans'})});return r.ok})()`,
    ),
    true,
  );
  await reload(restarted);
  await eventually(
    () =>
      restarted.page(
        "document.querySelector('[data-tutorial-trigger]')?.textContent.trim()==='教程'",
      ),
    "Chinese tutorial entry",
  );
  await click(restarted, "教程");
  await heading(restarted, "从一次对话开始");
  await restarted.snapshot("tutorial-first-zh.png");
  await click(restarted, "下一步");
  await click(restarted, "下一步");
  await heading(restarted, "用对话树尝试不同方向");
  await restarted.snapshot("tutorial-last-zh.png");
  await click(restarted, "开始体验");
  await eventually(
    () => restarted.page("!document.querySelector('[role=dialog]')"),
    "Chinese completion",
  );
  await restarted.snapshot("tutorial-entry-zh.png");
  assert.equal(
    await restarted.page(
      "document.activeElement?.hasAttribute('data-tutorial-trigger')",
    ),
    true,
  );
  checks.push("Chinese steps render and exit returns focus to visible entry");
  await stop(restarted);
}

try {
  const serverPort = await port(),
    hostPort = await port(),
    serverUrl = `http://127.0.0.1:${serverPort}`;
  const owner = await launch(
    scenario === "--tutorial" ? `tutorial-${Date.now()}` : "owner",
    serverPort,
    hostPort,
  );
  await eventually(
    async () =>
      areDiagnosticsHidden(
        await owner.page(
          "(async()=>{const r=await fetch('/api/v1/plugins/chat-tree/settings');return r.ok ? await r.json() : null})()",
        ),
      ),
    "normal diagnostics defaults",
  );
  checks.push("fresh package hides internal diagnostics by default");
  if (scenario === "--tutorial") {
    await tutorial(owner, serverPort, hostPort);
  } else if (scenario === "--conversation-ui") {
    const { conversationUi } = await import("./smoke-conversation-ui.mjs");
    await conversationUi({ owner, root, serverUrl, checks });
  } else if (scenario === "--tree-selection-ui") {
    const { treeSelectionUi } = await import("./smoke-tree-selection-ui.mjs");
    await owner.eval(`(() => {
      const window = __startupQa.BrowserWindow.getAllWindows().find(window => window.webContents.getURL().startsWith(${JSON.stringify(serverUrl)}));
      if (!window) throw Error('Tree QA window is missing');
      window.setVisibleOnAllWorkspaces(false);
      __qaOriginalShow.call(window);
      return true;
    })()`);
    await eventually(
      () => owner.page("document.visibilityState === 'visible'"),
      "visible tree performance page",
    );
    await treeSelectionUi({ owner, root, serverUrl, checks });
  } else {
    await welcome(owner);
    await owner.snapshot("fresh.png");
    checks.push("fresh packaged application renders welcome");
    assert.throws(
      () => assertBuildOutputUnused(runtime, readBuildProcesses()),
      /running processes/,
    );
    checks.push("build output protection detects real running package");
    const attached = await launch("attached", serverPort, hostPort);
    await welcome(attached);
    assert.equal(
      await attached.page("location.origin"),
      serverUrl,
      "The second client must reuse the existing server",
    );
    assert(
      !/\bbb\b/.test(
        await attached.page(
          "[...document.querySelectorAll('h1,button')].map(e=>e.textContent).join(' ')",
        ),
      ),
    );
    await attached.snapshot("connected.png");
    await attached.page(
      "globalThis.__startupQaReloadPending=true;setTimeout(()=>location.reload(),0); true",
    );
    await eventually(
      () => attached.page("globalThis.__startupQaReloadPending !== true"),
      "new document after reload",
    );
    await welcome(attached);
    checks.push(
      "automatic shared connection and refresh render usable application",
    );
    await rename(assets, assets + ".temporarily-unavailable");
    movedAssets = true;
    assert.equal((await fetch(serverUrl + "/health")).status, 200);
    assert.equal((await fetch(serverUrl + "/")).status, 503);
    checks.push(
      "removed frontend assets return 503 while backend stays healthy",
    );
    await rename(assets + ".temporarily-unavailable", assets);
    movedAssets = false;
    await stop(owner);
    assert.equal((await fetch(serverUrl + "/health")).status, 200);
    checks.push("closing the launching client preserves the shared backend");
    await stop(attached);
    await eventually(async () => {
      try {
        await fetch(serverUrl + "/health", {
          signal: AbortSignal.timeout(1000),
        });
        return false;
      } catch {
        return true;
      }
    }, "last client releases the shared backend");
    checks.push("closing the last client stops the shared backend");
    const restarted = await launch("restart", serverPort, hostPort);
    await welcome(restarted);
    await stop(restarted);
    checks.push("clean restart after owner shutdown renders application");
  }
  const hash = createHash("sha256")
    .update(await readFile(join(appPath, "Contents/Resources/app.asar")))
    .digest("hex");
  await writeFile(
    join(evidence, "result.json"),
    JSON.stringify(
      {
        status: "passed",
        checks,
        appAsarSha256: hash,
        homePreserved: true,
        visibleWindowsDuringValidation:
          scenario === "--tree-selection-ui" ? 1 : 0,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ status: "passed", checks, evidence }));
} catch (error) {
  const windows = [];
  for (const item of children) {
    if (item.child.exitCode !== null || item.child.signalCode !== null) {
      windows.push({ name: item.name, exited: true });
      continue;
    }
    try {
      windows.push({
        name: item.name,
        networkFailures: item.networkFailures?.(),
        page: await item.page(
          "({text:document.body.innerText.slice(0,6000),readyState:document.readyState,images:[...document.images].map(i=>({alt:i.alt,complete:i.complete}))})",
        ),
      });
    } catch (pageError) {
      windows.push({ name: item.name, pageError: String(pageError) });
    }
    try {
      windows.push({
        name: item.name,
        state: await item.eval(
          "({events:__qaWindowEvents,windows:__startupQa.BrowserWindow.getAllWindows().map(w=>({id:w.id,title:w.getTitle(),url:w.webContents.getURL().slice(0,150),loading:w.webContents.isLoadingMainFrame()}))})",
        ),
      });
    } catch {}
  }
  await writeFile(
    join(evidence, "failure.json"),
    JSON.stringify(
      {
        checks,
        error: String(error),
        windows,
        logs: children.map((item) => ({
          name: item.name,
          logs: item.logs?.(),
        })),
      },
      null,
      2,
    ),
  );
  throw error;
} finally {
  const cleanupErrors = [];
  for (const item of children.reverse())
    if (item.child.exitCode === null && item.child.signalCode === null) {
      try {
        await stop(item);
      } catch {
        item.ws?.close();
        item.child.kill("SIGKILL");
        try {
          await eventually(
            () =>
              item.child.exitCode !== null || item.child.signalCode !== null,
            "forced QA exit",
            5000,
          );
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
    }
  if (movedAssets) {
    try {
      await rename(assets + ".temporarily-unavailable", assets);
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  // Chromium utility processes can outlive the main process and keep its
  // inherited output pipes open. Only this isolated runtime bundle is owned
  // by the harness; never match another installation or an argument value.
  const runtimePrefix = join(runtime, "ThinkDeepWide.app", "Contents") + "/";
  const remainingOwnedProcesses = () =>
    readBuildProcesses().flatMap((line) => {
      const match = line.trim().match(/^(\d+)\s+(.+)$/);
      return match?.[2].startsWith(runtimePrefix) ? [Number(match[1])] : [];
    });
  try {
    for (const pid of remainingOwnedProcesses()) {
      try {
        process.kill(pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    await eventually(
      () => remainingOwnedProcesses().length === 0,
      "owned QA helper processes exit",
      10000,
    );
  } catch (error) {
    cleanupErrors.push(error);
  }
  if (cleanupErrors.length)
    throw new AggregateError(cleanupErrors, "QA cleanup failed");
}
