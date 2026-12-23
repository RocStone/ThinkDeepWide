// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createPortal } from "react-dom";
import { TreeCanvas, type TreeCanvasItem } from "./TreeCanvas.js";
import { layoutTreeCanvas } from "./tree-canvas-layout.js";

const messages = {
  allReferences: "All references",
  automaticReference: "Automatic",
  disclosureDetail: "Detail",
  disclosureMetadata: "Metadata",
  disclosureResponse: "Response",
  exitFocus: "Exit TreeView focus",
  explicitReference: "Explicit",
  fitTree: "Fit entire tree (max 100%)",
  focusTree: "Focus TreeView",
  hideReferences: "Hide references",
  hideReferenceLines: "Hide reference lines",
  showReferenceLines: "Show reference lines",
  refreshTree: "Refresh TreeView",
  referenceCount: "reference",
  referenceDetails: "Reference details",
  requestedReference: "Requested",
  resetViewport: "Reset view to 100%",
  suppliedReference: "Supplied",
  zoomIn: "Zoom in",
  zoomInput: "Zoom percentage",
  zoomOut: "Zoom out",
  zoomSlider: "Zoom slider",
  followSelectedNode: "Follow selected node",
  keepCurrentView: "Keep current view",
};

function canvasProps() {
  return {
    focusView: {
      available: true,
      isActive: false,
      setActive: vi.fn(),
    },
    initialViewport: null,
  };
}

function viewportBounds(viewport: HTMLElement, width = 400, height = 400) {
  Object.defineProperty(viewport, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      bottom: height,
      height,
      left: 0,
      right: width,
      top: 0,
      width,
    }),
  });
}

function viewportTransform(world: HTMLElement) {
  const match =
    /^translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)$/.exec(
      world.style.transform,
    );
  if (match === null) {
    throw new Error(`Unexpected viewport transform: ${world.style.transform}`);
  }
  return {
    panX: Number(match[1]),
    panY: Number(match[2]),
    zoom: Number(match[3]),
  };
}

const items: readonly TreeCanvasItem[] = [
  {
    id: "root",
    children: [
      {
        id: "child",
        children: [],
        content: <button type="button">Child</button>,
      },
    ],
    content: <button type="button">Root</button>,
  },
];

function linearItems(count: number): readonly TreeCanvasItem[] {
  let child: TreeCanvasItem | undefined;
  for (let index = count; index >= 1; index -= 1) {
    child = {
      children: child === undefined ? [] : [child],
      content: <button type="button">Node {index}</button>,
      id: `node-${index}`,
    };
  }
  return child === undefined ? [] : [child];
}

function mixedStateItems(
  onSelect: (id: string) => void,
): readonly TreeCanvasItem[] {
  const item = (
    id: string,
    state: string,
    children: readonly TreeCanvasItem[] = [],
  ): TreeCanvasItem => ({
    children,
    content: (
      <button
        type="button"
        onClick={() => onSelect(id)}
        onKeyDown={(event) => {
          if (event.key !== " ") return;
          event.preventDefault();
          onSelect(id);
        }}
      >
        {state} {id}
      </button>
    ),
    id,
  });

  return [
    item("root", "completed", [
      item("a", "running", [
        item("a1", "completed", [item("a1x", "error")]),
        item("a2", "cancelled", [item("a2x", "completed")]),
      ]),
      item("b", "timeout", [
        item("b1", "completed", [item("b1x", "running")]),
        item("b2", "error", [item("b2x", "completed")]),
      ]),
      item("c", "completed", [
        item("c1", "running", [item("c1x", "cancelled")]),
        item("c2", "completed"),
      ]),
    ]),
  ];
}

afterEach(cleanup);

class ImmediateResizeObserver implements ResizeObserver {
  static observeCalls = 0;
  static disconnectCalls = 0;
  static unobserveCalls = 0;
  static instances = new Set<ImmediateResizeObserver>();

  private readonly observed = new Set<Element>();

  constructor(private readonly callback: ResizeObserverCallback) {
    ImmediateResizeObserver.instances.add(this);
  }

  disconnect() {
    ImmediateResizeObserver.disconnectCalls += 1;
    ImmediateResizeObserver.instances.delete(this);
    this.observed.clear();
  }

  observe(element: Element, _options?: ResizeObserverOptions) {
    ImmediateResizeObserver.observeCalls += 1;
    this.observed.add(element);
    const contentRect: DOMRectReadOnly = {
      bottom: 170,
      height: 170,
      left: 0,
      right: 230,
      toJSON: () => ({}),
      top: 0,
      width: 230,
      x: 0,
      y: 0,
    };
    const entry: ResizeObserverEntry = {
      borderBoxSize: [{ blockSize: 170, inlineSize: 230 }],
      contentBoxSize: [],
      contentRect,
      devicePixelContentBoxSize: [],
      target: element,
    };
    this.callback([entry], this);
  }

  unobserve() {
    ImmediateResizeObserver.unobserveCalls += 1;
  }

  static notify() {
    for (const observer of ImmediateResizeObserver.instances) {
      const entries = [...observer.observed].map((target) => ({
        borderBoxSize: [],
        contentBoxSize: [],
        contentRect: target.getBoundingClientRect(),
        devicePixelContentBoxSize: [],
        target,
      })) as ResizeObserverEntry[];
      observer.callback(entries, observer);
    }
  }
}

