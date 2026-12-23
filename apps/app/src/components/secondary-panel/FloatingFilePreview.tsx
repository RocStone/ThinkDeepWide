import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type PropsWithChildren,
} from "react";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  clampFloatingFilePreviewBounds,
  DEFAULT_FLOATING_FILE_PREVIEW_BOUNDS,
  getFloatingFilePreviewViewport,
  readFloatingFilePreviewBounds,
  writeFloatingFilePreviewBounds,
  type FloatingFilePreviewBounds,
} from "@/lib/floating-file-preview-state";
import { appMessage, type AppMessageKey } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";

type ResizeDirection =
  | "bottom"
  | "bottom-left"
  | "bottom-right"
  | "left"
  | "right"
  | "top"
  | "top-left"
  | "top-right";

type Interaction =
  | {
      kind: "move";
      originBounds: FloatingFilePreviewBounds;
      pointerId: number;
      x: number;
      y: number;
    }
  | {
      direction: ResizeDirection;
      kind: "resize";
      originBounds: FloatingFilePreviewBounds;
      pointerId: number;
      x: number;
      y: number;
    };

type InteractionStart =
  | { kind: "move" }
  | { direction: ResizeDirection; kind: "resize" };

interface ResizeHandle {
  direction: ResizeDirection;
  messageKey: AppMessageKey;
}

export interface FloatingFilePreviewProps extends PropsWithChildren {
  className?: string;
  initialBounds?: FloatingFilePreviewBounds;
  minHeight?: number;
  minWidth?: number;
  onClose?: () => void;
  storageKey?: string;
  title: string;
}

const DEFAULT_MIN_HEIGHT = 240;
const DEFAULT_MIN_WIDTH = 320;
const MOVE_STEP = 16;
const LARGE_MOVE_STEP = 64;
const RESIZE_HANDLES: readonly ResizeHandle[] = [
  { direction: "top", messageKey: "resizeTop" },
  { direction: "right", messageKey: "resizeRight" },
  { direction: "bottom", messageKey: "resizeBottom" },
  { direction: "left", messageKey: "resizeLeft" },
  { direction: "top-left", messageKey: "resizeTopLeft" },
  { direction: "top-right", messageKey: "resizeTopRight" },
  {
    direction: "bottom-right",
    messageKey: "resizeBottomRight",
  },
  {
    direction: "bottom-left",
    messageKey: "resizeBottomLeft",
  },
];

function getResizeHandleClassName(direction: ResizeDirection): string {
  switch (direction) {
    case "top":
      return "left-[18px] right-[18px] top-[-6px] h-3 cursor-ns-resize";
    case "right":
      return "bottom-[18px] right-[-6px] top-[18px] w-3 cursor-ew-resize";
    case "bottom":
      return "bottom-[-6px] left-[18px] right-[18px] h-3 cursor-ns-resize";
    case "left":
      return "bottom-[18px] left-[-6px] top-[18px] w-3 cursor-ew-resize";
    case "top-left":
      return "left-[-9px] top-[-9px] size-[18px] cursor-nwse-resize";
    case "top-right":
      return "right-[-9px] top-[-9px] size-[18px] cursor-nesw-resize";
    case "bottom-right":
      return "bottom-[-9px] right-[-9px] size-[18px] cursor-nwse-resize";
    case "bottom-left":
      return "bottom-[-9px] left-[-9px] size-[18px] cursor-nesw-resize";
  }
}

function resizeBounds({
  bounds,
  direction,
  horizontalDelta,
  verticalDelta,
}: {
  bounds: FloatingFilePreviewBounds;
  direction: ResizeDirection;
  horizontalDelta: number;
  verticalDelta: number;
}): FloatingFilePreviewBounds {
  const left = direction.includes("left");
  const right = direction.includes("right");
  const top = direction.includes("top");
  const bottom = direction.includes("bottom");
  return {
    height: bounds.height + (top ? -verticalDelta : bottom ? verticalDelta : 0),
    width:
      bounds.width + (left ? -horizontalDelta : right ? horizontalDelta : 0),
    x: bounds.x + (left ? horizontalDelta : 0),
    y: bounds.y + (top ? verticalDelta : 0),
  };
}

