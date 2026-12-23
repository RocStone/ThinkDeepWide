import type { PlaybackNodeInput, PlaybackSnapshot } from "./playback.js";
import { filmTreeMotion } from "./film-motion.js";
import { treeCanvasConnectorPath } from "./tree-canvas-layout.js";

type FilmPacket = {
  type: "thinkdeepwide-film-frame";
  frame: number;
  snapshot: PlaybackSnapshot;
  tape: PlaybackNodeInput[];
  scroll?: number;
  scrollProgress?: number;
  scrollFocus?: {
    text: string;
    from?: string;
    fromBottom?: boolean;
    progress: number;
    offset?: number;
  };
  highlights?: string[];
  messageAppearance?: number;
  treeReveal?: Record<string, number>;
  treeMotion?: {
    fromNodeIds: string[];
    progress: number;
    edgeProgress: number;
  };
  timelineOpacity?: number;
  usagePanel?: boolean;
  captureCards?: boolean;
  usageHover?: "conversation" | "session" | null;
  contextMenu?: FilmContextMenuRequest | null;
};
export type FilmContextMenuRequest = {
  nodeId: string;
  item: "path-file" | "path-codex" | "tree-file" | null;
};

export const isChatTreeFilmMode = () =>
  typeof window !== "undefined" &&
  window.location.hostname === "127.0.0.1" &&
  (document.documentElement.dataset.filmMode === "thinkdeepwide-sample" ||
    new URLSearchParams(window.location.search).get("film") ===
      "thinkdeepwide-sample");
