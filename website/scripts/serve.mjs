import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { extname, resolve, sep } from "node:path";

const root = fileURLToPath(
  new URL(process.argv.includes("--dist") ? "../dist/" : "../", import.meta.url),
);
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".m4s": "video/iso.segment",
  ".mp4": "video/mp4",
};
const publicFiles = new Set([
  "index.html",
  "zh/index.html",
  "privacy/index.html",
  "zh/privacy/index.html",
  "styles.css",
  "desktop-demo.css",
  "app.js",
  "info.js",
  "site-paths.js",
  "subscriptions.js",
  "video.js",
  "video-config.js",
  "video-source.js",
  "demo.js",
  "demo-data.js",
  "demo-content.js",
  "demo-state.js",
  "demo-guided-state.js",
  "demo-node-interaction.js",
  "demo-motion.js",
  "demo-tree.js",
  "demo-guide.js",
  "demo-layout.js",
  "demo-route.js",
  "demo-memory-route.js",
  "robots.txt",
  "sitemap.xml",
  "404.html",
]);

const securityPolicy = (
  await readFile(resolve(root, "_headers"), "utf8")
).match(/^  Content-Security-Policy: (.+)$/m)?.[1];
const port = Number(process.env.PORT || 4173);

createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  try {
    const url = new URL(request.url, "http://localhost");
    const pathname = decodeURIComponent(url.pathname);
    const normalized = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
    const file = resolve(root, `.${normalized}`);
    const relative = file.slice(root.length);
    if (
      !file.startsWith(root) ||
      (!publicFiles.has(relative) && !relative.startsWith(`assets${sep}`))
    ) {
      const notFound = await readFile(resolve(root, "404.html"));
      response
        .writeHead(404, { "Content-Type": "text/html; charset=utf-8" })
        .end(request.method === "HEAD" ? undefined : notFound);
      return;
    }
    const fileStat = await stat(file);
    if (!fileStat.isFile()) throw new Error("Not a file");
    response.writeHead(200, {
      "Content-Type": contentTypes[extname(file)] || "application/octet-stream",
      "Content-Length": fileStat.size,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      ...(securityPolicy ? { "Content-Security-Policy": securityPolicy } : {}),
    });
    if (request.method === "HEAD") response.end();
    else
      createReadStream(file)
        .on("error", () => response.destroy())
        .pipe(response);
  } catch {
    response
      .writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
      .end("Not found");
  }
}).listen(port, "127.0.0.1", () =>
  console.log(`ThinkDeepWide website: http://127.0.0.1:${port}`),
);
