#!/usr/bin/env node
/**
 * Local Miniflare preview/rehearsal CLI for building, dry-run previewing,
 * approving, and dispatching ThinkDeepWide release & security update emails.
 */
import { createHmac, randomBytes } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

const root = fileURLToPath(new URL("../", import.meta.url));
const commands = new Set(["dry-run", "prepare", "approve", "send", "status", "seed"]);

async function ensureLocalPepper(stateDir: string): Promise<string> {
  const file = resolve(stateDir, "local-pepper.txt");
  try {
    const info = await stat(file);
    if (!info.isFile() || info.mode & 0o077) {
      throw new Error("local-pepper.txt must be a regular file with mode 0600");
    }
    const value = (await readFile(file, "utf8")).trim();
    if (value.length >= 32) return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
  }
  const generated = randomBytes(48).toString("base64url");
  await writeFile(file, generated, { mode: 0o600 });
  return generated;
}

async function applyMigration(db: D1Database) {
  const sql = await readFile(
    resolve(root, "migrations/0001_release_subscriptions.sql"),
    "utf8",
  );
  const statements = sql
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  await db.batch(statements.map((s) => db.prepare(s)));
}

export async function runReleaseNoticeCli(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      input: { type: "string" },
      "state-dir": { type: "string" },
      "campaign-id": { type: "string" },
      "content-hash": { type: "string" },
      "max-recipients": { type: "string", default: "50" },
      email: { type: "string" },
      locale: { type: "string", default: "en" },
    },
  });
  const command = positionals[0];
  if (!command || positionals.length !== 1 || !commands.has(command)) {
    throw new Error(
      "Usage: release-notice-cli <dry-run|prepare|approve|send|status|seed> [--input file.json] [--state-dir dir]",
    );
  }

  const stateDir = resolve(values["state-dir"] ?? resolve(root, ".local/release-notice"));
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const pepper = await ensureLocalPepper(stateDir);
  const sent: Array<{ to: string; subject: string }> = [];

  // Load the compiled module only via a tiny internal driver Worker so all D1 operations stay local.
  const driverSource = `
    import { prepareReleaseNotice, dryRunReleaseNotice, approveReleaseNotice, sendReleaseNoticeBatch, getReleaseNoticeStatus } from "./release-notice.ts";
    export default {
      async fetch(request, env) {
        const body = await request.json();
        const url = new URL(request.url);
        try {
          if (url.pathname === "/dry-run") return Response.json(await dryRunReleaseNotice(env, body));
          if (url.pathname === "/prepare") return Response.json(await prepareReleaseNotice(env, body));
          if (url.pathname === "/approve") return Response.json(await approveReleaseNotice(env, body));
          if (url.pathname === "/send") return Response.json(await sendReleaseNoticeBatch(env, body));
          if (url.pathname === "/status") return Response.json(await getReleaseNoticeStatus(env, body.campaignId));
          return Response.json({ error: "not_found" }, { status: 404 });
        } catch (error) {
          return Response.json({ error: error instanceof Error ? error.message : "failed" }, { status: 400 });
        }
      }
    };
  `;
  const driverBundle = await build({
    stdin: {
      contents: driverSource,
      resolveDir: resolve(root, "src"),
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "es2022",
    logLevel: "silent",
  });

  const mf = new Miniflare({
    modules: true,
    script: driverBundle.outputFiles[0].text,
    compatibilityDate: "2026-06-11",
    compatibilityFlags: ["nodejs_compat"],
    d1Persist: resolve(stateDir, "d1"),
    d1Databases: { DB: "release-notice-local" },
    bindings: {
      ENVIRONMENT: "development",
      API_ORIGIN: "http://127.0.0.1:8787",
      WEB_ORIGIN: "http://127.0.0.1:4173",
      EMAIL_MODE: "test",
      TOKEN_PEPPER: pepper,
      SES_FROM_ADDRESS: "releases@example.com",
    },
    serviceBindings: {
      TEST_MAILER: async (request: Request) => {
        const mail = (await request.json()) as {
          Destination?: { ToAddresses?: string[] };
          Content?: { Simple?: { Subject?: { Data?: string } } };
        };
        sent.push({
          to: mail.Destination?.ToAddresses?.[0] ?? "",
          subject: mail.Content?.Simple?.Subject?.Data ?? "",
        });
        return new Response(null, { status: 202 });
      },
    },
    outboundService: async () => {
      throw new Error("Local release-notice CLI blocks outbound network");
    },
  });

  try {
    const db = await mf.getD1Database("DB");
    const hasTable = await db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='release_subscriptions'")
      .first();
    if (!hasTable) await applyMigration(db);

    if (command === "seed") {
      if (!values.email) throw new Error("seed requires --email");
      const email = values.email.trim().toLowerCase();
      const locale = values.locale === "zh" ? "zh" : "en";
      const stopToken = createHmac("sha256", pepper)
        .update(`subscription-unsubscribe-value\n${email}`)
        .digest("base64url");
      const stopHash = createHmac("sha256", pepper)
        .update(`subscription-unsubscribe\n${stopToken}`)
        .digest("base64url");
      const now = Date.now();
      await db
        .prepare(
          `INSERT INTO release_subscriptions(
             email, locale, status, consent_version, unsubscribe_hash, requested_at, confirmed_at, updated_at
           ) VALUES (?, ?, 'subscribed', 'release-updates-v1', ?, ?, ?, ?)
           ON CONFLICT(email) DO UPDATE SET status='subscribed', locale=excluded.locale, confirmed_at=excluded.confirmed_at, unsubscribed_at=NULL, updated_at=excluded.updated_at`,
        )
        .bind(email, locale, stopHash, now, now, now)
        .run();
      return { status: "seeded_local_subscriber", locale };
    }

    let payload: unknown;
    if (command === "dry-run" || command === "prepare") {
      if (!values.input) throw new Error(`${command} requires --input <file.json>`);
      payload = JSON.parse(await readFile(values.input, "utf8"));
    } else if (command === "approve") {
      payload = {
        campaignId: values["campaign-id"],
        contentHash: values["content-hash"],
      };
    } else if (command === "send") {
      payload = {
        campaignId: values["campaign-id"],
        contentHash: values["content-hash"],
        maxRecipients: Number(values["max-recipients"]),
      };
    } else {
      payload = { campaignId: values["campaign-id"] };
    }

    const response = await mf.dispatchFetch(`http://127.0.0.1/${command}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(JSON.stringify(result));
    }
    return command === "send" ? { ...(result as object), localDelivered: sent.length } : result;
  } finally {
    await mf.dispose();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const output = await runReleaseNoticeCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}
