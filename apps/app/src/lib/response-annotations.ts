import { atom } from "jotai";
import type { PromptInput } from "@bb/domain";

const CONTEXT_CHARS = 32;

export interface TextQuote {
  exact: string;
  prefix: string;
  suffix: string;
}

export interface ResponseAnnotation {
  id: string;
  threadId: string;
  messageId: string;
  quote: TextQuote;
  comment: string;
}

export const responseAnnotationsAtom = atom<readonly ResponseAnnotation[]>(
  [],
);

interface MappedTextNode {
  node: Text;
  start: number;
}

const HIDDEN_QUOTE_SELECTOR = ".katex-mathml, annotation, script, style";
const FORMULA_HOST_SELECTOR = ".katex";

function closestElement(node: Node): Element | null {
  return node instanceof Element ? node : node.parentElement;
}

function isHiddenQuoteText(node: Text): boolean {
  const parent = node.parentElement;
  return parent !== null && parent.closest(HIDDEN_QUOTE_SELECTOR) !== null;
}

function formulaHostForNode(node: Node): Element | null {
  return closestElement(node)?.closest(FORMULA_HOST_SELECTOR) ?? null;
}

function collectTextNodes(root: Node): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (!(current instanceof Text) || current.data.length === 0) continue;
    if (isHiddenQuoteText(current)) continue;
    nodes.push(current);
  }
  return nodes;
}

function documentText(root: Element): {
  text: string;
  nodes: MappedTextNode[];
} {
  const collected = collectTextNodes(root);
  let text = "";
  const nodes = collected.map((node) => {
    const start = text.length;
    text += node.data;
    return { node, start };
  });
  return { text, nodes };
}

function boundaryToOffset(
  nodes: readonly MappedTextNode[],
  container: Node | null,
  offset: number,
): number | null {
  if (container == null || typeof container.nodeType !== "number") {
    return null;
  }
  if (container.nodeType === Node.TEXT_NODE) {
    const entry = nodes.find((item) => item.node === container);
    if (entry === undefined) return null;
    return entry.start + Math.max(0, Math.min(offset, entry.node.data.length));
  }
  if (offset >= container.childNodes.length) {
    const lastInside = [...nodes]
      .reverse()
      .find((item) => container.contains(item.node));
    return lastInside === undefined
      ? null
      : lastInside.start + lastInside.node.data.length;
  }
  const child = container.childNodes[offset];
  if (child === undefined) return null;
  if (child.nodeType === Node.TEXT_NODE) {
    const entry = nodes.find((item) => item.node === child);
    return entry?.start ?? null;
  }
  const firstInside = nodes.find((item) => child.contains(item.node));
  return firstInside?.start ?? null;
}

function offsetToBoundary(
  nodes: readonly MappedTextNode[],
  offset: number,
): { node: Text; offset: number } | null {
  for (const entry of nodes) {
    const end = entry.start + entry.node.data.length;
    if (offset <= end) {
      return { node: entry.node, offset: offset - entry.start };
    }
  }
  const last = nodes.at(-1);
  return last === undefined
    ? null
    : { node: last.node, offset: last.node.data.length };
}

function rangeToOffsets(
  root: Element,
  range: Range,
): { start: number; end: number } | null {
  const { nodes } = documentText(root);
  const start = boundaryToOffset(nodes, range.startContainer, range.startOffset);
  const end = boundaryToOffset(nodes, range.endContainer, range.endOffset);
  if (start === null || end === null || end <= start) return null;
  return { start, end };
}

function offsetsToRange(
  nodes: readonly MappedTextNode[],
  start: number,
  end: number,
): Range | null {
  const startBound = offsetToBoundary(nodes, start);
  const endBound = offsetToBoundary(nodes, end);
  if (startBound === null || endBound === null) return null;
  const range = document.createRange();
  range.setStart(startBound.node, startBound.offset);
  range.setEnd(endBound.node, endBound.offset);
  return range.collapsed ? null : range;
}

