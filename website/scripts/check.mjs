import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const documents = [
  "index.html",
  "zh/index.html",
  "privacy/index.html",
  "zh/privacy/index.html",
];
const expectedSeo = {
  "index.html": {
    canonical: "https://thinkdeepwide.com/",
    xDefault: "https://thinkdeepwide.com/",
  },
  "zh/index.html": {
    canonical: "https://thinkdeepwide.com/zh/",
    xDefault: "https://thinkdeepwide.com/",
  },
  "privacy/index.html": {
    canonical: "https://thinkdeepwide.com/privacy/",
    xDefault: "https://thinkdeepwide.com/privacy/",
  },
  "zh/privacy/index.html": {
    canonical: "https://thinkdeepwide.com/zh/privacy/",
    xDefault: "https://thinkdeepwide.com/privacy/",
  },
};
const contents = new Map(
  await Promise.all(
    documents.map(async (file) => [
      file,
      await readFile(resolve(root, file), "utf8"),
    ]),
  ),
);

for (const [file, html] of contents) {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, new Set(ids).size, `Duplicate IDs in ${file}`);
  assert.ok(!/\{\{\w+\}\}|\bundefined\b|href=""/.test(html), `Unfinished content in ${file}`);
  assert.equal((html.match(/<h1>|<h1\s/g) || []).length, 1, `Single <h1> in ${file}`);
  const seo = expectedSeo[file];
  assert.ok(
    html.includes(`<link rel="canonical" href="${seo.canonical}" />`),
    `Expected clean self-referencing canonical in ${file}`,
  );
  assert.ok(!html.includes("?lang="), `Unexpected ?lang= query in ${file}`);
  assert.ok(
    html.includes(`<link rel="alternate" hreflang="x-default" href="${seo.xDefault}" />`),
    `Missing x-default hreflang in ${file}`,
  );
  assert.ok(!/http-equiv="refresh"/i.test(html), `Unexpected meta refresh in ${file}`);
  assert.ok(!html.includes("navigator.language"), `Unexpected navigator.language in ${file}`);
  assert.ok(
    !html.includes(["twitter", "creator"].join(":")),
    `Unexpected social creator tag in ${file}`,
  );
  assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/);
  assert.match(
    html,
    /<meta property="og:image" content="https:\/\/thinkdeepwide\.com\/assets\/og-share\.png" \/>/,
  );
  assert.match(html, /<meta property="og:image:width" content="1200" \/>/);
  assert.match(html, /<meta property="og:image:height" content="630" \/>/);
  assert.ok(html.includes("support@thinkdeepwide.com"), `Missing support email in ${file}`);
  assert.ok(html.includes("ThinkDeepWide Contributors"), `Missing contributors footer in ${file}`);
  assert.ok(html.includes("https://github.com/RocStone/ThinkDeepWide"), `Missing GitHub link in ${file}`);

  for (const [, link] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const cleaned = link.replaceAll("&amp;", "&");
    if (cleaned.startsWith("mailto:") || cleaned.startsWith("https://") || cleaned.startsWith("http://"))
      continue;
    const url = new URL(cleaned, `https://static.invalid/${file}`);
    if (url.origin !== "https://static.invalid") continue;
    const targetPath = url.pathname.endsWith("/")
      ? `${url.pathname}index.html`
      : url.pathname;
    const localFile = targetPath.slice(1);
    await access(resolve(root, localFile));
    if (url.hash) {
      const targetDoc = contents.get(localFile);
      assert.ok(
        targetDoc?.includes(`id="${decodeURIComponent(url.hash.slice(1))}"`),
        `Missing anchor ${cleaned} referenced from ${file}`,
      );
    }
  }
}

const shareImage = await readFile(resolve(root, "assets/og-share.png"));
assert.equal(shareImage.readUInt32BE(16), 1200, "og-share.png width");
assert.equal(shareImage.readUInt32BE(20), 630, "og-share.png height");

const sitemap = await readFile(resolve(root, "sitemap.xml"), "utf8");
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
assert.deepEqual(sitemapUrls, [
  "https://thinkdeepwide.com/",
  "https://thinkdeepwide.com/zh/",
  "https://thinkdeepwide.com/privacy/",
  "https://thinkdeepwide.com/zh/privacy/",
]);

console.log(
  "All 4 static bilingual documents, sitemap.xml, Open Graph metadata, anchors, and asset links are valid.",
);
