import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type RefCallback,
} from "react";
import { Icon } from "@bb/shared-ui/icon";
import {
  readReferenceLinesVisible,
  writeReferenceLinesVisible,
} from "./reference-line-storage.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@bb/shared-ui/tooltip";
import {
  layoutTreeCanvas,
  treeCanvasConnectorPath,
  type TreeCanvasLayoutNode,
  type TreeCanvasRect,
  type TreeCanvasSize,
} from "./tree-canvas-layout.js";

export interface TreeCanvasItem extends TreeCanvasLayoutNode {
  children: readonly TreeCanvasItem[];
  content: ReactNode;
}

export interface TreeCanvasViewport {
  panX: number;
  panY: number;
  zoom: number;
}

/**
 * A non-lineage relation supplied by the Node Memory projection. It is kept
 * outside TreeCanvasItem so a reference can never participate in automatic
 * tree geometry or be mistaken for product parentage.
 */
export interface TreeCanvasReference {
  disclosureLevel: "detail" | "metadata" | "response";
  id: string;
  origin: "automatic" | "explicit";
  sourceNodeId: string;
  state: "requested" | "supplied";
  targetNodeId: string;
}

interface AggregatedTreeCanvasReference {
  count: number;
  disclosureLevel: TreeCanvasReference["disclosureLevel"];
  key: string;
  origin: TreeCanvasReference["origin"];
  sourceNodeId: string;
  state: TreeCanvasReference["state"];
  targetNodeId: string;
}

interface PointerStart {
  panX: number;
  panY: number;
  pointerId: number;
  x: number;
  y: number;
}

export interface TreeCanvasMessages {
  exitFocus: string;
  fitTree: string;
  focusTree: string;
  refreshTree: string;
  resetViewport: string;
  zoomIn: string;
  zoomInput: string;
  zoomOut: string;
  zoomSlider: string;
  followSelectedNode: string;
  keepCurrentView: string;
  allReferences: string;
  automaticReference: string;
  disclosureDetail: string;
  disclosureMetadata: string;
  disclosureResponse: string;
  explicitReference: string;
  hideReferences: string;
  hideReferenceLines: string;
  showReferenceLines: string;
  referenceCount: string;
  referenceDetails: string;
  requestedReference: string;
  suppliedReference: string;
}

const MIN_ZOOM = 0.01;
const MAX_ZOOM = 20;
const RESET_ZOOM = 1;
export const TREE_WHEEL_ZOOM_SPEED_DEFAULT = 0.2;
const TREE_WHEEL_ZOOM_SPEED_MIN = 0.01;
const TREE_WHEEL_ZOOM_SPEED_MAX = 20;
const PAN_THRESHOLD_PX = 8;
const FIT_HORIZONTAL_PADDING_PX = 32;
const FIT_TOP_PADDING_PX = 32;
// The viewport controls are an overlay, so a symmetric content fit would put
// the current card beneath them. Keep a stable lower recovery lane instead.
const FIT_BOTTOM_PADDING_PX = 80;

export interface TreeCanvasFocusView {
  available: boolean;
  isActive: boolean;
  setActive(next: boolean): void;
}

export interface TreeCanvasHeader {
  onRefresh(): void;
  refreshing: boolean;
  status?: ReactNode;
  subtitle: string;
  title: string;
}

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function clampTreeWheelZoomSpeed(value: number): number {
  if (!Number.isFinite(value)) return TREE_WHEEL_ZOOM_SPEED_DEFAULT;
  return Math.min(
    TREE_WHEEL_ZOOM_SPEED_MAX,
    Math.max(TREE_WHEEL_ZOOM_SPEED_MIN, value),
  );
}

function normalizedWheelDelta(
  deltaY: number,
  deltaMode: number,
  viewportHeight: number,
): number {
  const pixels =
    deltaMode === WheelEvent.DOM_DELTA_LINE
      ? deltaY * 16
      : deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? deltaY * Math.max(1, viewportHeight)
        : deltaY;
  return Math.min(4, Math.max(-4, pixels / 100));
}

function wheelScaleFactor(
  deltaY: number,
  deltaMode: number,
  viewportHeight: number,
  speed: number,
): number {
  return Math.exp(
    -normalizedWheelDelta(deltaY, deltaMode, viewportHeight) *
      Math.log(1.1) *
      clampTreeWheelZoomSpeed(speed),
  );
}

function zoomFromSlider(value: number): number {
  return MIN_ZOOM * Math.pow(MAX_ZOOM / MIN_ZOOM, value);
}

function zoomToSlider(zoom: number): number {
  return Math.log(clampZoom(zoom) / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM);
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT")
  );
}

function isTreeNodeEditorTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('[data-tree-node-editor][data-state="open"]') !== null
  );
}

function isClosingTreeNodeEditorTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('[data-tree-node-editor][data-state="closed"]') !== null
  );
}

function focusShortcutMatches(event: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut
    .toLowerCase()
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  const key = parts.at(-1);
  if (
    key === undefined ||
    parts.length < 2 ||
    event.key.toLowerCase() !== key
  ) {
    return false;
  }
  const needsShift = parts.includes("shift");
  const needsMod = parts.includes("mod");
  const needsMeta = parts.includes("meta") || parts.includes("command");
  const needsControl = parts.includes("ctrl") || parts.includes("control");
  return (
    event.shiftKey === needsShift &&
    event.altKey === parts.includes("alt") &&
    (!needsMod || event.metaKey || event.ctrlKey) &&
    (!needsMeta || event.metaKey) &&
    (!needsControl || event.ctrlKey)
  );
}

function asLayoutNodes(
  items: readonly TreeCanvasItem[],
): readonly TreeCanvasLayoutNode[] {
  return items.map(({ children, id }) => ({
    children: asLayoutNodes(children as readonly TreeCanvasItem[]),
    id,
  }));
}

/**
 * The first view must preserve card-reading scale. It frames the selected
 * Node, its nearest two ancestors, and the sibling choices at those decision
 * points. The explicit Fit command remains the deliberate full-Tree overview.
 */
