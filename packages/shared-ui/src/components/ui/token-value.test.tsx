import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatTokenValue,
  tokenValueMagnitude,
  TokenValue,
} from "./token-value.js";

describe("TokenValue", () => {
  for (const [value, magnitude] of [
    [999, "neutral"],
    [1_000, "blue"],
    [10_000, "teal"],
    [1_000_000, "purple"],
    [10_000_000, "orange"],
  ] as const) {
    it(`uses ${value} as the ${magnitude} boundary`, () => {
      assert.equal(tokenValueMagnitude(value), magnitude);
    });
  }

  it("uses the required truncated K/M display while keeping the localized full number", () => {
    assert.deepEqual(formatTokenValue(148, "en-US"), {
      compact: "0.1K",
      full: "148",
      magnitude: "neutral",
    });
    assert.equal(formatTokenValue(999, "en-US").compact, "0.9K");
    assert.deepEqual(formatTokenValue(5_800, "en-US"), {
      compact: "5K",
      full: "5,800",
      magnitude: "blue",
    });
    assert.deepEqual(formatTokenValue(680_000, "en-US"), {
      compact: "680K",
      full: "680,000",
      magnitude: "teal",
    });
    assert.deepEqual(formatTokenValue(2_840_000, "en-US"), {
      compact: "2.8M",
      full: "2,840,000",
      magnitude: "purple",
    });
    assert.deepEqual(formatTokenValue(10_500_000, "en-US"), {
      compact: "10.5M",
      full: "10,500,000",
      magnitude: "orange",
    });
    assert.deepEqual(formatTokenValue(0, "en-US"), {
      compact: "0.0K",
      full: "0",
      magnitude: "neutral",
    });
    assert.deepEqual(formatTokenValue(12_345, "en-US"), {
      compact: "12K",
      full: "12,345",
      magnitude: "teal",
    });
    assert.equal(formatTokenValue(12_345, "zh-CN").full, "12,345");
    assert.equal(formatTokenValue(2_840_000, "zh-Hans").compact, "2.8M");
  });

  it("puts the localized full number in both title and accessible label", () => {
    const element = TokenValue({
      label: "Cached input tokens",
      locale: "en-US",
      value: 12_345,
    });

    assert.equal(element.props.children, "12K");
    assert.match(element.props.className, /text-teal-700/);
    assert.equal(element.props.title, "Cached input tokens: 12,345 tokens");
    assert.equal(
      element.props["aria-label"],
      "Cached input tokens: 12,345 tokens",
    );
  });
});