function findQuoteStart(text: string, quote: TextQuote): number {
  const occurrences: number[] = [];
  let from = 0;
  while (from <= text.length) {
    const index = text.indexOf(quote.exact, from);
    if (index === -1) break;
    occurrences.push(index);
    from = index + 1;
  }
  if (occurrences.length === 0) return -1;
  if (occurrences.length === 1) return occurrences[0]!;

  let best = occurrences[0]!;
  let bestScore = -1;
  for (const index of occurrences) {
    const actualPrefix = text.slice(
      Math.max(0, index - quote.prefix.length),
      index,
    );
    const actualSuffix = text.slice(
      index + quote.exact.length,
      index + quote.exact.length + quote.suffix.length,
    );
    const score =
      (actualPrefix === quote.prefix ? 2 : 0) +
      (actualSuffix === quote.suffix ? 2 : 0);
    if (score > bestScore) {
      best = index;
      bestScore = score;
    }
  }
  return best;
}

export function describeTextQuote(
  root: Element,
  range: Range,
): TextQuote | null {
  const offsets = rangeToOffsets(root, range);
  if (offsets === null) return null;
  const { text } = documentText(root);
  const exact = text.slice(offsets.start, offsets.end);
  if (exact.trim().length === 0) return null;
  return {
    exact,
    prefix: text.slice(
      Math.max(0, offsets.start - CONTEXT_CHARS),
      offsets.start,
    ),
    suffix: text.slice(offsets.end, offsets.end + CONTEXT_CHARS),
  };
}

export function anchorTextQuote(
  root: Element,
  quote: TextQuote,
): Range | null {
  if (quote.exact.length === 0) return null;
  const { text, nodes } = documentText(root);
  const start = findQuoteStart(text, quote);
  if (start === -1) return null;
  return offsetsToRange(nodes, start, start + quote.exact.length);
}

export function wrapRangeText(
  range: Range,
  createMark: () => HTMLElement,
): HTMLElement[] {
  const rootNode = range.commonAncestorContainer;
  const root =
    rootNode.nodeType === Node.ELEMENT_NODE
      ? (rootNode as Element)
      : rootNode.parentElement;
  if (root === null) return [];
  const formulaHosts = new Set<Element>();
  const slices = collectTextNodes(root).flatMap((node) => {
    if (!range.intersectsNode(node)) return [];
    const formula = formulaHostForNode(node);
    if (formula !== null) {
      formulaHosts.add(formula);
      return [];
    }
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.data.length;
    return start < end ? [{ node, start, end }] : [];
  });
  const marks: HTMLElement[] = [];
  for (const slice of slices.reverse()) {
    const selected =
      slice.start === 0 ? slice.node : slice.node.splitText(slice.start);
    const selectedLength = slice.end - slice.start;
    if (selectedLength < selected.data.length) {
      selected.splitText(selectedLength);
    }
    const mark = createMark();
    selected.parentNode?.insertBefore(mark, selected);
    mark.appendChild(selected);
    marks.push(mark);
  }
  for (const host of formulaHosts) {
    if (host instanceof HTMLElement) marks.push(host);
  }
  return marks;
}

function lastNodeInDocument(nodes: readonly HTMLElement[]): HTMLElement | null {
  return nodes.reduce<HTMLElement | null>((last, node) => {
    if (last === null) return node;
    return last.compareDocumentPosition(node) &
      Node.DOCUMENT_POSITION_FOLLOWING
      ? node
      : last;
  }, null);
}

export function applyResponseAnnotationHighlight(
  root: Element,
  range: Range,
  annotationId: string,
): HTMLElement[] {
  const hosts = wrapRangeText(range, () => {
    const mark = document.createElement("mark");
    mark.setAttribute("data-response-annotation", "");
    mark.setAttribute("data-annotation-id", annotationId);
    return mark;
  });
  for (const host of hosts) {
    host.setAttribute("data-response-annotation", "");
    host.setAttribute("data-annotation-id", annotationId);
  }
  return hosts;
}

