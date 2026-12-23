import test from "node:test";
import assert from "node:assert/strict";
import { selectVideoSource } from "../video-source.js";
const sources = {
  zh: { id: "zh-wide", portrait: { id: "zh-tall" } },
  en: { id: "en-wide", portrait: { id: "en-tall" } },
};
for (const language of ["zh", "en"]) {
  test(`${language}: mobile selects portrait, desktop preserves landscape`, () => {
    assert.equal(
      selectVideoSource(sources, language, true).id,
      `${language}-tall`,
    );
    assert.equal(
      selectVideoSource(sources, language, false).id,
      `${language}-wide`,
    );
  });
}
test("unknown language defaults to English when both languages exist", () => {
  assert.equal(selectVideoSource(sources, "unknown", false).id, "en-wide");
});
test("missing portrait falls back to playable landscape", () => {
  assert.equal(
    selectVideoSource({ zh: { id: "fallback" } }, "unknown", true).id,
    "fallback",
  );
});
