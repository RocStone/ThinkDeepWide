import { layoutTreeCanvas, treeCanvasConnectorPath } from "./demo-layout.js";
import { memoryRoute } from "./demo-memory-route.js";
import {
  tween,
  smooth,
  mix,
  interpolateLayout,
  clamp,
  reducedMotion,
} from "./demo-motion.js";
import { parents, pathTo } from "./demo-state.js";

const svgNS = "http://www.w3.org/2000/svg";
const svgElement = (name, attrs = {}) => {
  const el = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
};
export function layoutFor(ids, links = parents) {
  const branch = (id) => ({
    id,
    children: ids.filter((child) => links[child] === id).map(branch),
  });
  return layoutTreeCanvas(ids.filter((id) => links[id] === null).map(branch));
}
export class TreeScene {
  constructor(shell, makeCard, updateCard) {
    this.shell = shell;
    this.map = shell.querySelector("#tree-map");
    this.world = shell.querySelector("#tree-world");
    this.wires = shell.querySelector("#tree-wires");
    this.container = shell.querySelector("#tree-nodes");
    this.workspace = shell.querySelector(".demo-workspace");
    this.conversation = shell.querySelector(".conversation-pane");
    this.tree = shell.querySelector(".tree-pane");
    this.makeCard = makeCard;
    this.updateCard = updateCard;
    this.cards = new Map();
    this.edges = new Map();
    this.positions = new Map();
    this.camera = { x: 0, y: 0, scale: 1 };
    this.parents = parents;
    this.pose = "fit";
    this.mini = svgElement("svg", {
      class: "tree-minimap",
      "aria-hidden": "true",
    });
    this.map.append(this.mini);
  }
  cameraFor(layout, pose = this.pose) {
    const width = this.map.clientWidth,
      height = this.map.clientHeight;
    if (!width || !height) return this.camera;
    const selected = layout.nodes.get(this.selected);
    let scale, x, y;
    if (pose === "selected" && selected) {
      scale = Math.min(1, (width - 48) / 300, (height - 70) / 320);
      x = width / 2 - (selected.x + 115) * scale;
      y = height * 0.54 - (selected.y + 85) * scale;
    } else {
      scale = Math.min(
        1.12,
        (width - 28) / layout.width,
        (height - 50) / layout.height,
      );
      x = (width - layout.width * scale) / 2;
      y = (height - 42 - layout.height * scale) / 2;
    }
    return { x, y, scale: Math.max(0.18, scale) };
  }
  applyCamera() {
    const { x, y, scale } = this.camera;
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    this.shell.querySelector("#tree-zoom").textContent =
      `${Math.round(scale * 100)}%`;
    this.paintMinimap();
  }
  paintMinimap() {
    if (!this.layout) return;
    this.mini.setAttribute(
      "viewBox",
      `0 0 ${this.layout.width} ${this.layout.height}`,
    );
    this.mini.hidden = this.positions.size < 4;
    this.mini.style.opacity = this.positions.size < 4 ? "0" : "1";
    this.mini.replaceChildren(
      ...[...this.positions].map(([id, p]) =>
        svgElement("rect", {
          x: p.x,
          y: p.y,
          width: p.width,
          height: p.height,
          rx: 18,
          fill: id === this.selected ? "#657e9f" : "#a5afb9",
        }),
      ),
      svgElement("rect", {
        class: "minimap-viewport",
        x: -this.camera.x / this.camera.scale,
        y: -this.camera.y / this.camera.scale,
        width: this.map.clientWidth / this.camera.scale,
        height: this.map.clientHeight / this.camera.scale,
      }),
    );
  }
  update(state) {
    this.selected = state.selected;
    for (const [id, card] of this.cards) this.updateCard(card, id, state);
    const path = pathTo(this.selected, this.parents);
    for (const [id, edge] of this.edges)
      edge.classList.toggle("native-wire-active", path.includes(id));
  }
  async move(
    state,
    { pose = this.pose, duration = 380, preserveCamera = false } = {},
    signal,
  ) {
    this.pose = pose;
    this.parents = state.parents ?? parents;
    const next = layoutFor(state.visible, this.parents),
      previous = new Map(this.positions);
    const fromCamera = { ...this.camera };
    const added = state.visible.filter((id) => !this.cards.has(id));
    this.layout = next;
    for (const id of added) {
      const card = this.makeCard(id, state);
      this.cards.set(id, card);
      this.container.append(card);
      if (this.parents[id]) {
        const edge = svgElement("path", {
          "data-edge": id,
          pathLength: 1,
          "stroke-dasharray": 1,
          "stroke-dashoffset": 1,
        });
        this.edges.set(id, edge);
        this.wires.append(edge);
      }
    }
    this.world.style.width = `${next.width}px`;
    this.world.style.height = `${next.height}px`;
    this.wires.setAttribute("viewBox", `0 0 ${next.width} ${next.height}`);
    this.wires.style.width = `${next.width}px`;
    this.wires.style.height = `${next.height}px`;
    this.update(state);
    await tween(
      duration,
      (progress, elapsed) => {
        this.positions = interpolateLayout(previous, next.nodes, progress);
        for (const [id, p] of this.positions) {
          const card = this.cards.get(id);
          card.style.transform = `translate(${p.x}px, ${p.y}px)`;
          card.style.opacity = String(
            added.includes(id) ? smooth(elapsed / Math.max(1, duration)) : 1,
          );
          if (duration === 0) card.style.opacity = "1";
          const parent = this.positions.get(this.parents[id]);
          if (parent) {
            const edge = this.edges.get(id);
            edge.setAttribute(
              "d",
              treeCanvasConnectorPath({
                from: { x: parent.x + 115, y: parent.y + 170 },
                to: { x: p.x + 115, y: p.y },
              }),
            );
            edge.setAttribute(
              "stroke-dashoffset",
              String(
                added.includes(id) && duration > 0
                  ? 1 - smooth(elapsed / Math.min(650, duration))
                  : 0,
              ),
            );
          }
        }
        const target = preserveCamera ? fromCamera : this.cameraFor(next, pose);
        this.camera = Object.fromEntries(
          ["x", "y", "scale"].map((key) => [
            key,
            mix(fromCamera[key], target[key], progress),
          ]),
        );
        this.applyCamera();
      },
      signal,
    );
  }
  async references(signal, { finishSignal } = {}) {
    const target = this.positions.get("notes");
    const rect = (p) => ({ x: p.x, y: p.y, w: p.width, h: p.height });
    const flows = [...this.positions]
      .filter(([id]) => id !== "notes")
      .map(([id, p]) => {
        const path = svgElement("path", {
          class: "memory-route",
          d: memoryRoute(rect(p), rect(target)),
          "data-reference": id,
        });
        const dot = svgElement("circle", { class: "memory-particle", r: 4 });
        this.wires.prepend(path);
        this.wires.append(dot);
        return { path, dot, length: path.getTotalLength() };
      });
    const paint = (elapsed) =>
      flows.forEach(({ path, dot, length }, i) => {
        const p = clamp((elapsed - i * 115) / 1500);
        path.style.opacity = String(smooth(p * 4) * 0.65);
        path.style.strokeDashoffset = String(-p * 40);
        const pos = path.getPointAtLength(length * smooth(p));
        dot.setAttribute("cx", pos.x);
        dot.setAttribute("cy", pos.y);
        dot.style.opacity = String(p > 0 && p < 1 ? 0.9 : 0);
      });
    try {
      if (finishSignal) {
        await new Promise((resolve, reject) => {
          let frame;
          const start = performance.now();
          const cleanup = () => {
            cancelAnimationFrame(frame);
            signal.removeEventListener("abort", cancel);
            finishSignal.removeEventListener("abort", finish);
          };
          const cancel = () => {
            cleanup();
            reject(signal.reason);
          };
          const finish = () => {
            cleanup();
            resolve();
          };
          const tick = (now) => {
            paint((now - start) % 2600);
            frame = requestAnimationFrame(tick);
          };
          if (signal.aborted) {
            cancel();
            return;
          }
          if (finishSignal.aborted) {
            finish();
            return;
          }
          signal.addEventListener("abort", cancel, { once: true });
          finishSignal.addEventListener("abort", finish, { once: true });
          if (reducedMotion()) {
            flows.forEach(({ path, dot }) => {
              path.style.opacity = "0.65";
              dot.style.opacity = "0";
            });
          } else frame = requestAnimationFrame(tick);
        });
      } else await tween(2600, (_, elapsed) => paint(elapsed), signal);
      await tween(
        250,
        (p) =>
          flows.forEach(({ path }) => {
            path.style.opacity = String(0.65 * (1 - p));
          }),
        signal,
      );
    } finally {
      flows.forEach(({ path, dot }) => {
        path.remove();
        dot.remove();
      });
    }
  }
  reset() {
    this.cards.clear();
    this.edges.clear();
    this.positions.clear();
    this.container.replaceChildren();
    this.wires.replaceChildren();
  }
}