const rect = (element: Element | null) => {
  if (!element) return null;
  const r = element.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

const usageDiagnostic = (
  composer: HTMLElement | null,
  requested: FilmPacket["usageHover"],
) => {
  const marker = document.querySelector<HTMLElement>(
    "[data-thinkdeepwide-film-usage-banner]",
  );
  const chips = Array.from(
    document.querySelectorAll<HTMLElement>("[data-cache-scope]"),
  ).map((chip) => ({
    scope: chip.dataset.cacheScope ?? null,
    text: chip.textContent?.trim() ?? "",
    rect: rect(chip),
  }));
  const tooltips = Array.from(
    document.querySelectorAll<HTMLElement>("[role=tooltip]"),
  ).map((tooltip) => {
    const style = getComputedStyle(tooltip);
    return {
      state: tooltip.dataset.state ?? null,
      visibility: style.visibility,
      display: style.display,
      opacity: style.opacity,
      text: tooltip.textContent?.trim() ?? "",
      rect: rect(tooltip),
    };
  });
  const tooltipContent = Array.from(
    document.querySelectorAll<HTMLElement>("[data-film-usage-tooltip]"),
  ).map((tooltip) => {
    const style = getComputedStyle(tooltip);
    return {
      scope: tooltip.dataset.filmUsageTooltip ?? null,
      visibility: style.visibility,
      display: style.display,
      opacity: style.opacity,
      text: tooltip.textContent?.trim() ?? "",
      rect: rect(tooltip),
    };
  });
  const active = document.activeElement as HTMLElement | null;
  const editor = composer?.closest<HTMLElement>("[data-promptbox-main]");
  return {
    requested: requested ?? null,
    banner: marker
      ? {
          state: marker.dataset.thinkdeepwideFilmUsageState ?? null,
          selectedNode:
            marker.dataset.thinkdeepwideFilmUsageSelectedNode ?? null,
          thread: marker.dataset.thinkdeepwideFilmUsageThread ?? null,
          nodeCount: marker.dataset.thinkdeepwideFilmUsageNodeCount ?? null,
        }
      : null,
    chips,
    tooltips,
    tooltipContent,
    activeElement: active
      ? {
          id: active.id || null,
          tag: active.tagName,
          contentEditable: active.contentEditable,
          cacheScope: active.dataset.cacheScope ?? null,
        }
      : null,
    composer: composer
      ? {
          focused: document.activeElement === composer,
          contentEditable: composer.contentEditable,
          tabIndex: composer.tabIndex,
          rect: rect(composer),
          promptBox: editor
            ? {
                dataState: editor.dataset.state ?? null,
                rect: rect(editor),
              }
            : null,
        }
      : null,
  };
};

const menuStyleProperties = [
  "align-items",
  "background-color",
  "border-bottom-color",
  "border-bottom-style",
  "border-bottom-width",
  "border-left-color",
  "border-left-style",
  "border-left-width",
  "border-radius",
  "border-right-color",
  "border-right-style",
  "border-right-width",
  "border-top-color",
  "border-top-style",
  "border-top-width",
  "box-shadow",
  "box-sizing",
  "color",
  "display",
  "font-family",
  "font-size",
  "font-weight",
  "gap",
  "justify-content",
  "letter-spacing",
  "line-height",
  "margin",
  "max-width",
  "min-height",
  "min-width",
  "opacity",
  "padding",
  "text-align",
  "white-space",
  "width",
] as const;

function serializeMenuMarkup(menu: HTMLElement) {
  const copy = menu.cloneNode(true) as HTMLElement;
  const originals = [menu, ...menu.querySelectorAll<HTMLElement>("*")];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  originals.forEach((original, index) => {
    const clone = copies[index];
    if (clone === undefined) return;
    const style = getComputedStyle(original);
    menuStyleProperties.forEach((property) =>
      clone.style.setProperty(property, style.getPropertyValue(property)),
    );
  });
  copy.dataset.filmMenuClone = "";
  copy.style.setProperty("left", "auto");
  copy.style.setProperty("position", "static");
  copy.style.setProperty("top", "auto");
  copy.style.setProperty("transform", "none");
  copy.style.setProperty("visibility", "visible");
  return copy.outerHTML;
}

function serializeCardMarkup(card: HTMLElement) {
  const copy = card.cloneNode(true) as HTMLElement;
  const originals = [card, ...card.querySelectorAll<HTMLElement>("*")];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  originals.forEach((original, index) => {
    const clone = copies[index];
    if (!clone) return;
    const computed = getComputedStyle(original);
    for (const property of Array.from(computed)) {
      if (!property.startsWith("--"))
        clone.style.setProperty(property, computed.getPropertyValue(property));
    }
    clone.removeAttribute("id");
  });
  Object.assign(copy.style, {
    insetInlineStart: "0px",
    insetBlockStart: "0px",
    insetInlineEnd: "auto",
    insetBlockEnd: "auto",
    right: "auto",
    bottom: "auto",
    left: "0px",
    top: "0px",
    position: "relative",
    transform: "none",
    opacity: "1",
    visibility: "visible",
  });
  return copy.outerHTML;
}

const comparableText = (text: string) =>
  text
    .replace(/^```.*$/gm, "")
    .replace(/^\s{0,3}(?:>\s*)+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replaceAll("\\*", "*")
    .replaceAll("**", "")
    .replaceAll("`", "")
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-+*]\s+|\d+\.\s+)/gm, "")
    .replaceAll("|", " ")
    .replace(/\s+/g, " ")
    .trim();

const comparableIncludes = (visibleText: string, expectedText: string) =>
  visibleText.includes(expectedText) ||
  visibleText.replaceAll(" ", "").includes(expectedText.replaceAll(" ", ""));

export function currentAssistantIsRendered(
  visibleText: string,
  expected: string,
) {
  const complete = comparableText(expected);
  if (complete.length === 0 || comparableIncludes(visibleText, complete)) {
    return true;
  }

  // Tables and links have different DOM text boundaries from their Markdown
  // source. The latest readable line still proves that the current snapshot's
  // streamed body committed, without making the director wait for source-only
  // Markdown punctuation to appear in textContent.
  const lines = expected.split("\n").map(comparableText);
  let latestReadableLine: string | undefined;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line !== undefined && /[\p{L}\p{N}]/u.test(line)) {
      latestReadableLine = line;
      break;
    }
  }
  if (
    latestReadableLine === undefined ||
    comparableIncludes(visibleText, latestReadableLine)
  )
    return true;
  const prose = latestReadableLine
    .split(/\\\([\s\S]*?\\\)|\$[^$]+\$/g)
    .map((part) => part.trim())
    .filter((part) => /[\p{L}\p{N}]/u.test(part));
  return (
    prose.join("").length >= 12 &&
    prose.every((part) => comparableIncludes(visibleText, part))
  );
}

const stableNumber = (value: number) => Math.round(value * 10) / 10;