function initialContextItemIds(
  items: readonly TreeCanvasItem[],
  selectedItemId: string | null | undefined,
): ReadonlySet<string> {
  const itemsById = new Map<string, TreeCanvasItem>();
  const parentIdById = new Map<string, string | null>();
  let lastItemId: string | null = null;
  const visit = (item: TreeCanvasItem, parentId: string | null) => {
    itemsById.set(item.id, item);
    parentIdById.set(item.id, parentId);
    lastItemId = item.id;
    for (const child of item.children as readonly TreeCanvasItem[]) {
      visit(child, item.id);
    }
  };
  for (const item of items) visit(item, null);

  const focusId =
    selectedItemId !== undefined &&
    selectedItemId !== null &&
    itemsById.has(selectedItemId)
      ? selectedItemId
      : lastItemId;
  if (focusId === null) return new Set();

  const contextIds = new Set<string>();
  let currentId: string | null = focusId;
  for (let depth = 0; currentId !== null && depth < 3; depth += 1) {
    contextIds.add(currentId);
    for (const child of itemsById.get(currentId)?.children ?? []) {
      contextIds.add(child.id);
    }
    currentId = parentIdById.get(currentId) ?? null;
  }
  return contextIds;
}

function isCardOrControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      "[data-tree-canvas-card], [data-tree-canvas-controls], [data-tree-canvas-reference-edge]",
    ) !== null
  );
}

function sizeFromResizeObserverEntry(
  entry: ResizeObserverEntry,
): TreeCanvasSize {
  const borderBox = Array.isArray(entry.borderBoxSize)
    ? entry.borderBoxSize[0]
    : entry.borderBoxSize;
  if (borderBox !== undefined) {
    return {
      height: borderBox.blockSize,
      width: borderBox.inlineSize,
    };
  }
  return {
    height: entry.contentRect.height,
    width: entry.contentRect.width,
  };
}

function sizeFromMountedCard(element: HTMLDivElement): TreeCanvasSize {
  // offset dimensions are layout measurements and are therefore independent
  // of a restored or in-progress canvas transform. JSDOM exposes zero offsets,
  // so retain the rect fallback for the test/runtime environments without
  // layout dimensions.
  if (element.offsetWidth > 0 && element.offsetHeight > 0) {
    return { height: element.offsetHeight, width: element.offsetWidth };
  }
  const bounds = element.getBoundingClientRect();
  return { height: bounds.height, width: bounds.width };
}

const CANVAS_DOT_STYLE = {
  backgroundColor:
    "color-mix(in oklch, var(--sidebar) 96%, var(--sidebar-foreground))",
  backgroundImage:
    "radial-gradient(circle, color-mix(in oklab, var(--sidebar-foreground) 18%, transparent) 1px, transparent 1.25px)",
  backgroundSize: "18px 18px",
} as const;

const MINIMAP_WIDTH = 112;
const MINIMAP_HEIGHT = 72;
const MINIMAP_INSET = 7;

function TreeFitIcon() {
  return (
    <svg
      aria-hidden
      className="size-3.5"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
    >
      <path d="M9 4H4v5M15 4h5v5M20 15v5h-5M4 15v5h5" />
    </svg>
  );
}

function TreeFocusIcon() {
  return (
    <svg
      aria-hidden
      className="size-3.5"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
    >
      <path d="m9 9-5-5m0 0v4m0-4h4M15 9l5-5m0 0v4m0-4h-4M9 15l-5 5m0 0v-4m0 4h4m7-5 5 5m0 0v-4m0 4h-4" />
    </svg>
  );
}

function TreeRestoreIcon() {
  return (
    <svg
      aria-hidden
      className="size-3.5"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
    >
      <path d="M4 4l5 5M4 9h5V4M20 4l-5 5M20 9h-5V4M4 20l5-5M4 15h5v5M20 20l-5-5M20 15h-5v5" />
    </svg>
  );
}

type TreeCanvasReferenceMessages = Required<
  Pick<
    TreeCanvasMessages,
    | "allReferences"
    | "automaticReference"
    | "disclosureDetail"
    | "disclosureMetadata"
    | "disclosureResponse"
    | "explicitReference"
    | "hideReferences"
    | "hideReferenceLines"
    | "showReferenceLines"
    | "referenceCount"
    | "referenceDetails"
    | "requestedReference"
    | "suppliedReference"
  >
>;

function clamp(value: number, lower: number, upper: number): number {
  return Math.max(lower, Math.min(upper, value));
}

function referenceKey(
  reference: Pick<
    TreeCanvasReference,
    "origin" | "sourceNodeId" | "targetNodeId"
  >,
): string {
  return `${reference.sourceNodeId}\u0000${reference.targetNodeId}\u0000${reference.origin}`;
}

function aggregateReferences(
  references: readonly TreeCanvasReference[],
  visibleNodeIds: ReadonlySet<string>,
): readonly AggregatedTreeCanvasReference[] {
  const grouped = new Map<string, AggregatedTreeCanvasReference>();
  for (const reference of references) {
    if (
      reference.sourceNodeId === reference.targetNodeId ||
      !visibleNodeIds.has(reference.sourceNodeId) ||
      !visibleNodeIds.has(reference.targetNodeId)
    ) {
      continue;
    }
    const key = referenceKey(reference);
    const previous = grouped.get(key);
    if (previous === undefined) {
      grouped.set(key, {
        count: 1,
        disclosureLevel: reference.disclosureLevel,
        key,
        origin: reference.origin,
        sourceNodeId: reference.sourceNodeId,
        state: reference.state,
        targetNodeId: reference.targetNodeId,
      });
      continue;
    }
    previous.count += 1;
    if (reference.state === "supplied") previous.state = "supplied";
    if (reference.disclosureLevel === "response") {
      previous.disclosureLevel = "response";
    }
  }
  return [...grouped.values()].sort((left, right) =>
    left.key.localeCompare(right.key),
  );
}

function referencePath(source: TreeCanvasRect, target: TreeCanvasRect): string {
  const sourceCenter = {
    x: source.x + source.width / 2,
    y: source.y + source.height / 2,
  };
  const targetCenter = {
    x: target.x + target.width / 2,
    y: target.y + target.height / 2,
  };
  const horizontal =
    Math.abs(targetCenter.x - sourceCenter.x) >=
    Math.abs(targetCenter.y - sourceCenter.y);
  const from = horizontal
    ? {
        x:
          sourceCenter.x +
          (targetCenter.x >= sourceCenter.x
            ? source.width / 2
            : -source.width / 2),
        y: sourceCenter.y,
      }
    : {
        x: sourceCenter.x,
        y:
          sourceCenter.y +
          (targetCenter.y >= sourceCenter.y
            ? source.height / 2
            : -source.height / 2),
      };
  const to = horizontal
    ? {
        x:
          targetCenter.x +
          (targetCenter.x >= sourceCenter.x
            ? -target.width / 2
            : target.width / 2),
        y: targetCenter.y,
      }
    : {
        x: targetCenter.x,
        y:
          targetCenter.y +
          (targetCenter.y >= sourceCenter.y
            ? -target.height / 2
            : target.height / 2),
      };
  const middle = horizontal ? (from.x + to.x) / 2 : (from.y + to.y) / 2;
  return horizontal
    ? `M ${from.x} ${from.y} C ${middle} ${from.y}, ${middle} ${to.y}, ${to.x} ${to.y}`
    : `M ${from.x} ${from.y} C ${from.x} ${middle}, ${to.x} ${middle}, ${to.x} ${to.y}`;
}

