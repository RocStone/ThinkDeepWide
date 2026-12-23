import { nodes } from "./demo-data.js";
import { responses, studyNotes } from "./demo-content.js";
import { selectNode, returnTarget } from "./demo-state.js";
import {
  initialDemoState,
  currentGuideStep,
  demoDraft,
  advanceGuide,
  sendFreePreset,
  completeResponses,
  responseDone,
  elapsedLabel,
} from "./demo-guided-state.js";
import { TreeScene } from "./demo-tree.js";
import { DemoGuide } from "./demo-guide.js";
import { tween, mix, clamp } from "./demo-motion.js";
import {
  bindNodeButton,
  createNodeSelectionQueue,
  nodeIdFromTarget,
} from "./demo-node-interaction.js";
const $ = (s) => document.querySelector(s);
let finishAggregation = null;
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const labels = {
  zh: {
    send: "发送",
    done: "已完成",
    working: "正在处理",
    cached: "缓存命中",
    uncached: "缓存未命中",
    rate: "缓存命中率",
    copy: "复制",
    copied: "已复制",
    export: "下载 Markdown",
    expand: "展开阅读",
    project: "你的项目",
    local: "本地",
    approval: "需要时确认",
    first: "点击这里发送消息",
    aggregate: "所有节点都知道其他节点在聊什么",
    aggregateBody: "Agent 可以汇总整棵树的讨论。",
    back: (title) => `回到「${title}」`,
    finished: "这一问聊完了，回到其他节点继续问。",
    complete: "可以回看任意节点，或重新开始。",
    sources: "汇总了 7 个节点的讨论",
  },
  en: {
    send: "Send",
    done: "Done",
    working: "Working",
    cached: "Cache hit",
    uncached: "Cache miss",
    rate: "Cache hit rate",
    copy: "Copy",
    copied: "Copied",
    export: "Download Markdown",
    expand: "Expand document",
    project: "your_project",
    local: "Local",
    approval: "Ask when needed",
    first: "Click here to send",
    aggregate: "Every node knows what the others are discussing",
    aggregateBody: "The agent can bring the whole tree together.",
    back: (title) => `Back to “${title}”`,
    finished:
      "This question is covered. Return to another node to keep asking.",
    complete: "Revisit any node, or start again.",
    sources: "Brings together 7 discussion nodes",
  },
};
let language = "en",
  mode = "guided",
  state = initialDemoState(),
  shell,
  tree,
  guide,
  initialized = false,
  active = true;
let controller = new AbortController(),
  busy = false,
  nodeSelection,
  initialHintDismissed = false,
  currentConversation = null,
  notesOpener,
  clockTimer;
const conversations = new Map(),
  scrollPositions = new Map();