function layoutFingerprint(args: {
  composer: HTMLElement;
  scroller: HTMLElement;
  tooltip: HTMLElement | null;
  viewport: HTMLElement;
  world: HTMLElement;
}) {
  const composer = args.composer.getBoundingClientRect();
  const scroller = args.scroller.getBoundingClientRect();
  const viewport = args.viewport.getBoundingClientRect();
  const world = args.world.getBoundingClientRect();
  const tooltip = args.tooltip?.getBoundingClientRect();
  return [
    args.scroller.scrollTop,
    args.scroller.scrollHeight,
    args.scroller.clientHeight,
    composer.x,
    composer.y,
    composer.width,
    composer.height,
    scroller.x,
    scroller.y,
    scroller.width,
    scroller.height,
    viewport.x,
    viewport.y,
    viewport.width,
    viewport.height,
    world.x,
    world.y,
    world.width,
    world.height,
    tooltip?.x ?? 0,
    tooltip?.y ?? 0,
    tooltip?.width ?? 0,
    tooltip?.height ?? 0,
  ]
    .map(stableNumber)
    .join(":");
}

// Find a phrase across inline Markdown elements without changing the content.
function textRange(container: Element, phrase: string): Range | null {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let all = "";
  while (walker.nextNode()) {
    nodes.push(walker.currentNode as Text);
    all += walker.currentNode.textContent ?? "";
  }
  const start = all.indexOf(phrase);
  if (start < 0) return null;
  const range = document.createRange();
  let offset = 0;
  let began = false;
  for (const node of nodes) {
    const end = offset + node.length;
    if (!began && start < end) {
      range.setStart(node, start - offset);
      began = true;
    }
    if (began && start + phrase.length <= end) {
      range.setEnd(node, start + phrase.length - offset);
      return range;
    }
    offset = end;
  }
  return null;
}

