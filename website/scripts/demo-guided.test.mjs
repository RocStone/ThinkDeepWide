import test from "node:test";
import assert from "node:assert/strict";
import {
  initialDemoState,
  currentGuideStep,
  demoDraft,
  advanceGuide,
  sendFreePreset,
  completeResponses,
  responseDone,
  elapsedLabel,
} from "../demo-guided-state.js";
import { selectNode } from "../demo-state.js";
import { languageForUrl } from "../site-paths.js";

test("English and Chinese static routes share the complete guide in their selected language", () => {
  for (const [path, language] of [
    ["/", "en"],
    ["/zh/", "zh"],
    ["/privacy/", "en"],
    ["/zh/privacy/", "zh"],
  ]) {
    assert.equal(languageForUrl(`https://thinkdeepwide.com${path}`), language);
    let state = initialDemoState(),
      count = 0;
    for (let step; (step = currentGuideStep(state, language)); count++) {
      const english = currentGuideStep(state, "en");
      assert.equal(step.action, english.action);
      assert.equal(step.id, english.id);
      if (step.message) {
        assert.equal(/[\u4e00-\u9fff]/.test(step.message), language === "zh");
        assert.ok(step.messageZh, "every visible step has Chinese copy");
      }
      state = advanceGuide(
        state,
        { action: step.action, id: step.id },
        count * 1000,
      );
    }
    assert.equal(count, 17);
    assert.equal(state.visible.length, 8);
    assert.ok(responseDone(state, "notes"));
  }
});

test("guided route completes the seven existing discussions, reads L3 without L4, then gates the document behind both explanations", () => {
  let state = initialDemoState(),
    now = 1000;
  const act = (action, id) => {
    const before = state;
    state = advanceGuide(state, { action, id }, (now += 2000));
    assert.notEqual(state, before);
    assert.equal(
      state.visible.length,
      before.visible.length + (action === "send" ? 1 : 0),
    );
    assert.equal(new Set(state.visible).size, state.visible.length);
  };
  assert.equal(demoDraft(state), "root");
  act("send", "root");
  assert.ok(responseDone(state, "root"));
  act("send", "a");
  assert.ok(!responseDone(state, "a"));
  assert.equal(demoDraft(state), null);
  act("select", "root");
  act("send", "b");
  assert.ok(responseDone(state, "a"));
  assert.ok(!responseDone(state, "b"));
  act("select", "a");
  act("send", "a2");
  assert.ok(responseDone(state, "b"));
  act("select", "b");
  act("send", "b2");
  assert.ok(responseDone(state, "a2"));
  assert.ok(!responseDone(state, "b2"));
  act("select", "a2");
  assert.ok(responseDone(state, "b2"));
  assert.match(currentGuideStep(state).message, /check out another node/);
  assert.equal(demoDraft(state), null);
  act("select", "b2");
  assert.match(currentGuideStep(state).message, /^Suddenly/);
  assert.equal(currentGuideStep(state).id, "root");
  act("select", "root");
  act("send", "c");
  act("send", "c2");
  assert.deepEqual([...state.visible].sort(), [
    "a",
    "a2",
    "b",
    "b2",
    "c",
    "c2",
    "root",
  ]);
  assert.ok(state.visible.every((id) => responseDone(state, id)));
  assert.equal(state.selected, "c2");
  assert.equal(demoDraft(state), null);
  assert.deepEqual(currentGuideStep(state).groups, [
    ["a", "b", "c"],
    ["a2", "b2", "c2"],
  ]);
  act("continue");
  assert.equal(state.selected, "c2");
  assert.equal(demoDraft(state), null);
  assert.deepEqual(currentGuideStep(state).groups, [
    ["root", "a", "a2"],
    ["root", "b", "b2"],
    ["root", "c", "c2"],
  ]);
  act("continue");
  assert.equal(demoDraft(state), "notes");
  act("send", "notes");
  assert.equal(state.parents.notes, "c2");
  assert.equal(state.visible.length, 8);
  assert.ok(!responseDone(state, "notes"));
  assert.equal(demoDraft(state), null);
  act("aggregate");
  assert.ok(responseDone(state, "notes"));
  assert.equal(currentGuideStep(state), null);
  assert.equal(demoDraft(state), null);
});

test("off-route clicks and sends cannot advance or complete a pending response, even hours later", () => {
  let state = advanceGuide(
    initialDemoState(),
    { action: "send", id: "root" },
    0,
  );
  state = advanceGuide(state, { action: "send", id: "a" }, 1000);
  for (const event of [
    { action: "send", id: "a2" },
    { action: "select", id: "a" },
    { action: "continue" },
    { action: "aggregate" },
  ])
    assert.equal(advanceGuide(state, event, 7201000), state);
  assert.equal(elapsedLabel(state.responses.a, 7201000), "2h 0m 0s");
  const root = advanceGuide(state, { action: "select", id: "root" }, 7201000);
  assert.equal(root.responses.a.startedAt, 1000);
  assert.ok(!responseDone(root, "a"));
  assert.ok(responseDone(root, "root"));
});

test("clocks use elapsed time with minute/hour rollover and freeze on completion", () => {
  const response = { startedAt: 1000, completedAt: null };
  for (const [delta, expected] of [
    [0, "0s"],
    [59000, "59s"],
    [60000, "1m 0s"],
    [61000, "1m 1s"],
    [3599000, "59m 59s"],
    [3600000, "1h 0m 0s"],
    [3661000, "1h 1m 1s"],
  ])
    assert.equal(elapsedLabel(response, 1000 + delta), expected);
  assert.equal(
    elapsedLabel({ ...response, completedAt: 62000 }, 7200000),
    "1m 1s",
  );
});

test("free exploration preserves arbitrary branch order and only its final document waits for aggregation", () => {
  let state = sendFreePreset(initialDemoState("explore"), 0);
  for (const id of ["a", "b", "c"]) {
    state = sendFreePreset(selectNode(state, "root"), 100);
    assert.equal(state.selected, id);
    assert.ok(responseDone(state, id));
  }
  for (const id of ["c", "a", "b"]) {
    state = sendFreePreset(selectNode(state, id), 200);
    assert.equal(state.selected, id + "2");
    assert.ok(responseDone(state, id + "2"));
  }
  state = sendFreePreset(state, 300);
  assert.equal(state.parents.notes, "b2");
  assert.ok(!responseDone(state, "notes"));
  state = completeResponses(state, ["notes"], 400);
  assert.ok(responseDone(state, "notes"));
  assert.equal(currentGuideStep(state), null);
  const fresh = initialDemoState("guided");
  assert.deepEqual(fresh.responses, {});
  assert.deepEqual(fresh.visible, []);
  assert.equal(demoDraft(fresh), "root");
});
