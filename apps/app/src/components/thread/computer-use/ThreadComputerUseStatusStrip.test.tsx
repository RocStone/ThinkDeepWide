// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThreadComputerUseStatusResponse } from "@bb/server-contract";
import { AppLocaleOverrideProvider } from "@/lib/app-locale";
import { ThreadComputerUseStatusStrip } from "./ThreadComputerUseStatusStrip";

const mocks = vi.hoisted(() => ({
  cancel: {
    error: null as unknown,
    isPending: false,
    mutate: vi.fn(),
    reset: vi.fn(),
  },
  pause: {
    error: null as unknown,
    isPending: false,
    mutate: vi.fn(),
    reset: vi.fn(),
  },
  query: {
    data: undefined as ThreadComputerUseStatusResponse | undefined,
    isError: false,
    refetch: vi.fn(),
  },
}));

vi.mock("@/hooks/queries/thread-computer-use", () => ({
  useThreadComputerUse: () => mocks.query,
}));

vi.mock("@/hooks/mutations/thread-computer-use-mutations", () => ({
  useCancelThreadComputerUse: () => mocks.cancel,
  usePauseThreadComputerUse: () => mocks.pause,
}));

function computerUseStatus(
  overrides: Partial<ThreadComputerUseStatusResponse> = {},
): ThreadComputerUseStatusResponse {
  return {
    capability: {
      hostId: "host_1",
      state: "ready",
      supportedActions: ["scroll"],
      reasonCode: null,
      checkedAt: 1,
    },
    run: {
      id: "cur_1",
      threadId: "thr_1",
      hostId: "host_1",
      target: {
        appId: "com.apple.Safari",
        appDisplayName: "Safari",
      },
      status: "executing",
      currentActionId: "cua_1",
      failureCode: null,
      failureMessage: null,
      createdAt: 1,
      updatedAt: 1,
      completedAt: null,
    },
    currentAction: null,
    userActionRequired: null,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  mocks.query.data = undefined;
  mocks.query.isError = false;
  mocks.query.refetch.mockReset();
  mocks.pause.error = null;
  mocks.pause.isPending = false;
  mocks.pause.mutate.mockReset();
  mocks.pause.reset.mockReset();
  mocks.cancel.error = null;
  mocks.cancel.isPending = false;
  mocks.cancel.mutate.mockReset();
  mocks.cancel.reset.mockReset();
});

describe("ThreadComputerUseStatusStrip", () => {
  it("does not create Thread chrome from a host capability when no run exists", () => {
    mocks.query.data = computerUseStatus({ run: null });
    const { container } = render(
      <ThreadComputerUseStatusStrip threadId="thr_1" />,
    );

    expect(container.firstChild).toBeNull();
  });

  it("projects the Server run state and sends pause or cancel intents without optimistic run state", () => {
    mocks.query.data = computerUseStatus();
    render(<ThreadComputerUseStatusStrip threadId="thr_1" />);

    expect(screen.getByRole("status").textContent).toContain("Computer Use");
    expect(screen.getByRole("status").textContent).toContain("Scrolling");
    expect(screen.getByRole("status").textContent).toContain("Safari");
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.pause.mutate).toHaveBeenCalledWith("thr_1");
    expect(mocks.cancel.mutate).toHaveBeenCalledWith("thr_1");
  });

  it("clears an earlier control error before sending a different control intent", () => {
    mocks.query.data = computerUseStatus();
    mocks.pause.error = new Error("Pause failed");
    render(<ThreadComputerUseStatusStrip threadId="thr_1" />);

    expect(screen.getByRole("alert").textContent).toContain("Pause failed");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.pause.reset).toHaveBeenCalledTimes(1);
    expect(mocks.cancel.reset).toHaveBeenCalledTimes(1);
    expect(mocks.cancel.mutate).toHaveBeenCalledWith("thr_1");
  });

  it("keeps a status-load failure actionable", () => {
    mocks.query.isError = true;
    render(<ThreadComputerUseStatusStrip threadId="thr_1" />);

    expect(screen.getByRole("alert").textContent).toContain(
      "Could not load Computer Use status.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1);
  });

  it("uses the localized bounded failure code instead of a raw driver message", () => {
    const activeRun = computerUseStatus().run;
    if (activeRun === null) {
      throw new Error("Expected active Computer Use fixture to include a run");
    }
    mocks.query.data = computerUseStatus({
      run: {
        ...activeRun,
        status: "failed",
        failureCode: "unknown-effect",
        failureMessage: "Untranslated driver diagnostic containing AX details",
      },
    });
    render(
      <AppLocaleOverrideProvider locale="zh-Hans">
        <ThreadComputerUseStatusStrip threadId="thr_1" />
      </AppLocaleOverrideProvider>,
    );

    expect(
      screen.getByText("原因：无法验证操作最终是否生效（unknown-effect）"),
    ).toBeTruthy();
    expect(screen.queryByText(/driver diagnostic/)).toBeNull();
  });

  it("keeps an active run visible while also showing its unavailable host capability", () => {
    const activeRun = computerUseStatus().run;
    if (activeRun === null) {
      throw new Error("Expected active Computer Use fixture to include a run");
    }
    mocks.query.data = computerUseStatus({
      capability: {
        hostId: "host_1",
        state: "unavailable",
        supportedActions: [],
        reasonCode: "host-offline",
        checkedAt: 2,
      },
      run: {
        ...activeRun,
        status: "paused",
      },
    });
    render(<ThreadComputerUseStatusStrip threadId="thr_1" />);

    expect(screen.getByRole("status").textContent).toContain("Paused");
    expect(screen.getByRole("status").textContent).toContain("Unavailable");
  });
});
