import test from "node:test";
import assert from "node:assert/strict";
import {
  initialState,
  nextPreset,
  sendPreset,
  selectNode,
  returnTarget,
  pathTo,
  totalUsage,
  parents,
} from "../demo-state.js";
import { nodes } from "../demo-data.js";
import {
  bindNodeButton,
  createNodeSelectionQueue,
  nodeIdFromTarget,
} from "../demo-node-interaction.js";

test("the playground starts empty with only one locked question; selecting a node never creates replies", () => {
  const initial = initialState();
  assert.deepEqual(initial.visible, []);
  assert.equal(initial.selected, null);
  assert.equal(nextPreset(initial), "root");
  assert.equal(selectNode(initial, "b"), initial);
  const root = sendPreset(initial);
  assert.deepEqual(root.visible, ["root"]);
  assert.equal(nextPreset(root), "a");
  const first = sendPreset(root);
  assert.deepEqual(first.visible, ["root", "a"]);
  const revisit = selectNode(first, "root");
  assert.deepEqual(revisit.visible, first.visible);
  assert.equal(revisit.parents, first.parents);
  assert.equal(nextPreset(revisit), "b");
  const second = sendPreset(revisit);
  assert.deepEqual(second.visible, ["root", "a", "b"]);
  assert.equal(second.parents.b, "root");
  assert.equal(nextPreset(second), "b2");
  assert.ok(!("running" in second));
  assert.ok(!("stage" in second));
});

test("each send creates exactly one new node; completed branches offer a way back without forcing it", () => {
  let state = initialState();
  for (const expected of ["root", "a", "a2"]) {
    assert.equal(nextPreset(state), expected);
    state = sendPreset(state);
  }
  assert.equal(nextPreset(state), null);
  assert.equal(sendPreset(state), state);
  assert.equal(returnTarget(state), "root");
  const visible = [...state.visible];
  state = selectNode(state, "root");
  assert.deepEqual(state.visible, visible);
  assert.equal(nextPreset(state), "b");
  assert.deepEqual(initialState().visible, []);
});

test("users can finish the branches in any order; one final document joins all seven actual discussions", () => {
  for (const order of [
    ["a", "b", "c"],
    ["a", "c", "b"],
    ["b", "a", "c"],
    ["b", "c", "a"],
    ["c", "a", "b"],
    ["c", "b", "a"],
  ]) {
    let state = initialState();
    // Open each root-level question, then choose any branch to continue.
    state = sendPreset(state);
    for (const id of ["a", "b", "c"]) {
      state = selectNode(state, "root");
      assert.equal(nextPreset(state), id);
      state = sendPreset(state);
    }
    for (const [index, id] of order.entries()) {
      state = selectNode(state, id);
      assert.equal(nextPreset(state), id + "2");
      state = sendPreset(state);
      assert.equal(nextPreset(state), index === 2 ? "notes" : null);
    }
    const last = state.selected;
    state = sendPreset(state);
    assert.equal(state.selected, "notes");
    assert.equal(state.parents.notes, last);
    assert.equal(state.visible.length, 8);
    assert.equal(new Set(state.visible).size, 8);
    assert.equal(nextPreset(state), null);
    assert.equal(sendPreset(state), state);
    for (const id of state.visible)
      assert.equal(nextPreset(selectNode(state, id)), null);
  }
});

test("recorded usage distinguishes a single node from its ancestor path without counting sibling branches", () => {
  assert.deepEqual(pathTo("b2"), ["root", "b", "b2"]);
  assert.deepEqual(totalUsage(nodes, ["b2"]), {
    cached: 90496,
    uncached: 392,
    helper: 1531,
  });
  assert.deepEqual(totalUsage(nodes, pathTo("b2")), {
    cached: 189696,
    uncached: 13449,
    helper: 5256,
  });
  assert.equal(((90496 / (90496 + 392)) * 100).toFixed(2), "99.57");
  assert.deepEqual(pathTo("missing"), []);
});
test("both languages share the same source nodes, relationships and usage", () => {
  assert.equal(nodes.length, 8);
  assert.equal(new Set(nodes.map((n) => n.id)).size, 8);
  for (const n of nodes) {
    assert.equal(n.parent, parents[n.id]);
    for (const lang of ["zh", "en"])
      for (const key of ["title", "prompt", "summary"])
        assert.ok(n[lang][key].length);
    for (const key of ["cached", "uncached", "helper"])
      assert.ok(Number.isSafeInteger(n[key]) && n[key] >= 0);
  }
});

test("a replayed node click during Send is queued instead of being dropped", () => {
  let busy = true;
  const selected = [];
  const queue = createNodeSelectionQueue({
    isBusy: () => busy,
    isVisible: (id) => id === "root",
    onSelect: (id) => selected.push(id),
  });
  const listeners = new Map();
  const button = {
    dataset: { demoNode: "root", node: "root" },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
  };
  bindNodeButton(button, queue.request);
  let stopped = false;
  listeners.get("click")({
    stopPropagation() {
      stopped = true;
    },
  });

  assert.equal(stopped, false);
  assert.equal(nodeIdFromTarget(button), "root");
  assert.deepEqual(selected, []);
  assert.equal(queue.pending, "root");

  busy = false;
  assert.equal(queue.flush(), "root");
  assert.deepEqual(selected, ["root"]);
  assert.equal(queue.pending, null);
});

