import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { generatePages, validateSubscriptionApiOrigin } from "./generate-pages.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const STATIC_ENTRIES = [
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
  "assets",
  "robots.txt",
  "404.html",
];

export function renderHeaders(baseHeaders, subscriptionApiOrigin = "") {
  const origin = validateSubscriptionApiOrigin(subscriptionApiOrigin);
  if (!origin) return baseHeaders;
  return baseHeaders.replace(
    "connect-src 'self';",
    `connect-src 'self' ${origin};`,
  );
}

export async function buildWebsite({
  outDir = join(root, "dist"),
  subscriptionApiOrigin = process.env.SUBSCRIPTION_API_ORIGIN ?? "",
} = {}) {
  const origin = validateSubscriptionApiOrigin(subscriptionApiOrigin);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await generatePages({ outDir, subscriptionApiOrigin: origin });
  for (const entry of STATIC_ENTRIES) {
    await cp(join(root, entry), join(outDir, entry), { recursive: true });
  }
  const baseHeaders = await readFile(join(root, "_headers"), "utf8");
  await writeFile(join(outDir, "_headers"), renderHeaders(baseHeaders, origin), "utf8");

  let total = 0;
  for (const file of await readdir(outDir, { recursive: true })) {
    const entry = await stat(join(outDir, file));
    if (entry.isFile()) {
      if (entry.size > 25 * 1024 * 1024) {
        throw new Error(`Asset exceeds static host 25 MB limit: ${file}`);
      }
      total += entry.size;
    }
  }
  return { outDir, totalBytes: total, subscriptionApiOrigin: origin };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await buildWebsite();
  console.log(
    `Static website built in ${result.outDir} (${(result.totalBytes / 1024).toFixed(0)} KB, subscription API: ${result.subscriptionApiOrigin || "disabled"}).`,
  );
}
