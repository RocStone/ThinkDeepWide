// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FollowUpComposerFooter } from "./FollowUpComposerFooter";

afterEach(() => {
  cleanup();
  document.getElementById("footer-test-style")?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("removes an empty row and restores asynchronously supplied controls without remounting", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
  const stylesheet = document.createElement("style");
  stylesheet.id = "footer-test-style";
  stylesheet.textContent =
    "[data-follow-up-composer-footer] { padding-left: 15px; padding-right: 14px; }";
  document.head.append(stylesheet);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const width = this.hasAttribute("data-composer-footer-row")
        ? 571
        : this.childElementCount > 0
          ? 100
          : 0;
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: 24,
        width,
        height: 24,
        toJSON() {},
      };
    },
  );
  const { container, rerender } = render(
    <FollowUpComposerFooter
      environment={null}
      percentages={null}
      controls={null}
    />,
  );
  const footer = container.firstElementChild;
  expect(footer?.getAttribute("data-footer-stage")).toBe("4");
  rerender(
    <FollowUpComposerFooter
      environment={null}
      percentages={<button>34.1%</button>}
      controls={null}
    />,
  );
  await waitFor(() =>
    expect(footer?.getAttribute("data-footer-stage")).toBe("0"),
  );
  expect(container.firstElementChild).toBe(footer);
  expect(screen.getByRole("button", { name: "34.1%" })).toBeTruthy();
  rerender(
    <FollowUpComposerFooter
      environment={null}
      percentages={null}
      controls={null}
    />,
  );
  await waitFor(() =>
    expect(footer?.getAttribute("data-footer-stage")).toBe("4"),
  );
});
