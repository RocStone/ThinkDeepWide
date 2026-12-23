import { homedir } from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { z } from "zod";
import type {
  ProviderUsage,
  ProviderUsageResult,
} from "@bb/provider-bridge-protocol";
import { clampPercent } from "@bb/provider-bridge-protocol/bridge-kit";
import type { AcpMaintenanceDialect } from "./provider-maintenance.js";

const USAGE_FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_GROK_PROXY = "https://cli-chat-proxy.grok.com/v1";
const TOKEN_AUTH_HEADER = "xai-grok-cli";

const grokAuthEntrySchema = z
  .object({
    key: z.string().min(1),
    user_id: z.string().optional(),
    email: z.string().email().nullable().optional(),
    expires_at: z.string().nullable().optional(),
    auth_mode: z.string().optional(),
    principal_type: z.string().nullable().optional(),
  })
  .passthrough();

const grokAuthStoreSchema = z.record(z.string(), grokAuthEntrySchema);

const centSchema = z
  .object({
    val: z.number().optional(),
  })
  .passthrough();

const grokBillingConfigSchema = z
  .object({
    creditUsagePercent: z.number().optional(),
    credit_usage_percent: z.number().optional(),
    currentPeriod: z
      .object({
        type: z.string().optional(),
        end: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
    current_period: z
      .object({
        type: z.string().optional(),
        end: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
    prepaidBalance: centSchema.optional(),
  })
  .passthrough();

const grokBillingResponseSchema = z
  .object({
    config: grokBillingConfigSchema.nullable().optional(),
    subscriptionTier: z.string().nullable().optional(),
    subscription_tier: z.string().nullable().optional(),
  })
  .passthrough();

export interface GrokAuthCredentials {
  key: string;
  userId: string | null;
  email: string | null;
  expired: boolean;
  apiKey: boolean;
  team: boolean;
}

function grokHome(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.GROK_HOME?.trim();
  if (configured) {
    return configured;
  }
  return path.join(homedir(), ".grok");
}

function isExpired(expiresAt: string | null | undefined): boolean {
  if (expiresAt === null || expiresAt === undefined || expiresAt.length === 0) {
    return false;
  }
  const timestamp = Date.parse(expiresAt);
  return Number.isFinite(timestamp) && timestamp <= Date.now();
}

export async function readGrokAuthCredentials(
  env: NodeJS.ProcessEnv = process.env,
): Promise<GrokAuthCredentials | null> {
  try {
    const parsed = grokAuthStoreSchema.safeParse(
      JSON.parse(
        await fs.readFile(path.join(grokHome(env), "auth.json"), "utf8"),
      ),
    );
    if (!parsed.success) {
      return null;
    }
    const entries = Object.values(parsed.data);
    const selected = entries.find((entry) => entry.key.length > 0);
    if (selected === undefined) {
      return null;
    }
    const authMode = selected.auth_mode?.toLowerCase() ?? "";
    return {
      key: selected.key,
      userId: selected.user_id ?? null,
      email: selected.email ?? null,
      expired: isExpired(selected.expires_at),
      apiKey: authMode === "apikey" || authMode === "api_key",
      team: selected.principal_type === "Team",
    };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function usageLabel(periodType: string | undefined): string {
  if (periodType?.includes("WEEKLY") === true) {
    return "Weekly limit";
  }
  if (periodType?.includes("MONTHLY") === true) {
    return "Monthly limit";
  }
  return "Usage";
}

export function normalizeGrokUsage(
  payload: unknown,
  email: string | null,
): ProviderUsage {
  const parsed = grokBillingResponseSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      status: "error",
      message: "Grok usage response was not recognized.",
      planLabel: null,
      accountEmail: email,
    };
  }
  const config = parsed.data.config;
  const percent =
    config?.creditUsagePercent ?? config?.credit_usage_percent ?? null;
  const period = config?.currentPeriod ?? config?.current_period;
  const planLabel =
    parsed.data.subscriptionTier ?? parsed.data.subscription_tier ?? null;
  if (percent === null) {
    return {
      status: "ok",
      accountEmail: email,
      planLabel,
      windows: [],
    };
  }
  return {
    status: "ok",
    accountEmail: email,
    planLabel,
    windows: [
      {
        label: usageLabel(period?.type),
        usedPercent: clampPercent(percent),
        resetsAt: period?.end ?? null,
      },
    ],
  };
}

function grokProxyBase(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.GROK_CLI_CHAT_PROXY_BASE_URL?.trim() || DEFAULT_GROK_PROXY
  ).replace(/\/$/u, "");
}

async function readGrokUsage(): Promise<ProviderUsageResult> {
  let credentials: GrokAuthCredentials | null;
  try {
    credentials = await readGrokAuthCredentials();
  } catch (error) {
    return {
      supported: true,
      usage: {
        status: "error",
        message: error instanceof Error ? error.message : String(error),
        planLabel: null,
        accountEmail: null,
      },
    };
  }
  if (credentials === null) {
    return { supported: true, usage: { status: "unauthenticated" } };
  }
  if (credentials.apiKey) {
    return {
      supported: true,
      usage: {
        status: "error",
        message:
          "Grok is authenticated with an API key, which has no subscription usage limits.",
        planLabel: null,
        accountEmail: credentials.email,
      },
    };
  }
  if (credentials.expired) {
    return { supported: true, usage: { status: "expired" } };
  }
  if (credentials.team) {
    return {
      supported: true,
      usage: {
        status: "ok",
        accountEmail: credentials.email,
        planLabel: null,
        windows: [],
      },
    };
  }
  try {
    const headers = new Headers({
      Authorization: `Bearer ${credentials.key}`,
      "X-XAI-Token-Auth": TOKEN_AUTH_HEADER,
      Accept: "application/json",
    });
    if (credentials.userId !== null) {
      headers.set("x-userid", credentials.userId);
    }
    const response = await fetch(`${grokProxyBase()}/billing?format=credits`, {
      headers,
      signal: AbortSignal.timeout(USAGE_FETCH_TIMEOUT_MS),
    });
    if (response.status === 401) {
      return { supported: true, usage: { status: "expired" } };
    }
    if (!response.ok) {
      return {
        supported: true,
        usage: {
          status: "error",
          message: `Grok usage request failed (HTTP ${response.status}).`,
          planLabel: null,
          accountEmail: credentials.email,
        },
      };
    }
    return {
      supported: true,
      usage: normalizeGrokUsage(await response.json(), credentials.email),
    };
  } catch (error) {
    return {
      supported: true,
      usage: {
        status: "error",
        message: error instanceof Error ? error.message : String(error),
        planLabel: null,
        accountEmail: credentials.email,
      },
    };
  }
}

export const GROK_ACP_MAINTENANCE: AcpMaintenanceDialect = {
  loginCommand: null,
  canInstall: false,
  canUpdate: false,
  installer: () => ({
    command: "true",
    args: [],
    displayCommand: "ThinkDeepWide",
  }),
  readAccount: async () => {
    const credentials = await readGrokAuthCredentials();
    return credentials === null ? null : { email: credentials.email };
  },
  readUsage: readGrokUsage,
};
