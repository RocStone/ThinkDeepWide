// Generated from Remotion · src/lab/route.ts.
// Refresh with npm run prepare-demo-ui. No runtime dependency on the source app.

const inside = (p, r) =>
  p.x > r.x + 0.05 &&
  p.x < r.x + r.w - 0.05 &&
  p.y > r.y + 0.05 &&
  p.y < r.y + r.h - 0.05;
const cap = (n, min, max) => Math.max(min, Math.min(max, n));
function ports(r, t) {
  const x = cap(
    t.x + t.w / 2,
    r.x + Math.min(24, r.w / 3),
    r.x + r.w - Math.min(24, r.w / 3),
  );
  const y = cap(
    t.y + t.h / 2,
    r.y + Math.min(24, r.h / 3),
    r.y + r.h - Math.min(24, r.h / 3),
  );
  return [
    { x, y: r.y, nx: 0, ny: -1, side: "top" },
    { x: r.x + r.w, y, nx: 1, ny: 0, side: "right" },
    { x, y: r.y + r.h, nx: 0, ny: 1, side: "bottom" },
    { x: r.x, y, nx: -1, ny: 0, side: "left" },
  ];
}
export function routeLeader(target, box, obstacles = [], boxSide) {
  if (
    target.x < box.x + box.w &&
    target.x + target.w > box.x &&
    target.y < box.y + box.h &&
    target.y + target.h > box.y
  )
    throw new Error(
      "No collision-free leader: target and card overlap " +
        JSON.stringify({ target, box }),
    );
  const candidates = [];
  for (const a of ports(target, box))
    for (const b of ports(box, target)
      .filter((p) => !boxSide || p.side === boxSide)
      .map((p) => (boxSide === "bottom" ? { ...p, x: box.x + box.w / 2 } : p)))
      for (const factor of [0.2, 0.4, 0.65, 1]) {
        const d = Math.hypot(b.x - a.x, b.y - a.y),
          h = Math.max(24, Math.min(240, d * factor));
        const c = { x: a.x + a.nx * h, y: a.y + a.ny * h },
          e = { x: b.x + b.nx * h, y: b.y + b.ny * h };
        const point = (t) => {
          const q = 1 - t;
          return {
            x:
              q * q * q * a.x +
              3 * q * q * t * c.x +
              3 * q * t * t * e.x +
              t * t * t * b.x,
            y:
              q * q * q * a.y +
              3 * q * q * t * c.y +
              3 * q * t * t * e.y +
              t * t * t * b.y,
          };
        };
        let valid = true,
          length = 0,
          last = a;
        // Sample more densely than one screen pixel at normal film dimensions.
        for (let i = 1; i <= Math.max(200, Math.ceil(d * 2)); i++) {
          const p = point(i / Math.max(200, Math.ceil(d * 2)));
          if ([target, box, ...obstacles].some((r) => inside(p, r))) {
            valid = false;
            break;
          }
          length += Math.hypot(p.x - last.x, p.y - last.y);
          last = p;
        }
        if (valid)
          candidates.push({
            start: a,
            end: b,
            path: `M${a.x} ${a.y} C${c.x} ${c.y},${e.x} ${e.y},${b.x} ${b.y}`,
            point,
            length,
          });
      }
  candidates.sort((a, b) => a.length - b.length);
  if (!candidates.length)
    throw new Error(
      `No collision-free leader: ${JSON.stringify({ target, box, obstacles })}`,
    );
  return candidates[0];
}
