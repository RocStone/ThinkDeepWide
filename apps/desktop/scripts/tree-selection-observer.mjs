export function observeSelection({ nodeId, marker }) {
  globalThis.__qaSelectionObservation?.dispose();
  const observation = {
    nodeId,
    startedAt: null,
    feedbackMs: null,
    contentMs: null,
    hidden: false,
    blankFrames: 0,
    frames: 0,
    unmounted: false,
  };
  const workspace = document.querySelector('[data-testid="workspace-layer"]');
  const viewport = document.querySelector("[data-tree-canvas-viewport]");
  let frame;
  function dispose() {
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", start, true);
  }
  function sample() {
    const now = performance.now();
    observation.frames++;
    observation.hidden ||= document.visibilityState !== "visible";
    observation.unmounted ||= !workspace?.isConnected || !viewport?.isConnected;
    const card = [...document.querySelectorAll("[data-tree-canvas-card]")].find(
      (card) => card.getAttribute("data-tree-canvas-card") === nodeId,
    );
    const target = card?.querySelector('[role="treeitem"]');
    if (
      target?.getAttribute("aria-selected") === "true" ||
      target?.getAttribute("aria-busy") === "true"
    )
      observation.feedbackMs ??= now - observation.startedAt;
    const timelines = [
      ...document.querySelectorAll("[data-timeline-row-list]"),
    ];
    if (timelines.some((timeline) => timeline.innerText.includes(marker)))
      observation.contentMs ??= now - observation.startedAt;
    if (
      !document.querySelector("[data-tree-canvas-card]") ||
      timelines.length === 0
    )
      observation.blankFrames++;
    if (observation.feedbackMs !== null && observation.contentMs !== null) {
      dispose();
    } else if (now - observation.startedAt < 5000) {
      frame = requestAnimationFrame(sample);
    } else {
      dispose();
    }
  }
  function start(event) {
    if (
      event.target
        .closest("[data-tree-canvas-card]")
        ?.getAttribute("data-tree-canvas-card") !== nodeId
    )
      return;
    document.removeEventListener("pointerdown", start, true);
    observation.startedAt = performance.now();
    frame = requestAnimationFrame(sample);
  }
  globalThis.__qaSelectionObservation = {
    observation,
    dispose,
  };
  document.addEventListener("pointerdown", start, true);
  return true;
}