test("the walkthrough publishes full bilingual replies and complete readable notes", async () => {
  const { responses, studyNotes } = await import("../demo-content.js");
  const { readFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const expected = {
    zh: "b9724e86608dd5c79938a398ee8ed13be480bc7cee5c5d4354917a446190efd4",
    en: "5b8b187bb0316e1965645d23d63a9aaed872077600a9ca60a516f73dd131e949",
  };
  for (const lang of ["zh", "en"]) {
    assert.deepEqual(
      Object.keys(responses[lang]),
      nodes.map((n) => n.id),
    );
    for (const item of Object.values(responses[lang])) {
      assert.ok(item.markdown.length > 700 && item.prompt.length > 10);
      assert.ok(Number.isFinite(item.elapsed) && item.elapsed > 0);
      assert.ok(!/style=|<script|\/Users\//.test(item.html));
    }
    assert.ok(
      responses[lang].root.html.includes("<pre>") &&
        responses[lang].root.html.includes("<table>"),
    );
    assert.ok(
      studyNotes[lang].html.includes("<table>") &&
        studyNotes[lang].html.length > 7000,
    );
    const bytes = await readFile(
      new URL("../" + studyNotes[lang].url, import.meta.url),
    );
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      expected[lang],
    );
    assert.ok(responses[lang].notes.html.includes(studyNotes[lang].url));
  }
});

test("growing layouts keep parent edges attached, never overlap cards, and preserve the previous first frame", async () => {
  const { layoutFor } = await import("../demo-tree.js");
  const { interpolateLayout } = await import("../demo-motion.js");
  const { canvasRectsOverlap } = await import("../demo-layout.js");
  const order = ["root", "a", "b", "c", "a2", "b2", "c2", "notes"];
  for (let count = 2; count <= order.length; count++) {
    const before = layoutFor(order.slice(0, count - 1));
    const after = layoutFor(order.slice(0, count));
    const start = interpolateLayout(before.nodes, after.nodes, 0);
    const end = interpolateLayout(before.nodes, after.nodes, 1);
    for (const [id, rect] of before.nodes)
      assert.deepEqual(start.get(id), rect);
    assert.deepEqual(end, after.nodes);
    for (const p of [0, 0.2, 0.5, 0.8, 1]) {
      const positions = [
        ...interpolateLayout(before.nodes, after.nodes, p).values(),
      ];
      for (let i = 0; i < positions.length; i++)
        for (let j = i + 1; j < positions.length; j++)
          assert.equal(canvasRectsOverlap(positions[i], positions[j]), false);
    }
    for (const edge of after.edges) {
      const parent = after.nodes.get(edge.parentId),
        child = after.nodes.get(edge.childId);
      assert.deepEqual(edge.from, {
        x: parent.x + parent.width / 2,
        y: parent.y + parent.height,
      });
      assert.deepEqual(edge.to, { x: child.x + child.width / 2, y: child.y });
    }
  }
});

test("Remotion guide routes avoid both highlighted controls and callout cards", async () => {
  const { routeLeader } = await import("../demo-route.js");
  const target = { x: 410, y: 530, w: 41, h: 41 };
  const box = { x: 210, y: 300, w: 220, h: 100 };
  const obstacle = { x: 440, y: 380, w: 60, h: 80 };
  const route = routeLeader(target, box, [obstacle]);
  const inside = (p, r) =>
    p.x > r.x + 0.1 &&
    p.x < r.x + r.w - 0.1 &&
    p.y > r.y + 0.1 &&
    p.y < r.y + r.h - 0.1;
  for (let i = 1; i < 100; i++)
    for (const rect of [target, box, obstacle])
      assert.equal(inside(route.point(i / 100), rect), false);
});

test("reset aborts an in-flight frame and prevents old animation callbacks", async () => {
  const original = {
    matchMedia: globalThis.matchMedia,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  const frames = new Map();
  let next = 0,
    paints = 0;
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++next, callback);
    return next;
  };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  try {
    const { tween } = await import("../demo-motion.js");
    const controller = new AbortController();
    const pending = tween(850, () => paints++, controller.signal);
    assert.equal(frames.size, 1);
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(frames.size, 0);
    assert.equal(paints, 1);
    globalThis.matchMedia = () => ({ matches: true });
    let final;
    await tween(850, (p, time) => {
      final = [p, time];
    });
    assert.deepEqual(final, [1, 850]);
    assert.equal(frames.size, 0);
  } finally {
    for (const [name, value] of Object.entries(original))
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
  }
});
