import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

export const CLOUD_ROOT = fileURLToPath(new URL("../", import.meta.url));
export const TEST_PEPPER = "test-pepper-value-at-least-32-characters-long-0001";
export const TEST_API_ORIGIN = "https://updates.example.com";
export const TEST_WEB_ORIGIN = "https://thinkdeepwide.example.com";

export interface CapturedEmail {
  FromEmailAddress: string;
  Destination: { ToAddresses: string[] };
  Content: {
    Simple: {
      Subject: { Data: string; Charset: string };
      Body: {
        Text: { Data: string; Charset: string };
        Html?: { Data: string; Charset: string };
      };
      Headers?: Array<{ Name: string; Value: string }>;
    };
  };
}

let cachedWorkerScript: string | null = null;

async function buildWorkerScript(): Promise<string> {
  if (cachedWorkerScript) return cachedWorkerScript;
  const result = await build({
    entryPoints: [resolve(CLOUD_ROOT, "src/index.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "es2022",
    external: ["node:*"],
    logLevel: "silent",
  });
  cachedWorkerScript = result.outputFiles[0].text;
  return cachedWorkerScript;
}

export async function applyCloudMigrations(db: D1Database): Promise<void> {
  const sql = await readFile(
    resolve(CLOUD_ROOT, "migrations/0001_release_subscriptions.sql"),
    "utf8",
  );
  const statements = sql
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((statement) => db.prepare(statement));
  await db.batch(statements);
}

export async function createCloudTestEnv(overrides?: {
  bindings?: Record<string, string>;
  mailerStatus?: number;
  outbound?: (request: Request) => Promise<Response>;
}) {
  const script = await buildWorkerScript();
  const sentEmails: CapturedEmail[] = [];
  const mf = new Miniflare({
    modules: true,
    script,
    compatibilityDate: "2026-06-11",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: { DB: "cloud-test-db" },
    bindings: {
      ENVIRONMENT: "development",
      API_ORIGIN: TEST_API_ORIGIN,
      WEB_ORIGIN: TEST_WEB_ORIGIN,
      ALLOWED_ORIGINS: TEST_WEB_ORIGIN,
      EMAIL_MODE: "test",
      TOKEN_PEPPER: TEST_PEPPER,
      AWS_REGION: "ap-southeast-1",
      SES_FROM_ADDRESS: "releases@example.com",
      ...overrides?.bindings,
    },
    serviceBindings: {
      TEST_MAILER: async (request: Request) => {
        const payload = (await request.json()) as CapturedEmail;
        if ((overrides?.mailerStatus ?? 202) >= 200 && (overrides?.mailerStatus ?? 202) < 300) {
          sentEmails.push(payload);
        }
        return new Response(null, { status: overrides?.mailerStatus ?? 202 });
      },
    },
    outboundService:
      overrides?.outbound ??
      (async () => {
        throw new Error("Unexpected outbound network call in local test");
      }),
  });
  const db = await mf.getD1Database("DB");
  await applyCloudMigrations(db);
  return {
    mf,
    db,
    sentEmails,
    dispose: () => mf.dispose(),
  };
}

export function extractTokenFromMail(
  email: CapturedEmail,
  kind: "confirm" | "unsubscribe",
): string {
  const pattern = new RegExp(`#subscribe-${kind}=([A-Za-z0-9_-]{43})`);
  const match = email.Content.Simple.Body.Text.Data.match(pattern);
  if (!match) {
    throw new Error(`Token #subscribe-${kind}=... not found in email body`);
  }
  return match[1];
}