afterEach(() => {
  ImmediateResizeObserver.disconnectCalls = 0;
  ImmediateResizeObserver.observeCalls = 0;
  ImmediateResizeObserver.unobserveCalls = 0;
  ImmediateResizeObserver.instances.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("TreeCanvas", () => {
  it("centers a newly selected sibling without changing the saved zoom", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    const initialViewport = { panX: 13, panY: 29, zoom: 0.7 };
    const { rerender } = render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        followSelectedNode={true}
        items={items}
        messages={messages}
        {...canvasProps()}
        initialViewport={initialViewport}
        selectedItemId="child"
      />,
    );
    const viewport = screen.getByRole("tree");
    viewportBounds(viewport, 400, 600);
    act(() => ImmediateResizeObserver.notify());
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    expect(viewportTransform(world)).toEqual(initialViewport);
    const siblings = [
      {
        ...items[0]!,
        children: [
          ...items[0]!.children,
          { id: "sibling", children: [], content: <button>Sibling</button> },
        ],
      },
    ];
    rerender(
      <TreeCanvas
        ariaLabel="Conversation tree"
        followSelectedNode={true}
        items={siblings}
        messages={messages}
        {...canvasProps()}
        initialViewport={initialViewport}
        selectedItemId="sibling"
      />,
    );
    const sibling = screen
      .getByRole("button", { name: "Sibling" })
      .closest<HTMLElement>("[data-tree-canvas-card]")!;
    const transform = viewportTransform(world);
    expect(transform.zoom).toBe(0.7);
    const centerX =
      Number.parseFloat(sibling.style.left) +
      Number.parseFloat(sibling.style.width) / 2;
    const centerY = Number.parseFloat(sibling.style.top) + 170 / 2;
    expect(transform.panX + centerX * transform.zoom).toBeCloseTo(200);
    expect(transform.panY + centerY * transform.zoom).toBeCloseTo(300);
  });

  it("keeps the current view when follow-selected-node is off", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    const initialViewport = { panX: 13, panY: 29, zoom: 0.7 };
    const { rerender } = render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        followSelectedNode={false}
        items={items}
        messages={messages}
        {...canvasProps()}
        initialViewport={initialViewport}
        selectedItemId="child"
      />,
    );
    const viewport = screen.getByRole("tree");
    viewportBounds(viewport, 400, 600);
    act(() => ImmediateResizeObserver.notify());
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    expect(viewportTransform(world)).toEqual(initialViewport);
    const siblings = [
      {
        ...items[0]!,
        children: [
          ...items[0]!.children,
          { id: "sibling", children: [], content: <button>Sibling</button> },
        ],
      },
    ];
    rerender(
      <TreeCanvas
        ariaLabel="Conversation tree"
        followSelectedNode={false}
        items={siblings}
        messages={messages}
        {...canvasProps()}
        initialViewport={initialViewport}
        selectedItemId="sibling"
      />,
    );
    expect(viewportTransform(world)).toEqual(initialViewport);
  });

  it("stops auto-centering after the toolbar follow control is turned off", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    const initialViewport = { panX: 13, panY: 29, zoom: 0.7 };
    const { rerender } = render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        followSelectedNode={true}
        items={items}
        messages={messages}
        {...canvasProps()}
        initialViewport={initialViewport}
        selectedItemId="child"
      />,
    );
    const viewport = screen.getByRole("tree");
    viewportBounds(viewport, 400, 600);
    act(() => ImmediateResizeObserver.notify());
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    const follow = screen.getByRole("button", { name: "Keep current view" });
    expect(follow.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(follow);
    expect(
      screen
        .getByRole("button", { name: "Follow selected node" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    const siblings = [
      {
        ...items[0]!,
        children: [
          ...items[0]!.children,
          { id: "sibling", children: [], content: <button>Sibling</button> },
        ],
      },
    ];
    rerender(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={siblings}
        messages={messages}
        {...canvasProps()}
        initialViewport={initialViewport}
        selectedItemId="sibling"
      />,
    );
    expect(viewportTransform(world)).toEqual(initialViewport);
  });

  it("renders node content and exposes zoom recovery controls", () => {
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );

    expect(
      screen.getByRole("tree", { name: "Conversation tree" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Root" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Child" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Fit entire tree (max 100%)" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Reset view to 100%" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Follow selected node" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    expect(screen.getByRole("button", { name: "Focus TreeView" })).toBeTruthy();
    expect(screen.getByRole("slider", { name: "Zoom slider" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Zoom percentage" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("spinbutton", { name: "Zoom percentage" }),
    ).toBeNull();
    expect(document.querySelector("[data-tree-canvas-minimap]")).toBeTruthy();
    expect(
      document.querySelectorAll("[data-tree-canvas-minimap-node]"),
    ).toHaveLength(2);
    expect(
      document
        .querySelector("[data-tree-canvas-minimap] > rect")
        ?.getAttribute("fill"),
    ).toBe("var(--sidebar)");
    expect(
      document
        .querySelector("[data-tree-canvas-minimap-node]")
        ?.getAttribute("fill"),
    ).toBe("var(--sidebar-foreground)");
  });

  it("shows immediate product tooltips on pointer hover and keyboard focus", async () => {
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const visibleTooltipText = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="tooltip"]'))
        .find((tooltip) => tooltip.dataset.state !== "closed")
        ?.textContent?.trim();
    const zoomOut = screen.getByRole("button", { name: "Zoom out" });
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    const fit = screen.getByRole("button", {
      name: "Fit entire tree (max 100%)",
    });

    expect(zoomOut.getAttribute("title")).toBeNull();
    fireEvent.pointerMove(zoomOut, { pointerType: "mouse" });
    await waitFor(() => expect(visibleTooltipText()).toBe("Zoom out"));

    fireEvent.pointerLeave(zoomOut, { pointerType: "mouse" });
    fireEvent.pointerMove(zoomIn, { pointerType: "mouse" });
    await waitFor(() => expect(visibleTooltipText()).toBe("Zoom in"));

    fireEvent.pointerLeave(zoomIn, { pointerType: "mouse" });
    fit.focus();
    await waitFor(() =>
      expect(visibleTooltipText()).toBe("Fit entire tree (max 100%)"),
    );
    expect(document.activeElement).toBe(fit);
  });

  it("shows the refresh tooltip without a native title", async () => {
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        header={{
          onRefresh: vi.fn(),
          refreshing: false,
          subtitle: "3 nodes",
          title: "Conversation tree",
        }}
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const visibleTooltipText = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="tooltip"]'))
        .find((tooltip) => tooltip.dataset.state !== "closed")
        ?.textContent?.trim();
    const refresh = screen.getByRole("button", { name: "Refresh TreeView" });

    expect(refresh.getAttribute("title")).toBeNull();
    fireEvent.pointerMove(refresh, { pointerType: "mouse" });
    await waitFor(() => expect(visibleTooltipText()).toBe("Refresh TreeView"));

    fireEvent.pointerLeave(refresh, { pointerType: "mouse" });
    refresh.focus();
    await waitFor(() => expect(visibleTooltipText()).toBe("Refresh TreeView"));
    expect(document.activeElement).toBe(refresh);
  });

  it("renders measured top-down bounds and the shared edge geometry", () => {
    const layout = layoutTreeCanvas(
      [{ id: "root", children: [{ id: "child", children: [] }] }],
      new Map([
        ["root", { height: 170, width: 230 }],
        ["child", { height: 170, width: 230 }],
      ]),
    );
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );

    for (const [id, rect] of layout.nodes) {
      const card = document.querySelector<HTMLElement>(
        `[data-tree-canvas-card="${id}"]`,
      )!;
      expect(card.style.left).toBe(`${rect.x}px`);
      expect(card.style.top).toBe(`${rect.y}px`);
      expect(card.style.width).toBe(`${rect.width}px`);
    }
    const path = document.querySelector("[data-tree-canvas-world] path")!;
    expect(path.getAttribute("d")).toBe(
      "M 163 218 C 163 255.44, 163 255.44, 163 290",
    );
  });

  it("renders non-lineage Context References separately, aggregates repeats, and exposes endpoint navigation", () => {
    const onReferenceEndpointNavigate = vi.fn();
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        header={{
          onRefresh: vi.fn(),
          refreshing: false,
          subtitle: "2 nodes",
          title: "Tree",
        }}
        items={items}
        messages={messages}
        onReferenceEndpointNavigate={onReferenceEndpointNavigate}
        references={[
          {
            disclosureLevel: "metadata",
            id: "explicit-1",
            origin: "explicit",
            sourceNodeId: "root",
            state: "requested",
            targetNodeId: "child",
          },
          {
            disclosureLevel: "detail",
            id: "automatic-1",
            origin: "automatic",
            sourceNodeId: "root",
            state: "supplied",
            targetNodeId: "child",
          },
          {
            disclosureLevel: "response",
            id: "automatic-2",
            origin: "automatic",
            sourceNodeId: "root",
            state: "supplied",
            targetNodeId: "child",
          },
          {
            disclosureLevel: "detail",
            id: "unknown-endpoint",
            origin: "automatic",
            sourceNodeId: "root",
            state: "supplied",
            targetNodeId: "not-in-tree",
          },
        ]}
        {...canvasProps()}
      />,
    );

    expect(
      document.querySelectorAll("[data-tree-canvas-reference-edge]"),
    ).toHaveLength(2);
    const automaticEdge = document.querySelector<SVGPathElement>(
      '[data-tree-canvas-reference-origin="automatic"]',
    )!;
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    expect(automaticEdge.getAttribute("stroke-dasharray")).toBe("5 4");
    expect(automaticEdge.getAttribute("opacity")).toBe("0.26");

    fireEvent.pointerDown(automaticEdge, {
      button: 0,
      clientX: 10,
      clientY: 10,
      pointerId: 1,
    });
    fireEvent.pointerMove(screen.getByRole("tree"), {
      clientX: 40,
      clientY: 40,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("tree"), {
      clientX: 40,
      clientY: 40,
      pointerId: 1,
    });
    fireEvent.click(automaticEdge);
    expect(world.style.transform).toBe("translate(0px, 0px) scale(1)");
    expect(
      document.querySelector("[data-tree-canvas-reference-selection]"),
    ).toBeTruthy();

    fireEvent.focus(screen.getByRole("button", { name: "Root" }));
    expect(automaticEdge.getAttribute("opacity")).toBe("1");

    fireEvent.click(
      screen.getByRole("button", { name: /All references \(2\)/ }),
    );
    expect(
      document.querySelectorAll("[data-tree-canvas-reference-list-item]"),
    ).toHaveLength(2);

    fireEvent.keyDown(automaticEdge, { key: "Enter" });
    expect(
      document.querySelector("[data-tree-canvas-reference-selection]"),
    ).toBeTruthy();
    fireEvent.click(
      within(
        document.querySelector("[data-tree-canvas-reference-selection]")!,
      ).getByRole("button", { name: "root" }),
    );
    expect(onReferenceEndpointNavigate).toHaveBeenCalledWith("root");
  });

  it("zooms around the wheel pointer and resets the viewport", () => {
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    viewportBounds(viewport);

    fireEvent.wheel(viewport, { clientX: 120, clientY: 80, deltaY: -120 });
    const transform = viewportTransform(world);
    // A 120 px upward wheel event normalizes to -1.2 wheel steps. The
    // prototype's default 0.2× speed therefore means one fifth of a 10%
    // step, rather than treating 0.2 as the canvas's initial scale.
    const expectedZoom = Math.pow(1.1, 1.2 * 0.2);
    expect(transform.zoom).toBeCloseTo(expectedZoom);
    expect(transform.panX).toBeCloseTo(120 * (1 - expectedZoom));
    expect(transform.panY).toBeCloseTo(80 * (1 - expectedZoom));

    fireEvent.click(screen.getByRole("button", { name: "Reset view to 100%" }));
    expect(world.style.transform).toBe("translate(0px, 0px) scale(1)");
  });

  it("normalizes line and page wheel deltas before applying the configured speed", () => {
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        wheelZoomSpeed={1}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    viewportBounds(viewport, 400, 600);

    // -6 lines × 16 px = -96 px = -0.96 normalized wheel steps.
    fireEvent.wheel(viewport, {
      clientX: 100,
      clientY: 100,
      deltaMode: WheelEvent.DOM_DELTA_LINE,
      deltaY: -6,
    });
    expect(viewportTransform(world).zoom).toBeCloseTo(Math.pow(1.1, 0.96));

    fireEvent.click(screen.getByRole("button", { name: "Reset view to 100%" }));
    // A page event uses the current 600 px viewport height, then clamps to
    // four normalized steps so a page wheel cannot jump to an extreme zoom.
    fireEvent.wheel(viewport, {
      clientX: 100,
      clientY: 100,
      deltaMode: WheelEvent.DOM_DELTA_PAGE,
      deltaY: -1,
    });
    expect(viewportTransform(world).zoom).toBeCloseTo(Math.pow(1.1, 4));
  });

  it("caps an automatic fit at 100% without turning it into a saved user view", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBoundingClientRect(this: HTMLElement) {
        const isViewport = this.hasAttribute("data-tree-canvas-viewport");
        return {
          bottom: isViewport ? 700 : 170,
          height: isViewport ? 700 : 170,
          left: 0,
          right: isViewport ? 1000 : 230,
          top: 0,
          width: isViewport ? 1000 : 230,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );

    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    const transform = viewportTransform(world);
    expect(transform.zoom).toBe(1);
    expect(transform.panX).not.toBe(0);
    expect(transform.panY).not.toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Reset view to 100%" }));
    expect(viewportTransform(world)).toEqual({ panX: 0, panY: 0, zoom: 1 });
    bounds.mockRestore();
  });

  it("fits a selected local context by default; explicit Fit shows the entire Tree", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBoundingClientRect(this: HTMLElement) {
        const isViewport = this.hasAttribute("data-tree-canvas-viewport");
        return {
          bottom: isViewport ? 834 : 170,
          height: isViewport ? 834 : 170,
          left: 0,
          right: isViewport ? 442 : 230,
          top: 0,
          width: isViewport ? 442 : 230,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={linearItems(15)}
        messages={messages}
        selectedItemId="node-15"
        {...canvasProps()}
      />,
    );

    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    const transform = viewportTransform(world);
    expect(transform.zoom).toBeGreaterThan(0.5);
    fireEvent.click(
      screen.getByRole("button", { name: "Fit entire tree (max 100%)" }),
    );
    expect(viewportTransform(world).zoom).toBeLessThan(0.5);
    bounds.mockRestore();
  });

  it("re-fits an automatic local view after the canvas becomes narrow", async () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    let viewportWidth = 442;
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBoundingClientRect(this: HTMLElement) {
        const isViewport = this.hasAttribute("data-tree-canvas-viewport");
        return {
          bottom: isViewport ? 834 : 170,
          height: isViewport ? 834 : 170,
          left: 0,
          right: isViewport ? viewportWidth : 230,
          top: 0,
          width: isViewport ? viewportWidth : 230,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={linearItems(15)}
        messages={messages}
        selectedItemId="node-15"
        {...canvasProps()}
      />,
    );

    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    const initial = viewportTransform(world);
    viewportWidth = 304;
    await act(async () => {
      ImmediateResizeObserver.notify();
    });
    const resized = viewportTransform(world);
    expect(resized.zoom).toBeGreaterThan(0.5);
    expect(resized.panX).not.toBe(initial.panX);
    bounds.mockRestore();
  });

  it("restores a user viewport instead of replacing it with the initial fit", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
        initialViewport={{ panX: 41, panY: -23, zoom: 0.75 }}
      />,
    );

    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    expect(viewportTransform(world)).toEqual({
      panX: 41,
      panY: -23,
      zoom: 0.75,
    });
  });

  it("reports only explicit user viewport changes to its plugin owner", () => {
    const onViewportChange = vi.fn();
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        onViewportChange={onViewportChange}
        {...canvasProps()}
      />,
    );
    expect(onViewportChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(onViewportChange).toHaveBeenLastCalledWith({
      panX: 0,
      panY: 0,
      zoom: 1.2,
    });
  });

  it("starts panning at the prototype eight-pixel threshold and ignores card gestures", () => {
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;

    fireEvent.pointerDown(viewport, {
      button: 0,
      clientX: 10,
      clientY: 10,
      pointerId: 1,
    });
    fireEvent.pointerMove(viewport, { clientX: 17, clientY: 10, pointerId: 1 });
    expect(world.style.transform).toBe("translate(0px, 0px) scale(1)");

    fireEvent.pointerMove(viewport, { clientX: 18, clientY: 10, pointerId: 1 });
    expect(world.style.transform).toBe("translate(8px, 0px) scale(1)");
    fireEvent.pointerUp(viewport, { clientX: 18, clientY: 10, pointerId: 1 });

    fireEvent.pointerDown(screen.getByRole("button", { name: "Root" }), {
      button: 0,
      clientX: 18,
      clientY: 10,
      pointerId: 2,
    });
    fireEvent.pointerMove(viewport, { clientX: 90, clientY: 90, pointerId: 2 });
    expect(world.style.transform).toBe("translate(8px, 0px) scale(1)");
  });

  it("does not capture pointer events from Node controls rendered through a portal", () => {
    const portalItems: readonly TreeCanvasItem[] = [
      {
        children: [],
        content: (
          <>
            <button type="button">Root</button>
            {createPortal(
              <button type="button">Portal action</button>,
              document.body,
            )}
          </>
        ),
        id: "root",
      },
    ];
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={portalItems}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    const setPointerCapture = vi.fn();
    Object.defineProperty(viewport, "setPointerCapture", {
      configurable: true,
      value: setPointerCapture,
    });

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Portal action" }),
      {
        button: 0,
        clientX: 10,
        clientY: 10,
        pointerId: 4,
      },
    );
    fireEvent.pointerMove(viewport, {
      clientX: 30,
      clientY: 30,
      pointerId: 4,
    });

    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(world.style.transform).toBe("translate(0px, 0px) scale(1)");
  });

  it("ends an active drag without leaving pointer capture or click suppression behind", () => {
    class TestPointerEvent extends MouseEvent {
      readonly pointerId: number;

      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
      }
    }
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    const setPointerCapture = vi.fn();
    Object.defineProperties(viewport, {
      setPointerCapture: { configurable: true, value: setPointerCapture },
    });

    fireEvent(
      viewport,
      new TestPointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        clientX: 10,
        clientY: 10,
        pointerId: 7,
      }),
    );
    fireEvent(
      viewport,
      new TestPointerEvent("pointermove", {
        bubbles: true,
        clientX: 30,
        clientY: 10,
        pointerId: 7,
      }),
    );
    fireEvent(
      viewport,
      new TestPointerEvent("pointerup", {
        bubbles: true,
        clientX: 30,
        clientY: 10,
        pointerId: 7,
      }),
    );
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    const transformAfterEnd = viewportTransform(world);
    fireEvent(
      viewport,
      new TestPointerEvent("pointermove", {
        bubbles: true,
        clientX: 90,
        clientY: 90,
        pointerId: 7,
      }),
    );
    expect(viewportTransform(world)).toEqual(transformAfterEnd);

    fireEvent.click(viewport);
    fireEvent.pointerDown(viewport, {
      button: 0,
      clientX: 30,
      clientY: 10,
      pointerId: 8,
    });
    fireEvent.pointerMove(viewport, { clientX: 36, clientY: 16, pointerId: 8 });
    fireEvent.pointerUp(viewport, { clientX: 36, clientY: 16, pointerId: 8 });
    expect(viewportTransform(world)).toMatchObject({
      panX: 26,
      panY: 6,
      zoom: 1,
    });
  });

  it("keeps one local measurement subscription per card through repeated pan and zoom", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);

    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    viewportBounds(viewport);
    for (let index = 0; index < 12; index += 1) {
      fireEvent.pointerDown(viewport, {
        button: 0,
        clientX: 10 + index,
        clientY: 10,
        pointerId: index + 1,
      });
      fireEvent.pointerMove(viewport, {
        clientX: 20 + index,
        clientY: 16,
        pointerId: index + 1,
      });
      fireEvent.pointerUp(viewport, {
        clientX: 20 + index,
        clientY: 16,
        pointerId: index + 1,
      });
      fireEvent.wheel(viewport, {
        clientX: 120,
        clientY: 80,
        deltaY: index % 2 === 0 ? -120 : 120,
      });
    }

    expect(ImmediateResizeObserver.observeCalls).toBe(3);
    expect(worldTransformIsFinite()).toBe(true);

    function worldTransformIsFinite() {
      const world = document.querySelector<HTMLElement>(
        "[data-tree-canvas-world]",
      )!;
      const transform = viewportTransform(world);
      return (
        Number.isFinite(transform.panX) &&
        Number.isFinite(transform.panY) &&
        Number.isFinite(transform.zoom)
      );
    }
  });

  it("keeps selection, gestures, and observer cleanup stable on a 15-node mixed-state canvas", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    const selectNode = vi.fn();
    const mixedItems = mixedStateItems(selectNode);
    const rendered = render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={mixedItems}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    viewportBounds(viewport);

    const selectedCard = screen.getByRole("button", { name: "completed a1" });
    fireEvent.click(selectedCard);
    selectedCard.focus();
    fireEvent.keyDown(selectedCard, { key: " " });
    expect(selectNode).toHaveBeenNthCalledWith(1, "a1");
    expect(selectNode).toHaveBeenNthCalledWith(2, "a1");

    fireEvent.pointerDown(viewport, {
      button: 0,
      clientX: 20,
      clientY: 20,
      pointerId: 91,
    });
    fireEvent.pointerMove(viewport, {
      clientX: 27,
      clientY: 20,
      pointerId: 91,
    });
    const initialViewport = viewportTransform(world);
    expect(initialViewport.zoom).toBeGreaterThan(0);
    fireEvent.pointerMove(viewport, {
      clientX: 28,
      clientY: 20,
      pointerId: 91,
    });
    expect(viewportTransform(world)).toMatchObject({
      panX: initialViewport.panX + 8,
      panY: initialViewport.panY,
      zoom: initialViewport.zoom,
    });
    fireEvent.pointerUp(viewport, { clientX: 28, clientY: 20, pointerId: 91 });

    for (let index = 0; index < 16; index += 1) {
      fireEvent.wheel(viewport, {
        clientX: 160 + (index % 3) * 20,
        clientY: 100 + (index % 2) * 30,
        deltaY: index % 2 === 0 ? -180 : 120,
      });
    }
    const transform = viewportTransform(world);
    expect(Number.isFinite(transform.panX)).toBe(true);
    expect(Number.isFinite(transform.panY)).toBe(true);
    expect(Number.isFinite(transform.zoom)).toBe(true);
    expect(ImmediateResizeObserver.observeCalls).toBe(16);

    rendered.unmount();
    expect(ImmediateResizeObserver.disconnectCalls).toBeGreaterThan(0);
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={mixedItems}
        messages={messages}
        {...canvasProps()}
      />,
    );
    expect(ImmediateResizeObserver.observeCalls).toBe(32);
  });

  it("measures each card in its local border-box coordinate space without ref reattachment loops", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);

    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );

    expect(ImmediateResizeObserver.observeCalls).toBe(
      items.length + items[0]!.children.length + 1,
    );
  });

  it("uses a native non-passive wheel listener and releases it with observer resources on unmount", () => {
    vi.stubGlobal("ResizeObserver", ImmediateResizeObserver);
    const addEventListener = vi.spyOn(
      HTMLElement.prototype,
      "addEventListener",
    );
    const removeEventListener = vi.spyOn(
      HTMLElement.prototype,
      "removeEventListener",
    );
    const rendered = render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    const wheelListener = addEventListener.mock.calls.find(
      ([type, listener, options]) =>
        type === "wheel" &&
        typeof listener === "function" &&
        typeof options === "object" &&
        options !== null &&
        "passive" in options &&
        options.passive === false,
    )?.[1];

    expect(wheelListener).toBeTypeOf("function");
    const disconnectsBeforeUnmount = ImmediateResizeObserver.disconnectCalls;
    rendered.unmount();
    expect(removeEventListener).toHaveBeenCalledWith("wheel", wheelListener);
    expect(ImmediateResizeObserver.disconnectCalls).toBe(
      disconnectsBeforeUnmount + 2,
    );
    expect(viewport.isConnected).toBe(false);
  });

  it("edits the single zoom readout in place and preserves cancelled or invalid values", () => {
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        wheelZoomSpeed={20}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    viewportBounds(viewport);

    for (let index = 0; index < 20; index += 1) {
      fireEvent.wheel(viewport, {
        clientX: 100,
        clientY: 100,
        deltaY: -10_000,
      });
    }
    const readout = screen.getByRole("button", { name: "Zoom percentage" });
    expect(readout.textContent).toBe("2000%");

    fireEvent.click(readout);
    const maximumInput = screen.getByRole("spinbutton", {
      name: "Zoom percentage",
    });
    expect((maximumInput as HTMLInputElement).value).toBe("2000");
    fireEvent.change(maximumInput, { target: { value: "0" } });
    fireEvent.keyDown(maximumInput, { key: "Enter" });
    expect(
      screen.getByRole("button", { name: "Zoom percentage" }).textContent,
    ).toBe("1%");

    fireEvent.click(screen.getByRole("button", { name: "Zoom percentage" }));
    const committedInput = screen.getByRole("spinbutton", {
      name: "Zoom percentage",
    });
    fireEvent.change(committedInput, { target: { value: "125" } });
    fireEvent.blur(committedInput);
    expect(
      screen.getByRole("button", { name: "Zoom percentage" }).textContent,
    ).toBe("125%");

    fireEvent.click(screen.getByRole("button", { name: "Zoom percentage" }));
    const cancelledInput = screen.getByRole("spinbutton", {
      name: "Zoom percentage",
    });
    fireEvent.change(cancelledInput, { target: { value: "250" } });
    fireEvent.keyDown(cancelledInput, { key: "Escape" });
    expect(
      screen.getByRole("button", { name: "Zoom percentage" }).textContent,
    ).toBe("125%");

    fireEvent.click(screen.getByRole("button", { name: "Zoom percentage" }));
    const emptyInput = screen.getByRole("spinbutton", {
      name: "Zoom percentage",
    });
    fireEvent.change(emptyInput, { target: { value: "" } });
    fireEvent.keyDown(emptyInput, { key: "Enter" });
    expect(
      screen.getByRole("button", { name: "Zoom percentage" }).textContent,
    ).toBe("125%");

    const slider = screen.getByRole("slider", { name: "Zoom slider" });
    expect(Number((slider as HTMLInputElement).value)).toBeCloseTo(
      Math.log(1.25 / 0.01) / Math.log(20 / 0.01),
    );
  });

  it("uses the configured shortcut and Escape to enter and leave host-owned focus", () => {
    const focusView = {
      available: true,
      isActive: false,
      setActive: vi.fn(),
    };
    const rendered = render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        focusShortcut="Mod+Shift+Y"
        focusView={focusView}
        items={items}
        messages={messages}
      />,
    );

    const viewport = screen.getByRole("tree");
    viewport.focus();
    fireEvent.keyDown(viewport, { key: "Y", metaKey: true, shiftKey: true });
    expect(focusView.setActive).toHaveBeenCalledWith(true);

    rendered.rerender(
      <TreeCanvas
        ariaLabel="Conversation tree"
        focusShortcut="Mod+Shift+Y"
        focusView={{ ...focusView, isActive: true }}
        items={items}
        messages={messages}
      />,
    );

    fireEvent.keyDown(screen.getByRole("tree"), { key: "Escape" });
    expect(focusView.setActive).toHaveBeenCalledWith(false);
  });

  it("restores focus view on the first Escape from toolbar or node focus", () => {
    const setActive = vi.fn();
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        focusView={{ available: true, isActive: true, setActive }}
        items={items}
        messages={messages}
      />,
    );

    fireEvent.keyDown(
      screen.getByRole("button", { name: "Exit TreeView focus" }),
      { key: "Escape" },
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Root" }), {
      key: "Escape",
    });

    expect(setActive).toHaveBeenCalledTimes(2);
    expect(setActive).toHaveBeenNthCalledWith(1, false);
    expect(setActive).toHaveBeenNthCalledWith(2, false);
  });

  it("lets zoom editing consume Escape before focus view restores", () => {
    const setActive = vi.fn();
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        focusView={{ available: true, isActive: true, setActive }}
        items={items}
        messages={messages}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Zoom percentage" }));
    fireEvent.keyDown(
      screen.getByRole("spinbutton", { name: "Zoom percentage" }),
      { key: "Escape" },
    );

    expect(setActive).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Zoom percentage" }),
    ).toBeTruthy();
  });

  it("lets an editor-owned Escape stop before focus view restores", () => {
    const setActive = vi.fn();
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        focusView={{ available: true, isActive: true, setActive }}
        items={[
          {
            children: [],
            content: (
              <div data-tree-node-editor="" data-state="open">
                <input aria-label="Node editor" />
              </div>
            ),
            id: "root",
          },
        ]}
        messages={messages}
      />,
    );

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Node editor" }), {
      key: "Escape",
    });

    expect(setActive).not.toHaveBeenCalled();
  });

  it("honors an overlay that prevents Escape before the window handler", () => {
    const setActive = vi.fn();
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        focusView={{ available: true, isActive: true, setActive }}
        items={[
          {
            children: [],
            content: (
              <input
                aria-label="Portaled editor"
                onKeyDown={(event) => event.preventDefault()}
              />
            ),
            id: "root",
          },
        ]}
        messages={messages}
      />,
    );

    fireEvent.keyDown(
      screen.getByRole("textbox", { name: "Portaled editor" }),
      {
        key: "Escape",
      },
    );

    expect(setActive).not.toHaveBeenCalled();
  });

  it("restores focus view when Escape comes from an editor closing animation", () => {
    const setActive = vi.fn();
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        focusView={{ available: true, isActive: true, setActive }}
        items={[
          {
            children: [],
            content: (
              <div data-tree-node-editor="" data-state="closed">
                <input aria-label="Closing node editor" />
              </div>
            ),
            id: "root",
          },
        ]}
        messages={messages}
      />,
    );

    fireEvent.keyDown(
      screen.getByRole("textbox", { name: "Closing node editor" }),
      { key: "Escape" },
    );

    expect(setActive).toHaveBeenCalledOnce();
    expect(setActive).toHaveBeenCalledWith(false);
  });

  it("shows the workbench header and keeps canvas keyboard controls out of node navigation", () => {
    const onRefresh = vi.fn();
    const view = render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        header={{
          onRefresh,
          refreshing: false,
          subtitle: "3 nodes · automatically laid out",
          title: "Conversation tree",
        }}
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    const viewport = screen.getByRole("tree");
    const world = document.querySelector<HTMLElement>(
      "[data-tree-canvas-world]",
    )!;
    viewportBounds(viewport);

    expect(screen.getByText("3 nodes · automatically laid out")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh TreeView" }));
    expect(onRefresh).toHaveBeenCalledOnce();

    view.rerender(
      <TreeCanvas
        ariaLabel="Conversation tree"
        header={{
          onRefresh,
          refreshing: true,
          subtitle: "3 nodes · automatically laid out",
          title: "Conversation tree",
        }}
        items={items}
        messages={messages}
        {...canvasProps()}
      />,
    );
    expect(
      document.querySelector('[data-icon="Spinner"]')?.getAttribute("class"),
    ).toContain("motion-reduce:animate-none");

    const refreshedViewport = screen.getByRole("tree");
    refreshedViewport.focus();
    fireEvent.keyDown(refreshedViewport, { key: "+" });
    expect(viewportTransform(world).zoom).toBeGreaterThan(1);
    fireEvent.keyDown(refreshedViewport, { key: "ArrowLeft" });
    expect(viewportTransform(world).panX).toBeGreaterThan(0);
    fireEvent.keyDown(viewport, { key: "0" });
    expect(viewportTransform(world)).toEqual({ panX: 0, panY: 0, zoom: 1 });

    const root = screen.getByRole("button", { name: "Root" });
    root.focus();
    fireEvent.keyDown(root, { key: "ArrowLeft" });
    expect(viewportTransform(world)).toEqual({ panX: 0, panY: 0, zoom: 1 });
  });

  it("keeps the canvas world node when the selected item changes", () => {
    const { rerender } = render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        selectedItemId="root"
        {...canvasProps()}
      />,
    );
    const world = document.querySelector("[data-tree-canvas-world]");
    expect(world).not.toBeNull();
    rerender(
      <TreeCanvas
        ariaLabel="Conversation tree"
        items={items}
        messages={messages}
        selectedItemId="child"
        {...canvasProps()}
      />,
    );
    expect(document.querySelector("[data-tree-canvas-world]")).toBe(world);
  });

  it("hides context-reference overlay lines from the toolbar without removing lineage edges", () => {
    render(
      <TreeCanvas
        ariaLabel="Conversation tree"
        header={{
          onRefresh: vi.fn(),
          refreshing: false,
          subtitle: "2 nodes",
          title: "Conversation tree",
        }}
        items={items}
        messages={messages}
        references={[
          {
            disclosureLevel: "metadata",
            id: "ref_1",
            origin: "explicit",
            sourceNodeId: "root",
            state: "supplied",
            targetNodeId: "child",
          },
        ]}
        {...canvasProps()}
      />,
    );
    expect(
      document.querySelectorAll("[data-tree-canvas-reference-edge]"),
    ).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Hide reference lines" }),
    );
    expect(
      document.querySelectorAll("[data-tree-canvas-reference-edge]"),
    ).toHaveLength(0);
    expect(document.querySelector("[data-tree-canvas-world]")).not.toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Show reference lines" }),
    );
    expect(
      document.querySelectorAll("[data-tree-canvas-reference-edge]"),
    ).toHaveLength(1);
  });

  it("keeps reference lines hidden through selection, playback updates and panel remounts", () => {
    const treeKey = "reference-toggle-regression";
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    const props = {
      ...canvasProps(),
      ariaLabel: "Conversation tree",
      header: {
        onRefresh: vi.fn(),
        refreshing: false,
        subtitle: "2 nodes",
        title: "Tree",
      },
      items,
      messages,
      referenceVisibilityKey: treeKey,
      references: [
        {
          disclosureLevel: "metadata" as const,
          id: "ref_hidden",
          origin: "explicit" as const,
          sourceNodeId: "root",
          state: "supplied" as const,
          targetNodeId: "child",
        },
      ],
    };
    try {
      const view = render(<TreeCanvas {...props} selectedItemId="root" />);
      fireEvent.click(
        screen.getByRole("button", { name: "Hide reference lines" }),
      );
      for (const selectedItemId of ["child", "root", "child"]) {
        view.rerender(
          <TreeCanvas
            {...props}
            selectedItemId={selectedItemId}
            visibleReferenceCount={1}
          />,
        );
        expect(
          document.querySelector("[data-tree-canvas-reference-edge]"),
        ).toBeNull();
        expect(
          screen
            .getByRole("button", { name: "Show reference lines" })
            .getAttribute("aria-pressed"),
        ).toBe("false");
        expect(
          document.querySelector("[data-tree-canvas-edge-child]"),
        ).not.toBeNull();
      }
      view.unmount();
      const reopened = render(<TreeCanvas {...props} selectedItemId="child" />);
      expect(
        document.querySelector("[data-tree-canvas-reference-edge]"),
      ).toBeNull();
      // Another logical Tree keeps its own default; returning restores the choice.
      reopened.rerender(
        <TreeCanvas {...props} referenceVisibilityKey="other-reference-tree" />,
      );
      expect(
        document.querySelector("[data-tree-canvas-reference-edge]"),
      ).not.toBeNull();
      reopened.rerender(<TreeCanvas {...props} />);
      fireEvent.click(
        screen.getByRole("button", { name: "Show reference lines" }),
      );
      expect(
        document.querySelector("[data-tree-canvas-reference-edge]"),
      ).not.toBeNull();
      reopened.unmount();
      render(<TreeCanvas {...props} />);
      expect(
        screen
          .getByRole("button", { name: "Hide reference lines" })
          .getAttribute("aria-pressed"),
      ).toBe("true");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
