const HANDLE_SELECTOR = [
  '[data-testid="app-sidebar-resize-handle"]',
  "[data-sidebar-resize-handle]",
  "[data-panel-resize-handle]",
  "[data-panel-resize-snap-handle]",
  "[data-panel-resize-hit-target]",
].join(", ");

const TREE_NODE_SELECTOR = "[data-tree-canvas-card]";

function round(value) {
  return Math.round(value * 100) / 100;
}

function percentile(values, percent) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.ceil((percent / 100) * sorted.length) - 1;
  return round(sorted[Math.max(0, index)]);
}

function distribution(values) {
  if (values.length === 0) {
    return { count: 0, p50: null, p95: null, max: null };
  }
  return {
    count: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: round(Math.max(...values)),
  };
}

function durationSummary(entries) {
  if (entries === null) return null;
  const durations = entries.map((entry) => entry.durationMs);
  return {
    count: entries.length,
    totalMs: round(durations.reduce((total, duration) => total + duration, 0)),
    maxMs: durations.length === 0 ? null : round(Math.max(...durations)),
  };
}

function supportsEntryType(targetWindow, type) {
  return (
    typeof targetWindow.PerformanceObserver === "function" &&
    Array.isArray(targetWindow.PerformanceObserver.supportedEntryTypes) &&
    targetWindow.PerformanceObserver.supportedEntryTypes.includes(type)
  );
}

function usableEventAge(targetWindow, eventTimestamp) {
  if (!Number.isFinite(eventTimestamp)) return null;
  const age = targetWindow.performance.now() - eventTimestamp;
  // Safari historically exposed epoch-based Event.timeStamp values. They do
  // not share performance.now()'s clock, so reporting them would be false.
  return age >= 0 && age < 60_000 ? round(age) : null;
}

function resizeHandleFromTarget(target) {
  // `target` belongs to the measured iframe's realm, so it cannot be checked
  // with the outer page's Element constructor.
  return (
    target !== null &&
    typeof target.closest === "function" &&
    target.closest(HANDLE_SELECTOR)
  );
}

function rectFromElement(element) {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return {
    x: round(rect.x),
    y: round(rect.y),
    width: round(rect.width),
    height: round(rect.height),
  };
}

function matchingPointer(active, event) {
  return (
    active.pointerId === null ||
    event.pointerId === undefined ||
    event.pointerId === active.pointerId
  );
}

function entryIntersection(entry, segment) {
  const entryStartMs = entry.startTime;
  const entryDurationMs = Math.max(0, entry.duration);
  const segmentEndMs = segment.endMs ?? Infinity;
  if (entryDurationMs === 0) {
    return entryStartMs >= segment.startMs && entryStartMs < segmentEndMs
      ? { durationMs: 0, startMs: entryStartMs }
      : null;
  }

  const entryEndMs = entryStartMs + entryDurationMs;
  if (entryStartMs >= segmentEndMs || entryEndMs <= segment.startMs) {
    return null;
  }
  const startMs = Math.max(entryStartMs, segment.startMs);
  return {
    durationMs: Math.max(0, Math.min(entryEndMs, segmentEndMs) - startMs),
    startMs,
  };
}

/**
 * Records measurements only while a user drags an existing sidebar or panel
 * splitter. It neither dispatches input nor reads text, values, or app data.
 */
export class SidebarDragProbe {
  constructor(targetWindow, onUpdate = () => {}) {
    this.window = targetWindow;
    this.document = targetWindow.document;
    this.onUpdate = onUpdate;
    this.startedAt = null;
    this.active = null;
    this.drags = [];
    this.observers = [];
    this.entrySupport = { longtask: null, "long-animation-frame": null };
    this.closedSegments = [];
    this.running = false;
    this.nextId = 1;
    this.onMouseDown = this.onMouseDown.bind(this);
    this.onMouseMove = this.onMouseMove.bind(this);
    this.onMouseUp = this.onMouseUp.bind(this);
    this.onPointerCancel = this.onPointerCancel.bind(this);
    this.onBlur = this.onBlur.bind(this);
    this.onPerformanceEntries = this.onPerformanceEntries.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.startedAt = this.window.performance.now();
    this.window.addEventListener("pointerdown", this.onMouseDown, true);
    this.window.addEventListener("pointermove", this.onMouseMove, true);
    this.window.addEventListener("pointerup", this.onMouseUp, true);
    this.window.addEventListener("pointercancel", this.onPointerCancel, true);
    this.window.addEventListener("blur", this.onBlur);
    this.startObservers();
    this.emit();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.window.removeEventListener("pointerdown", this.onMouseDown, true);
    this.window.removeEventListener("pointermove", this.onMouseMove, true);
    this.window.removeEventListener("pointerup", this.onMouseUp, true);
    this.window.removeEventListener(
      "pointercancel",
      this.onPointerCancel,
      true,
    );
    this.window.removeEventListener("blur", this.onBlur);
    this.finishActive("stopped");
    this.takeObserverRecords();
    this.stopObservers();
    this.closedSegments = [];
    this.emit();
  }

