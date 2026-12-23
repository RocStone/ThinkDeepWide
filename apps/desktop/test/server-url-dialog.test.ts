import { describe, expect, it } from "vitest";
import { renderServerUrlDialogHtml } from "../src/server-url-dialog.js";

describe("renderServerUrlDialogHtml", () => {
  it("uses the ThinkDeepWide server name in the connection guidance", () => {
    const html = renderServerUrlDialogHtml("https://example.com:38886");

    expect(html).toContain("Point this app at a ThinkDeepWide server.");
    expect(html).not.toContain("bb server");
    expect(html).toContain('value="https://example.com:38886"');
  });

  it("escapes the initial URL before placing it in the form", () => {
    const html = renderServerUrlDialogHtml('https://example.com/?next="boom"');

    expect(html).not.toContain('value="https://example.com/?next="boom""');
    expect(html).toContain("&quot;boom&quot;");
  });
});
