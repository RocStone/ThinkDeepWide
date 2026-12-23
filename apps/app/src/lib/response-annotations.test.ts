// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import {
  addResponseAnnotation,
  anchorTextQuote,
  annotationsForMessage,
  applyResponseAnnotationHighlight,
  attachResponseAnnotationBadge,
  clearThreadResponseAnnotations,
  describeTextQuote,
  formatResponseAnnotationsForSend,
  promptInputWithResponseAnnotations,
  removeResponseAnnotation,
  unwrapResponseAnnotationMarks,
  updateResponseAnnotationComment,
  wrapRangeText,
} from "./response-annotations";

function rootWithHtml(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

function selectExact(root: HTMLElement, exact: string): Range {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = exact;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (!(current instanceof Text)) continue;
    const index = remaining === exact ? current.data.indexOf(exact[0]!) : 0;
    if (startNode === null) {
      const found = current.data.indexOf(exact);
      if (found !== -1 && current.data.slice(found, found + exact.length) === exact) {
        const range = document.createRange();
        range.setStart(current, found);
        range.setEnd(current, found + exact.length);
        return range;
      }
      if (current.data.includes(remaining.slice(0, 1)) && exact.startsWith(current.data.slice(current.data.indexOf(exact[0]!)))) {
        startNode = current;
        startOffset = current.data.indexOf(exact[0]!);
        remaining = exact.slice(current.data.length - startOffset);
        continue;
      }
    } else {
      remaining = remaining.slice(current.data.length);
      if (remaining.length === 0) {
        endNode = current;
        endOffset = current.data.length;
        break;
      }
    }
    void index;
  }
  if (startNode === null || endNode === null) {
    throw new Error(`Could not select ${exact}`);
  }
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

describe("text quote anchoring", () => {
  it("describes a range and finds it again after the DOM is rebuilt", () => {
    const first = rootWithHtml("<p>alpha beta gamma</p>");
    const quote = describeTextQuote(first, selectExact(first, "beta"));
    expect(quote).toEqual({
      exact: "beta",
      prefix: "alpha ",
      suffix: " gamma",
    });
    first.remove();

    const second = rootWithHtml("<p>alpha <strong>beta</strong> gamma</p>");
    const range = anchorTextQuote(second, quote!);
    expect(range?.toString()).toBe("beta");
    second.remove();
  });

  it("uses prefix and suffix to pick the matching occurrence", () => {
    const root = rootWithHtml("<p>one hit two hit three</p>");
    const text = root.querySelector("p")!.firstChild as Text;
    const firstHit = document.createRange();
    firstHit.setStart(text, 4);
    firstHit.setEnd(text, 7);
    const described = describeTextQuote(root, firstHit);
    expect(described).toEqual({
      exact: "hit",
      prefix: "one ",
      suffix: " two hit three",
    });

    const secondHit = document.createRange();
    secondHit.setStart(text, 12);
    secondHit.setEnd(text, 15);
    const second = describeTextQuote(root, secondHit);
    expect(second?.prefix).toBe("one hit two ");
    const anchored = anchorTextQuote(root, second!);
    expect(anchored?.startContainer).toBe(text);
    expect(anchored?.startOffset).toBe(12);
    root.remove();
  });

  it("wraps and unwraps without changing the readable text", () => {
    const root = rootWithHtml("<p>keep this span intact</p>");
    const range = selectExact(root, "this span");
    wrapRangeText(range, () => {
      const mark = document.createElement("mark");
      mark.setAttribute("data-response-annotation", "");
      return mark;
    });
    expect(root.textContent).toBe("keep this span intact");
    expect(root.querySelectorAll("mark[data-response-annotation]")).toHaveLength(
      1,
    );
    unwrapResponseAnnotationMarks(root);
    expect(root.querySelector("mark")).toBeNull();
    expect(root.textContent).toBe("keep this span intact");
    root.remove();
  });

  it("does not wrap KaTeX internals and skips MathML when quoting", () => {
    const root = rootWithHtml(
      `<p>see <span class="katex"><span class="katex-mathml"><annotation encoding="application/x-tex">h_{prob-out}</annotation>hprob-out</span><span class="katex-html"><span>h</span><span>prob-out</span></span></span> here</p>`,
    );
    const visual = document.createRange();
    visual.selectNodeContents(root.querySelector(".katex-html")!);
    const quote = describeTextQuote(root, visual);
    expect(quote?.exact).toBe("hprob-out");
    expect(quote?.exact.includes("h_{prob-out}")).toBe(false);

    const range = anchorTextQuote(root, quote!);
    expect(range).not.toBeNull();
    const hosts = applyResponseAnnotationHighlight(root, range!, "ann-1");
    expect(root.querySelectorAll("mark[data-response-annotation]")).toHaveLength(
      0,
    );
    expect(
      root.querySelector(".katex")?.getAttribute("data-response-annotation"),
    ).toBe("");
    expect(hosts).toHaveLength(1);
    const badge = attachResponseAnnotationBadge(hosts, { id: "ann-1", index: 1 });
    expect(badge?.textContent).toBe("1");
    expect(root.querySelector("button[data-response-annotation-badge]")).toBe(
      badge,
    );
    unwrapResponseAnnotationMarks(root);
    expect(root.querySelector(".katex")?.hasAttribute("data-response-annotation")).toBe(
      false,
    );
    expect(root.querySelector("button[data-response-annotation-badge]")).toBeNull();
    root.remove();
  });
});

describe("annotation draft list", () => {
  it("appends per message and clears one thread", () => {
    const first = addResponseAnnotation([], {
      threadId: "thr_a",
      messageId: "msg_1",
      quote: { exact: "one", prefix: "", suffix: "" },
      comment: "",
    });
    const both = addResponseAnnotation(first, {
      threadId: "thr_a",
      messageId: "msg_1",
      quote: { exact: "two", prefix: "", suffix: "" },
      comment: "note",
    });
    const withOtherThread = addResponseAnnotation(both, {
      threadId: "thr_b",
      messageId: "msg_9",
      quote: { exact: "other", prefix: "", suffix: "" },
      comment: "",
    });
    expect(
      annotationsForMessage(withOtherThread, {
        messageId: "msg_1",
        threadId: "thr_a",
      }),
    ).toHaveLength(2);
    expect(clearThreadResponseAnnotations(withOtherThread, "thr_a")).toEqual([
      withOtherThread[2],
    ]);
  });

  it("updates and removes one annotation without expanding quotes", () => {
    const first = addResponseAnnotation([], {
      threadId: "thr_a",
      messageId: "msg_1",
      quote: { exact: "one", prefix: "", suffix: "" },
      comment: "",
    });
    const updated = updateResponseAnnotationComment(
      first,
      first[0]!.id,
      "tighten",
    );
    expect(updated[0]?.comment).toBe("tighten");
    expect(removeResponseAnnotation(updated, first[0]!.id)).toEqual([]);
  });

  it("serializes annotations ahead of the typed prompt without inventing empty quotes", () => {
    const annotations = addResponseAnnotation([], {
      threadId: "thr_a",
      messageId: "msg_1",
      quote: { exact: "head receives one h_prob-out", prefix: "", suffix: "" },
      comment: "keep the subscript intact",
    });
    expect(formatResponseAnnotationsForSend(annotations)).toBe(
      "> head receives one h_prob-out\nkeep the subscript intact",
    );
    expect(
      promptInputWithResponseAnnotations(
        [{ type: "text", text: "please revise", mentions: [] }],
        annotations,
      ),
    ).toEqual([
      {
        type: "text",
        text: "> head receives one h_prob-out\nkeep the subscript intact\n\n",
        mentions: [],
      },
      { type: "text", text: "please revise", mentions: [] },
    ]);
  });

  it("keeps a blank line between the last annotation and the typed prompt", () => {
    const annotations = addResponseAnnotation([], {
      threadId: "thr_a",
      messageId: "msg_1",
      quote: { exact: "z_l2", prefix: "", suffix: "" },
      comment: "",
    });
    const input = promptInputWithResponseAnnotations(
      [
        {
          type: "text",
          text: "explain z in shortHPO for weight decay",
          mentions: [],
        },
      ],
      annotations,
    );
    expect(input.map((part) => (part.type === "text" ? part.text : "")).join("")).toBe(
      "> z_l2\n\nexplain z in shortHPO for weight decay",
    );
  });
});


