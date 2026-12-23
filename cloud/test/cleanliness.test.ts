import { access, readdir, readFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { CLOUD_ROOT } from "./helpers";

// Generic public-safe schema and secret-pattern checks only. Any personal or
// private-repo identifier denylists live strictly in private release tooling.
const FORBIDDEN_PATHS = [
  "src/billing",
  "src/accounts.ts",
  "src/web-auth.ts",
  "src/otp-quota.ts",
  "src/authorization.ts",
  "src/distribution",
  "src/windows-test.ts",
  "src/staging-native-access.ts",
  ".dev.vars",
  "wrangler.jsonc",
];

const DENYLIST = [
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\/Users\/[A-Za-z0-9._-]+/,
];

const TEXT_EXT = new Set([".ts", ".js", ".mjs", ".sql", ".json", ".jsonc", ".md", ".example", ""]);

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".wrangler") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

describe("cloud/ cleanliness and schema boundary", () => {
  it("contains strictly 4 database tables and zero forbidden files or secret patterns", async () => {
    for (const rel of FORBIDDEN_PATHS) {
      await expect(access(join(CLOUD_ROOT, rel))).rejects.toThrow();
    }

    const migration = await readFile(
      join(CLOUD_ROOT, "migrations/0001_release_subscriptions.sql"),
      "utf8",
    );
    const tables = [...migration.matchAll(/CREATE TABLE\s+(\w+)/g)].map((m) => m[1]);
    expect(tables).toEqual([
      "release_subscriptions",
      "email_suppressions",
      "mail_usage_events",
      "release_notice_deliveries",
    ]);

    for (const file of await walk(CLOUD_ROOT)) {
      const ext = extname(file);
      if (!TEXT_EXT.has(ext) && !file.endsWith(".dev.vars.example")) continue;
      const text = await readFile(file, "utf8");
      const rel = relative(CLOUD_ROOT, file);
      for (const re of DENYLIST) {
        expect(re.test(text), `Denylist match in ${rel}: /${re.source}/${re.flags}`).toBe(false);
      }
    }
  });
});
