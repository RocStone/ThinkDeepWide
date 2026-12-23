import fs from "node:fs/promises";
// 仅连接操作者明确指定的独立 QA 页面；原始 trace 保存在 /tmp，不能提交其中的会话内容。
const [portText, targetId, label] = process.argv.slice(2);
const port = Number(portText);
if (
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535 ||
  !targetId ||
  !/^[a-zA-Z0-9_-]+$/.test(label ?? "")
) {
  throw Error(
    "Usage: record-resize-trace.mjs <QA CDP port> <exact target ID> <label>",
  );
}
const targets = await (
  await fetch(`http://127.0.0.1:${port}/json/list`)
).json();
const target = targets.find((t) => t.id === targetId && t.type === "page");
if (!target) throw Error("Exact QA page target is absent");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const pending = new Map();
const listeners = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(m.error) : p.resolve(m.result);
  } else for (const fn of listeners.get(m.method) ?? []) fn(m.params);
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const ev = (name) => new Promise((r) => listeners.set(name, [r]));
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw r.exceptionDetails;
  return r.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pointerPressed = false;
let pointerCaptures = 0;
let lastPointer;
let tracingActive = false;
try {
  await send("Page.enable");
  await send("Runtime.enable");
  // 页面与面板由操作者先选定；测量不切换会话、视图，也不发送模型请求。
  const env = await evaluate(
    `(()=>{const h=document.querySelector('[data-panel-resize-snap-handle]');return {dom:document.querySelectorAll('*').length,nodes:document.querySelectorAll('[data-tree-canvas-card]').length,handle:h?.getBoundingClientRect().toJSON(),buttons:[...document.querySelectorAll('button[aria-label]')].map(b=>b.getAttribute('aria-label')).filter(x=>/panel/.test(x))}})()`,
  );
  console.log(JSON.stringify({ label, env }));
  if (!env.handle) throw new Error("No right splitter");
  if ((await evaluate(`document.visibilityState`)) !== "visible") {
    ws.close();
    throw Error("QA page hidden");
  }
  const outputDirectory = await fs.mkdtemp(
    `/tmp/thinkdeepwide-resize-${label}-`,
  );

  await evaluate(
    `(()=>{const panel=document.querySelector('[data-panel-resize-snap-handle]').previousElementSibling;let grow=panel.style.flexGrow;let seq=0;let active=false;const move=()=>{if(active)seq++};const down=e=>{active=true;window.__qaResizePointerId=e.pointerId;performance.mark('qa-drag-start',{detail:{seq}})};const up=()=>{performance.mark('qa-drag-end',{detail:{seq}});active=false};const observer=new MutationObserver(()=>{const next=panel.style.flexGrow;if(next===grow)return;grow=next;if(active)performance.mark('qa-width-change',{detail:{seq,grow:Number(grow)}})});observer.observe(panel,{attributes:true,attributeFilter:['style']});window.addEventListener('pointerdown',down,true);window.addEventListener('pointermove',move,true);window.addEventListener('pointerup',up,true);window.__qaStopWidthObservation=()=>{observer.disconnect();window.removeEventListener('pointerdown',down,true);window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',up,true)}})()`,
  );
  await send("Tracing.start", {
    categories:
      "devtools.timeline,disabled-by-default-display.framedisplayed,blink.user_timing",
    transferMode: "ReturnAsStream",
  });
  tracingActive = true;
  await sleep(1000);
  await evaluate(
    `window.__perfGaps=[];window.__perfRunning=true;window.__perfPrev=null;requestAnimationFrame(function f(t){if(window.__perfPrev!==null)window.__perfGaps.push(t-window.__perfPrev);window.__perfPrev=t;if(window.__perfRunning)requestAnimationFrame(f)});`,
  );
  const x = env.handle.x + env.handle.width / 2,
    y = 400;
  for (let cycle = 0; cycle < 5; cycle++) {
    for (const dir of [1, -1]) {
      const start = dir === 1 ? x : x + 140;
      await send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: start,
        y,
      });
      await send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: start,
        y,
        button: "left",
        buttons: 1,
        clickCount: 1,
      });
      pointerPressed = true;
      lastPointer = { x: start, y };
      if (
        !(await evaluate(
          `document.querySelector('[data-panel-resize-snap-handle]').hasPointerCapture(window.__qaResizePointerId)`,
        ))
      ) {
        throw new Error("The divider must capture the active drag pointer");
      }
      pointerCaptures++;
      const deadlineStart = performance.now();
      const pendingMoves = [];
      for (let i = 1; i <= 60; i++) {
        const delay = deadlineStart + (i * 1000) / 60 - performance.now();
        if (delay > 0) await sleep(delay);
        lastPointer = { x: start + (dir * 140 * i) / 60, y };
        pendingMoves.push(
          send("Input.dispatchMouseEvent", {
            type: "mouseMoved",
            x: start + (dir * 140 * i) / 60,
            y,
            button: "left",
            buttons: 1,
          }),
        );
      }
      await Promise.all(pendingMoves);
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: start + dir * 140,
        y,
        button: "left",
        buttons: 0,
        clickCount: 1,
      });
      pointerPressed = false;
      await sleep(100);
    }
  }
  await evaluate(
    `window.__perfRunning=false;window.__qaStopWidthObservation?.()`,
  );
  const done = ev("Tracing.tracingComplete");
  await send("Tracing.end");
  tracingActive = false;
  const { stream } = await done;
  let data = "";
  for (;;) {
    const r = await send("IO.read", { handle: stream });
    data += r.data;
    if (r.eof) break;
  }
  await send("IO.close", { handle: stream });
  await fs.writeFile(`${outputDirectory}/trace.json`, data);

  const summary = await evaluate(
    `(()=>{window.__perfRunning=false;const a=window.__perfGaps.sort((a,b)=>a-b);return {visibility:document.visibilityState,frames:a.length,p50:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],max:a.at(-1),handle:document.querySelector('[data-panel-resize-snap-handle]').getBoundingClientRect().toJSON()}})()`,
  );
  await fs.writeFile(
    `${outputDirectory}/summary.json`,
    JSON.stringify({ label, env, summary, pointerCaptures }, null, 2),
  );
  if (summary.visibility !== "visible")
    throw Error("QA page became hidden; discard measurement");
  console.log(JSON.stringify({ summary, outputDirectory }));
  const shot = await send("Page.captureScreenshot", { format: "png" });
  await fs.writeFile(
    `${outputDirectory}/screenshot.png`,
    Buffer.from(shot.data, "base64"),
  );
} finally {
  if (ws.readyState === WebSocket.OPEN) {
    if (pointerPressed && lastPointer) {
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        ...lastPointer,
        button: "left",
        buttons: 0,
        clickCount: 1,
      }).catch(() => {});
    }
    await evaluate(
      "window.__perfRunning=false;window.__qaStopWidthObservation?.()",
    ).catch(() => {});
    if (tracingActive) await send("Tracing.end").catch(() => {});
  }
  ws.close();
}
