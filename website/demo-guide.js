// Remotion Guide A: outline → routed leader → label. All geometry is measured
// in the demo's screen space, never relative to a scaled/moving tree card.
import { routeLeader } from "./demo-route.js";
import { tween, smooth } from "./demo-motion.js";
const overlap = (a, b) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
function adjacentLeader(a, b) {
  const left = Math.max(a.x, b.x),
    right = Math.min(a.x + a.w, b.x + b.w);
  const top = Math.max(a.y, b.y),
    bottom = Math.min(a.y + a.h, b.y + b.h);
  let start, end;
  if (left < right && (b.y >= a.y + a.h || a.y >= b.y + b.h)) {
    const x = (left + right) / 2,
      below = b.y >= a.y + a.h;
    start = { x, y: below ? a.y + a.h : a.y };
    end = { x, y: below ? b.y : b.y + b.h };
  } else if (top < bottom && (b.x >= a.x + a.w || a.x >= b.x + b.w)) {
    const y = (top + bottom) / 2,
      after = b.x >= a.x + a.w;
    start = { x: after ? a.x + a.w : a.x, y };
    end = { x: after ? b.x : b.x + b.w, y };
  } else return null;
  return {
    start,
    path: `M${start.x},${start.y} L${end.x},${end.y}`,
    point: (t) => ({
      x: start.x + (end.x - start.x) * t,
      y: start.y + (end.y - start.y) * t,
    }),
  };
}
function branchContour(boxes, index) {
  const [root, branch] = boxes,
    last = boxes.at(-1);
  // Offset the three root lobes so every color remains visible in their intersection.
  const shift = (index - 1) * 5;
  const rootLeft = root.x - 8 + shift,
    rootRight = root.x + root.w + 8 + shift;
  const rootTop = root.y - (index === 1 ? 17 : 10),
    rootBottom = root.y + root.h;
  const rootCenter = (rootLeft + rootRight) / 2;
  const left = Math.min(...boxes.slice(1).map((b) => b.x));
  const right = Math.max(...boxes.slice(1).map((b) => b.x + b.w));
  const center = (left + right) / 2,
    bottom = last.y + last.h;
  const radius = Math.min(18, branch.w * 0.16);
  const bend = Math.max(4, (branch.y - rootBottom) * 0.45);
  return {
    path: [
      `M${rootCenter},${rootTop}`,
      `C${rootRight},${rootTop} ${rootRight},${rootTop} ${rootRight},${rootTop + radius}`,
      `C${rootRight + 2},${root.y + root.h / 2} ${rootRight + 2},${rootBottom - radius} ${rootRight},${rootBottom}`,
      `C${rootRight},${rootBottom + bend} ${right},${branch.y - bend} ${right},${branch.y + radius}`,
      `C${right + 3},${branch.y + branch.h} ${right + 3},${bottom - radius} ${right},${bottom - radius}`,
      `C${right},${bottom + 8} ${center + (right - center) * 0.7},${bottom + 12} ${center},${bottom + 12}`,
      `C${center - (center - left) * 0.7},${bottom + 12} ${left},${bottom + 8} ${left},${bottom - radius}`,
      `C${left - 3},${bottom - radius} ${left - 3},${branch.y + branch.h} ${left},${branch.y + radius}`,
      `C${left},${branch.y - bend} ${rootLeft},${rootBottom + bend} ${rootLeft},${rootBottom}`,
      `C${rootLeft - 2},${rootBottom - radius} ${rootLeft - 2},${root.y + root.h / 2} ${rootLeft},${rootTop + radius}`,
      `C${rootLeft},${rootTop} ${rootLeft},${rootTop} ${rootCenter},${rootTop} Z`,
    ].join(" "),
    anchor: { x: center, y: bottom + 12 },
  };
}
export class DemoGuide {
  constructor(shell) {
    this.shell = shell;
    this.card = shell.querySelector("#demo-coach");
    this.card.innerHTML = "<strong></strong><span></span>";
    this.card.hidden = true;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("demo-guide-lines");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML =
      '<rect class="guide-focus" rx="10" pathLength="1"/><path class="guide-leader" pathLength="1"/><circle class="guide-origin" r="3"/><circle class="guide-spark" r="4"/>';
    shell.append(svg);
    this.svg = svg;
    this.focus = svg.querySelector("rect");
    this.line = svg.querySelector("path");
    this.origin = svg.querySelector(".guide-origin");
    this.spark = svg.querySelector(".guide-spark");
    this.groups = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.groups.classList.add("demo-guide-groups");
    this.groups.setAttribute("aria-hidden", "true");
    shell.append(this.groups);
    this.cursor = document.createElement("span");
    this.cursor.className = "guide-cursor";
    this.cursor.setAttribute("aria-hidden", "true");
    this.cursor.innerHTML =
      '<svg width="25" height="30" viewBox="0 0 32 38"><path d="M3 2 L3 30 L10 24 L16 35 L21 32 L15 22 L26 21 Z" fill="#172c43" stroke="white" stroke-width="2.1" stroke-linejoin="round"/></svg>';
    shell.append(this.cursor);
    this.hide();
  }
  hide() {
    this.controller?.abort();
    this.card.hidden = true;
    this.svg.style.opacity = "0";
    this.cursor.style.opacity = "0";
    this.groups.replaceChildren();
    this.card.classList.remove("is-group-tip");
    this.selector = null;
  }
  rect(el, padding = 0) {
    const r = el.getBoundingClientRect(),
      s = this.shell.getBoundingClientRect();
    return {
      x: r.left - s.left - padding,
      y: r.top - s.top - padding,
      w: r.width + padding * 2,
      h: r.height + padding * 2,
    };
  }
  async show(
    selector,
    title,
    text = "",
    { pointer = true, pointerOnly = false } = {},
  ) {
    this.hide();
    const target = this.shell.querySelector(selector);
    if (!target || target.closest("[inert]")) return;
    const focusEl = target.dataset.node
      ? target.closest("[data-node-card]")
      : target;
    const raw = this.rect(focusEl),
      clipEl = target.closest("#tree-map, #conversation-content");
    if (raw.w <= 0 || raw.h <= 0) return;
    if (clipEl && overlap(raw, this.rect(clipEl)) < raw.w * raw.h * 0.9) return;
    const r = this.rect(focusEl, 6),
      width = this.shell.clientWidth,
      height = this.shell.clientHeight;
    if (pointerOnly) {
      this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      for (const [key, value] of Object.entries({
        x: r.x,
        y: r.y,
        width: r.w,
        height: r.h,
      }))
        this.focus.setAttribute(key, value);
      this.focus.style.strokeDashoffset = "0";
      this.focus.style.opacity = "1";
      this.line.style.opacity =
        this.origin.style.opacity =
        this.spark.style.opacity =
          "0";
      const click = this.rect(target);
      this.cursor.style.left = `${click.x + click.w * 0.72}px`;
      this.cursor.style.top = `${click.y + click.h * 0.65}px`;
      this.cursor.style.opacity = this.svg.style.opacity = "1";
      this.selector = selector;
      return;
    }
    this.card.querySelector("strong").textContent = title;
    this.card.querySelector("span").textContent = text;
    this.card.hidden = false;
    this.card.style.opacity = "0";
    const textWidth = title.replace(
      /[\u2e80-\u9fff\uff00-\uffef]/g,
      "mm",
    ).length;
    this.card.style.width = `${Math.min(textWidth > 90 ? 310 : textWidth > 45 ? 270 : 230, width - 44)}px`;
    const w = this.card.offsetWidth,
      h = this.card.offsetHeight,
      gap = 42;
    const minimumY =
      this.rect(this.shell.querySelector(".demo-workspace")).y + 54;
    const bounded = (x, y) => ({
      x: Math.max(16, Math.min(width - w - 16, x)),
      y: Math.max(minimumY, Math.min(height - h - 18, y)),
      w,
      h,
    });
    const panel = this.shell.querySelector("#cache-panel");
    const panelRect = panel && !panel.hidden ? this.rect(panel) : null;
    const selectedCard = this.shell.querySelector(".desktop-node.is-selected");
    const selectedRect = selectedCard ? this.rect(selectedCard) : null;
    const isSend = target.dataset.action === "send";
    const isNode = Boolean(target.dataset.node);
    // Send hints stay beside the action, above and to its right.
    const candidates = isSend
      ? [bounded(r.x + r.w + 24, r.y - h - 24)]
      : isNode
        ? [
            ...[r.x + (r.w - w) / 2, r.x + r.w - w, r.x].flatMap((x) => [
              bounded(x, r.y - h - 14),
              bounded(x, r.y + r.h + 14),
            ]),
            bounded(r.x - w - 14, r.y + (r.h - h) / 2),
            bounded(r.x + r.w + 14, r.y + (r.h - h) / 2),
          ]
        : [
            ...(panelRect
              ? [
                  bounded(
                    panelRect.x + (panelRect.w - w) / 2,
                    panelRect.y - h - 24,
                  ),
                ]
              : []),
            ...(selectedRect
              ? [bounded(selectedRect.x, selectedRect.y + selectedRect.h + 28)]
              : []),
            bounded(r.x + r.w - w, r.y - h - gap),
            bounded(r.x - w - gap, r.y + (r.h - h) / 2),
            bounded(r.x + r.w + gap, r.y + (r.h - h) / 2),
            bounded(r.x, r.y + r.h + gap),
            bounded(18, 72),
            bounded(width - w - 18, 72),
            bounded(18, height - h - 64),
            bounded(width - w - 18, height - h - 64),
          ];
    const obstacles = [
      ...this.shell.querySelectorAll(
        "[data-node-card], #demo-composer, #cache-panel, .desktop-tree-controls, .tree-minimap",
      ),
    ]
      .filter(
        (el) =>
          !el.hidden &&
          el !== focusEl &&
          !el.closest(".conversation-pane[inert], .tree-pane[inert]"),
      )
      .map((el) => this.rect(el, 4))
      .filter((o) => o.w > 0 && o.h > 0);
    const ranked = candidates
      .filter(
        (box) => !overlap(box, r) && (!panelRect || !overlap(box, panelRect)),
      )
      .map((box) => ({
        box,
        score:
          obstacles.reduce((sum, o) => sum + overlap(box, o), 0) * 3 +
          Math.hypot(
            box.x + w / 2 - r.x - r.w / 2,
            box.y + h / 2 - r.y - r.h / 2,
          ),
      }))
      .sort((a, b) => a.score - b.score);
    let route, box;
    for (const candidate of ranked) {
      try {
        // Obstacles outside this local corridor cannot intersect the leader.
        route =
          (isNode && adjacentLeader(r, candidate.box)) ||
          routeLeader(
            r,
            candidate.box,
            obstacles.filter(
              (o) => !overlap(o, candidate.box) && !overlap(o, r),
            ),
          );
        box = candidate.box;
        break;
      } catch {
        if (isNode) {
          // Keep the label next to its node even when another branch crowds it.
          route = routeLeader(r, candidate.box);
          box = candidate.box;
          break;
        }
        /* Try a different real screen-space port/card position. */
      }
    }
    if (!route && ranked.length) {
      box = ranked[0].box;
      try {
        route = routeLeader(r, box);
      } catch {
        this.hide();
        return;
      }
    }
    if (!route) {
      this.hide();
      return;
    }
    this.selector = selector;
    this.controller = new AbortController();
    this.card.style.left = `${box.x}px`;
    this.card.style.top = `${box.y}px`;
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    for (const [key, value] of Object.entries({
      x: r.x,
      y: r.y,
      width: r.w,
      height: r.h,
    }))
      this.focus.setAttribute(key, value);
    this.line.setAttribute("d", route.path);
    this.origin.setAttribute("cx", route.start.x);
    this.origin.setAttribute("cy", route.start.y);
    const clickRect = this.rect(target);
    this.cursor.style.left = `${clickRect.x + Math.min(clickRect.w - 8, clickRect.w * 0.72)}px`;
    this.cursor.style.top = `${clickRect.y + Math.min(clickRect.h - 8, clickRect.h * 0.65)}px`;
    this.svg.style.opacity = "1";
    try {
      await tween(
        780,
        (_, time) => {
          const focus = smooth(time / 200),
            line = smooth((time - 250) / 250),
            label = smooth((time - 550) / 180);
          this.focus.style.strokeDashoffset = String(1 - focus);
          this.focus.style.opacity = String(focus);
          this.line.style.strokeDashoffset = String(1 - line);
          this.line.style.opacity = String(line);
          this.origin.style.opacity = String(line);
          const point = route.point(line);
          this.spark.setAttribute("cx", point.x);
          this.spark.setAttribute("cy", point.y);
          this.spark.style.opacity = line > 0 && line < 1 ? "1" : "0";
          this.card.style.opacity = String(label);
          this.card.style.transform = `translateY(${(1 - label) * 4}px)`;
          this.cursor.style.opacity = pointer ? String(label) : "0";
        },
        this.controller.signal,
      );
    } catch (error) {
      if (error.name !== "AbortError") throw error;
    }
  }
  async showGroups(groups, message, orientation) {
    this.hide();
    const controller = new AbortController();
    this.controller = controller;
    this.groups.setAttribute(
      "viewBox",
      `0 0 ${this.shell.clientWidth} ${this.shell.clientHeight}`,
    );
    const colors = ["#239fe3", "#9561d8", "#e58a35"];
    const anchors = [],
      outlines = [],
      leaders = [];
    groups.forEach((ids, index) => {
      const boxes = ids
        .map((id) => this.shell.querySelector(`[data-node-card="${id}"]`))
        .filter(Boolean)
        .map((el) => this.rect(el, 7));
      if (boxes.length !== ids.length) return;
      const shape = document.createElementNS(
        "http://www.w3.org/2000/svg",
        orientation === "wide" ? "rect" : "path",
      );
      if (orientation === "wide") {
        const x = Math.min(...boxes.map((b) => b.x)),
          y = Math.min(...boxes.map((b) => b.y));
        const right = Math.max(...boxes.map((b) => b.x + b.w)),
          bottom = Math.max(...boxes.map((b) => b.y + b.h));
        for (const [key, value] of Object.entries({
          x,
          y,
          width: right - x,
          height: bottom - y,
          rx: 12,
        }))
          shape.setAttribute(key, value);
        anchors.push({ x, y: (y + bottom) / 2, color: colors[index] });
      } else {
        const contour = branchContour(boxes, index);
        shape.setAttribute("d", contour.path);
        anchors.push({ ...contour.anchor, color: colors[index] });
      }
      shape.setAttribute("stroke", colors[index]);
      shape.setAttribute("fill", colors[index]);
      shape.setAttribute("data-guide-group", ids.join(" "));
      shape.setAttribute("pathLength", "1");
      shape.style.strokeDasharray = "1";
      shape.style.strokeDashoffset = "1";
      shape.style.opacity = "0";
      shape.style.fillOpacity = "0";
      this.groups.append(shape);
      outlines.push(shape);
    });
    this.card.classList.add("is-group-tip");
    this.card.querySelector("strong").textContent = message;
    this.card.querySelector("span").textContent = "";
    this.card.style.width = `${Math.min(310, this.shell.querySelector(".conversation-pane").clientWidth - 40)}px`;
    this.card.hidden = false;
    this.card.style.left = "16px";
    const middleY =
      anchors.reduce((sum, anchor) => sum + anchor.y, 0) / anchors.length;
    this.card.style.top = `${Math.max(this.rect(this.shell.querySelector(".demo-workspace")).y + 54, Math.min(this.shell.clientHeight - this.card.offsetHeight - 24, middleY - this.card.offsetHeight / 2))}px`;
    this.card.style.opacity = "1";
    this.card.style.transform = "none";
    const box = this.rect(this.card);
    anchors.forEach((anchor, index) => {
      const line = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      const start = {
        x: box.x + box.w,
        y: box.y + (box.h * (index + 1)) / (anchors.length + 1),
      };
      let path;
      if (orientation === "wide") {
        const bend = (start.x + anchor.x) / 2;
        path = `M${start.x},${start.y} C${bend},${start.y} ${bend},${anchor.y} ${anchor.x},${anchor.y}`;
      } else {
        const railY = anchor.y + 18 + index * 7;
        path = `M${start.x},${start.y} C${start.x + 30},${start.y} ${start.x + 30},${railY} ${start.x + 60},${railY} H${anchor.x} V${anchor.y}`;
      }
      line.setAttribute("d", path);
      line.setAttribute("fill", "none");
      line.setAttribute("stroke", anchor.color);
      line.setAttribute("data-guide-leader", orientation);
      line.setAttribute("pathLength", "1");
      line.style.strokeDasharray = "1";
      line.style.strokeDashoffset = "1";
      line.style.opacity = "0";
      this.groups.prepend(line);
      leaders.push(line);
    });
    this.shell.querySelector("#demo-announcement").textContent = message;
    this.card.style.opacity = "0";
    const duration = 900 + (outlines.length - 1) * 260 + 300;
    try {
      await tween(
        duration,
        (_, time) => {
          outlines.forEach((shape, index) => {
            const draw = smooth((time - index * 260) / 900);
            const lead = smooth((time - index * 260 - 850) / 300);
            shape.style.opacity = draw > 0 ? "1" : "0";
            shape.style.strokeDashoffset = String(1 - draw);
            shape.style.fillOpacity = String(
              smooth((draw - 0.85) / 0.15) * 0.03,
            );
            leaders[index].style.opacity = lead > 0 ? "1" : "0";
            leaders[index].style.strokeDashoffset = String(1 - lead);
          });
          this.card.style.opacity = String(
            smooth((time - duration + 300) / 250),
          );
        },
        controller.signal,
      );
    } catch (error) {
      if (error.name !== "AbortError") throw error;
    }
  }
  async leave(signal) {
    this.controller?.abort();
    if (this.card.hidden) return;
    const opacity = Number(this.card.style.opacity || 1);
    const lineOffset = Number(this.line.style.strokeDashoffset || 0);
    const focusOffset = Number(this.focus.style.strokeDashoffset || 0);
    await tween(
      400,
      (_, time) => {
        this.card.style.opacity = String(opacity * (1 - smooth(time / 150)));
        this.cursor.style.opacity = this.card.style.opacity;
        this.line.style.strokeDashoffset = String(
          lineOffset + (1 - lineOffset) * smooth((time - 100) / 200),
        );
        this.origin.style.opacity = String(1 - smooth((time - 200) / 150));
        this.focus.style.strokeDashoffset = String(
          focusOffset + (1 - focusOffset) * smooth((time - 250) / 150),
        );
      },
      signal,
    );
    this.hide();
  }
}