  snapshot() {
    return {
      schemaVersion: 1,
      status: this.running ? (this.active ? "recording" : "armed") : "stopped",
      measurementNotes: {
        rafGapMs:
          "rAF callback interval; it is not presented-frame or dropped-frame evidence.",
        pointermoveEventAgeMs:
          "Time from Event.timeStamp to this listener; it is not input-to-paint latency.",
        longAnimationFrame:
          "Entries come from the measured iframe's renderer. API support means this probe can observe those entries, not that it observes every compositor or GPU delay.",
      },
      apiSupport: {
        requestAnimationFrame:
          typeof this.window.requestAnimationFrame === "function",
        eventTimestamp: true,
        longTask: this.entrySupport.longtask,
        longAnimationFrame: this.entrySupport["long-animation-frame"],
      },
      userAgent: this.window.navigator.userAgent,
      drags: this.drags,
    };
  }

  startObservers() {
    for (const type of ["longtask", "long-animation-frame"]) {
      this.entrySupport[type] = null;
      if (!supportsEntryType(this.window, type)) continue;
      try {
        const observer = new this.window.PerformanceObserver(
          this.onPerformanceEntries,
        );
        observer.observe({ type, buffered: false });
        this.observers.push(observer);
        this.entrySupport[type] = true;
      } catch {
        // Browser support may report a type but reject its observer options.
      }
    }
  }

  stopObservers() {
    for (const observer of this.observers) observer.disconnect();
    this.observers = [];
  }

  takeObserverRecords() {
    for (const observer of this.observers) {
      for (const entry of observer.takeRecords()) {
        this.recordPerformanceEntry(entry);
      }
    }
  }

  sampleEnvironment() {
    return {
      viewport: {
        width: this.window.innerWidth,
        height: this.window.innerHeight,
        devicePixelRatio: this.window.devicePixelRatio,
      },
      domElementCount: this.document.getElementsByTagName("*").length,
      treeNodeCount: this.document.querySelectorAll(TREE_NODE_SELECTOR).length,
    };
  }

  onMouseDown(event) {
    if (
      !this.running ||
      event.button !== 0 ||
      event.isTrusted === false ||
      !resizeHandleFromTarget(event.target)
    ) {
      return;
    }
    this.finishActive("interrupted");
    const now = this.window.performance.now();
    const handle = resizeHandleFromTarget(event.target);
    const longTask = this.entrySupport.longtask === true ? [] : null;
    const longAnimationFrame =
      this.entrySupport["long-animation-frame"] === true ? [] : null;
    this.active = {
      id: this.nextId++,
      outcome: "dragging",
      startMs: now,
      endMs: null,
      mouseUpMs: null,
      pointer: {
        start: { x: event.clientX, y: event.clientY },
        end: null,
      },
      handleRect: { start: rectFromElement(handle), end: null },
      handle,
      pointerId: event.pointerId ?? null,
      start: this.sampleEnvironment(),
      end: null,
      raw: {
        raf: [],
        pointermove: [],
        longTask,
        longAnimationFrame,
      },
      previousRafMs: null,
      rafId: null,
      tailFramesRemaining: null,
    };
    this.scheduleFrame();
    this.emit();
  }

  onMouseMove(event) {
    const active = this.active;
    if (!this.running || !active || event.isTrusted === false) return;
    if (!matchingPointer(active, event)) return;
    const now = this.window.performance.now();
    active.raw.pointermove.push({
      tMs: round(now - active.startMs),
      ageMs: usableEventAge(this.window, event.timeStamp),
    });
    active.pointer.end = { x: event.clientX, y: event.clientY };
  }

  onMouseUp(event) {
    const active = this.active;
    if (
      !this.running ||
      !active ||
      event.button !== 0 ||
      event.isTrusted === false ||
      !matchingPointer(active, event)
    ) {
      return;
    }
    if (active.tailFramesRemaining !== null) return;
    active.mouseUpMs = this.window.performance.now();
    active.pointer.end = { x: event.clientX, y: event.clientY };
    active.handleRect.end = rectFromElement(active.handle);
    active.outcome = "completed";
    active.tailFramesRemaining = 2;
    this.emit();
  }

