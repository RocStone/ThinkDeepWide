// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePanelResizeSnap } from "./usePanelResizeSnap";

function rect(left: number, width: number): DOMRect {
  return {
    bottom: 600,
    height: 600,
    left,
    right: left + width,
    top: 0,
    width,
    x: left,
    y: 0,
    toJSON: () => ({}),
  };
}

function SnapHarness({ onResize }: { onResize: (fraction: number) => void }) {
  const { onPointerDownCapture } = usePanelResizeSnap({
    axis: "x",
    onResize,
    target: { boundaryIndex: 1, childCount: 2 },
  });
  return (
    <div data-split-resize-grid-root="" data-testid="grid">
      <div data-testid="previous" />
      <div
        data-panel-resize-snap-handle=""
        data-testid="divider"
        onPointerDownCapture={(event) =>
          onPointerDownCapture(event.nativeEvent)
        }
      >
        <span data-testid="hit-target" />
      </div>
      <div data-testid="next" />
    </div>
  );
}

function NestedSnapHarness({
  onResize,
}: {
  onResize: (fraction: number) => void;
}) {
  const { onPointerDownCapture } = usePanelResizeSnap({
    axis: "x",
    onResize,
    target: { boundaryIndex: 1, childCount: 2 },
  });
  return (
    <div data-split-resize-grid-root="" data-testid="outer-grid">
      <div />
      <div data-split-resize-grid-root="" data-testid="inner-grid">
        <div data-testid="previous" />
        <div
          data-panel-resize-snap-handle=""
          data-testid="divider"
          onPointerDownCapture={(event) =>
            onPointerDownCapture(event.nativeEvent)
          }
        >
          <span data-testid="hit-target" />
        </div>
        <div data-testid="next" />
      </div>
      <div />
    </div>
  );
}

afterEach(() => cleanup());

