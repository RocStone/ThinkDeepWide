// Generated from Remotion · src/memory-route.ts.
// Refresh with npm run prepare-demo-ui. No runtime dependency on the source app.

// Match native TreeCanvas.referencePath geometry, with cards occluding transit edges.
export function memoryRoute(source, target, _obstacles = []) {
  const a = { x: source.x + source.w / 2, y: source.y + source.h / 2 },
    b = { x: target.x + target.w / 2, y: target.y + target.h / 2 };
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const from = horizontal
    ? { x: a.x + (Math.sign(b.x - a.x) * source.w) / 2, y: a.y }
    : { x: a.x, y: a.y + (Math.sign(b.y - a.y) * source.h) / 2 };
  const to = horizontal
    ? { x: b.x - (Math.sign(b.x - a.x) * target.w) / 2, y: b.y }
    : { x: b.x, y: b.y - (Math.sign(b.y - a.y) * target.h) / 2 };
  const middle = horizontal ? (from.x + to.x) / 2 : (from.y + to.y) / 2;
  return horizontal
    ? `M${from.x} ${from.y} C${middle} ${from.y},${middle} ${to.y},${to.x} ${to.y}`
    : `M${from.x} ${from.y} C${from.x} ${middle},${to.x} ${middle},${to.x} ${to.y}`;
}
