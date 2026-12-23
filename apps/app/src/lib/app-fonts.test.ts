import { describe, expect, it } from "vitest";
import {
  APP_FONT_CJK_FAMILY,
  buildCjkFontFaceCss,
  buildMonoFontStack,
  buildSansFontStack,
  cssFamilyName,
  DEFAULT_APP_FONT_PREFERENCES,
  detectAppFontPlatform,
  isAppFontPreferences,
  resolvePlatformCjkFamily,
} from "./app-fonts";

describe("app fonts", () => {
  it("detects Windows and Linux from the user agent, otherwise macOS", () => {
    expect(detectAppFontPlatform("Mozilla/5.0 (Windows NT 10.0)")).toBe(
      "win32",
    );
    expect(detectAppFontPlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe(
      "linux",
    );
    expect(detectAppFontPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X)")).toBe(
      "darwin",
    );
  });

  it("picks one CJK family per platform", () => {
    expect(resolvePlatformCjkFamily("darwin")).toBe("PingFang SC");
    expect(resolvePlatformCjkFamily("win32")).toBe("Microsoft YaHei UI");
    expect(resolvePlatformCjkFamily("linux")).toBe("Noto Sans CJK SC");
  });

  it("quotes family names that contain spaces", () => {
    expect(cssFamilyName("PingFang SC")).toBe('"PingFang SC"');
    expect(cssFamilyName("-apple-system")).toBe("-apple-system");
    expect(cssFamilyName("Menlo")).toBe("Menlo");
  });

  it("builds a system UI stack with a unicode-range CJK face ahead of the system stack", () => {
    const stack = buildSansFontStack(DEFAULT_APP_FONT_PREFERENCES, "darwin");
    expect(stack).toBe(
      'bb-cjk, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif',
    );
    expect(stack.startsWith(`${APP_FONT_CJK_FAMILY},`)).toBe(true);
    expect(stack).not.toContain("Inter");
  });

  it("loads the CJK face from the named local family for CJK code points only", () => {
    const css = buildCjkFontFaceCss("PingFang SC");
    expect(css).toContain(`font-family: ${APP_FONT_CJK_FAMILY};`);
    expect(css).toContain('local("PingFang SC")');
    expect(css).toContain("unicode-range:");
    expect(css).toContain("U+4E00-9FFF");
    expect(css).not.toContain("-apple-system");
    expect(buildCjkFontFaceCss("Microsoft YaHei UI")).toContain(
      'local("Microsoft YaHei UI")',
    );
  });

  it("does not put Inter in the default Latin UI path", () => {
    expect(
      buildSansFontStack(DEFAULT_APP_FONT_PREFERENCES, "win32"),
    ).not.toContain("Inter");
    expect(
      buildSansFontStack(
        { ...DEFAULT_APP_FONT_PREFERENCES, ui: "pingfang-sc" },
        "darwin",
      ),
    ).toBe('bb-cjk, "PingFang SC", sans-serif');
  });

  it("builds a JetBrains Mono stack with PingFang SC as the CJK fallback", () => {
    const stack = buildMonoFontStack(DEFAULT_APP_FONT_PREFERENCES, "darwin");
    expect(stack.startsWith('bb-cjk, "JetBrains Mono"')).toBe(true);
    expect(stack).toContain('"PingFang SC"');
    expect(stack).toContain("ui-monospace");
    expect(stack.endsWith("monospace")).toBe(true);
  });

  it("keeps a single CJK family in the stack", () => {
    const stack = buildSansFontStack(
      { ui: "system", mono: "jetbrains-mono", cjk: "pingfang-sc" },
      "win32",
    );
    expect(stack).toContain('"PingFang SC"');
    expect(stack).not.toContain("Microsoft YaHei");
  });

  it("rejects malformed stored preferences", () => {
    expect(isAppFontPreferences(null)).toBe(false);
    expect(isAppFontPreferences({ ui: "comic-sans" })).toBe(false);
    expect(isAppFontPreferences(DEFAULT_APP_FONT_PREFERENCES)).toBe(true);
  });
});