describe("usePanelResizeSnap", () => {
  it("previews pointer movement locally and commits once at drag end", () => {
    const onResize = vi.fn();
    render(<SnapHarness onResize={onResize} />);
    const grid = screen.getByTestId("grid");
    const previous = screen.getByTestId("previous");
    const divider = screen.getByTestId("divider");
    const hitTarget = screen.getByTestId("hit-target");
    const next = screen.getByTestId("next");
    grid.getBoundingClientRect = () => rect(100, 800);
    previous.getBoundingClientRect = () => rect(100, 370);
    divider.getBoundingClientRect = () => rect(470, 1);
    next.getBoundingClientRect = () => rect(471, 429);
    const rawPanelMove = vi.fn();
    document.body.addEventListener("pointermove", rawPanelMove, true);

    try {
      fireEvent.pointerDown(hitTarget, { clientX: 470, pointerId: 40 });
      fireEvent.pointerMove(document.body, {
        buttons: 1,
        clientX: 450,
        pointerId: 40,
      });

      expect(rawPanelMove).not.toHaveBeenCalled();
      expect(onResize).not.toHaveBeenCalled();
      expect(previous.style.flex).toBe("0.4375 1 0px");
      expect(next.style.flex).toBe("0.5625 1 0px");

      fireEvent.pointerUp(window, { clientX: 450, pointerId: 40 });
      expect(onResize).toHaveBeenCalledOnce();
      expect(onResize).toHaveBeenLastCalledWith(0.4375);
    } finally {
      fireEvent.pointerUp(window, { clientX: 450, pointerId: 40 });
      document.body.removeEventListener("pointermove", rawPanelMove, true);
    }
  });

  it("captures the pointer and commits once if capture is lost", () => {
    const onResize = vi.fn();
    render(<SnapHarness onResize={onResize} />);
    const previous = screen.getByTestId("previous");
    const divider = screen.getByTestId("divider");
    const next = screen.getByTestId("next");
    previous.getBoundingClientRect = () => rect(100, 370);
    next.getBoundingClientRect = () => rect(471, 429);
    divider.setPointerCapture = vi.fn();
    divider.hasPointerCapture = vi.fn(() => true);
    divider.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(divider, { clientX: 470, pointerId: 46 });
    expect(divider.setPointerCapture).toHaveBeenCalledWith(46);
    fireEvent.pointerMove(divider, { buttons: 1, clientX: 450, pointerId: 46 });
    fireEvent.lostPointerCapture(divider, { pointerId: 46 });
    expect(onResize).toHaveBeenCalledExactlyOnceWith(0.4375);
    expect(divider.releasePointerCapture).toHaveBeenCalledWith(46);
    expect(screen.getByTestId("grid").hasAttribute("data-panel-resizing")).toBe(
      false,
    );
    fireEvent.pointerUp(window, { pointerId: 46 });
    expect(onResize).toHaveBeenCalledOnce();
  });

  it("marks only the active grid while preserving its collapse duration", () => {
    const onResize = vi.fn();
    render(<SnapHarness onResize={onResize} />);
    const grid = screen.getByTestId("grid");
    const previous = screen.getByTestId("previous");
    const divider = screen.getByTestId("divider");
    const hitTarget = screen.getByTestId("hit-target");
    const next = screen.getByTestId("next");
    grid.getBoundingClientRect = () => rect(100, 800);
    previous.getBoundingClientRect = () => rect(100, 370);
    divider.getBoundingClientRect = () => rect(470, 1);
    next.getBoundingClientRect = () => rect(471, 429);
    grid.style.setProperty("--panel-collapse-duration", "220ms");

    fireEvent.pointerDown(hitTarget, { clientX: 470, pointerId: 42 });
    expect(grid.hasAttribute("data-panel-resizing")).toBe(true);
    expect(grid.style.getPropertyValue("--panel-collapse-duration")).toBe(
      "220ms",
    );

    fireEvent.pointerUp(window, { clientX: 470, pointerId: 42 });
    expect(grid.hasAttribute("data-panel-resizing")).toBe(false);
    expect(grid.style.getPropertyValue("--panel-collapse-duration")).toBe(
      "220ms",
    );
  });

  it("releases when the panel library consumes pointerup before the snap handler", () => {
    const onResize = vi.fn();
    render(<SnapHarness onResize={onResize} />);
    const grid = screen.getByTestId("grid");
    const previous = screen.getByTestId("previous");
    const divider = screen.getByTestId("divider");
    const hitTarget = screen.getByTestId("hit-target");
    const next = screen.getByTestId("next");
    grid.getBoundingClientRect = () => rect(100, 800);
    previous.getBoundingClientRect = () => rect(100, 370);
    divider.getBoundingClientRect = () => rect(470, 1);
    next.getBoundingClientRect = () => rect(471, 429);
    grid.style.setProperty("--panel-collapse-duration", "220ms");
    const consumePointerUp = (event: PointerEvent) =>
      event.stopImmediatePropagation();
    window.addEventListener("pointerup", consumePointerUp, true);

    try {
      fireEvent.pointerDown(hitTarget, { clientX: 470, pointerId: 43 });
      fireEvent.pointerMove(document.body, {
        buttons: 1,
        clientX: 450,
        pointerId: 43,
      });
      fireEvent.pointerUp(document.body, { clientX: 450, pointerId: 43 });
      fireEvent.mouseUp(window, { clientX: 450 });
      expect(onResize).toHaveBeenCalledOnce();
      expect(onResize).toHaveBeenLastCalledWith(0.4375);
      const resizeCountAfterRelease = onResize.mock.calls.length;

      fireEvent.pointerMove(document.body, {
        buttons: 0,
        clientX: 430,
        pointerId: 43,
      });

      expect(onResize).toHaveBeenCalledTimes(resizeCountAfterRelease);
      expect(grid.hasAttribute("data-panel-resizing")).toBe(false);
    } finally {
      window.removeEventListener("pointerup", consumePointerUp, true);
    }
  });

  it("releases when pointer movement reports that no buttons remain held", () => {
    const onResize = vi.fn();
    render(<SnapHarness onResize={onResize} />);
    const grid = screen.getByTestId("grid");
    const previous = screen.getByTestId("previous");
    const divider = screen.getByTestId("divider");
    const hitTarget = screen.getByTestId("hit-target");
    const next = screen.getByTestId("next");
    grid.getBoundingClientRect = () => rect(100, 800);
    previous.getBoundingClientRect = () => rect(100, 370);
    divider.getBoundingClientRect = () => rect(470, 1);
    next.getBoundingClientRect = () => rect(471, 429);
    grid.style.setProperty("--panel-collapse-duration", "220ms");

    fireEvent.pointerDown(hitTarget, { clientX: 470, pointerId: 44 });
    fireEvent.pointerMove(document.body, {
      buttons: 0,
      clientX: 450,
      pointerId: 44,
    });

    expect(onResize).not.toHaveBeenCalled();
    expect(grid.hasAttribute("data-panel-resizing")).toBe(false);
  });

  it("marks the nearest nested panel grid and clears it on pointer cancellation", () => {
    const onResize = vi.fn();
    render(<NestedSnapHarness onResize={onResize} />);
    const outerGrid = screen.getByTestId("outer-grid");
    const innerGrid = screen.getByTestId("inner-grid");
    const previous = screen.getByTestId("previous");
    const divider = screen.getByTestId("divider");
    const hitTarget = screen.getByTestId("hit-target");
    const next = screen.getByTestId("next");
    previous.getBoundingClientRect = () => rect(100, 370);
    divider.getBoundingClientRect = () => rect(470, 1);
    next.getBoundingClientRect = () => rect(471, 429);

    fireEvent.pointerDown(hitTarget, { clientX: 470, pointerId: 45 });
    expect(innerGrid.hasAttribute("data-panel-resizing")).toBe(true);
    expect(outerGrid.hasAttribute("data-panel-resizing")).toBe(false);

    fireEvent.pointerCancel(window, { clientX: 470, pointerId: 45 });
    expect(innerGrid.hasAttribute("data-panel-resizing")).toBe(false);
    expect(onResize).not.toHaveBeenCalled();
  });

  it("clears the resize marker when the hook unmounts mid-drag", () => {
    const onResize = vi.fn();
    const view = render(<SnapHarness onResize={onResize} />);
    const grid = screen.getByTestId("grid");
    const previous = screen.getByTestId("previous");
    const divider = screen.getByTestId("divider");
    const hitTarget = screen.getByTestId("hit-target");
    const next = screen.getByTestId("next");
    previous.getBoundingClientRect = () => rect(100, 370);
    divider.getBoundingClientRect = () => rect(470, 1);
    next.getBoundingClientRect = () => rect(471, 429);

    fireEvent.pointerDown(hitTarget, { clientX: 470, pointerId: 46 });
    expect(grid.hasAttribute("data-panel-resizing")).toBe(true);

    view.unmount();
    expect(grid.hasAttribute("data-panel-resizing")).toBe(false);
    expect(onResize).not.toHaveBeenCalled();
  });

  it("bridges a fast outer-panel crossing into the shared two-pane grid", () => {
    const onResize = vi.fn();
    render(<SnapHarness onResize={onResize} />);
    const grid = screen.getByTestId("grid");
    const previous = screen.getByTestId("previous");
    const divider = screen.getByTestId("divider");
    const hitTarget = screen.getByTestId("hit-target");
    const next = screen.getByTestId("next");
    grid.getBoundingClientRect = () => rect(100, 800);
    previous.getBoundingClientRect = () => rect(100, 370);
    divider.getBoundingClientRect = () => rect(470, 1);
    next.getBoundingClientRect = () => rect(471, 429);

    fireEvent.pointerDown(hitTarget, { clientX: 470, pointerId: 41 });
    fireEvent.pointerMove(document.body, {
      buttons: 1,
      clientX: 560,
      pointerId: 41,
    });

    expect(onResize).not.toHaveBeenCalled();
    expect(previous.style.flex).toBe("0.5 1 0px");
    expect(next.style.flex).toBe("0.5 1 0px");
    expect(
      document.querySelector("[data-split-resize-snap-guide]"),
    ).not.toBeNull();

    fireEvent.pointerUp(window, { clientX: 560, pointerId: 41 });
    expect(onResize).toHaveBeenLastCalledWith(0.5);
    expect(document.querySelector("[data-split-resize-snap-guide]")).toBeNull();
  });
});
