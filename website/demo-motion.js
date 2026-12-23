// Remotion's smoothstep and shared frame clock, adapted to interruptible browser time.
export const clamp = (value, min = 0, max = 1) =>
  Math.max(min, Math.min(max, value));
export const smooth = (value) => {
  const p = clamp(value);
  return p * p * (3 - 2 * p);
};
export const mix = (a, b, progress) => a + (b - a) * progress;
export const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;
export function tween(duration, paint, signal) {
  signal?.throwIfAborted();
  if (duration <= 0 || reducedMotion()) {
    paint(1, duration);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let frame, start;
    const cleanup = () => signal?.removeEventListener("abort", abort);
    const abort = () => {
      cancelAnimationFrame(frame);
      cleanup();
      reject(signal.reason);
    };
    signal?.addEventListener("abort", abort, { once: true });
    const tick = (now) => {
      start ??= now;
      const elapsed = Math.min(duration, now - start);
      paint(smooth(elapsed / duration), elapsed);
      if (elapsed < duration) frame = requestAnimationFrame(tick);
      else {
        cleanup();
        resolve();
      }
    };
    paint(0, 0);
    frame = requestAnimationFrame(tick);
  });
}

// Old cards retain identity and start at their exact last painted position.
// New cards rise 18px while their parent edge draws, as in tree-shot.ts.
export function interpolateLayout(previous, next, progress) {
  return new Map(
    [...next].map(([id, to]) => {
      const from = previous.get(id) ?? { ...to, y: to.y + 18 };
      return [
        id,
        {
          ...to,
          x: mix(from.x, to.x, progress),
          y: mix(from.y, to.y, progress),
        },
      ];
    }),
  );
}
