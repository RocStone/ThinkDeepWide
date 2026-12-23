import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildWebsite, renderHeaders } from "./build.mjs";
import { validateSubscriptionApiOrigin } from "./generate-pages.mjs";
import { languageForPath, switchLanguageUrl } from "../site-paths.js";
import {
  buildSubscriptionPayload,
  mountSubscriptions,
  normalizeSubscriptionOrigin,
  readSubscriptionHash,
} from "../subscriptions.js";

test("static path helpers switch between EN / and ZH /zh/ while preserving hashes", () => {
  assert.equal(languageForPath("/"), "en");
  assert.equal(languageForPath("/privacy/"), "en");
  assert.equal(languageForPath("/zh/"), "zh");
  assert.equal(languageForPath("/zh/privacy/"), "zh");
  assert.equal(
    switchLanguageUrl("https://thinkdeepwide.com/#download", "zh"),
    "https://thinkdeepwide.com/zh/#download",
  );
  assert.equal(
    switchLanguageUrl("https://thinkdeepwide.com/zh/privacy/#updates", "en"),
    "https://thinkdeepwide.com/privacy/#updates",
  );
  assert.equal(
    switchLanguageUrl("https://thinkdeepwide.com/privacy/#security", "zh"),
    "https://thinkdeepwide.com/zh/privacy/#security",
  );
});

