// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import {
  responseAnnotationsAtom,
  type ResponseAnnotation,
  type TextQuote,
} from "@/lib/response-annotations";
import {
  PendingResponseAnnotationContext,
  ResponseAnnotationLayer,
} from "./ResponseAnnotationLayer";

const threadId = "thr_annotations";

function quote(exact: string): TextQuote {
  return { exact, prefix: "", suffix: "" };
}

function annotation(
  id: string,
  messageId: string,
  exact: string,
  comment = "",
): ResponseAnnotation {
  return { id, messageId, threadId, quote: quote(exact), comment };
}

function renderLayers(
  store: ReturnType<typeof createStore>,
  pending: { messageId: string; quote: TextQuote } | null = null,
) {
  return render(
    <Provider store={store}>
      <PendingResponseAnnotationContext.Provider value={pending}>
        <div data-message="msg_alpha">
          Alpha
          <ResponseAnnotationLayer messageId="msg_alpha" threadId={threadId} />
        </div>
        <div data-message="msg_beta">
          Beta
          <ResponseAnnotationLayer messageId="msg_beta" threadId={threadId} />
        </div>
        <div data-message="msg_gamma">
          Gamma
          <ResponseAnnotationLayer messageId="msg_gamma" threadId={threadId} />
        </div>
      </PendingResponseAnnotationContext.Provider>
    </Provider>,
  );
}

function message(container: HTMLElement, messageId: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `[data-message="${messageId}"]`,
  );
  if (element === null) throw new Error(`Missing ${messageId}`);
  return element;
}

function mark(element: HTMLElement, id: string): HTMLElement {
  const value = element.querySelector<HTMLElement>(
    `[data-response-annotation][data-annotation-id="${id}"]`,
  );
  if (value === null) throw new Error(`Missing annotation ${id}`);
  return value;
}

function badge(element: HTMLElement, id: string): HTMLButtonElement {
  const value = element.querySelector<HTMLButtonElement>(
    `button[data-response-annotation-badge][data-annotation-id="${id}"]`,
  );
  if (value === null) throw new Error(`Missing badge ${id}`);
  return value;
}

afterEach(cleanup);

describe("ResponseAnnotationLayer", () => {
  it("keeps existing highlight nodes and the pending selection while a comment changes", () => {
    const store = createStore();
    store.set(responseAnnotationsAtom, [
      annotation("ann_alpha", "msg_alpha", "Alpha", "first comment"),
      annotation("ann_beta", "msg_beta", "Beta"),
    ]);
    const view = renderLayers(store, {
      messageId: "msg_gamma",
      quote: quote("Gamma"),
    });
    const alpha = message(view.container, "msg_alpha");
    const beta = message(view.container, "msg_beta");
    const gamma = message(view.container, "msg_gamma");
    const alphaMark = mark(alpha, "ann_alpha");
    const betaMark = mark(beta, "ann_beta");
    const pendingMark = mark(gamma, "pending");

    fireEvent.click(badge(alpha, "ann_alpha"));
    const field = screen.getByRole("textbox", {
      name: "Add an optional comment",
    });
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(pendingMark);
    selection?.removeAllRanges();
    selection?.addRange(range);
    field.focus();
    fireEvent.change(field, { target: { value: "revised comment" } });

    expect(
      store.get(responseAnnotationsAtom).find((item) => item.id === "ann_alpha")
        ?.comment,
    ).toBe("revised comment");
    expect(mark(alpha, "ann_alpha")).toBe(alphaMark);
    expect(mark(beta, "ann_beta")).toBe(betaMark);
    expect(mark(gamma, "pending")).toBe(pendingMark);
    expect(document.activeElement).toBe(field);
    expect(window.getSelection()?.toString()).toBe("Gamma");
  });

  it("repaints cross-message badge numbers after annotations are added and removed", () => {
    const store = createStore();
    store.set(responseAnnotationsAtom, [
      annotation("ann_alpha", "msg_alpha", "Alpha"),
      annotation("ann_beta", "msg_beta", "Beta"),
    ]);
    const view = renderLayers(store);
    const alpha = message(view.container, "msg_alpha");
    const beta = message(view.container, "msg_beta");
    const gamma = message(view.container, "msg_gamma");

    expect(badge(alpha, "ann_alpha").textContent).toBe("1");
    expect(badge(beta, "ann_beta").textContent).toBe("2");
    act(() => {
      store.set(responseAnnotationsAtom, (current) => [
        ...current,
        annotation("ann_gamma", "msg_gamma", "Gamma"),
      ]);
    });
    expect(badge(alpha, "ann_alpha").textContent).toBe("1");
    expect(badge(beta, "ann_beta").textContent).toBe("2");
    expect(badge(gamma, "ann_gamma").textContent).toBe("3");

    act(() => {
      store.set(responseAnnotationsAtom, (current) =>
        current.filter((item) => item.id !== "ann_alpha"),
      );
    });
    expect(alpha.querySelector("[data-response-annotation]")).toBeNull();
    expect(badge(beta, "ann_beta").textContent).toBe("1");
    expect(badge(gamma, "ann_gamma").textContent).toBe("2");
  });
});
