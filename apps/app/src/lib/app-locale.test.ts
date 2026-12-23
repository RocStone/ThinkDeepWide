import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveAppLocale, resolveFilmLocale } from "./app-locale";

describe("resolveAppLocale", () => {
  it("honors an explicit product language over the browser", () => {
    expect(resolveAppLocale("en", ["zh-CN"])).toBe("en");
    expect(resolveAppLocale("zh-Hans", ["en-AU"])).toBe("zh-Hans");
  });

  it("uses Simplified Chinese only for supported system locale tags", () => {
    expect(resolveAppLocale("system", ["zh-CN", "en"])).toBe("zh-Hans");
    expect(resolveAppLocale("system", ["ZH-sG"])).toBe("zh-Hans");
    expect(resolveAppLocale("system", ["zh-Hant", "zh-TW"])).toBe("en");
    expect(resolveAppLocale("system", ["fr-FR"])).toBe("en");
  });

  it("mounts AppLocaleProvider at the App root", () => {
    const source = readFileSync(
      fileURLToPath(new URL("../main.tsx", import.meta.url)),
      "utf8",
    );
    expect(source).toContain("<AppLocaleProvider>");
    expect(source).toContain("</AppLocaleProvider>");
  });
});

describe("isolated film language", () => {
  it("selects either language for explicit local film rendering", () => {
    expect(resolveFilmLocale("127.0.0.1", "?film=thinkdeepwide-sample&filmLanguage=zh-Hans")).toBe("zh-Hans");
    expect(resolveFilmLocale("127.0.0.1", "?film=thinkdeepwide-sample&filmLanguage=en")).toBe("en");
  });
  it("does not override normal browsing or unsupported values", () => {
    expect(resolveFilmLocale("example.com", "?film=thinkdeepwide-sample&filmLanguage=zh-Hans")).toBeNull();
    expect(resolveFilmLocale("127.0.0.1", "?filmLanguage=zh-Hans")).toBeNull();
    expect(resolveFilmLocale("127.0.0.1", "?film=thinkdeepwide-sample&filmLanguage=fr")).toBeNull();
  });
});