/** Local, opt-in film surface; does not submit prompts or call a provider. */
export function installFilmDirector(
  apply: (
    snapshot: PlaybackSnapshot,
    tape: PlaybackNodeInput[],
  ) => void | Promise<void>,
): (() => void) | undefined {
  if (!isChatTreeFilmMode() || window.parent === window) return;
  let generation = 0;
  let lastSelected: string | null = null;
  const style = document.createElement("style");
  style.textContent = `
    html[data-film-mode] *, html[data-film-mode] *::before, html[data-film-mode] *::after { animation:none!important; transition:none!important; scroll-behavior:auto!important; caret-color:transparent!important; }
    html[data-film-mode] [data-tree-canvas-world] {transform:var(--thinkdeepwide-film-tree-transform)!important;}
    html[data-film-mode] [data-tree-canvas-header], html[data-film-mode] [data-tree-canvas-controls], html[data-film-mode] [data-tree-canvas-reference-list] {visibility:hidden!important;}
    html[data-film-mode] [data-promptbox-main] {height:auto!important;}
    html[data-film-mode] [data-promptbox-editor-content] {height:auto!important;min-height:0!important;display:block!important;}
    html[data-film-mode] #thread-detail-follow-up-composer {white-space:pre-wrap!important;overflow:visible!important;text-overflow:clip!important;}
    html[data-film-mode] #thread-detail-follow-up-composer > p {display:block!important;white-space:pre-wrap!important;}
    html[data-film-mode] [data-promptbox-editor-scroll] {height:auto!important;min-height:48px!important;max-height:160px!important;padding-top:12px!important;padding-bottom:12px!important;}
    html[data-film-mode] .thread-scrollbar { scrollbar-width:none!important; overflow-anchor:none!important; }
    html[data-film-mode] [data-thread-header-workflow-actions] {display:none!important;}
    html[data-film-mode] [data-testid="app-desktop-sidebar-trigger"], html[data-film-mode] [data-testid="app-sidebar-trigger-overlay"] {margin-left:12px!important;}
    html[data-film-mode] [data-tree-canvas-minimap] {visibility:hidden!important;}
    html[data-film-mode] [data-follow-up-composer-footer] {display:none!important;}
    html[data-film-mode] [data-thinkdeepwide-film-footer] {display:flex!important;align-items:center;gap:12px;padding:9px 14px 4px;min-height:36px;font-size:12px;color:#737d89;white-space:nowrap;}
    html[data-film-mode] [data-thinkdeepwide-film-footer] svg {width:14px;height:14px;}
    html[data-film-mode] [data-sonner-toaster] {display:none!important;}
  `;
  document.head.append(style);
  const receive = (event: MessageEvent<FilmPacket>) => {
    if (event.source !== window.parent) return;
    let origin: URL;
    try {
      origin = new URL(event.origin);
    } catch {
      return;
    }
    if (origin.hostname !== "127.0.0.1" && origin.hostname !== "localhost")
      return;
    const packet = event.data;
    if (
      packet?.type !== "thinkdeepwide-film-frame" ||
      !Number.isFinite(packet.frame) ||
      !Array.isArray(packet.tape) ||
      !Array.isArray(packet.snapshot?.visibleNodeIds)
    )
      return;
    const ticket = ++generation;
    const navigating = lastSelected !== packet.snapshot.selectedNodeId;
    lastSelected = packet.snapshot.selectedNodeId;
    const started = performance.now();
    const applied = apply(packet.snapshot, packet.tape);
    const syncUsageHover = () =>
      window.dispatchEvent(
        new CustomEvent("thinkdeepwide-film-usage-hover", {
          detail: packet.usageHover ?? null,
        }),
      );
    const syncUsagePanel = () =>
      window.dispatchEvent(
        new CustomEvent("thinkdeepwide-film-usage-panel", {
          detail: packet.usagePanel ?? false,
        }),
      );
    syncUsagePanel();
    syncUsageHover();
    window.dispatchEvent(
      new CustomEvent("thinkdeepwide-film-context-menu", {
        detail: packet.contextMenu ?? null,
      }),
    );
    let passes = 0;
    let lastFingerprint: string | null = null;
    let stablePasses = 0;
    const settle = () => {
      if (ticket !== generation) return;
      const composer = document.querySelector<HTMLElement>(
        "#thread-detail-follow-up-composer",
      );
      const viewport = document.querySelector<HTMLElement>(
        "[data-tree-canvas-viewport]",
      );
      const world = document.querySelector<HTMLElement>(
        "[data-tree-canvas-world]",
      );
      const scroller = document.querySelector<HTMLElement>(".thread-scrollbar");
      if (composer) {
        const textHeight = Math.max(
          24,
          Array.from(composer.children).reduce(
            (height, child) => height + child.getBoundingClientRect().height,
            0,
          ),
        );
        const editorScroll = composer.closest<HTMLElement>(
          "[data-promptbox-editor-scroll]",
        );
        const main = composer.closest<HTMLElement>("[data-promptbox-main]");
        editorScroll?.style.setProperty(
          "height",
          `${textHeight + 24}px`,
          "important",
        );
        main?.style.setProperty("height", `${textHeight + 24}px`, "important");
      }
      const target = packet.tape.find(
        (n) => n.nodeId === packet.snapshot.selectedNodeId,
      );
      if (scroller) {
        const textNodes = document.createTreeWalker(
          scroller,
          NodeFilter.SHOW_TEXT,
        );
        while (textNodes.nextNode()) {
          const textNode = textNodes.currentNode;
          if (textNode.textContent?.includes("我再各个节点的讨论"))
            textNode.textContent = textNode.textContent.replace(
              "我再各个节点的讨论",
              "我在各个节点的讨论",
            );
        }
      }
      const visibleText = comparableText(scroller?.textContent ?? "");
      const promptReady =
        !target ||
        comparableIncludes(
          visibleText.replaceAll("*", ""),
          comparableText(target.userPrompt).replaceAll("*", ""),
        );
      const streamedText = target
        ? (packet.snapshot.streamedTextByNodeId[target.nodeId] ?? "")
        : "";
      const expectedAssistantText =
        streamedText.length > 0
          ? streamedText
          : packet.snapshot.generatingNodeIds.includes(target?.nodeId ?? "")
            ? ""
            : (target?.assistantText ?? "");
      const assistantReady =
        expectedAssistantText.trim().length === 0 ||
        currentAssistantIsRendered(visibleText, expectedAssistantText);
      const inputReady =
        (composer?.textContent ?? "").trim() ===
        packet.snapshot.composerText.trim();
      const treeReady =
        !viewport?.closest("aside[aria-hidden=true]") &&
        document.querySelectorAll("[data-tree-canvas-card]").length ===
          packet.snapshot.visibleNodeIds.length;
      const focusRange =
        scroller && packet.scrollFocus
          ? textRange(scroller, packet.scrollFocus.text)
          : null;
      const focusReady =
        packet.scrollFocus === undefined || focusRange !== null;
      if (!composer || !world || !viewport || !scroller) {
        passes += 1;
        if (passes < 240) window.setTimeout(settle, 16);
        else
          window.parent.postMessage(
            {
              type: "thinkdeepwide-film-error",
              frame: packet.frame,
              error: "Product frame did not settle",
              promptReady,
              assistantReady,
              inputReady,
            },
            event.origin,
          );
        return;
      }
      if (packet.usageHover !== undefined && packet.usageHover !== null) {
        composer.focus({ preventScroll: true });
      }
      syncUsagePanel();
      syncUsageHover();
      // Keep the product's actual card layout and edges, but lock the view to
      // the same framing on every frame instead of its interactive auto-pan.
      const nativeCards = Array.from(
        document.querySelectorAll<HTMLElement>("[data-tree-canvas-card]"),
      );
      const motion = packet.treeMotion
        ? filmTreeMotion(
            packet.tape,
            packet.snapshot.visibleNodeIds,
            new Map(
              nativeCards.map((card) => [
                card.dataset.treeCanvasCard!,
                { width: card.offsetWidth, height: card.offsetHeight },
              ]),
            ),
            packet.treeMotion.fromNodeIds,
            packet.treeMotion.progress,
          )
        : null;
      for (const card of nativeCards) {
        const r = motion?.nodes.get(card.dataset.treeCanvasCard!);
        if (r) {
          card.style.left = `${r.x}px`;
          card.style.top = `${r.y}px`;
        }
      }
      const w =
        motion?.width ?? (parseFloat(world.style.width) || world.offsetWidth);
      const h =
        motion?.height ??
        (parseFloat(world.style.height) || world.offsetHeight);
      // Fade the actual scrolling content. Footer and portal tooltip remain sharp.
      scroller.style.removeProperty("opacity");
      const content = scroller.querySelector<HTMLElement>(
        ":scope > div > div:first-child",
      );
      if (content)
        content.style.opacity = String(
          Math.max(0, Math.min(1, packet.timelineOpacity ?? 1)),
        );
      const z = Math.min(
        1.12,
        (viewport.clientWidth - 100) / Math.max(1, w),
        (viewport.clientHeight - 160) / Math.max(1, h),
      );
      const worldTransform = `translate(${(viewport.clientWidth - w * z) / 2}px, ${Math.max(45, (viewport.clientHeight - h * z) / 2) - 30}px) scale(${z})`;
      // React's delayed auto-fit can write another inline transform after ready.
      // A film-only stylesheet rule keeps ownership between captured packets.
      document.documentElement.style.setProperty(
        "--thinkdeepwide-film-tree-transform",
        worldTransform,
      );
      world.style.transform = worldTransform;
      let requestedScrollTop: number;
      if (packet.scrollFocus) {
        const focus = packet.scrollFocus;
        const destination = (text: string) => {
          const found = textRange(scroller, text);
          return found
            ? Math.max(
                0,
                found.getBoundingClientRect().top -
                  scroller.getBoundingClientRect().top +
                  scroller.scrollTop -
                  (focus.offset ?? 150),
              )
            : 0;
        };
        const to = destination(focus.text);
        const from = focus.fromBottom
          ? Math.max(0, scroller.scrollHeight - scroller.clientHeight)
          : destination(focus.from ?? focus.text);
        requestedScrollTop =
          from + (to - from) * Math.max(0, Math.min(1, focus.progress));
      } else {
        requestedScrollTop =
          packet.scrollProgress !== undefined
            ? Math.max(0, scroller.scrollHeight - scroller.clientHeight) *
              Math.max(0, Math.min(1, packet.scrollProgress))
            : packet.scroll === undefined
              ? scroller.scrollHeight
              : packet.scroll;
      }
      requestedScrollTop = Math.max(
        0,
        Math.min(
          Math.max(0, scroller.scrollHeight - scroller.clientHeight),
          requestedScrollTop,
        ),
      );
      scroller.scrollTop = requestedScrollTop;
      const scrollReady =
        Math.abs(scroller.scrollTop - requestedScrollTop) <= 1;
      const usageTooltip =
        Array.from(
          document.querySelectorAll<HTMLElement>("[data-film-usage-tooltip]"),
        ).find((tooltip) => {
          const bounds = tooltip.getBoundingClientRect();
          return (
            getComputedStyle(tooltip).visibility !== "hidden" &&
            bounds.width > 4 &&
            bounds.height > 4
          );
        }) ?? null;
      const footerReady =
        !packet.usagePanel ||
        (document.querySelector(
          '[data-thinkdeepwide-film-usage-state="ready"]',
        ) !== null &&
          (document.querySelector<HTMLElement>(
            "[data-thinkdeepwide-film-footer]",
          )?.offsetHeight ?? 0) > 20);
      const usageReady =
        footerReady &&
        (packet.usageHover === undefined ||
          packet.usageHover === null ||
          (document.querySelector("[data-cache-scope]") !== null &&
            usageTooltip !== null));
      const fingerprint = layoutFingerprint({
        composer,
        scroller,
        tooltip: usageTooltip,
        viewport,
        world,
      });
      stablePasses = fingerprint === lastFingerprint ? stablePasses + 1 : 0;
      lastFingerprint = fingerprint;
      passes += 1;
      if (
        !promptReady ||
        !assistantReady ||
        !inputReady ||
        !treeReady ||
        !focusReady ||
        !scrollReady ||
        !usageReady ||
        stablePasses < 2
      ) {
        if (passes < 240) window.setTimeout(settle, 16);
        else
          window.parent.postMessage(
            {
              type: "thinkdeepwide-film-error",
              frame: packet.frame,
              error: "Product frame did not settle",
              promptReady,
              assistantReady,
              visibleTail: visibleText.slice(-600),
              visibleHead: visibleText.slice(0, 1600),
              expectedPrompt: target?.userPrompt,
              expectedTail: comparableText(expectedAssistantText).slice(-600),
              focusReady,
              inputReady,
              scrollReady,
              usageReady,
              usage: usageDiagnostic(composer, packet.usageHover),
              stablePasses,
              navigating,
              elapsedMs: performance.now() - started,
            },
            event.origin,
          );
        return;
      }
      const highlights = Object.fromEntries(
        (packet.highlights ?? []).map((text) => {
          const found = scroller ? textRange(scroller, text) : null;
          return [
            text,
            found
              ? Array.from(found.getClientRects()).map((r) => ({
                  x: r.x,
                  y: r.y,
                  width: r.width,
                  height: r.height,
                }))
              : [],
          ];
        }),
      );
      const revealFor = (nodeId: string) =>
        Math.max(0, Math.min(1, packet.treeReveal?.[nodeId] ?? 1));
      for (const card of document.querySelectorAll<HTMLElement>(
        "[data-tree-canvas-card]",
      )) {
        const id = card.dataset.treeCanvasCard;
        const opacity = id === undefined ? 1 : revealFor(id);
        card.style.opacity = String(opacity);
        card.style.pointerEvents = opacity === 0 ? "none" : "";
      }
      for (const edge of document.querySelectorAll<SVGPathElement>(
        "[data-tree-canvas-edge-child]",
      )) {
        const parentId = edge.dataset.treeCanvasEdgeParent;
        const childId = edge.dataset.treeCanvasEdgeChild;
        const opacity =
          parentId === undefined || childId === undefined
            ? 1
            : Math.min(revealFor(parentId), revealFor(childId));
        edge.style.opacity = String(opacity);
        if (motion && parentId && childId) {
          const from = motion.nodes.get(parentId),
            to = motion.nodes.get(childId);
          if (from && to)
            edge.setAttribute(
              "d",
              treeCanvasConnectorPath({
                parentId,
                childId,
                from: { x: from.x + from.width / 2, y: from.y + from.height },
                to: { x: to.x + to.width / 2, y: to.y },
              }),
            );
          const edgeProgress = packet.treeMotion!.fromNodeIds.includes(childId)
            ? 1
            : packet.treeMotion!.edgeProgress;
          edge.style.opacity = String(edgeProgress);
          edge.setAttribute("pathLength", "1");
          edge.style.strokeDasharray = "1";
          edge.style.strokeDashoffset = String(1 - edgeProgress);
        } else {
          edge.removeAttribute("pathLength");
          edge.style.removeProperty("stroke-dasharray");
          edge.style.removeProperty("stroke-dashoffset");
        }
      }
      for (const edge of document.querySelectorAll<SVGPathElement>(
        "[data-tree-canvas-reference-edge]",
      )) {
        const sourceId = edge.dataset.treeCanvasReferenceSource;
        const targetId = edge.dataset.treeCanvasReferenceTarget;
        const opacity =
          sourceId === undefined || targetId === undefined
            ? 1
            : Math.min(revealFor(sourceId), revealFor(targetId));
        edge.style.opacity = String(opacity);
      }
      for (const node of document.querySelectorAll<SVGRectElement>(
        "[data-tree-canvas-minimap-node]",
      )) {
        const id = node.dataset.treeCanvasMinimapNode;
        node.style.opacity = String(id === undefined ? 1 : revealFor(id));
      }
      // Animate the existing message bubble; restore on each new frame/navigation.
      for (const old of document.querySelectorAll<HTMLElement>(
        "[data-film-message]",
      )) {
        old.style.removeProperty("transform");
        old.style.removeProperty("opacity");
        delete old.dataset.filmMessage;
      }
      const promptRange =
        scroller && target ? textRange(scroller, target.userPrompt) : null;
      const promptElement = promptRange?.startContainer.parentElement;
      const bubble =
        promptElement?.closest<HTMLElement>("[data-message-column]") ??
        promptElement;
      const message = rect(bubble ?? null);
      if (bubble && packet.messageAppearance !== undefined) {
        const p = Math.max(0, Math.min(1, packet.messageAppearance));
        bubble.dataset.filmMessage = "true";
        bubble.style.transform = `translateY(${(1 - p) * 22}px) scale(${0.97 + 0.03 * p})`;
        bubble.style.opacity = String(p);
      }
      const visibleCardElements = Array.from(
        document.querySelectorAll<HTMLElement>("[data-tree-canvas-card]"),
      ).filter((element) => {
        const id = element.dataset.treeCanvasCard;
        return id !== undefined && revealFor(id) > 0;
      });
      const cards = Object.fromEntries(
        visibleCardElements.map((el) => [el.dataset.treeCanvasCard, rect(el)]),
      );
      const summaries = Object.fromEntries(
        visibleCardElements.map((card) => [
          card.dataset.treeCanvasCard,
          rect(card.querySelector("[data-tree-node-summary]")),
        ]),
      );
      const metrics = Object.fromEntries(
        visibleCardElements.map((card) => [
          card.dataset.treeCanvasCard,
          rect(card.querySelector("[data-tree-node-metrics]")),
        ]),
      );
      const usageChips = Object.fromEntries(
        Array.from(
          document.querySelectorAll<HTMLElement>("[data-cache-scope]"),
        ).map((chip) => [chip.dataset.cacheScope, rect(chip)]),
      );
      const usageTooltipRect = rect(usageTooltip);
      const openMenu = Array.from(
        document.querySelectorAll<HTMLElement>("[role=menu]"),
      ).find((element) => element.dataset.state === "open");
      const menu =
        openMenu ??
        Array.from(document.querySelectorAll<HTMLElement>("[role=menu]")).find(
          (element) => getComputedStyle(element).visibility !== "hidden",
        );
      const menuItems = Object.fromEntries(
        Array.from(
          document.querySelectorAll<HTMLElement>("[data-film-menu-item]"),
        ).map((item) => [item.dataset.filmMenuItem, rect(item)]),
      );
      const menuMarkup =
        packet.contextMenu !== null && packet.contextMenu !== undefined && menu
          ? serializeMenuMarkup(menu)
          : null;
      if (menuMarkup !== null && menu !== undefined) {
        menu.style.setProperty("visibility", "hidden");
      } else {
        document
          .querySelectorAll<HTMLElement>("[role=menu]")
          .forEach((element) => element.style.removeProperty("visibility"));
      }
      const range = document.createRange();
      const walker = document.createTreeWalker(composer, NodeFilter.SHOW_TEXT);
      let lastText: Text | null = null;
      while (walker.nextNode()) {
        if (walker.currentNode.textContent?.length)
          lastText = walker.currentNode as Text;
      }
      if (lastText) {
        range.setStart(lastText, Math.max(0, lastText.length - 1));
        range.setEnd(lastText, lastText.length);
      } else {
        range.selectNodeContents(composer);
      }
      const tail = range.getBoundingClientRect();
      const caret = {
        x: tail.right,
        y: tail.y,
        width: 2,
        height: tail.height || 22,
      };
      const form =
        composer.closest("form") ?? composer.parentElement?.parentElement;
      // The normal UI suppresses tiny elapsed times. In a timed film the first
      // second must remain visible so a 1x wait cannot look frozen.
      const workLabel = Array.from(
        document.querySelectorAll<HTMLElement>(".animate-shine"),
      ).find((el) => /working|thinking|正在工作/i.test(el.textContent ?? ""));
      const activeId = packet.snapshot.generatingNodeId;
      if (workLabel && activeId) {
        const seconds = Math.floor(
          (packet.snapshot.displayElapsedByNodeId[activeId] ?? 0) / 1000,
        );
        workLabel.textContent =
          seconds <= 1 ? `Working ${seconds}s` : "Working";
      }
      // Serialize the actual product minimap, with computed paint values, so the
      // film can place it in screen space outside the camera crop. No fake nodes.
      const map = document.querySelector<SVGSVGElement>(
        "[data-tree-canvas-minimap]",
      );
      const mapCopy = map?.cloneNode(true) as SVGSVGElement | undefined;
      if (map && mapCopy) {
        const originals = [map, ...map.querySelectorAll("*")];
        const copies = [mapCopy, ...mapCopy.querySelectorAll("*")];
        originals.forEach((el, i) => {
          const css = getComputedStyle(el);
          for (const key of ["fill", "stroke"] as const)
            copies[i]?.setAttribute(key, css[key]);
        });
        mapCopy.removeAttribute("class");
        mapCopy.removeAttribute("data-tree-canvas-minimap");
        mapCopy.setAttribute("width", "100%");
        mapCopy.setAttribute("height", "100%");
        mapCopy.setAttribute(
          "style",
          "display:block;background:#f3f3f3;border:1px solid #d5d9de;border-radius:8px",
        );
      }
      window.parent.postMessage(
        {
          type: "thinkdeepwide-film-ready",
          frame: packet.frame,
          layout: {
            minimap: mapCopy?.outerHTML,
            cardPaint: packet.captureCards
              ? Object.fromEntries(
                  Array.from(
                    document.querySelectorAll<HTMLElement>(
                      "[data-tree-canvas-card]",
                    ),
                  ).map((card) => [
                    card.dataset.treeCanvasCard,
                    {
                      markup: serializeCardMarkup(card),
                      width: card.offsetWidth,
                      height: card.offsetHeight,
                    },
                  ]),
                )
              : undefined,
            footer: rect(
              document.querySelector("[data-thinkdeepwide-film-footer]"),
            ),
            sidebar: rect(
              document.querySelector(
                '[data-testid="app-desktop-sidebar-trigger"], [data-testid="app-sidebar-trigger-overlay"]',
              ),
            ),
            scrollMetrics: {
              top: scroller.scrollTop,
              max: scroller.scrollHeight - scroller.clientHeight,
            },
            caret,
            highlights,
            message,
            composer: rect(form ?? composer),
            input: rect(composer),
            tree: rect(viewport),
            cards,
            summaries,
            metrics,
            usageChips,
            usageTooltip: usageTooltipRect,
            menu: rect(menu ?? null),
            menuItems,
            menuMarkup,
            timeline: rect(scroller),
            working: rect(
              Array.from(
                document.querySelectorAll<HTMLElement>(".animate-shine"),
              )
                .find((element) =>
                  /working|thinking|正在工作/i.test(element.textContent ?? ""),
                )
                ?.closest("div") ?? null,
            ),
          },
        },
        event.origin,
      );
    };
    // The film camera can move this iframe fully offscreen. Chromium suspends
    // its animation frames there; polling DOM readiness must still progress.
    // Real geometry/content checks below remain the release condition.
    void Promise.resolve(applied).then(() => window.setTimeout(settle, 16));
  };
  window.addEventListener("message", receive);
  window.parent.postMessage({ type: "thinkdeepwide-film-mounted" }, "*");
  return () => {
    generation++;
    window.removeEventListener("message", receive);
    style.remove();
    document.documentElement.style.removeProperty(
      "--thinkdeepwide-film-tree-transform",
    );
  };
}