export function attachResponseAnnotationBadge(
  hosts: readonly HTMLElement[],
  args: { id: string; index: number },
): HTMLButtonElement | null {
  const last = lastNodeInDocument(hosts);
  if (last === null || last.parentNode === null) return null;
  const badge = document.createElement("button");
  badge.type = "button";
  badge.setAttribute("data-response-annotation-badge", "");
  badge.setAttribute("data-annotation-id", args.id);
  badge.setAttribute("aria-label", String(args.index));
  badge.textContent = String(args.index);
  last.parentNode.insertBefore(badge, last.nextSibling);
  return badge;
}

export function unwrapResponseAnnotationMarks(root: Element): void {
  for (const badge of [
    ...root.querySelectorAll("button[data-response-annotation-badge]"),
  ]) {
    badge.remove();
  }
  for (const host of [...root.querySelectorAll(".katex[data-response-annotation]")]) {
    host.removeAttribute("data-response-annotation");
    host.removeAttribute("data-annotation-id");
    host.removeAttribute("data-annotation-index");
    host.removeAttribute("data-annotation-last");
  }
  for (const mark of [
    ...root.querySelectorAll("mark[data-response-annotation]"),
  ]) {
    const parent = mark.parentNode;
    if (parent === null) continue;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  }
}

export function createResponseAnnotationId(): string {
  return globalThis.crypto.randomUUID();
}

export function addResponseAnnotation(
  annotations: readonly ResponseAnnotation[],
  next: Omit<ResponseAnnotation, "id">,
): readonly ResponseAnnotation[] {
  return [
    ...annotations,
    { ...next, id: createResponseAnnotationId() },
  ];
}

export function clearThreadResponseAnnotations(
  annotations: readonly ResponseAnnotation[],
  threadId: string,
): readonly ResponseAnnotation[] {
  return annotations.filter((item) => item.threadId !== threadId);
}

export function annotationsForMessage(
  annotations: readonly ResponseAnnotation[],
  args: { messageId: string; threadId: string },
): readonly ResponseAnnotation[] {
  return annotations.filter(
    (item) =>
      item.messageId === args.messageId && item.threadId === args.threadId,
  );
}

export function annotationsForThread(
  annotations: readonly ResponseAnnotation[],
  threadId: string,
): readonly ResponseAnnotation[] {
  return annotations.filter((item) => item.threadId === threadId);
}

export function updateResponseAnnotationComment(
  annotations: readonly ResponseAnnotation[],
  id: string,
  comment: string,
): readonly ResponseAnnotation[] {
  return annotations.map((item) =>
    item.id === id ? { ...item, comment } : item,
  );
}

export function removeResponseAnnotation(
  annotations: readonly ResponseAnnotation[],
  id: string,
): readonly ResponseAnnotation[] {
  return annotations.filter((item) => item.id !== id);
}

export function formatResponseAnnotationsForSend(
  annotations: readonly ResponseAnnotation[],
): string {
  return annotations
    .map((item) => {
      const quote = item.quote.exact.replace(/\s+/gu, " ").trim();
      if (quote.length === 0) return item.comment.trim();
      const quoted = `> ${quote}`;
      const comment = item.comment.trim();
      return comment.length === 0 ? quoted : `${quoted}\n${comment}`;
    })
    .filter((block) => block.length > 0)
    .join("\n\n");
}

export function promptInputWithResponseAnnotations(
  input: readonly PromptInput[],
  annotations: readonly ResponseAnnotation[],
): PromptInput[] {
  const formatted = formatResponseAnnotationsForSend(annotations);
  if (formatted.length === 0) return [...input];
  return [{ type: "text", text: `${formatted}\n\n`, mentions: [] }, ...input];
}