test("build emits 4 static bilingual pages, 4-URL sitemap, strict CSP, and direct GitHub links", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tdw-website-build-"));
  try {
    const result = await buildWebsite({ outDir: dir, subscriptionApiOrigin: "" });
    assert.ok(result.totalBytes > 0);

    const en = await readFile(join(dir, "index.html"), "utf8");
    const zh = await readFile(join(dir, "zh/index.html"), "utf8");
    const enPrivacy = await readFile(join(dir, "privacy/index.html"), "utf8");
    const zhPrivacy = await readFile(join(dir, "zh/privacy/index.html"), "utf8");
    const sitemap = await readFile(join(dir, "sitemap.xml"), "utf8");
    const headers = await readFile(join(dir, "_headers"), "utf8");

    assert.match(en, /^<!doctype html>\n<html lang="en">/);
    assert.match(zh, /^<!doctype html>\n<html lang="zh-CN">/);
    assert.match(en, /<link rel="canonical" href="https:\/\/thinkdeepwide\.com\/" \/>/);
    assert.match(zh, /<link rel="canonical" href="https:\/\/thinkdeepwide\.com\/zh\/" \/>/);
    assert.match(en, /<link rel="alternate" hreflang="x-default" href="https:\/\/thinkdeepwide\.com\/" \/>/);
    assert.match(zh, /<link rel="alternate" hreflang="x-default" href="https:\/\/thinkdeepwide\.com\/" \/>/);
    assert.match(enPrivacy, /<link rel="alternate" hreflang="x-default" href="https:\/\/thinkdeepwide\.com\/privacy\/" \/>/);
    assert.match(zhPrivacy, /<link rel="alternate" hreflang="x-default" href="https:\/\/thinkdeepwide\.com\/privacy\/" \/>/);
    assert.doesNotMatch(en, /\?lang=/);
    assert.doesNotMatch(zh, /\?lang=/);
    assert.match(sitemap, /hreflang="x-default" href="https:\/\/thinkdeepwide\.com\/"/);
    assert.match(sitemap, /hreflang="x-default" href="https:\/\/thinkdeepwide\.com\/privacy\/"/);
    for (const script of ["app.js", "info.js", "site-paths.js", "subscriptions.js", "demo.js"]) {
      const source = await readFile(join(dir, script), "utf8");
      assert.doesNotMatch(source, /navigator\.language|Accept-Language/i);
    }
    assert.match(en, /href="\/zh\/"/);
    assert.match(zh, /href="\/"/);
    assert.match(en, /https:\/\/github\.com\/RocStone\/ThinkDeepWide\/releases\/latest/);
    assert.match(zh, /https:\/\/github\.com\/RocStone\/ThinkDeepWide\/releases\/latest/);
    assert.match(en, /View source \/ Build from source/);
    assert.match(zh, /查看源码 \/ 从源码构建/);
    assert.match(en, /id="subscription-section"[^>]*hidden/);
    assert.match(en, /<meta name="tdw-subscription-api-origin" content="" \/>/);
    assert.match(en, /© <span id="copyright-year">2026<\/span> ThinkDeepWide Contributors/);
    assert.match(zh, /© <span id="copyright-year">2026<\/span> ThinkDeepWide Contributors/);
    assert.match(enPrivacy, /Cloudflare D1/);
    assert.match(enPrivacy, /ap-southeast-1/);
    assert.match(enPrivacy, /AWS SNS/);
    assert.match(enPrivacy, /List-Unsubscribe-Post/);
    assert.match(zhPrivacy, /Cloudflare D1/);
    assert.match(zhPrivacy, /ap-southeast-1/);
    assert.match(zhPrivacy, /AWS SNS/);
    assert.match(zhPrivacy, /List-Unsubscribe-Post/);
    assert.deepEqual(
      [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]),
      [
        "https://thinkdeepwide.com/",
        "https://thinkdeepwide.com/zh/",
        "https://thinkdeepwide.com/privacy/",
        "https://thinkdeepwide.com/zh/privacy/",
      ],
    );
    assert.match(headers, /connect-src 'self';/);
    assert.doesNotMatch(
      headers,
      new RegExp(["down", "loads\\.thinkdeepwide\\.com"].join("")),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("optional SUBSCRIPTION_API_ORIGIN is validated and injected into meta tag and CSP", async () => {
  assert.equal(validateSubscriptionApiOrigin(""), "");
  assert.equal(
    validateSubscriptionApiOrigin("https://updates.example.com"),
    "https://updates.example.com",
  );
  assert.equal(
    validateSubscriptionApiOrigin("http://127.0.0.1:8787"),
    "http://127.0.0.1:8787",
  );
  assert.throws(() => validateSubscriptionApiOrigin("http://updates.example.com"));
  assert.throws(() => validateSubscriptionApiOrigin("https://updates.example.com/api"));
  assert.throws(() => validateSubscriptionApiOrigin("https://user:pass@updates.example.com"));

  const injectedHeaders = renderHeaders(
    "  Content-Security-Policy: default-src 'self'; connect-src 'self'; object-src 'none'",
    "https://updates.example.com",
  );
  assert.match(injectedHeaders, /connect-src 'self' https:\/\/updates\.example\.com;/);

  const dir = await mkdtemp(join(tmpdir(), "tdw-website-sub-"));
  try {
    await buildWebsite({
      outDir: dir,
      subscriptionApiOrigin: "https://updates.example.com",
    });
    const en = await readFile(join(dir, "index.html"), "utf8");
    const headers = await readFile(join(dir, "_headers"), "utf8");
    assert.match(
      en,
      /<meta name="tdw-subscription-api-origin" content="https:\/\/updates\.example\.com" \/>/,
    );
    assert.doesNotMatch(en, /id="subscription-section"[^>]*hidden/);
    assert.match(headers, /connect-src 'self' https:\/\/updates\.example\.com;/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("subscription client stays hidden when unset and parses double opt-in hashes cleanly", () => {
  const token = "A".repeat(43);
  assert.deepEqual(readSubscriptionHash(`#subscribe-confirm=${token}`), {
    kind: "confirm",
    token,
  });
  assert.deepEqual(readSubscriptionHash(`#subscribe-unsubscribe=${token}`), {
    kind: "unsubscribe",
    token,
  });
  assert.equal(readSubscriptionHash(`#subscribe-confirm=short`), null);
  assert.equal(normalizeSubscriptionOrigin(""), null);
  assert.equal(normalizeSubscriptionOrigin("http://evil.example"), null);
  assert.deepEqual(
    buildSubscriptionPayload({
      email: " Reader@Example.com ",
      locale: "zh",
      consent: true,
    }),
    {
      email: "reader@example.com",
      locale: "zh",
      consent: true,
      website: "",
    },
  );

  const section = { hidden: false };
  const fakeDoc = {
    documentElement: { lang: "en" },
    defaultView: {},
    querySelector(selector) {
      if (selector === "#subscription-section") return section;
      return null;
    },
  };
  let fetched = 0;
  mountSubscriptions({
    documentObject: fakeDoc,
    locationObject: { href: "https://thinkdeepwide.com/", hash: "" },
    historyObject: { replaceState() {} },
    fetcher: () => {
      fetched++;
      throw new Error("Must not fetch when unconfigured");
    },
    apiOrigin: "",
  });
  assert.equal(section.hidden, true);
  assert.equal(fetched, 0);
});
