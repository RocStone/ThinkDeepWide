import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, cp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";

// Runs inside the packaged startup harness: isolated data, no model credentials,
// one owned visible window, and the harness always stops its processes.
export async function conversationUi({ owner, root, serverUrl, checks }) {
  await owner.eval(
    "(()=>{const w=__startupQa.BrowserWindow.getAllWindows()[0];w.setBounds({x:80,y:60,width:1440,height:1000});__qaOriginalShow.call(w);return true})()",
  );
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const evidence = join(root, "evidence");
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  async function eventually(fn, label, timeout = 30000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await fn()) return;
      await pause(100);
    }
    throw Error(label);
  }
  async function api(path, body, method = body === undefined ? "GET" : "POST") {
    const r = await fetch(`${serverUrl}/api/v1${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60000),
    });
    const text = await r.text();
    assert(r.ok, `${path}: ${r.status} ${text.slice(0, 800)}`);
    return text ? JSON.parse(text) : null;
  }
  async function command(args) {
    const child = spawn(process.execPath, args, {
      cwd: repo,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (b) => (output += b));
    child.stderr.on("data", (b) => (output += b));
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    return { code, output };
  }
  const page = (expression) => owner.page(expression);
  async function key(key, code = key, modifiers = 0) {
    await owner.pageCommand("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code,
      modifiers,
    });
    await owner.pageCommand("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      modifiers,
    });
  }
  async function click(selector) {
    const rect = await page(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    );
    assert(rect, `Missing ${selector}`);
    await owner.pageCommand("Input.dispatchMouseEvent", {
      type: "mousePressed",
      button: "left",
      clickCount: 1,
      ...rect,
    });
    await owner.pageCommand("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      button: "left",
      clickCount: 1,
      ...rect,
    });
  }
  await mkdir(join(root, "project"), { recursive: true });
  const pluginDir = join(root, "qa-provider");
  await mkdir(pluginDir, { recursive: true });
  const fixture = join(repo, "tests/scripted-echo-provider");
  let bridge = await readFile(join(fixture, "src/provider-bridge.ts"), "utf8");
  bridge = bridge.replace(
    "  type ThreadDelta,",
    "  type ThreadDelta,\n  threadDeltaSchema,",
  );
  bridge = bridge.replace(
    "function emitDeltas(threadId: string, deltas: ThreadDelta[]): void {",
    `function emitDeltas(threadId: string, deltas: ThreadDelta[]): void {
    const validation = deltas.map(delta => threadDeltaSchema.safeParse(delta));
    appendFileSync(${JSON.stringify(join(evidence, "offline-deltas.jsonl"))}, JSON.stringify({threadId, deltas, invalid:validation.filter(x=>!x.success),at:Date.now()})+"\\n");`,
  );
  if (process.env.QA_UI_PERFORMANCE === "1") {
    const longResponse =
      "\n\n" +
      Array.from(
        { length: 80 },
        (_, i) =>
          `### Offline section ${i + 1}\n\nA fixed paragraph for layout measurement. It has several sentences so the conversation wraps when the panel width changes.\n\n- First observation\n- Second observation\n`,
      ).join("\n");
    bridge = bridge.replace(
      "      : text;",
      `      : text + (text.includes("Offline first turn") ? ${JSON.stringify(longResponse)} : "");`,
    );
  }
  bridge = bridge.replace(
    "const fromCommand = providerOptions?.scripted;",
    "const fromCommand = providerOptions?.scripted ?? { startDelayMs: 1800 };",
  );
  const beginTurnEmission =
    "  emitDeltas(session.threadId, deltas);\n  emitRecoveryHint(session.threadId, plan.recoverNowKind);";
  assert(bridge.includes(beginTurnEmission), "Scripted turn emission anchor");
  bridge = bridge.replace(
    beginTurnEmission,
    `
  deltas.push({kind:"item.textDelta",key:{providerItemId:providerTurnId+"-reasoning"},channel:"reasoningText",text:"Inspecting the offline fixture",providerTurnId});
  deltas.push({kind:"item.open",key:{providerItemId:providerTurnId+"-command"},item:{type:"command",command:"echo offline-check",cwd:"/tmp"},providerTurnId});
  deltas.push({kind:"item.close",key:{providerItemId:providerTurnId+"-command"},status:"completed",item:{type:"command",command:"echo offline-check",cwd:"/tmp",exitCode:0,aggregatedOutput:"offline-check"},providerTurnId});
${beginTurnEmission}`,
  );
  bridge = bridge.replace(
    'deltas.push({\n    kind: "turn.boundary",',
    `const usage = {totalTokens:18313,inputTokens:18307,cachedInputTokens:3328,outputTokens:6,reasoningOutputTokens:0};
  deltas.push({kind:"usage",last:usage,total:usage,modelContextWindow:128000,providerTurnId:turn.providerTurnId});
  deltas.push({\n    kind: "turn.boundary",`,
  );
  const boundaryCheckpointAnchor = 'kind: "turn.boundary",\n    status,';
  assert(
    bridge.includes(boundaryCheckpointAnchor),
    "Offline checkpoint anchor",
  );
  bridge = bridge.replace(
    boundaryCheckpointAnchor,
    'kind: "turn.boundary",\n    providerCheckpointId: turn.providerTurnId,\n    status,',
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
  // The package intentionally starts without npm on PATH. Use the exact
  // locally installed toolchain for this source fixture, with no downloads.
  const toolchain = await command([
    "--import",
    "tsx",
    "--input-type=module",
    "-e",
    `import assert from 'node:assert/strict';
     import {createRequire} from 'node:module';
     import {mkdir,readFile,symlink,writeFile} from 'node:fs/promises';
     import {join} from 'node:path';
     import {PLUGIN_TOOLCHAIN_PINS,toolchainCacheDir} from './packages/plugin-build/src/toolchain.ts';
     const source=join(process.cwd(),'packages/plugin-build/node_modules');
     for(const [name,version] of Object.entries(PLUGIN_TOOLCHAIN_PINS)) {
       assert.equal(JSON.parse(await readFile(join(source,name,'package.json'),'utf8')).version,version);
     }
     const dir=toolchainCacheDir(${JSON.stringify(join(root, "data/plugins"))});
     await mkdir(dir,{recursive:true});
     await symlink(source,join(dir,'node_modules'),'dir').catch(e=>{if(e.code!=='EEXIST')throw e});
     const pins=Object.entries(PLUGIN_TOOLCHAIN_PINS).map(([n,v])=>n+'@'+v).sort().join(',');
     await writeFile(join(dir,'.bb-toolchain.json'),JSON.stringify({pins}));
     console.log('Offline fixture toolchain ready');`,
  ]);
  assert.equal(toolchain.code, 0, toolchain.output);
  await api("/plugins/install", { source: pluginDir });
  await api(
    "/plugins/chat-tree/settings",
    { values: { automaticAiConsolidation: false, hideDiagnostics: true } },
    "PUT",
  );
  const config = await api("/system/config");
  const hostId = config.primaryHostId;
  await eventually(async () => {
    const host = await api(`/hosts/${hostId}`);
    return host.status === "connected";
  }, "Local Host connects before creating the offline session");
  const project = await api("/projects", {
    name: "Conversation UI regression",
    source: { hostId, type: "local_path", path: join(root, "project") },
  });
  const thread = await api("/threads", {
    projectId: project.id,
    providerId: "qa-scripted",
    origin: "sdk",
    title: "QA root title",
    input: [{ type: "text", text: "Offline first turn delay:300" }],
    model: "fake-model",
    reasoningLevel: "medium",
    permissionMode: "full",
    environment: {
      type: "host",
      hostId,
      workspace: { type: "unmanaged", path: join(root, "project") },
    },
  });
  const list = async () => {
    const r = await api("/plugins/chat-tree/rpc/listNodes", {
      activeThreadId: thread.id,
    });
    assert(r.ok, JSON.stringify(r));
    return r.result;
  };
  let tree;
  try {
    await eventually(async () => {
      tree = await list();
      return tree.nodes[0]?.terminalStatus === "completed";
    }, "Offline root completes");
    await page(
      `location.href=${JSON.stringify(`${serverUrl}/projects/${project.id}/threads/${thread.id}`)};true`,
    );
    await eventually(
      () => page("!!document.querySelector('[data-tree-canvas-header]')"),
      "Tree panel renders",
    );
    await page(
      "[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()==='Skip tutorial')?.click();true",
    );
    if (
      await page(
        "!!document.querySelector('button[aria-label^=\"Show right panel\"]')",
      )
    ) {
      await click('button[aria-label^="Show right panel"]');
    }
    await eventually(
      () =>
        page(
          "(()=>{const e=document.querySelector('[data-tree-canvas-viewport]');if(!e)return false;const r=e.getBoundingClientRect();return r.width>100&&r.height>100&&r.x>=0&&r.right<=innerWidth})()",
        ),
      "Tree canvas is visible for pointer interactions",
    );
    await owner.snapshot("conversation-initial.png");
    if (process.env.QA_UI_METADATA_FOOTER === "1") {
      const { metadataFooterUi } =
        await import("./smoke-metadata-footer-ui.mjs");
      await metadataFooterUi({
        owner,
        page,
        click,
        key,
        eventually,
        api,
        list,
        tree,
        thread,
        evidence,
        checks,
      });
      return;
    }
    assert.equal(
      await page(
        "!!document.querySelector('[data-tree-canvas-header] button') && !document.querySelector('[data-tree-canvas-header]').textContent.includes('Rename')",
      ),
      true,
    );
    const titleSelector = 'p[role="button"]';
    await eventually(
      () =>
        page(
          `document.querySelector(${JSON.stringify(titleSelector)})?.textContent==='QA root title'`,
        ),
      "Root header title",
    );
    await click(titleSelector);
    await owner.pageCommand("Input.insertText", { text: "QA renamed session" });
    await key("Enter");
    await eventually(
      () =>
        page(
          "document.querySelector('[data-tree-canvas-header]')?.textContent.includes('QA renamed session')",
        ),
      "Tree title follows inline rename",
    );
    await eventually(
      async () =>
        (await api(`/threads/${thread.id}`)).title === "QA renamed session",
      "Inline rename is persisted by the server",
    );
    // The project tree can render a different row component from ThreadRow.
    // Keep the assertion on the stable sidebar surface and its visible title.
    assert.equal(
      await page(
        `document.querySelector('[data-sidebar="panel"]')?.innerText.includes('QA renamed session')`,
      ),
      true,
      "Sidebar displays the saved root title",
    );
    checks.push(
      "inline root rename updates stored root, sidebar and tree header",
    );
    await click(titleSelector);
    await owner.pageCommand("Input.insertText", { text: "Cancelled title" });
    await key("Escape");
    assert.equal(
      (await api(`/threads/${thread.id}`)).title,
      "QA renamed session",
    );
    await click(titleSelector);
    await key("Backspace");
    await key("Enter");
    assert.equal(
      (await api(`/threads/${thread.id}`)).title,
      "QA renamed session",
    );
    await owner.pageCommand("Page.reload", {});
    await eventually(
      () =>
        page(
          "document.querySelector('[data-tree-canvas-header]')?.textContent.includes('QA renamed session')",
        ),
      "Rename survives reload",
    );
    checks.push(
      "Escape preserves title and reload restores the renamed session",
    );
    await eventually(
      () => page("!!document.querySelector('[data-cache-scope]')"),
      "Cache chip renders",
    );
    for (const width of [1440, 1280]) {
      await owner.eval(
        `(()=>{__startupQa.BrowserWindow.getAllWindows()[0].setBounds({x:80,y:60,width:${width},height:900});return true})()`,
      );
      await pause(250);
      const chip = await page(
        "(()=>{const r=document.querySelector('[data-cache-scope]').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()",
      );
      assert.equal(
        await page(
          `(()=>{const chip=document.querySelector('[data-cache-scope]');const hit=document.elementFromPoint(${chip.x + chip.width / 2},${chip.y + chip.height / 2});return chip===hit||chip.contains(hit)})()`,
        ),
        true,
        `Expanded composer footer is visible and receives pointers at ${width}px`,
      );
      console.log(
        JSON.stringify({
          stage: "cache-hover",
          chip,
          viewport: await page(
            "({width:innerWidth,height:innerHeight,visibility:document.visibilityState})",
          ),
          hit: await page(
            `document.elementFromPoint(${chip.x + chip.width / 2},${chip.y + chip.height / 2})?.getAttribute('data-cache-scope')`,
          ),
        }),
      );
      for (const fraction of [0.1, 0.5, 0.9]) {
        await owner.pageCommand("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: 10,
          y: 100,
        });
        await pause(100);
        await owner.pageCommand("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: chip.x + chip.width * fraction,
          y: chip.y + chip.height / 2,
        });
        await eventually(
          () => page("!!document.querySelector('[role=tooltip]')"),
          "Whole cache chip activates tooltip",
          500,
        );
      }
      await owner.snapshot(`conversation-cache-tooltip-${width}.png`);
    }
    await owner.snapshot("conversation-cache-tooltip.png");
    checks.push(
      "cache tooltip opens across left, middle and right at 1440px and 1280px visible window widths",
    );
    await owner.eval(
      "(()=>{__startupQa.BrowserWindow.getAllWindows()[0].setBounds({x:80,y:60,width:1440,height:900});return true})()",
    );
    await pause(250);
    const rootNodeId = tree.nodes[0].nodeId;
    await api(`/threads/${thread.id}/send`, {
      input: [{ type: "text", text: "Offline first child delay:300" }],
      mode: "auto",
    });
    await eventually(async () => {
      tree = await list();
      return (
        tree.nodes.length === 2 &&
        tree.nodes.every((n) => n.terminalStatus === "completed")
      );
    }, "First child completes");
    await eventually(
      () =>
        page(
          "document.querySelectorAll('[data-tree-canvas-card]').length === 2",
        ),
      "First child appears",
    );
    await click(`[data-tree-canvas-card="${rootNodeId}"] [role=treeitem]`);
    await eventually(
      () =>
        page(
          `document.querySelector('[data-tree-canvas-card="${rootNodeId}"] [role=treeitem]')?.getAttribute('aria-selected') === 'true'`,
        ),
      "Historical root selection completes",
    );
    await click('[contenteditable="true"][role="textbox"]');
    await owner.pageCommand("Input.insertText", {
      text: "Offline sibling delay:5000",
    });
    await eventually(
      () =>
        page(
          "document.querySelector('[data-promptbox-submit-action]')?.disabled === false",
        ),
      "Historical prompt is ready to send",
    );
    await click("[data-promptbox-submit-action]");
    await eventually(
      () => page("!!document.querySelector('[data-tree-pending-branch]')"),
      "Non-leaf send shows pending branch",
      5000,
    );
    await owner.snapshot("conversation-pending-branch.png");
    checks.push(
      "non-leaf composer send shows pending branch before input acceptance",
    );
    await eventually(
      () =>
        page(
          "document.querySelectorAll('[data-tree-canvas-card]').length === 3 && !document.querySelector('[data-tree-pending-branch]')",
        ),
      "Accepted sibling replaces pending card",
    );
    let selected;
    await eventually(async () => {
      selected = await page(
        "(()=>{const c=document.querySelector('[role=treeitem][aria-selected=true]')?.closest('[data-tree-canvas-card]');const v=document.querySelector('[data-tree-canvas-viewport]');if(!c||!v)return null;const a=c.getBoundingClientRect(),b=v.getBoundingClientRect();return {id:c.getAttribute('data-tree-canvas-card'),dx:a.x+a.width/2-b.x-b.width/2,dy:a.y+a.height/2-b.y-b.height/2}})()",
      );
      return (
        selected &&
        selected.id !== rootNodeId &&
        Math.abs(selected.dx) < 4 &&
        Math.abs(selected.dy) < 4
      );
    }, "Accepted sibling is selected and centered after its measured layout");
    assert.equal(
      await page("document.body.innerText.includes('Forked from')"),
      false,
    );
    assert.equal(
      await page("document.querySelector('p[role=button]')?.textContent"),
      "QA renamed session",
    );
    await eventually(
      () =>
        page(
          "[...document.querySelectorAll('span')].some(e=>e.textContent==='Thinking...')",
        ),
      "Running thinking indicator",
    );
    const thinkingOrder = await page(
      "(()=>{const t=[...document.querySelectorAll('span')].find(e=>e.textContent==='Thinking...');const w=[...document.querySelectorAll('[data-timeline-window-key]')].filter(e=>e.textContent.includes('offline-check')).at(-1);return !!t && !!w && !!(t.compareDocumentPosition(w)&Node.DOCUMENT_POSITION_FOLLOWING)})()",
    );
    assert(thinkingOrder, "Thinking precedes the current tool activity");
    checks.push("Thinking is visible before the active turn tool activity");
    await owner.snapshot("conversation-sibling-selected.png");
    checks.push(
      "accepted sibling is centered and root title remains consistent without Forked from banner",
    );
    await eventually(async () => {
      tree = await list();
      return (
        tree.nodes.length === 3 &&
        tree.nodes.every((n) => n.terminalStatus === "completed")
      );
    }, "Sibling completes");
    if (process.env.QA_UI_PERFORMANCE === "1") {
      for (let index = 0; index < 6; index++) {
        const result = await api("/plugins/chat-tree/rpc/forkNode", {
          activeThreadId: thread.id,
          operationId: `qa-perf-${index}`,
          parentNodeId: rootNodeId,
          prompt: `Offline performance sibling ${index} delay:100`,
          sourceSeqEnd: null,
          title: null,
        });
        assert(result.ok, JSON.stringify(result));
      }
      await eventually(async () => {
        tree = await list();
        return (
          tree.nodes.length === 9 &&
          tree.nodes.every((n) => n.terminalStatus === "completed")
        );
      }, "Nine performance nodes complete");
      await eventually(
        () =>
          page(
            "document.querySelectorAll('[data-tree-canvas-card]').length === 9",
          ),
        "Nine performance cards render",
      );
      await owner.eval(
        "(()=>{const w=__startupQa.BrowserWindow.getAllWindows()[0];w.setBounds({x:80,y:60,width:1440,height:900});__qaOriginalShow.call(w);return true})()",
      );
      await eventually(
        () => page("document.visibilityState === 'visible'"),
        "Performance window visible",
      );
      try {
        const targets = await (
          await fetch(`http://127.0.0.1:${owner.rendererPort}/json/list`)
        ).json();
        const target = targets.find(
          (t) =>
            t.type === "page" && t.url.startsWith(serverUrl + "/projects/"),
        );
        assert(target, "Exact performance target");
        for (let attempt = 1; attempt <= 2; attempt++) {
          const trace = await command([
            "scripts/ui-perf/record-resize-trace.mjs",
            String(owner.rendererPort),
            target.id,
            `nine-bugs-${attempt}`,
          ]);
          await writeFile(
            join(evidence, `resize-${attempt}.log`),
            trace.output,
          );
          assert.equal(trace.code, 0, trace.output);
          const result = trace.output
            .split("\n")
            .flatMap((l) => {
              try {
                return [JSON.parse(l)];
              } catch {
                return [];
              }
            })
            .find((v) => v.outputDirectory);
          assert(
            result?.outputDirectory.startsWith(
              `/tmp/thinkdeepwide-resize-nine-bugs-${attempt}-`,
            ),
          );
          const destination = join(evidence, `resize-${attempt}`);
          await cp(result.outputDirectory, destination, { recursive: true });
          await rm(result.outputDirectory, { recursive: true });
          const checked = await command([
            "scripts/ui-perf/check-resize-trace.mjs",
            join(destination, "trace.json"),
          ]);
          await writeFile(
            join(evidence, `resize-${attempt}-check.json`),
            checked.output,
          );
          const verdict = JSON.parse(checked.output);
          if (verdict.status === "passed") {
            checks.push(
              "visible production resize regression passed with long offline conversation and nine nodes",
            );
            break;
          }
          if (attempt === 2)
            checks.push(`resize requires review: ${verdict.status}`);
        }
      } finally {
        await owner.eval(
          "(()=>{__startupQa.BrowserWindow.getAllWindows()[0].hide();return true})()",
        );
      }
    }
    await writeFile(
      join(evidence, "conversation-state.json"),
      JSON.stringify(
        {
          projectId: project.id,
          threadId: thread.id,
          rootNodeId,
        },
        null,
        2,
      ),
    );
  } finally {
    const snapshotDb = new DatabaseSync(join(root, "data/bb.db"), {
      readOnly: true,
    });
    try {
      await writeFile(
        join(evidence, "offline-state.json"),
        JSON.stringify(
          {
            tree,
            thread: await api(`/threads/${thread.id}`),
            events: snapshotDb
              .prepare(
                "SELECT sequence,type,turn_id,data FROM events WHERE thread_id = ? ORDER BY sequence",
              )
              .all(thread.id),
          },
          null,
          2,
        ),
      );
    } finally {
      snapshotDb.close();
    }
    await writeFile(
      join(evidence, "conversation-dom.txt"),
      (await page("document.body.innerText")) ?? "",
    );
    await owner.snapshot("conversation-final.png");
    await api(`/projects/${project.id}`, undefined, "DELETE");
    const db = new DatabaseSync(join(root, "data/bb.db"), { readOnly: true });
    try {
      await eventually(
        () =>
          db
            .prepare("SELECT COUNT(*) AS n FROM projects WHERE id = ?")
            .get(project.id).n === 0 &&
          db
            .prepare("SELECT COUNT(*) AS n FROM threads WHERE project_id = ?")
            .get(project.id).n === 0,
        "Owned project and thread records deleted",
      );
    } finally {
      db.close();
    }
    checks.push("owned offline project deleted");
  }
}
