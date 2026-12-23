// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import {
  addResponseAnnotation,
  responseAnnotationsAtom,
} from "@/lib/response-annotations";
import { ComposerAnnotationChip } from "./ComposerAnnotationChip";

afterEach(() => {
  cleanup();
});

describe("ComposerAnnotationChip", () => {
  it("stays compact and hidden until the thread has annotations", () => {
    const store = createStore();
    const { rerender } = render(
      <Provider store={store}>
        <ComposerAnnotationChip threadId="thr_a" />
      </Provider>,
    );
    expect(screen.queryByText("1 annotation")).toBeNull();

    store.set(
      responseAnnotationsAtom,
      addResponseAnnotation([], {
        threadId: "thr_a",
        messageId: "msg_1",
        quote: { exact: "one", prefix: "", suffix: "" },
        comment: "",
      }),
    );
    rerender(
      <Provider store={store}>
        <ComposerAnnotationChip threadId="thr_a" />
      </Provider>,
    );
    expect(screen.getByText("1 annotation")).toBeTruthy();
    expect(screen.queryByText("one")).toBeNull();
  });
});
