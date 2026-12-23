import fs from "node:fs/promises";

// 只读取本机 trace；不连接产品，也不读取或输出聊天正文。
const baseline = JSON.parse(await fs.readFile(new URL("./production-presentation-2026-09-07.json", import.meta.url), "utf8"));
if (!process.argv[2]) throw Error("Usage: check-resize-trace.mjs <trace.json>");
const { traceEvents: events } = JSON.parse(await fs.readFile(process.argv[2], "utf8"));
const named = (name) => events.filter((e) => e.name === name).sort((a, b) => a.ts - b.ts);
const starts = named("qa-drag-start");
const ends = named("qa-drag-end");
const widths = named("qa-width-change");
const frames = [...new Set(named("Display::FrameDisplayed").map((e) => e.ts))];
const moves = named("EventDispatch").filter((e) => e.args?.data?.type === "pointermove");
const gaps = (values) => values.slice(1).map((v, i) => (v - values[i]) / 1000);
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))];
const presentation = [];
const input = [];
let moveCount = 0;
let valid = starts.length === 10 && ends.length === 10;
for (const [i, start] of starts.entries()) {
  const end = ends[i];
  if (!end || end.ts <= start.ts || (starts[i + 1] && end.ts >= starts[i + 1].ts)) { valid = false; continue; }
  const within = (e) => e.ts >= start.ts && e.ts <= end.ts;
  const changes = widths.filter(within);
  const received = moves.filter(within);
  moveCount += received.length;
  input.push(...gaps(received.map((e) => e.ts)));
  if (changes.length < 30) { valid = false; continue; }
  presentation.push(...gaps(frames.filter((t) => t >= changes[0].ts && t <= changes.at(-1).ts)));
}
valid &&= moveCount >= 500 && presentation.length >= 30 && quantile(input, .5) >= 12 && quantile(input, .5) <= 22 && quantile(input, .95) <= 42;
const measured = {
  presentedIntervalP95Ms: quantile(presentation, .95),
  presentedIntervalMaxMs: presentation.length ? Math.max(...presentation) : null,
  presentedGapsOver17msRatio: presentation.length ? presentation.filter((v) => v > 17).length / presentation.length : null,
};
const exceeded = Object.entries(baseline.thresholds).filter(([key, limit]) => measured[key] > limit).map(([key]) => key);
const status = !valid ? "invalid" : exceeded.length ? "retest-required" : "passed";
console.log(JSON.stringify({ status, moveCount, presentedIntervals: presentation.length, measured, thresholds: baseline.thresholds, exceeded }, null, 2));
process.exitCode = status === "passed" ? 0 : status === "invalid" ? 2 : 1;