  onPointerCancel(event) {
    const active = this.active;
    if (
      !this.running ||
      !active ||
      event.isTrusted === false ||
      !matchingPointer(active, event)
    ) {
      return;
    }
    active.pointer.end = { x: event.clientX, y: event.clientY };
    this.finishActive("cancelled");
    this.emit();
  }

  onBlur() {
    this.finishActive("blurred");
    this.emit();
  }

  scheduleFrame() {
    const active = this.active;
    if (!active || typeof this.window.requestAnimationFrame !== "function") {
      return;
    }
    active.rafId = this.window.requestAnimationFrame((now) => {
      if (this.active !== active) return;
      if (active.previousRafMs !== null) {
        active.raw.raf.push({
          tMs: round(now - active.startMs),
          gapMs: round(now - active.previousRafMs),
        });
      }
      active.previousRafMs = now;
      if (active.tailFramesRemaining !== null) {
        active.tailFramesRemaining -= 1;
        if (active.tailFramesRemaining === 0) {
          this.finishActive("completed");
          this.emit();
          return;
        }
      }
      this.scheduleFrame();
    });
  }

  onPerformanceEntries(list) {
    for (const entry of list.getEntries()) {
      this.recordPerformanceEntry(entry);
    }
    this.emit();
  }

  recordPerformanceEntry(entry) {
    if (!Number.isFinite(entry.startTime) || !Number.isFinite(entry.duration)) {
      return;
    }
    const segments = [
      ...this.closedSegments,
      ...(this.active === null ? [] : [this.active]),
    ];
    for (const segment of segments) {
      const destination =
        entry.entryType === "longtask"
          ? segment.raw.longTask
          : entry.entryType === "long-animation-frame"
            ? segment.raw.longAnimationFrame
            : null;
      if (destination === null) continue;
      const intersection = entryIntersection(entry, segment);
      if (intersection === null) continue;
      destination.push({
        tMs: round(intersection.startMs - segment.startMs),
        durationMs: round(intersection.durationMs),
        fullDurationMs: round(entry.duration),
        ...(entry.entryType === "long-animation-frame"
          ? {
              blockingDurationMs: round(entry.blockingDuration ?? 0),
              renderStartOffsetMs:
                entry.renderStart > 0
                  ? round(entry.renderStart - entry.startTime)
                  : null,
              styleAndLayoutStartOffsetMs:
                entry.styleAndLayoutStart > 0
                  ? round(entry.styleAndLayoutStart - entry.startTime)
                  : null,
              scripts: Array.from(entry.scripts ?? [], (script) => ({
                source: script.sourceURL?.split("?")[0] ?? "",
                function: script.sourceFunctionName ?? "",
                invoker: script.invoker ?? "",
                durationMs: round(script.duration),
                forcedStyleAndLayoutDurationMs: round(
                  script.forcedStyleAndLayoutDuration ?? 0,
                ),
              })),
            }
          : {}),
      });
      if (segment.result) {
        segment.result.summary = this.summarize(segment.raw);
      }
    }
  }

  summarize(raw) {
    return {
      rafGapMs: distribution(raw.raf.map((sample) => sample.gapMs)),
      pointermoveEventAgeMs: distribution(
        raw.pointermove
          .map((sample) => sample.ageMs)
          .filter((age) => age !== null),
      ),
      longTask: durationSummary(raw.longTask),
      longAnimationFrame: durationSummary(raw.longAnimationFrame),
    };
  }

  finishActive(outcome) {
    const active = this.active;
    if (!active) return;
    const endMs = this.window.performance.now();
    active.endMs = endMs;
    this.takeObserverRecords();
    if (
      active.rafId !== null &&
      typeof this.window.cancelAnimationFrame === "function"
    ) {
      this.window.cancelAnimationFrame(active.rafId);
    }
    active.rafId = null;
    active.outcome = outcome;
    if (active.handleRect.end === null) {
      active.handleRect.end = rectFromElement(active.handle);
    }
    active.end = this.sampleEnvironment();
    const result = {
      id: active.id,
      outcome: active.outcome,
      startOffsetMs: round(active.startMs - this.startedAt),
      durationMs: round(endMs - active.startMs),
      mouseUpOffsetMs:
        active.mouseUpMs === null
          ? null
          : round(active.mouseUpMs - active.startMs),
      pointer: active.pointer,
      handleRect: active.handleRect,
      environment: { start: active.start, end: active.end },
      raw: active.raw,
      summary: this.summarize(active.raw),
    };
    active.result = result;
    this.drags.push(result);
    active.handle = null;
    this.closedSegments.push(active);
    this.active = null;
  }

  emit() {
    this.onUpdate(this.snapshot());
  }
}