const node = (id) => nodes.find((n) => n.id === id);
const response = (id) => responses[language][id];
const format = (n) => n.toLocaleString(language === "zh" ? "zh-CN" : "en-US");
const compact = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
function metrics(id, small = false) {
  const n = node(id),
    c = labels[language];
  const value = (number) =>
    responseDone(state, id) ? (small ? compact(number) : format(number)) : "-";
  return `<span class="cache-hit"><span>${c.cached}</span><strong>${value(n.cached)}</strong></span><span class="cache-miss"><span>${c.uncached}</span><strong>${value(n.uncached)}</strong></span>`;
}
function makeCard(id) {
  const card = document.createElement("div");
  card.className = "desktop-node";
  card.dataset.nodeCard = id;
  card.innerHTML = `<button id="demo-node-open-${id}" class="desktop-node-open" type="button" data-node="${id}" data-demo-node="${id}" data-action="select-node"><span class="desktop-node-status"><span aria-hidden="true">✓</span><span>${labels[language].done}</span></span><span class="desktop-node-title">${escape(node(id)[language].title)}</span><span class="desktop-node-summary">${escape(node(id)[language].summary)}</span></button><button id="demo-node-usage-${id}" class="desktop-node-usage" type="button" data-node="${id}" data-demo-node="${id}" data-action="select-node" aria-label="${escape(node(id)[language].title)} · ${labels[language].rate}">${metrics(id, true)}</button>`;
  card
    .querySelectorAll('[data-action="select-node"]')
    .forEach((button) => bindNodeButton(button, requestNodeSelection));
  return card;
}
function updateCard(card, id, snapshot) {
  const done = responseDone(snapshot, id);
  card.dataset.responseState = done ? "done" : "working";
  const status = card.querySelector(".desktop-node-status");
  status.firstElementChild.textContent = done ? "✓" : "";
  status.firstElementChild.classList.toggle("working-dot", !done);
  const statusText = status.lastElementChild;
  statusText.textContent = done
    ? labels[language].done
    : `${labels[language].working} ${elapsedLabel(snapshot.responses[id], performance.now())}`;
  if (done) delete statusText.dataset.elapsed;
  else statusText.dataset.elapsed = id;
  card.querySelector(".desktop-node-summary").textContent = done
    ? node(id)[language].summary
    : "";
  card.querySelector(".desktop-node-usage").innerHTML = metrics(id, true);
  card.classList.toggle("is-selected", id === snapshot.selected);
  card
    .querySelector(".desktop-node-open")
    .setAttribute("aria-pressed", String(id === snapshot.selected));
}
function getConversation(id) {
  if (conversations.has(id)) return conversations.get(id);
  const article = document.createElement("article");
  article.dataset.conversation = id;
  const c = labels[language];
  // The final answer IS the complete Markdown. No intermediary "AI helper" answer.
  const body =
    id === "notes"
      ? `<div class="document-heading"><span>▤ looped-transformer-review${language === "en" ? ".en" : ""}.md</span><div><a href="${studyNotes[language].url.replace(/^\.\//, "/")}" download>${c.export}</a><button type="button" data-action="notes">${c.expand}</button></div></div><p class="document-sources">${c.sources}</p><div class="response-prose study-document">${studyNotes[language].html}</div>`
      : `<div class="response-prose">${response(id).html.replaceAll('href="./assets/', 'href="/assets/')}</div><button class="response-copy" type="button" data-action="copy">${c.copy}</button>`;
  article.innerHTML = `<div class="desktop-user-message"><p>${escape(response(id).prompt)}</p></div><div class="desktop-working" hidden><span class="working-dot" aria-hidden="true"></span><span data-elapsed="${id}"></span></div><div class="desktop-response">${body}</div>`;
  article.hidden = true;
  $("#conversation-content").append(article);
  conversations.set(id, article);
  return article;
}
function showConversation(
  id,
  { hideAnswer = false, resetScroll = false } = {},
) {
  const content = $("#conversation-content");
  if (currentConversation !== id) {
    if (currentConversation) {
      scrollPositions.set(currentConversation, content.scrollTop);
      conversations.get(currentConversation).hidden = true;
    }
    currentConversation = id;
    if (id) getConversation(id).hidden = false;
    content.scrollTop = resetScroll ? 0 : scrollPositions.get(id) || 0;
  }
  if (id) {
    const article = getConversation(id),
      done = responseDone(state, id);
    article.querySelector(".desktop-response").hidden = hideAnswer || !done;
    article.querySelector(".desktop-working").hidden = done;
    tickClock();
  }
  if (resetScroll) content.scrollTop = 0;
}
function setupComposer() {
  const c = labels[language];
  $("#demo-composer").innerHTML =
    `<div class="desktop-input"><p id="demo-draft"></p><div class="desktop-input-bottom"><span>+ <span>GPT-6 Astra</span><span class="reasoning-label">High</span></span><button class="desktop-send" type="button" data-action="send" aria-label="${c.send}">↑</button></div></div><button class="playground-return" type="button" hidden></button><div class="desktop-composer-context"><span>▱ ${c.project}</span><span>⌘ ${c.local}</span><span>◇ ${c.approval}</span></div>`;
}
function update() {
  shell.dataset.mode = mode;
  shell.dataset.guideStep = String(state.step);
  shell.dataset.guideExplanation = String(
    currentGuideStep(state)?.action === "continue",
  );
  shell.dataset.count = state.visible.length;
  shell.dataset.selected = state.selected || "";
  $("#tree-status").textContent = state.visible.length || "";
  const preset = demoDraft(state),
    back = mode === "explore" ? returnTarget(state) : null,
    draft = $("#demo-draft"),
    c = labels[language];
  const text = preset
    ? response(preset).prompt
    : mode === "guided" && currentGuideStep(state)
      ? ""
      : back
        ? c.finished
        : c.complete;
  if (draft.textContent !== text) {
    draft.textContent = text;
    draft.scrollTop = 0;
  }
  draft.className = preset ? "has-draft" : "input-placeholder";
  $(".desktop-send").disabled = !preset;
  $(".desktop-send").dataset.preset = preset || "";
  const returnButton = $(".playground-return");
  returnButton.hidden = !back || Boolean(preset);
  returnButton.disabled = !back;
  if (back) {
    returnButton.textContent = `← ${c.back(node(back)[language].title)}`;
    returnButton.dataset.node = back;
  }
  $("#reset-demo").disabled = !state.visible.length;
  document
    .querySelectorAll("[data-zoom]")
    .forEach(
      (button) =>
        (button.disabled =
          !state.visible.length || Boolean(currentGuideStep(state))),
    );
  const usage = $("#conversation-usage");
  usage.hidden = !state.selected;
  if (state.selected) {
    const n = node(state.selected),
      rate = responseDone(state, state.selected)
        ? `${((100 * n.cached) / (n.cached + n.uncached)).toFixed(2)}%`
        : "-";
    usage.innerHTML = `${metrics(state.selected)}<span class="cache-rate"><strong>${rate}</strong><span>${c.rate}</span></span>`;
  }
  tree.update(state);
  updateModeSwitch();
  updateClock();
}
function firstHint() {
  if (mode === "guided") {
    refreshGuide();
    return;
  }
  if (active && !initialHintDismissed && !state.visible.length)
    void guide.show('[data-action="send"]', labels[language].first);
}
function tickClock() {
  const now = performance.now();
  shell.querySelectorAll("[data-elapsed]").forEach((el) => {
    const runtime = state.responses[el.dataset.elapsed];
    if (runtime?.status === "working")
      el.textContent = `${labels[language].working} ${elapsedLabel(runtime, now)}`;
  });
}
function updateClock() {
  clearInterval(clockTimer);
  tickClock();
  if (
    active &&
    Object.values(state.responses).some((r) => r.status === "working")
  )
    clockTimer = setInterval(tickClock, 250);
}
function updateModeSwitch() {
  const control = $("#demo-mode-switch");
  control.hidden = false;
  control.querySelectorAll("[data-demo-mode]").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.demoMode === mode),
    );
  });
}
function refreshGuide() {
  if (!active) return;
  const step = currentGuideStep(state, language);
  if (!step) {
    if (mode === "guided") guide.hide();
    return;
  }
  if (step.groups) {
    void guide.showGroups(step.groups, step.message, step.orientation);
  } else if (step.action === "send" || step.action === "select") {
    const target =
      step.action === "send"
        ? '[data-action="send"]'
        : `#demo-node-open-${step.id}`;
    void guide.show(target, step.message, "", { pointerOnly: !step.message });
    $("#demo-announcement").textContent =
      step.message || `Select ${node(step.id)[language].title}`;
  }
}
function frameGuidedDemo() {
  if (mode !== "guided") return;
  frameDemo({ onlyIfClipped: true });
}
export function frameDemo({
  behavior = "instant",
  onlyIfClipped = false,
} = {}) {
  if (!shell) return;
  const rect = shell.getBoundingClientRect();
  const headerHeight = $(".site-header")?.getBoundingClientRect().height || 0;
  const topInset = headerHeight + 16;
  const bottomInset = 16;
  if (
    onlyIfClipped &&
    rect.top >= topInset &&
    rect.bottom <= innerHeight - bottomInset
  )
    return;
  const availableHeight = innerHeight - topInset - bottomInset;
  const targetTop = topInset + Math.max(0, (availableHeight - rect.height) / 2);
  window.scrollTo({
    top: scrollY + rect.top - targetTop,
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : behavior,
  });
}
async function run(operation) {
  if (busy || !active) return;
  controller.abort();
  controller = new AbortController();
  const signal = controller.signal;
  busy = true;
  shell.setAttribute("aria-busy", "true");
  shell.dataset.moving = "true";
  try {
    await operation(signal);
    signal.throwIfAborted();
  } catch (error) {
    if (error.name !== "AbortError") {
      console.error("Playground action failed", error);
      reset();
    }
  } finally {
    if (!signal.aborted) {
      busy = false;
      shell.setAttribute("aria-busy", "false");
      shell.dataset.moving = "false";
      nodeSelection?.flush();
      if (mode === "guided") refreshGuide();
    }
  }
}
async function send(signal) {
  const next =
    mode === "guided"
      ? advanceGuide(
          state,
          { action: "send", id: demoDraft(state) },
          performance.now(),
        )
      : sendFreePreset(state, performance.now());
  if (next === state) return;
  frameGuidedDemo();
  initialHintDismissed = true;
  guide.hide();
  state = next;
  const aggregate = state.selected === "notes";
  update();
  showConversation(state.selected, {
    hideAnswer: aggregate,
    resetScroll: true,
  });
  await tree.move(state, { pose: "fit", duration: 380 }, signal);
  if (aggregate) {
    shell.dataset.aggregating = "true";
    const c = labels[language];
    await Promise.all([
      aggregateReferences(signal),
      guide.show(
        '[data-node-card="notes"] .desktop-node-open',
        c.aggregate,
        c.aggregateBody,
        { pointer: mode === "guided" },
      ),
    ]);
    signal.throwIfAborted();
    guide.hide();
    shell.dataset.aggregating = "false";
    state =
      mode === "guided"
        ? advanceGuide(state, { action: "aggregate" }, performance.now())
        : completeResponses(state, ["notes"], performance.now());
    update();
    showConversation("notes", { resetScroll: true });
    const content = $("#conversation-content"),
      answer = getConversation("notes").querySelector(".desktop-response");
    // Scroll this pane to the beginning of the document, never the outer page.
    content.scrollTop +=
      answer.getBoundingClientRect().top -
      content.getBoundingClientRect().top -
      16;
  }
  $("#demo-announcement").textContent = aggregate
    ? labels[language].sources
    : node(state.selected)[language].title;
}
async function aggregateReferences(signal) {
  if (mode !== "guided") return tree.references(signal);
  const finishController = new AbortController();
  const finish = () => {
    finishController.abort();
    guide.hide();
    if (finishAggregation === finish) finishAggregation = null;
  };
  finishAggregation = finish;
  try {
    await tree.references(signal, { finishSignal: finishController.signal });
  } finally {
    if (finishAggregation === finish) finishAggregation = null;
  }
}
function select(id) {
  const step = currentGuideStep(state);
  const next = step
    ? advanceGuide(state, { action: "select", id }, performance.now())
    : selectNode(state, id);
  if (next === state) return;
  frameGuidedDemo();
  state = next;
  guide.hide();
  showConversation(state.selected);
  update();
  // Looking at history does not move the camera, open an inspector or create anything.
  tree.applyCamera();
  if (mode === "guided") refreshGuide();
}
function requestNodeSelection(id) {
  const step = currentGuideStep(state);
  if (step && (step.action !== "select" || step.id !== id)) return false;
  if (nodeSelection) return nodeSelection.request(id);
  select(id);
  return true;
}
function populateNotes() {
  const c = labels[language];
  $("#notes-dialog .file-label").textContent =
    `looped-transformer-review${language === "en" ? ".en" : ""}.md`;
  $("#notes-content").innerHTML = studyNotes[language].html;
  $("#notes-content h1").id = "notes-title";
  $("#download-notes").href = studyNotes[language].url.replace(/^\.\//, "/");
  $("#download-notes").download =
    `looped-transformer-review${language === "en" ? ".en" : ""}.md`;
  $("#download-notes span[data-i18n]").textContent = c.export;
}
function reset() {
  finishAggregation = null;
  controller.abort();
  controller = new AbortController();
  guide.hide();
  busy = false;
  nodeSelection?.clear();
  clearInterval(clockTimer);
  state = initialDemoState(mode);
  currentConversation = null;
  conversations.clear();
  scrollPositions.clear();
  shell.dataset.aggregating = "false";
  shell.dataset.moving = "false";
  shell.setAttribute("aria-busy", "false");
  $("#conversation-content").replaceChildren();
  $("#conversation-usage").replaceChildren();
  tree.reset();
  setupComposer();
  update();
  if (active)
    void tree.move(state, { duration: 0 }, controller.signal).then(firstHint);
}
export function mountDemo(initialLanguage) {
  if (initialized) return;
  initialized = true;
  language = initialLanguage;
  mode = "guided";
  shell = $("#interactive-demo");
  nodeSelection = createNodeSelectionQueue({
    isBusy: () => busy,
    isVisible: (id) => state.visible.includes(id),
    onSelect: select,
  });
  tree = new TreeScene(shell, makeCard, updateCard);
  guide = new DemoGuide(shell);
  // Capture the explanation click before any direct node handler receives it.
  shell.addEventListener(
    "click",
    (event) => {
      if (event.target.closest("#reset-demo, [data-demo-mode]")) return;
      if (finishAggregation) {
        event.preventDefault();
        event.stopImmediatePropagation();
        finishAggregation();
        return;
      }
      if (currentGuideStep(state)?.action !== "continue") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (busy) return;
      state = advanceGuide(state, { action: "continue" }, performance.now());
      update();
      refreshGuide();
    },
    true,
  );
  shell.addEventListener("keydown", (event) => {
    if (
      finishAggregation &&
      ["Enter", " "].includes(event.key) &&
      !event.target.closest("#reset-demo, [data-demo-mode]")
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      finishAggregation();
      return;
    }
    if (
      currentGuideStep(state)?.action !== "continue" ||
      !["Enter", " "].includes(event.key)
    )
      return;
    if (event.target.closest("#reset-demo, [data-demo-mode]")) return;
    event.preventDefault();
    if (busy) return;
    state = advanceGuide(state, { action: "continue" }, performance.now());
    update();
    refreshGuide();
  });
  shell.addEventListener("click", (event) => {
    const t = event.target.closest("button,a");
    if (!t || t.id === "reset-demo") return;
    if (t.dataset.demoMode) {
      if (mode !== t.dataset.demoMode) {
        mode = t.dataset.demoMode;
        reset();
      }
      return;
    }
    const targetNode = nodeIdFromTarget(t);
    if (targetNode) {
      // Tree buttons handle selection directly; keep bubbling for recorders.
      if (t.dataset.action !== "select-node") requestNodeSelection(targetNode);
      return;
    }
    if (busy) {
      event.preventDefault();
      return;
    }
    if (t.dataset.action === "send") {
      void run(send);
      return;
    }
    if (t.dataset.action === "notes") {
      notesOpener = t;
      populateNotes();
      $("#notes-dialog").showModal();
      return;
    }
    if (t.dataset.action === "copy") {
      navigator.clipboard
        .writeText(response(state.selected).markdown)
        .then(() => (t.textContent = labels[language].copied))
        .catch(() => {});
      return;
    }
    if (t.dataset.zoom)
      void run(async (signal) => {
        if (t.dataset.zoom === "fit") {
          await tree.move(state, { pose: "fit", duration: 250 }, signal);
          return;
        }
        const from = { ...tree.camera },
          scale = clamp(
            from.scale * (t.dataset.zoom === "in" ? 1.2 : 1 / 1.2),
            0.2,
            1.8,
          );
        const to = {
          scale,
          x:
            tree.map.clientWidth / 2 -
            ((tree.map.clientWidth / 2 - from.x) * scale) / from.scale,
          y:
            tree.map.clientHeight / 2 -
            ((tree.map.clientHeight / 2 - from.y) * scale) / from.scale,
        };
        await tween(
          200,
          (p) => {
            tree.camera = {
              x: mix(from.x, to.x, p),
              y: mix(from.y, to.y, p),
              scale: mix(from.scale, scale, p),
            };
            tree.applyCamera();
          },
          signal,
        );
      });
  });
  let drag;
  tree.map.addEventListener("pointerdown", (e) => {
    if (
      busy ||
      currentGuideStep(state) ||
      !state.visible.length ||
      e.target.closest("button")
    )
      return;
    drag = { x: e.clientX, y: e.clientY, camera: { ...tree.camera } };
    tree.map.setPointerCapture(e.pointerId);
  });
  tree.map.addEventListener("pointermove", (e) => {
    if (!drag) return;
    tree.camera.x = drag.camera.x + e.clientX - drag.x;
    tree.camera.y = drag.camera.y + e.clientY - drag.y;
    tree.applyCamera();
  });
  tree.map.addEventListener("pointerup", () => (drag = null));
  tree.map.addEventListener("pointercancel", () => (drag = null));
  $("#reset-demo").addEventListener("click", reset);
  $("#close-notes").addEventListener("click", () => $("#notes-dialog").close());
  $("#notes-dialog").addEventListener(
    "close",
    () =>
      notesOpener?.isConnected && notesOpener.focus({ preventScroll: true }),
  );
  let resizeTimer,
    lastSize = `${shell.clientWidth}:${tree.map.clientHeight}`;
  new ResizeObserver(() => {
    const size = `${shell.clientWidth}:${tree.map.clientHeight}`;
    if (size === lastSize) return;
    lastSize = size;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (active && !busy) {
        guide.hide();
        void tree
          .move(state, { duration: 0 }, controller.signal)
          .then(firstHint);
      }
    }, 120);
  }).observe(tree.map);
  reset();
}
export function setDemoLanguage(next) {
  if (next === language) return;
  language = next;
  mode = "guided";
  if (initialized) {
    if ($("#notes-dialog").open) populateNotes();
    reset();
  }
}
export function setDemoActive(next) {
  if (active === next) return;
  active = next;
  if (!initialized) return;
  if (!active) {
    $("#notes-dialog").close();
    reset();
  } else {
    void tree.move(state, { duration: 0 }, controller.signal).then(firstHint);
  }
}
