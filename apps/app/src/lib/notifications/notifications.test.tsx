// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { toast as sonnerToast } from "sonner";
import { CompactViewportOverrideProvider } from "@bb/shared-ui/hooks/use-compact-viewport";
import { AppToaster } from "@/components/AppToaster";
import { NotificationCenter } from "@/components/notifications/NotificationCenter";
import { AppToastContent, appToast } from "@/components/ui/app-toast";
import { createRecordingToast } from "./plugin-toast-recording";
import {
  getNotificationCenterState,
  getNotifications,
  openNotificationCenter,
  resetNotificationStore,
} from "./notification-store";

function resetNotificationTestState() {
  cleanup();
  sonnerToast.dismiss();
  resetNotificationStore();
  vi.useRealTimers();
  vi.restoreAllMocks();
}

beforeEach(() => {
  resetNotificationTestState();
});

afterEach(() => {
  resetNotificationTestState();
});

describe("toast history", () => {
  it("collapses a toast that is replaced by its result into one entry", () => {
    appToast.message("Installing…", { id: "install" });
    appToast.error("Install failed", {
      id: "install",
      description: 'Could not resolve "@radix-ui/react-tabs"',
    });

    expect(getNotifications()).toHaveLength(1);
    expect(getNotifications()[0]?.tone).toBe("error");
    expect(getNotifications()[0]?.description).toBe(
      'Could not resolve "@radix-ui/react-tabs"',
    );
  });

  it("records plugin toasts without breaking the wrapped sonner methods", () => {
    const base = Object.assign(vi.fn(), {
      error: vi.fn((message?: unknown, data?: unknown) => {
        void message;
        void data;
        return "error";
      }),
      dismiss: vi.fn(() => "dismiss"),
    });
    const recording = createRecordingToast(base);

    recording.error("Sandbox boot failed", { description: "exit code 1" });

    expect(getNotifications()[0]?.title).toBe("Sandbox boot failed");
    expect(base.error).toHaveBeenCalledWith("Sandbox boot failed", {
      description: "exit code 1",
    });
    expect(recording.dismiss()).toBe("dismiss");
  });
});

describe("truncated toast descriptions", () => {
  function renderToast() {
    render(
      <AppToastContent
        title="Installing the plugin failed"
        description="a very long esbuild error"
        tone="error"
        notificationId="notification-7"
      />,
    );
  }

  function mockWidths(scrollWidth: number, clientWidth: number) {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(
      scrollWidth,
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
      clientWidth,
    );
  }

  it("offers Show more only when the description does not fit", () => {
    mockWidths(300, 300);
    renderToast();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();

    cleanup();
    mockWidths(600, 300);
    renderToast();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeNull();
  });

  it("opens the center on the matching entry from Show more", () => {
    mockWidths(600, 300);
    renderToast();

    fireEvent.click(screen.getByRole("button", { name: "Show more" }));

    expect(getNotificationCenterState()).toEqual({
      open: true,
      focusedId: "notification-7",
    });
  });

  it("keeps the center open after Show more even if the toast later dismisses", () => {
    mockWidths(600, 300);
    renderToast();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    appToast.dismiss();
    expect(getNotificationCenterState().open).toBe(true);
  });
});

describe("show more keeps the notification readable", () => {
  const message = "暂时无法完成发送准备，请检查服务器连接后重试。";

  it("leaves the full message open after Show more dismisses the toast", async () => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(120);
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <AppToaster position="bottom-right" />
        <NotificationCenter />
      </CompactViewportOverrideProvider>,
    );
    act(() => {
      appToast.error(message);
    });

    const showMore = await screen.findByRole("button", { name: "Show more" });
    fireEvent.click(showMore);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    document.body.focus();
    fireEvent.focusIn(document.body);

    await waitFor(() => {
      expect(screen.getByTestId("notification-center")).toBeTruthy();
    });
    expect(screen.getByTestId("notification-center").textContent).toContain(
      message,
    );
    expect(getNotificationCenterState().open).toBe(true);
  });
});

describe("notification center dismissal guard", () => {
  it("ignores outside pointer events for 300ms, then closes normally", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <NotificationCenter />
      </CompactViewportOverrideProvider>,
    );
    act(() => {
      openNotificationCenter();
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const outside = document.createElement("button");
    document.body.append(outside);
    now.mockReturnValue(1299);
    fireEvent.pointerDown(outside, { button: 0 });
    fireEvent.click(outside);
    expect(getNotificationCenterState().open).toBe(true);

    now.mockReturnValue(1300);
    fireEvent.pointerDown(outside, { button: 0 });
    fireEvent.click(outside);
    expect(getNotificationCenterState().open).toBe(false);
    outside.remove();
  });

  it("allows the explicit close action during the protection window", () => {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <NotificationCenter />
      </CompactViewportOverrideProvider>,
    );
    act(() => {
      openNotificationCenter();
    });

    fireEvent.click(screen.getByRole("button", { name: "Hide notifications" }));

    expect(getNotificationCenterState().open).toBe(false);
  });
});

describe("error toast duration", () => {
  it("does not auto-dismiss error or warning toasts", () => {
    const custom = vi.spyOn(sonnerToast, "custom").mockReturnValue("toast-id");
    appToast.error("Product authorization is required");
    appToast.warning("The fork operation has no unique provider Thread yet");
    appToast.success("Saved");
    expect(custom.mock.calls[0]?.[1]).toMatchObject({ duration: Infinity });
    expect(custom.mock.calls[1]?.[1]).toMatchObject({ duration: Infinity });
    expect(custom.mock.calls[2]?.[1]).toMatchObject({ duration: 4000 });
  });
});
