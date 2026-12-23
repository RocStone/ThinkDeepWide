// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloatingFilePreview } from "./FloatingFilePreview";
import {
  clampFloatingFilePreviewBounds,
  FLOATING_FILE_PREVIEW_STORAGE_KEY,
} from "@/lib/floating-file-preview-state";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";

function setViewport({ height, width }: { height: number; width: number }) {
  Object.defineProperties(window, {
    innerHeight: { configurable: true, value: height, writable: true },
    innerWidth: { configurable: true, value: width, writable: true },
  });
}

describe("FloatingFilePreview", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setViewport({ height: 800, width: 1200 });
  });

  afterEach(() => cleanup());

  it("clamps persisted bounds into the visible viewport while preserving minimum dimensions", () => {
    expect(
      clampFloatingFilePreviewBounds({
        bounds: { height: 900, width: 1_500, x: 900, y: 700 },
        minHeight: 240,
        minWidth: 320,
        viewport: { height: 600, width: 1_000 },
      }),
    ).toEqual({ height: 600, width: 1_000, x: 0, y: 0 });
  });

  it("localizes the preview and keyboard resize controls in Simplified Chinese", () => {
    render(
      <AppLocaleOverrideProvider locale="zh-Hans">
        <FloatingFilePreview title="README.md" onClose={() => undefined}>
          Preview body
        </FloatingFilePreview>
      </AppLocaleOverrideProvider>,
    );

    expect(
      screen.getByRole("region", { name: "README.md 浮动预览" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭浮动预览" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "从右下角调整预览大小" }),
    ).toBeTruthy();
  });

  it("restores persisted bounds and writes their clamped visible position", () => {
    window.localStorage.setItem(
      FLOATING_FILE_PREVIEW_STORAGE_KEY,
      JSON.stringify({ height: 320, width: 480, x: 900, y: 700 }),
    );
    render(
      <FloatingFilePreview title="Preview">Preview body</FloatingFilePreview>,
    );
    const preview = screen.getByRole("region", {
      name: "Preview floating preview",
    });

    expect(preview.style.left).toBe("720px");
    expect(preview.style.top).toBe("480px");
    expect(
      JSON.parse(
        window.localStorage.getItem(FLOATING_FILE_PREVIEW_STORAGE_KEY) ?? "{}",
      ),
    ).toMatchObject({ height: 320, width: 480, x: 720, y: 480 });
  });

  it("moves, persists, and clamps the preview through keyboard controls", () => {
    render(
      <FloatingFilePreview
        title="README.md"
        initialBounds={{ height: 320, width: 480, x: 700, y: 300 }}
      >
        Preview body
      </FloatingFilePreview>,
    );
    const preview = screen.getByRole("region", {
      name: "README.md floating preview",
    });

    fireEvent.keyDown(
      screen.getByRole("button", { name: "Move preview: README.md" }),
      {
        key: "ArrowRight",
      },
    );

    expect(preview.style.left).toBe("716px");
    expect(
      JSON.parse(
        window.localStorage.getItem(FLOATING_FILE_PREVIEW_STORAGE_KEY) ?? "{}",
      ),
    ).toMatchObject({ x: 716, y: 300, width: 480, height: 320 });

    setViewport({ height: 400, width: 600 });
    fireEvent(window, new Event("resize"));
    expect(preview.style.height).toBe("320px");
    expect(preview.style.left).toBe("120px");
    expect(preview.style.top).toBe("80px");
    expect(preview.style.width).toBe("480px");
  });

  it("exposes all eight resize handles and updates bounds with a keyboard resize", () => {
    render(
      <FloatingFilePreview
        title="Preview"
        initialBounds={{ height: 320, width: 480, x: 80, y: 60 }}
      >
        Preview body
      </FloatingFilePreview>,
    );
    const preview = screen.getByRole("region", {
      name: "Preview floating preview",
    });
    const handles = screen.getAllByRole("button", {
      name: /Resize preview from/u,
    });

    expect(handles).toHaveLength(8);
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Resize preview from right edge" }),
      { key: "ArrowRight" },
    );

    expect(preview.style.width).toBe("496px");
  });

  it("releases pointer capture when a drag is cancelled", () => {
    const releasePointerCapture = vi.fn();
    render(
      <FloatingFilePreview title="Preview">Preview body</FloatingFilePreview>,
    );
    const moveHandle = screen.getByRole("button", {
      name: "Move preview: Preview",
    });
    Object.defineProperties(moveHandle, {
      hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
      releasePointerCapture: {
        configurable: true,
        value: releasePointerCapture,
      },
      setPointerCapture: { configurable: true, value: vi.fn() },
    });

    fireEvent.pointerDown(moveHandle, {
      button: 0,
      clientX: 100,
      clientY: 100,
      pointerId: 9,
    });
    fireEvent.pointerCancel(window, { pointerId: 9 });

    expect(releasePointerCapture).toHaveBeenCalledWith(9);
  });
});