function referenceLabel(
  reference: AggregatedTreeCanvasReference,
  messages: TreeCanvasReferenceMessages,
): string {
  const origin =
    reference.origin === "explicit"
      ? messages.explicitReference
      : messages.automaticReference;
  const state =
    reference.state === "supplied"
      ? messages.suppliedReference
      : messages.requestedReference;
  const disclosure =
    reference.disclosureLevel === "response"
      ? messages.disclosureResponse
      : reference.disclosureLevel === "detail"
        ? messages.disclosureDetail
        : messages.disclosureMetadata;
  return `${reference.sourceNodeId} → ${reference.targetNodeId}. ${origin}. ${state}. ${disclosure}. ${reference.count} ${messages.referenceCount}.`;
}

/** A local viewport only: it intentionally owns neither selection nor data. */
export function TreeCanvas({
  ariaLabel,
  focusShortcut = "Mod+Shift+Y",
  focusView,
  header,
  initialViewport = null,
  items,
  messages,
  onReferenceEndpointNavigate,
  onViewportChange,
  references = [],
  referenceVisibilityKey,
  followSelectedNode: followSelectedNodeProp = false,
  lockCenterSelected = false,
  onFollowSelectedNodeChange,
  selectedItemId,
  visibleReferenceCount = null,
  wheelZoomSpeed = TREE_WHEEL_ZOOM_SPEED_DEFAULT,
}: {
  ariaLabel: string;
  focusShortcut?: string;
  focusView: TreeCanvasFocusView;
  followSelectedNode?: boolean;
  header?: TreeCanvasHeader;
  initialViewport?: TreeCanvasViewport | null;
  items: readonly TreeCanvasItem[];
  lockCenterSelected?: boolean;
  messages: TreeCanvasMessages;
  /** Opens an endpoint through the App-owned Node selection transaction. */
  onFollowSelectedNodeChange?(enabled: boolean): void;
  onReferenceEndpointNavigate?(nodeId: string): void;
  onViewportChange?(viewport: TreeCanvasViewport): void;
  /** Context References only; never parent-child connectors or layout input. */
  references?: readonly TreeCanvasReference[];
  /** Stable logical Tree identity, independent of the selected execution Thread. */
  referenceVisibilityKey?: string;
  /** Current selection; later selection changes center the measured card at the current zoom. */
  selectedItemId?: string | null;
  visibleReferenceCount?: number | null;
  wheelZoomSpeed?: number;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const previousSelectionRef = useRef(selectedItemId);
  const observerRef = useRef<ResizeObserver | null>(null);
  const autoFitViewportSizeRef = useRef<string | null>(null);
  const elementsRef = useRef(new Map<string, HTMLDivElement>());
  const cardRefCallbacksRef = useRef(
    new Map<string, RefCallback<HTMLDivElement>>(),
  );
  const pointerStartRef = useRef<PointerStart | null>(null);
  const draggingRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const [measurements, setMeasurements] = useState<
    ReadonlyMap<string, TreeCanvasSize>
  >(() => new Map());
  const [viewportSize, setViewportSize] = useState<TreeCanvasSize | null>(null);
  const hasUserViewportRef = useRef(initialViewport !== null);
  const shouldPersistViewportRef = useRef(false);
  const hasInitialFitRef = useRef(false);
  const [viewport, setViewport] = useState<TreeCanvasViewport>(
    () => initialViewport ?? { panX: 0, panY: 0, zoom: RESET_ZOOM },
  );
  const [showReferenceList, setShowReferenceList] = useState(false);
  const [showReferenceLines, setShowReferenceLines] = useState(() =>
    referenceVisibilityKey === undefined
      ? true
      : readReferenceLinesVisible(referenceVisibilityKey),
  );
  useLayoutEffect(() => {
    setShowReferenceLines(
      referenceVisibilityKey === undefined
        ? true
        : readReferenceLinesVisible(referenceVisibilityKey),
    );
  }, [referenceVisibilityKey]);
  const [uncontrolledFollowSelectedNode, setUncontrolledFollowSelectedNode] =
    useState(followSelectedNodeProp);
  const followSelectedNode =
    onFollowSelectedNodeChange === undefined
      ? uncontrolledFollowSelectedNode
      : followSelectedNodeProp;
  const [selectedReferenceKey, setSelectedReferenceKey] = useState<
    string | null
  >(null);
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);
  const [activeControlTooltip, setActiveControlTooltip] = useState<
    string | null
  >(null);
  const [zoomDraft, setZoomDraft] = useState("");
  const [zoomEditing, setZoomEditing] = useState(false);
  const controlTooltipState = {
    activeLabel: activeControlTooltip,
    onClose: (label: string) =>
      setActiveControlTooltip((current) =>
        current === label ? null : current,
      ),
    onOpen: setActiveControlTooltip,
  };
  const viewportChangeRef = useRef(onViewportChange);
  viewportChangeRef.current = onViewportChange;

  useEffect(() => {
    if (!shouldPersistViewportRef.current) return;
    viewportChangeRef.current?.(viewport);
  }, [viewport]);

  const layoutNodes = useMemo(() => asLayoutNodes(items), [items]);
  const layout = useMemo(
    () => layoutTreeCanvas(layoutNodes, measurements),
    [layoutNodes, measurements],
  );
  const flattenedItems = useMemo(() => {
    const flattened: TreeCanvasItem[] = [];
    const visit = (item: TreeCanvasItem) => {
      flattened.push(item);
      for (const child of item.children as readonly TreeCanvasItem[])
        visit(child);
    };
    for (const item of items) visit(item);
    return flattened;
  }, [items]);

  const visibleCardIds = useMemo(
    () => new Set(flattenedItems.map((item) => item.id)),
    [flattenedItems],
  );
  const referenceMessages: TreeCanvasReferenceMessages = messages;
  const aggregatedReferences = useMemo(() => {
    const all = aggregateReferences(references, visibleCardIds);
    if (visibleReferenceCount === null) return all;
    return all.slice(0, Math.max(0, visibleReferenceCount));
  }, [references, visibleCardIds, visibleReferenceCount]);
  const selectedReference = useMemo(
    () =>
      selectedReferenceKey === null
        ? null
        : (aggregatedReferences.find(
            (reference) => reference.key === selectedReferenceKey,
          ) ?? null),
    [aggregatedReferences, selectedReferenceKey],
  );

  useEffect(() => {
    if (
      selectedReferenceKey !== null &&
      !aggregatedReferences.some(
        (reference) => reference.key === selectedReferenceKey,
      )
    ) {
      setSelectedReferenceKey(null);
    }
  }, [aggregatedReferences, selectedReferenceKey]);

  const setMeasurement = useCallback((id: string, size: TreeCanvasSize) => {
    const nextSize = {
      height: Math.ceil(size.height),
      width: Math.ceil(size.width),
    };
    if (nextSize.height <= 0 || nextSize.width <= 0) return;
    setMeasurements((current) => {
      const previous = current.get(id);
      if (
        previous?.height === nextSize.height &&
        previous.width === nextSize.width
      ) {
        return current;
      }
      const next = new Map(current);
      next.set(id, nextSize);
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const id = entry.target.getAttribute("data-tree-canvas-card");
        if (id !== null) setMeasurement(id, sizeFromResizeObserverEntry(entry));
      }
    });
    observerRef.current = observer;
    for (const element of elementsRef.current.values())
      observer.observe(element);
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [setMeasurement]);

  useEffect(() => {
    const viewportElement = viewportRef.current;
    if (viewportElement === null) return;
    const updateViewportSize = () => {
      const bounds = viewportElement.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const next = {
        height: Math.ceil(bounds.height),
        width: Math.ceil(bounds.width),
      };
      setViewportSize((current) =>
        current?.height === next.height && current.width === next.width
          ? current
          : next,
      );
    };
    updateViewportSize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateViewportSize);
    observer.observe(viewportElement);
    return () => observer.disconnect();
  }, []);

  const cardRef = useCallback(
    (id: string): RefCallback<HTMLDivElement> => {
      const existing = cardRefCallbacksRef.current.get(id);
      if (existing !== undefined) return existing;
      const callback: RefCallback<HTMLDivElement> = (element) => {
        const previous = elementsRef.current.get(id);
        if (previous === element) return;
        if (previous !== undefined) observerRef.current?.unobserve(previous);
        if (element === null) {
          elementsRef.current.delete(id);
          return;
        }
        elementsRef.current.set(id, element);
        // A live ResizeObserver reports later geometry changes, but it is not
        // guaranteed to deliver an initial record in the same frame. The first
        // fit needs the card's real bounds as soon as this DOM node is mounted.
        setMeasurement(id, sizeFromMountedCard(element));
        observerRef.current?.observe(element);
      };
      cardRefCallbacksRef.current.set(id, callback);
      return callback;
    },
    [setMeasurement],
  );

  useEffect(() => {
    for (const id of cardRefCallbacksRef.current.keys()) {
      if (visibleCardIds.has(id)) continue;
      const element = elementsRef.current.get(id);
      if (element !== undefined) observerRef.current?.unobserve(element);
      elementsRef.current.delete(id);
      cardRefCallbacksRef.current.delete(id);
    }
  }, [visibleCardIds]);

  useEffect(
    () => () => {
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
      }
    },
    [],
  );

  const fittedViewport = useCallback(
    (itemIds: ReadonlySet<string> | null): TreeCanvasViewport | null => {
      const bounds = viewportRef.current?.getBoundingClientRect();
      if (
        bounds === undefined ||
        bounds.width <= 0 ||
        bounds.height <= 0 ||
        layout.width <= 0 ||
        layout.height <= 0
      ) {
        return null;
      }
      const relevantRects =
        itemIds === null
          ? Array.from(layout.nodes.values())
          : Array.from(itemIds, (itemId) => layout.nodes.get(itemId)).filter(
              (rect): rect is TreeCanvasRect => rect !== undefined,
            );
      if (relevantRects.length === 0) return null;
      const left = Math.min(...relevantRects.map((rect) => rect.x));
      const top = Math.min(...relevantRects.map((rect) => rect.y));
      const right = Math.max(
        ...relevantRects.map((rect) => rect.x + rect.width),
      );
      const bottom = Math.max(
        ...relevantRects.map((rect) => rect.y + rect.height),
      );
      const width = right - left;
      const height = bottom - top;
      const zoom = Math.min(
        RESET_ZOOM,
        clampZoom(
          Math.min(
            (bounds.width - FIT_HORIZONTAL_PADDING_PX * 2) / width,
            (bounds.height - FIT_TOP_PADDING_PX - FIT_BOTTOM_PADDING_PX) /
              height,
          ),
        ),
      );
      return {
        panX: (bounds.width - width * zoom) / 2 - left * zoom,
        panY:
          FIT_TOP_PADDING_PX +
          (bounds.height -
            FIT_TOP_PADDING_PX -
            FIT_BOTTOM_PADDING_PX -
            height * zoom) /
            2 -
          top * zoom,
        zoom,
      };
    },
    [layout.height, layout.width, viewportSize],
  );

  const setUserViewport = useCallback(
    (
      next:
        | TreeCanvasViewport
        | ((current: TreeCanvasViewport) => TreeCanvasViewport),
    ) => {
      hasUserViewportRef.current = true;
      shouldPersistViewportRef.current = true;
      setViewport((current) =>
        typeof next === "function" ? next(current) : next,
      );
    },
    [],
  );

  const fit = useCallback(() => {
    const next = fittedViewport(null);
    if (next !== null) setUserViewport(next);
  }, [fittedViewport, setUserViewport]);

  const initialContextIds = useMemo(
    () => initialContextItemIds(items, selectedItemId),
    [items, selectedItemId],
  );

  useEffect(() => {
    if (
      hasUserViewportRef.current ||
      flattenedItems.length === 0 ||
      measurements.size < flattenedItems.length ||
      viewportSize === null
    ) {
      return;
    }
    const viewportSizeKey = `${viewportSize.width}x${viewportSize.height}`;
    if (
      hasInitialFitRef.current &&
      autoFitViewportSizeRef.current === viewportSizeKey
    ) {
      return;
    }
    const next = fittedViewport(initialContextIds);
    if (next === null) return;
    hasInitialFitRef.current = true;
    autoFitViewportSizeRef.current = viewportSizeKey;
    setViewport(next);
  }, [
    fittedViewport,
    flattenedItems.length,
    initialContextIds,
    measurements.size,
    viewportSize,
  ]);

  useLayoutEffect(() => {
    const previous = previousSelectionRef.current;
    if (!followSelectedNode || selectedItemId == null) {
      previousSelectionRef.current = selectedItemId;
      return;
    }
    if (!lockCenterSelected && previous === selectedItemId) return;
    if (!lockCenterSelected && (previous == null || selectedItemId == null)) {
      previousSelectionRef.current = selectedItemId;
      return;
    }
    const rect = layout.nodes.get(selectedItemId);
    const bounds = viewportRef.current?.getBoundingClientRect();
    if (
      !rect ||
      !measurements.has(selectedItemId) ||
      !bounds ||
      bounds.width <= 0 ||
      bounds.height <= 0
    )
      return;
    previousSelectionRef.current = selectedItemId;
    const panX = bounds.width / 2 - (rect.x + rect.width / 2) * viewport.zoom;
    const panY = bounds.height / 2 - (rect.y + rect.height / 2) * viewport.zoom;
    setUserViewport((current) => {
      if (
        Math.abs(current.panX - panX) < 0.5 &&
        Math.abs(current.panY - panY) < 0.5 &&
        current.zoom === viewport.zoom
      ) {
        return current;
      }
      return { panX, panY, zoom: viewport.zoom };
    });
  }, [
    followSelectedNode,
    layout.nodes,
    lockCenterSelected,
    measurements,
    selectedItemId,
    viewport.zoom,
    viewportSize,
  ]);

  const reset = useCallback(() => {
    setUserViewport({ panX: 0, panY: 0, zoom: RESET_ZOOM });
  }, [setUserViewport]);

  const toggleFollowSelectedNode = useCallback(() => {
    const next = !followSelectedNode;
    if (onFollowSelectedNodeChange === undefined) {
      setUncontrolledFollowSelectedNode(next);
      return;
    }
    onFollowSelectedNodeChange(next);
  }, [followSelectedNode, onFollowSelectedNodeChange]);

  const changeZoom = useCallback(
    (nextZoom: number) => {
      setUserViewport((current) => ({ ...current, zoom: clampZoom(nextZoom) }));
    },
    [setUserViewport],
  );

  const beginZoomEdit = () => {
    setZoomDraft(String(Math.round(viewport.zoom * 100)));
    setZoomEditing(true);
  };

  const finishZoomEdit = () => {
    const percent = zoomDraft.trim() === "" ? Number.NaN : Number(zoomDraft);
    if (Number.isFinite(percent)) changeZoom(percent / 100);
    setZoomEditing(false);
  };

  const panBy = useCallback(
    (x: number, y: number) => {
      setUserViewport((current) => ({
        ...current,
        panX: current.panX + x,
        panY: current.panY + y,
      }));
    },
    [setUserViewport],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (
        event.button !== 0 ||
        !(event.target instanceof Node) ||
        !event.currentTarget.contains(event.target) ||
        isCardOrControl(event.target)
      ) {
        return;
      }
      pointerStartRef.current = {
        panX: viewport.panX,
        panY: viewport.panY,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
      draggingRef.current = false;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    [viewport.panX, viewport.panY],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const start = pointerStartRef.current;
      if (start === null || start.pointerId !== event.pointerId) return;
      const deltaX = event.clientX - start.x;
      const deltaY = event.clientY - start.y;
      if (
        !draggingRef.current &&
        Math.hypot(deltaX, deltaY) < PAN_THRESHOLD_PX
      ) {
        return;
      }
      draggingRef.current = true;
      setUserViewport((current) => ({
        ...current,
        panX: start.panX + deltaX,
        panY: start.panY + deltaY,
      }));
    },
    [setUserViewport],
  );

  const handlePointerEnd = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const start = pointerStartRef.current;
      if (start === null || start.pointerId !== event.pointerId) return;
      if (draggingRef.current) {
        suppressNextClickRef.current = true;
        if (suppressClickTimerRef.current !== null) {
          window.clearTimeout(suppressClickTimerRef.current);
        }
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressNextClickRef.current = false;
          suppressClickTimerRef.current = null;
        }, 0);
      }
      pointerStartRef.current = null;
      draggingRef.current = false;
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    [],
  );

  const handleWheel = useCallback(
    (event: WheelEvent) => {
      const viewportElement = event.currentTarget;
      if (!(viewportElement instanceof HTMLDivElement)) return;
      const bounds = viewportElement.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      event.preventDefault();
      const pointerX = event.clientX - bounds.left;
      const pointerY = event.clientY - bounds.top;
      setUserViewport((current) => {
        const zoom = clampZoom(
          current.zoom *
            wheelScaleFactor(
              event.deltaY,
              event.deltaMode,
              bounds.height,
              wheelZoomSpeed,
            ),
        );
        const worldX = (pointerX - current.panX) / current.zoom;
        const worldY = (pointerY - current.panY) / current.zoom;
        return {
          panX: pointerX - worldX * zoom,
          panY: pointerY - worldY * zoom,
          zoom,
        };
      });
    },
    [setUserViewport, wheelZoomSpeed],
  );

  useEffect(() => {
    const viewportElement = viewportRef.current;
    if (viewportElement === null) return;
    viewportElement.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewportElement.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  useEffect(() => {
    const editorOwnedEscapes = new WeakSet<KeyboardEvent>();
    const captureEditorOwnedEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isTreeNodeEditorTarget(event.target)) {
        editorOwnedEscapes.add(event);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        focusView.isActive &&
        !editorOwnedEscapes.has(event) &&
        (!event.defaultPrevented || isClosingTreeNodeEditorTarget(event.target))
      ) {
        event.preventDefault();
        event.stopPropagation();
        focusView.setActive(false);
        return;
      }
      if (isTextEntryTarget(event.target)) return;
      const viewportElement = viewportRef.current;
      if (viewportElement === null || event.target !== viewportElement) {
        return;
      }
      if (focusView.available && focusShortcutMatches(event, focusShortcut)) {
        event.preventDefault();
        event.stopPropagation();
        focusView.setActive(!focusView.isActive);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      switch (event.key) {
        case "+":
        case "=":
          event.preventDefault();
          changeZoom(viewport.zoom * 1.2);
          break;
        case "-":
        case "_":
          event.preventDefault();
          changeZoom(viewport.zoom / 1.2);
          break;
        case "f":
        case "F":
          event.preventDefault();
          fit();
          break;
        case "0":
          event.preventDefault();
          reset();
          break;
        case "ArrowLeft":
          event.preventDefault();
          panBy(48, 0);
          break;
        case "ArrowRight":
          event.preventDefault();
          panBy(-48, 0);
          break;
        case "ArrowUp":
          event.preventDefault();
          panBy(0, 48);
          break;
        case "ArrowDown":
          event.preventDefault();
          panBy(0, -48);
          break;
      }
    };
    window.addEventListener("keydown", captureEditorOwnedEscape, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", captureEditorOwnedEscape, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [changeZoom, fit, focusShortcut, focusView, panBy, reset, viewport.zoom]);

  const minimap = useMemo(() => {
    const drawableWidth = MINIMAP_WIDTH - MINIMAP_INSET * 2;
    const drawableHeight = MINIMAP_HEIGHT - MINIMAP_INSET * 2;
    const scale = Math.min(
      drawableWidth / Math.max(1, layout.width),
      drawableHeight / Math.max(1, layout.height),
    );
    const contentWidth = layout.width * scale;
    const contentHeight = layout.height * scale;
    const offsetX = (MINIMAP_WIDTH - contentWidth) / 2;
    const offsetY = (MINIMAP_HEIGHT - contentHeight) / 2;
    const worldViewport =
      viewportSize === null
        ? null
        : {
            height: viewportSize.height / viewport.zoom,
            width: viewportSize.width / viewport.zoom,
            x: -viewport.panX / viewport.zoom,
            y: -viewport.panY / viewport.zoom,
          };
    const visible =
      worldViewport === null
        ? null
        : {
            height: Math.min(worldViewport.height, layout.height),
            width: Math.min(worldViewport.width, layout.width),
            x: clamp(
              worldViewport.x,
              0,
              Math.max(0, layout.width - worldViewport.width),
            ),
            y: clamp(
              worldViewport.y,
              0,
              Math.max(0, layout.height - worldViewport.height),
            ),
          };
    return { offsetX, offsetY, scale, visible };
  }, [layout.height, layout.nodes, layout.width, viewport, viewportSize]);

  return (
    <div className="@container relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-sidebar-border bg-sidebar">
      {header === undefined ? null : (
        <div
          data-tree-canvas-header=""
          className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-sidebar-border px-3 py-1"
        >
          <div className="min-w-0">
            <h2 className="truncate text-xs font-semibold tracking-tight text-sidebar-foreground">
              {header.title}
            </h2>
            <p className="truncate text-2xs text-muted-foreground">
              {header.subtitle}
            </p>
          </div>
          <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1">
            {header.status}
            {aggregatedReferences.length > 0 ? (
              <>
                <button
                  type="button"
                  aria-pressed={showReferenceLines}
                  className="rounded px-1.5 py-1 text-2xs font-medium text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
                  onClick={() => {
                    const visible = !showReferenceLines;
                    if (referenceVisibilityKey !== undefined) {
                      writeReferenceLinesVisible(
                        referenceVisibilityKey,
                        visible,
                      );
                    }
                    setShowReferenceLines(visible);
                  }}
                >
                  {showReferenceLines
                    ? referenceMessages.hideReferenceLines
                    : referenceMessages.showReferenceLines}
                </button>
                <button
                  type="button"
                  aria-controls="tree-canvas-reference-list"
                  aria-expanded={showReferenceList}
                  className="rounded px-1.5 py-1 text-2xs font-medium text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
                  onClick={() => setShowReferenceList((current) => !current)}
                >
                  {showReferenceList
                    ? referenceMessages.hideReferences
                    : referenceMessages.allReferences}{" "}
                  ({aggregatedReferences.length})
                </button>
              </>
            ) : null}
            <TooltipProvider delayDuration={0} skipDelayDuration={0}>
              <CanvasControlTooltip
                {...controlTooltipState}
                label={messages.refreshTree}
              >
                <button
                  type="button"
                  aria-label={messages.refreshTree}
                  aria-busy={header.refreshing || undefined}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
                  disabled={header.refreshing}
                  onClick={header.onRefresh}
                >
                  <Icon
                    name={header.refreshing ? "Spinner" : "RotateCcw"}
                    aria-hidden
                    className={
                      header.refreshing
                        ? "size-3.5 animate-spin motion-reduce:animate-none"
                        : "size-3.5"
                    }
                  />
                </button>
              </CanvasControlTooltip>
            </TooltipProvider>
          </div>
        </div>
      )}
      {selectedReference !== null ? (
        <div
          aria-live="polite"
          data-tree-canvas-reference-selection={selectedReference.key}
          className="flex flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-sidebar-border px-3 py-1.5 text-2xs text-muted-foreground"
        >
          <span className="font-medium text-sidebar-foreground">
            {referenceMessages.referenceDetails}:
          </span>
          <button
            type="button"
            className="rounded text-sidebar-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            onClick={() =>
              onReferenceEndpointNavigate?.(selectedReference.sourceNodeId)
            }
          >
            {selectedReference.sourceNodeId}
          </button>
          <span aria-hidden>→</span>
          <button
            type="button"
            className="rounded text-sidebar-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            onClick={() =>
              onReferenceEndpointNavigate?.(selectedReference.targetNodeId)
            }
          >
            {selectedReference.targetNodeId}
          </button>
          <span>
            {selectedReference.origin === "explicit"
              ? referenceMessages.explicitReference
              : referenceMessages.automaticReference}
            {" · "}
            {selectedReference.state === "supplied"
              ? referenceMessages.suppliedReference
              : referenceMessages.requestedReference}
            {" · "}
            {selectedReference.disclosureLevel === "response"
              ? referenceMessages.disclosureResponse
              : selectedReference.disclosureLevel === "detail"
                ? referenceMessages.disclosureDetail
                : referenceMessages.disclosureMetadata}
            {selectedReference.count > 1 ? ` · ${selectedReference.count}` : ""}
          </span>
        </div>
      ) : null}
      {(showReferenceList || header === undefined) &&
      aggregatedReferences.length > 0 ? (
        <aside
          id="tree-canvas-reference-list"
          aria-label={referenceMessages.allReferences}
          data-tree-canvas-reference-list=""
          className="max-h-40 overflow-y-auto border-b border-sidebar-border bg-sidebar px-3 py-2 text-2xs text-muted-foreground"
        >
          <ul className="space-y-1.5">
            {aggregatedReferences.map((reference) => (
              <li
                key={reference.key}
                data-tree-canvas-reference-list-item={reference.key}
                className="flex flex-wrap items-center gap-x-1.5 gap-y-1"
              >
                <button
                  type="button"
                  className="rounded text-sidebar-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                  onClick={() =>
                    onReferenceEndpointNavigate?.(reference.sourceNodeId)
                  }
                >
                  {reference.sourceNodeId}
                </button>
                <span aria-hidden>→</span>
                <button
                  type="button"
                  className="rounded text-sidebar-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                  onClick={() =>
                    onReferenceEndpointNavigate?.(reference.targetNodeId)
                  }
                >
                  {reference.targetNodeId}
                </button>
                <button
                  type="button"
                  aria-label={referenceLabel(reference, referenceMessages)}
                  className="rounded px-1 text-muted-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
                  onClick={() => setSelectedReferenceKey(reference.key)}
                >
                  {reference.origin === "explicit"
                    ? referenceMessages.explicitReference
                    : referenceMessages.automaticReference}
                  {" · "}
                  {reference.state === "supplied"
                    ? referenceMessages.suppliedReference
                    : referenceMessages.requestedReference}
                  {" · "}
                  {reference.disclosureLevel === "response"
                    ? referenceMessages.disclosureResponse
                    : reference.disclosureLevel === "detail"
                      ? referenceMessages.disclosureDetail
                      : referenceMessages.disclosureMetadata}
                  {reference.count > 1 ? ` · ${reference.count}` : ""}
                </button>
              </li>
            ))}
          </ul>
        </aside>
      ) : null}
      <div
        ref={viewportRef}
        role="tree"
        aria-label={ariaLabel}
        data-tree-canvas-viewport=""
        className="min-h-[20rem] flex-1 touch-none overflow-hidden"
        style={CANVAS_DOT_STYLE}
        tabIndex={0}
        onClickCapture={(event) => {
          if (!suppressNextClickRef.current) return;
          event.preventDefault();
          event.stopPropagation();
          suppressNextClickRef.current = false;
        }}
        onFocusCapture={(event) => {
          const card =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>("[data-tree-canvas-card]")
              : null;
          setFocusedItemId(card?.dataset.treeCanvasCard ?? null);
        }}
        onBlurCapture={(event) => {
          const nextTarget = event.relatedTarget;
          if (
            nextTarget instanceof Element &&
            event.currentTarget.contains(nextTarget)
          ) {
            return;
          }
          setFocusedItemId(null);
        }}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
      >
        <div
          data-tree-canvas-world=""
          className="relative origin-top-left"
          style={{
            height: layout.height,
            transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
            width: layout.width,
          }}
        >
          <svg
            aria-hidden
            className="pointer-events-none absolute inset-0 overflow-visible text-sidebar-border"
            height={layout.height}
            width={layout.width}
          >
            {layout.edges.map((edge) => (
              <path
                key={`${edge.parentId}-${edge.childId}`}
                data-tree-canvas-edge-child={edge.childId}
                data-tree-canvas-edge-parent={edge.parentId}
                d={treeCanvasConnectorPath(edge)}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            ))}
          </svg>
          {showReferenceLines ? (
            <svg
              aria-label={referenceMessages.allReferences}
              className="absolute inset-0 overflow-visible"
              data-tree-canvas-reference-overlay=""
              height={layout.height}
              role="group"
              width={layout.width}
            >
              <style>
                {
                  "@keyframes tree-ref-draw { from { opacity: 0; stroke-dashoffset: 48; } to { opacity: 1; stroke-dashoffset: 0; } }"
                }
              </style>
              {aggregatedReferences.map((reference) => {
                const source = layout.nodes.get(reference.sourceNodeId);
                const target = layout.nodes.get(reference.targetNodeId);
                if (source === undefined || target === undefined) return null;
                const selected =
                  selectedReferenceKey === reference.key ||
                  selectedItemId === reference.sourceNodeId ||
                  selectedItemId === reference.targetNodeId ||
                  focusedItemId === reference.sourceNodeId ||
                  focusedItemId === reference.targetNodeId;
                return (
                  <path
                    key={reference.key}
                    aria-label={referenceLabel(reference, referenceMessages)}
                    className={
                      reference.origin === "explicit"
                        ? "cursor-pointer text-primary outline-none"
                        : "cursor-pointer text-sidebar-foreground outline-none"
                    }
                    data-tree-canvas-reference-edge={reference.key}
                    data-tree-canvas-reference-origin={reference.origin}
                    data-tree-canvas-reference-source={reference.sourceNodeId}
                    data-tree-canvas-reference-target={reference.targetNodeId}
                    d={referencePath(source, target)}
                    fill="none"
                    opacity={selected ? 1 : 0.26}
                    role="button"
                    stroke="currentColor"
                    strokeDasharray={
                      reference.origin === "automatic" ? "5 4" : undefined
                    }
                    style={
                      visibleReferenceCount === null
                        ? undefined
                        : {
                            animation: "tree-ref-draw 0.45s ease-out both",
                          }
                    }
                    strokeWidth={selected ? 2.5 : 1.5}
                    tabIndex={0}
                    onClick={() => setSelectedReferenceKey(reference.key)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      setSelectedReferenceKey(reference.key);
                    }}
                  />
                );
              })}
            </svg>
          ) : null}
          {flattenedItems.map((item) => {
            const rect = layout.nodes.get(item.id);
            if (rect === undefined) return null;
            return (
              <div
                key={item.id}
                ref={cardRef(item.id)}
                data-tree-canvas-card={item.id}
                className="absolute"
                style={{ left: rect.x, top: rect.y, width: rect.width }}
              >
                {item.content}
              </div>
            );
          })}
        </div>
        <svg
          aria-hidden
          data-tree-canvas-minimap=""
          className="pointer-events-none absolute bottom-2 left-2 rounded-md border border-sidebar-border bg-sidebar/90 shadow-sm"
          height={MINIMAP_HEIGHT}
          viewBox={`0 0 ${MINIMAP_WIDTH} ${MINIMAP_HEIGHT}`}
          width={MINIMAP_WIDTH}
        >
          <rect
            fill="var(--sidebar)"
            height={MINIMAP_HEIGHT - 2}
            rx="5"
            stroke="var(--sidebar-foreground)"
            strokeOpacity="0.18"
            width={MINIMAP_WIDTH - 2}
            x="1"
            y="1"
          />
          {Array.from(layout.nodes, ([id, rect]) => (
            <rect
              key={id}
              data-tree-canvas-minimap-node={id}
              fill={
                id === selectedItemId
                  ? "var(--primary)"
                  : "var(--sidebar-foreground)"
              }
              fillOpacity={id === selectedItemId ? "1" : "0.36"}
              height={Math.max(2, rect.height * minimap.scale)}
              rx="1"
              width={Math.max(2, rect.width * minimap.scale)}
              x={minimap.offsetX + rect.x * minimap.scale}
              y={minimap.offsetY + rect.y * minimap.scale}
            />
          ))}
          {minimap.visible === null ? null : (
            <rect
              data-tree-canvas-minimap-viewport=""
              fill="var(--primary)"
              fillOpacity="0.1"
              height={Math.max(2, minimap.visible.height * minimap.scale)}
              pointerEvents="none"
              rx="1"
              stroke="var(--primary)"
              strokeWidth="1"
              width={Math.max(2, minimap.visible.width * minimap.scale)}
              x={minimap.offsetX + minimap.visible.x * minimap.scale}
              y={minimap.offsetY + minimap.visible.y * minimap.scale}
            />
          )}
        </svg>
        <TooltipProvider delayDuration={0} skipDelayDuration={0}>
          <div
            data-tree-canvas-controls=""
            className="absolute bottom-2 right-2 flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-md border border-sidebar-border bg-sidebar p-1 shadow-sm"
          >
            <CanvasControlTooltip
              {...controlTooltipState}
              label={messages.zoomOut}
            >
              <button
                type="button"
                aria-label={messages.zoomOut}
                onClick={() => changeZoom(viewport.zoom / 1.2)}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
              >
                <Icon name="ZoomOut" aria-hidden className="size-3.5" />
              </button>
            </CanvasControlTooltip>
            {zoomEditing ? (
              <CanvasControlTooltip
                {...controlTooltipState}
                label={messages.zoomInput}
              >
                <input
                  autoFocus
                  aria-label={messages.zoomInput}
                  className="h-6 w-10 shrink-0 rounded border-0 bg-transparent px-0 text-center text-2xs tabular-nums text-sidebar-foreground outline-none ring-sidebar-ring focus-visible:ring-2"
                  inputMode="numeric"
                  max="2000"
                  min="1"
                  onBlur={finishZoomEdit}
                  onChange={(event) => setZoomDraft(event.target.value)}
                  onFocus={(event) => event.currentTarget.select()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      finishZoomEdit();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setZoomEditing(false);
                    }
                  }}
                  step="1"
                  type="number"
                  value={zoomDraft}
                />
              </CanvasControlTooltip>
            ) : (
              <CanvasControlTooltip
                {...controlTooltipState}
                label={messages.zoomInput}
              >
                <button
                  aria-label={messages.zoomInput}
                  className="h-6 min-w-10 shrink-0 rounded px-1 text-center text-2xs tabular-nums text-muted-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2"
                  onClick={beginZoomEdit}
                  type="button"
                >
                  {Math.round(viewport.zoom * 100)}%
                </button>
              </CanvasControlTooltip>
            )}
            <CanvasControlTooltip
              {...controlTooltipState}
              label={messages.zoomIn}
            >
              <button
                type="button"
                aria-label={messages.zoomIn}
                onClick={() => changeZoom(viewport.zoom * 1.2)}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
              >
                <Icon name="ZoomIn" aria-hidden className="size-3.5" />
              </button>
            </CanvasControlTooltip>
            <CanvasControlTooltip
              {...controlTooltipState}
              label={messages.zoomSlider}
            >
              <input
                aria-label={messages.zoomSlider}
                className="hidden w-16 accent-sidebar-ring @[28rem]:block"
                max="1"
                min="0"
                onChange={(event) =>
                  changeZoom(zoomFromSlider(Number(event.target.value)))
                }
                step="0.001"
                type="range"
                value={zoomToSlider(viewport.zoom)}
              />
            </CanvasControlTooltip>
            <CanvasControlTooltip
              {...controlTooltipState}
              label={messages.fitTree}
            >
              <button
                type="button"
                aria-label={messages.fitTree}
                onClick={fit}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
              >
                <TreeFitIcon />
              </button>
            </CanvasControlTooltip>
            <CanvasControlTooltip
              {...controlTooltipState}
              label={messages.resetViewport}
            >
              <button
                type="button"
                aria-label={messages.resetViewport}
                onClick={reset}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
              >
                <Icon name="RotateCcw" aria-hidden className="size-3.5" />
              </button>
            </CanvasControlTooltip>
            <CanvasControlTooltip
              {...controlTooltipState}
              label={
                followSelectedNode
                  ? messages.keepCurrentView
                  : messages.followSelectedNode
              }
            >
              <button
                type="button"
                aria-label={
                  followSelectedNode
                    ? messages.keepCurrentView
                    : messages.followSelectedNode
                }
                aria-pressed={followSelectedNode}
                data-tree-canvas-follow=""
                onClick={toggleFollowSelectedNode}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
              >
                <Icon name="Target" aria-hidden className="size-3.5" />
              </button>
            </CanvasControlTooltip>
            {focusView.available ? (
              <CanvasControlTooltip
                {...controlTooltipState}
                label={
                  focusView.isActive ? messages.exitFocus : messages.focusTree
                }
              >
                <button
                  type="button"
                  aria-label={
                    focusView.isActive ? messages.exitFocus : messages.focusTree
                  }
                  aria-pressed={focusView.isActive}
                  onClick={() => focusView.setActive(!focusView.isActive)}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
                >
                  {focusView.isActive ? <TreeRestoreIcon /> : <TreeFocusIcon />}
                </button>
              </CanvasControlTooltip>
            ) : null}
          </div>
        </TooltipProvider>
      </div>
    </div>
  );
}

function CanvasControlTooltip({
  activeLabel,
  children,
  label,
  onClose,
  onOpen,
}: {
  activeLabel: string | null;
  children: ReactElement;
  label: string;
  onClose(label: string): void;
  onOpen(label: string): void;
}) {
  return (
    <Tooltip
      open={activeLabel === label}
      onOpenChange={(open) => {
        if (open) onOpen(label);
        else onClose(label);
      }}
    >
      <TooltipTrigger
        asChild
        onBlur={() => onClose(label)}
        onFocus={() => onOpen(label)}
        onPointerLeave={() => onClose(label)}
        onPointerMove={() => onOpen(label)}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent
        disableAnimation
        side="top"
        sideOffset={7}
        className="border border-sidebar-border bg-popover px-2.5 py-1.5 text-2xs font-medium text-popover-foreground shadow-md"
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
