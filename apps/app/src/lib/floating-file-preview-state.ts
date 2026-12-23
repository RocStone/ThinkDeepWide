export interface FloatingFilePreviewBounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface FloatingFilePreviewViewport {
  height: number;
  width: number;
}

export interface ClampFloatingFilePreviewBoundsArgs {
  bounds: FloatingFilePreviewBounds;
  minHeight: number;
  minWidth: number;
  viewport: FloatingFilePreviewViewport;
}

export const DEFAULT_FLOATING_FILE_PREVIEW_BOUNDS: FloatingFilePreviewBounds = {
  height: 520,
  width: 720,
  x: 96,
  y: 72,
};

export const FLOATING_FILE_PREVIEW_STORAGE_KEY =
  "bb.floatingFilePreview.bounds";

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function hasFiniteNumberProperty(value: object, key: string): boolean {
  return key in value && isFiniteNumber(Reflect.get(value, key));
}

function isFloatingFilePreviewBounds(
  value: unknown,
): value is FloatingFilePreviewBounds {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  return (
    hasFiniteNumberProperty(value, "x") &&
    hasFiniteNumberProperty(value, "y") &&
    hasFiniteNumberProperty(value, "width") &&
    hasFiniteNumberProperty(value, "height")
  );
}

/**
 * Keeps a stored or in-progress window fully inside the app viewport. If the
 * viewport itself is smaller than the preferred minimum, the viewport wins so
 * the user can always reach both the window and its controls.
 */
export function clampFloatingFilePreviewBounds({
  bounds,
  minHeight,
  minWidth,
  viewport,
}: ClampFloatingFilePreviewBoundsArgs): FloatingFilePreviewBounds {
  const viewportWidth = Math.max(0, viewport.width);
  const viewportHeight = Math.max(0, viewport.height);
  const maximumWidth = Math.max(1, viewportWidth);
  const maximumHeight = Math.max(1, viewportHeight);
  const minimumWidth = Math.min(Math.max(1, minWidth), maximumWidth);
  const minimumHeight = Math.min(Math.max(1, minHeight), maximumHeight);
  const width = clamp(bounds.width, minimumWidth, maximumWidth);
  const height = clamp(bounds.height, minimumHeight, maximumHeight);

  return {
    height,
    width,
    x: clamp(bounds.x, 0, Math.max(0, viewportWidth - width)),
    y: clamp(bounds.y, 0, Math.max(0, viewportHeight - height)),
  };
}

export function getFloatingFilePreviewViewport(): FloatingFilePreviewViewport {
  if (typeof window === "undefined") {
    return {
      height: DEFAULT_FLOATING_FILE_PREVIEW_BOUNDS.height,
      width: DEFAULT_FLOATING_FILE_PREVIEW_BOUNDS.width,
    };
  }

  return {
    height: window.innerHeight,
    width: window.innerWidth,
  };
}

export function readFloatingFilePreviewBounds({
  fallback,
  storageKey = FLOATING_FILE_PREVIEW_STORAGE_KEY,
}: {
  fallback: FloatingFilePreviewBounds;
  storageKey?: string;
}): FloatingFilePreviewBounds {
  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const stored = window.localStorage.getItem(storageKey);
    if (stored === null) {
      return fallback;
    }
    const parsed: unknown = JSON.parse(stored);
    return isFloatingFilePreviewBounds(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function writeFloatingFilePreviewBounds({
  bounds,
  storageKey = FLOATING_FILE_PREVIEW_STORAGE_KEY,
}: {
  bounds: FloatingFilePreviewBounds;
  storageKey?: string;
}): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(storageKey, JSON.stringify(bounds));
  } catch {
    // Storage can be unavailable in private or constrained desktop profiles.
    // The current window remains usable even when its next launch cannot restore.
  }
}
