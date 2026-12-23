import assert from "node:assert/strict";
import test from "node:test";
import { SidebarDragProbe } from "./sidebar-probe.js";

function createTargetWindow({ entryTypes = [] } = {}) {
  let now = 0;
  let nextFrameId = 1;
  const listeners = new Map();
  const frames = new Map();
  const cancelledFrames = [];
  const observers = [];

  class PerformanceObserver {
    static supportedEntryTypes = entryTypes;

    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      this.records = [];
      observers.push(this);
    }

    observe(options) {
      this.options = options;
    }

    takeRecords() {
      const records = this.records;
      this.records = [];
      return records;
    }

    disconnect() {
      this.disconnected = true;
    }

    deliver(entries) {
      this.callback({ getEntries: () => entries });
    }
  }

  const targetWindow = {
    PerformanceObserver,
    devicePixelRatio: 2,
    document: {
      getElementsByTagName: () => ["html", "body"],
      querySelectorAll: () => [],
    },
    innerHeight: 800,
    innerWidth: 1200,
    navigator: { userAgent: "sidebar-probe-test" },
    performance: { now: () => now },
    addEventListener(type, listener, capture) {
      const registered = listeners.get(type) ?? [];
      registered.push({ capture, listener });
      listeners.set(type, registered);
    },
    removeEventListener(type, listener, capture) {
      const registered = listeners.get(type) ?? [];
      listeners.set(
        type,
        registered.filter(
          (candidate) =>
            candidate.listener !== listener || candidate.capture !== capture,
        ),
      );
    },
    requestAnimationFrame(callback) {
      const id = nextFrameId++;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      cancelledFrames.push(id);
      frames.delete(id);
    },
  };

  return {
    cancelledFrames,
    emit(type, event) {
      for (const { listener } of listeners.get(type) ?? []) listener(event);
    },
    listenerCount(type) {
      return (listeners.get(type) ?? []).length;
    },
    observers,
    setNow(value) {
      now = value;
    },
    targetWindow,
  };
}

function handleFromIframeRealm() {
  return {
    closest(selector) {
      assert.match(selector, /data-panel-resize-snap-handle/);
      return this;
    },
    getBoundingClientRect() {
      return { height: 800, width: 12, x: 900, y: 0 };
    },
  };
}

function pointerEvent(target, overrides = {}) {
  return {
    button: 0,
    clientX: 900,
    clientY: 200,
    isTrusted: true,
    pointerId: 7,
    target,
    timeStamp: 0,
    ...overrides,
  };
}

test("starts from an iframe-realm target without relying on the outer Element", () => {
  const runtime = createTargetWindow();
  const probe = new SidebarDragProbe(runtime.targetWindow);
  const iframeRealmHandle = handleFromIframeRealm();

  runtime.setNow(100);
  probe.start();
  runtime.emit("pointerdown", pointerEvent(iframeRealmHandle));

  assert.equal(probe.snapshot().status, "recording");
  assert.equal(probe.active.handle, iframeRealmHandle);
  assert.deepEqual(probe.active.handleRect.start, {
    height: 800,
    width: 12,
    x: 900,
    y: 0,
  });
});

test("attributes late performance entries by their overlap with both drag boundaries", () => {
  const runtime = createTargetWindow({ entryTypes: ["longtask"] });
  const probe = new SidebarDragProbe(runtime.targetWindow);
  const handle = handleFromIframeRealm();

  runtime.setNow(100);
  probe.start();
  runtime.emit("pointerdown", pointerEvent(handle));
  runtime.setNow(200);
  runtime.emit("pointercancel", pointerEvent(handle));

  const observer = runtime.observers.find(
    (candidate) => candidate.options.type === "longtask",
  );
  observer.deliver([
    { duration: 30, entryType: "longtask", startTime: 90 },
    { duration: 50, entryType: "longtask", startTime: 180 },
  ]);

  const [drag] = probe.snapshot().drags;
  assert.deepEqual(drag.raw.longTask, [
    { durationMs: 20, fullDurationMs: 30, tMs: 0 },
    { durationMs: 20, fullDurationMs: 50, tMs: 80 },
  ]);
  assert.deepEqual(drag.summary.longTask, {
    count: 2,
    maxMs: 20,
    totalMs: 40,
  });
});

test("pointer cancellation and stop remove active scheduling, observers, and listeners", () => {
  const runtime = createTargetWindow({
    entryTypes: ["longtask", "long-animation-frame"],
  });
  const probe = new SidebarDragProbe(runtime.targetWindow);
  const handle = handleFromIframeRealm();

  runtime.setNow(10);
  probe.start();
  runtime.emit("pointerdown", pointerEvent(handle));
  runtime.setNow(20);
  runtime.emit("pointercancel", pointerEvent(handle));

  assert.equal(probe.snapshot().drags[0].outcome, "cancelled");
  assert.ok(runtime.cancelledFrames.length > 0);

  runtime.setNow(30);
  runtime.emit("pointerdown", pointerEvent(handle));
  probe.stop();

  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "blur",
  ]) {
    assert.equal(runtime.listenerCount(type), 0, `${type} listener remains`);
  }
  assert.ok(runtime.cancelledFrames.length > 1);
  assert.ok(runtime.observers.every((observer) => observer.disconnected));
  assert.equal(probe.closedSegments.length, 0);
  assert.equal(probe.snapshot().status, "stopped");
});