export function FloatingFilePreview({
  children,
  className,
  initialBounds = DEFAULT_FLOATING_FILE_PREVIEW_BOUNDS,
  minHeight = DEFAULT_MIN_HEIGHT,
  minWidth = DEFAULT_MIN_WIDTH,
  onClose,
  storageKey,
  title,
}: FloatingFilePreviewProps) {
  const locale = useAppLocale();
  const clampBounds = useCallback(
    (candidate: FloatingFilePreviewBounds) =>
      clampFloatingFilePreviewBounds({
        bounds: candidate,
        minHeight,
        minWidth,
        viewport: getFloatingFilePreviewViewport(),
      }),
    [minHeight, minWidth],
  );
  const [bounds, setBounds] = useState(() =>
    clampBounds(
      readFloatingFilePreviewBounds({ fallback: initialBounds, storageKey }),
    ),
  );
  const boundsRef = useRef(bounds);
  const interactionRef = useRef<Interaction | null>(null);
  const captureTargetRef = useRef<HTMLElement | null>(null);

  const commitBounds = useCallback(
    (candidate: FloatingFilePreviewBounds) => {
      const nextBounds = clampBounds(candidate);
      boundsRef.current = nextBounds;
      setBounds(nextBounds);
      writeFloatingFilePreviewBounds({ bounds: nextBounds, storageKey });
    },
    [clampBounds, storageKey],
  );

  useLayoutEffect(() => {
    const restoreBounds = clampBounds(
      readFloatingFilePreviewBounds({ fallback: initialBounds, storageKey }),
    );
    boundsRef.current = restoreBounds;
    setBounds(restoreBounds);
    writeFloatingFilePreviewBounds({ bounds: restoreBounds, storageKey });
  }, [clampBounds, initialBounds, storageKey]);

  useEffect(() => {
    const handleViewportResize = () => commitBounds(boundsRef.current);
    window.addEventListener("resize", handleViewportResize);
    return () => window.removeEventListener("resize", handleViewportResize);
  }, [commitBounds]);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (interaction === null) {
        return;
      }
      const horizontalDelta = event.clientX - interaction.x;
      const verticalDelta = event.clientY - interaction.y;
      if (interaction.kind === "move") {
        commitBounds({
          ...interaction.originBounds,
          x: interaction.originBounds.x + horizontalDelta,
          y: interaction.originBounds.y + verticalDelta,
        });
        return;
      }
      commitBounds(
        resizeBounds({
          bounds: interaction.originBounds,
          direction: interaction.direction,
          horizontalDelta,
          verticalDelta,
        }),
      );
    };
    const finishPointerInteraction = () => {
      const target = captureTargetRef.current;
      const pointerId = interactionRef.current?.pointerId;
      if (
        target !== null &&
        target !== undefined &&
        pointerId !== undefined &&
        target.hasPointerCapture?.(pointerId)
      ) {
        target.releasePointerCapture(pointerId);
      }
      captureTargetRef.current = null;
      interactionRef.current = null;
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", finishPointerInteraction);
    window.addEventListener("pointercancel", finishPointerInteraction);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", finishPointerInteraction);
      window.removeEventListener("pointercancel", finishPointerInteraction);
      finishPointerInteraction();
    };
  }, [commitBounds]);

  const startInteraction = useCallback(
    (event: ReactPointerEvent<HTMLElement>, interaction: InteractionStart) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      captureTargetRef.current = event.currentTarget;
      interactionRef.current = {
        ...interaction,
        originBounds: boundsRef.current,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
    },
    [],
  );

  const moveWithKeyboard = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const step = event.shiftKey ? LARGE_MOVE_STEP : MOVE_STEP;
      const movement = {
        ArrowDown: { x: 0, y: step },
        ArrowLeft: { x: -step, y: 0 },
        ArrowRight: { x: step, y: 0 },
        ArrowUp: { x: 0, y: -step },
      }[event.key];
      if (movement === undefined) {
        return;
      }
      event.preventDefault();
      commitBounds({
        ...boundsRef.current,
        x: boundsRef.current.x + movement.x,
        y: boundsRef.current.y + movement.y,
      });
    },
    [commitBounds],
  );

  const resizeWithKeyboard = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, direction: ResizeDirection) => {
      const step = event.shiftKey ? LARGE_MOVE_STEP : MOVE_STEP;
      const horizontalDelta =
        event.key === "ArrowLeft"
          ? -step
          : event.key === "ArrowRight"
            ? step
            : 0;
      const verticalDelta =
        event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      if (horizontalDelta === 0 && verticalDelta === 0) {
        return;
      }
      event.preventDefault();
      commitBounds(
        resizeBounds({
          bounds: boundsRef.current,
          direction,
          horizontalDelta,
          verticalDelta,
        }),
      );
    },
    [commitBounds],
  );

  return (
    <section
      aria-label={appMessage(locale, "floatingPreview", { title })}
      className={cn(
        "fixed z-50 flex min-h-0 flex-col overflow-visible rounded-md border border-border bg-background shadow-lg",
        className,
      )}
      style={{
        height: `${bounds.height}px`,
        left: `${bounds.x}px`,
        top: `${bounds.y}px`,
        width: `${bounds.width}px`,
      }}
    >
      <div className="flex h-9 shrink-0 items-center border-b border-border bg-surface-raised px-2">
        <button
          type="button"
          aria-label={appMessage(locale, "movePreview", { title })}
          className="flex min-w-0 flex-1 cursor-move items-center gap-1.5 rounded-sm px-1 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onKeyDown={moveWithKeyboard}
          onPointerDown={(event) => startInteraction(event, { kind: "move" })}
        >
          <Icon
            name="DragDropVertical"
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="truncate">{title}</span>
        </button>
        {onClose ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 shrink-0"
            aria-label={appMessage(locale, "closeFloatingPreview")}
            onClick={onClose}
          >
            <Icon name="X" className="size-3.5" aria-hidden />
          </Button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      {RESIZE_HANDLES.map((handle) => (
        <button
          key={handle.direction}
          type="button"
          aria-label={appMessage(locale, handle.messageKey)}
          className={cn(
            "absolute z-10 rounded-sm bg-transparent focus-visible:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            getResizeHandleClassName(handle.direction),
          )}
          onKeyDown={(event) => resizeWithKeyboard(event, handle.direction)}
          onPointerDown={(event) =>
            startInteraction(event, {
              direction: handle.direction,
              kind: "resize",
            })
          }
        />
      ))}
    </section>
  );
}
