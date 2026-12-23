import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { providerHealthResultSchema } from "@bb/provider-bridge-protocol";
import { getAcpProviderHealth } from "./provider-maintenance.js";
import {
  GROK_ACP_MAINTENANCE,
  normalizeGrokUsage,
} from "./grok-maintenance.js";

const temporaryHomes: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    temporaryHomes
      .splice(0)
      .map((home) => rm(home, { recursive: true, force: true })),
  );
});

async function grokHome(): Promise<string> {
  const home = await mkdtemp(path.join(tmpdir(), "thinkdeepwide-grok-health-"));
  temporaryHomes.push(home);
  vi.stubEnv("GROK_HOME", home);
  return home;
}

async function readHealth() {
  const result = await getAcpProviderHealth({
    maintenance: GROK_ACP_MAINTENANCE,
    command: process.execPath,
  });
  expect(providerHealthResultSchema.safeParse(result).success).toBe(true);
  return result;
}

describe("Grok provider health", () => {
  it("reports an unauthenticated provider with no login command", async () => {
    await grokHome();

    await expect(readHealth()).resolves.toMatchObject({
      supported: true,
      health: {
        status: "unauthenticated",
        accountEmail: null,
        loginCommand: null,
      },
    });
  });

  it("reports an authenticated provider with no login command", async () => {
    const home = await grokHome();
    await writeFile(
      path.join(home, "auth.json"),
      JSON.stringify({
        default: {
          key: "test-grok-token",
          email: "grok@example.com",
        },
      }),
    );

    await expect(readHealth()).resolves.toMatchObject({
      supported: true,
      health: {
        status: "ready",
        accountEmail: "grok@example.com",
        loginCommand: null,
      },
    });
  });
});

describe("Grok usage", () => {
  it("normalizes weekly credit usage from the billing proxy", () => {
    expect(
      normalizeGrokUsage(
        {
          config: {
            creditUsagePercent: 42.8,
            currentPeriod: {
              type: "USAGE_PERIOD_TYPE_WEEKLY",
              end: "2026-09-18T00:00:00Z",
            },
          },
          subscription_tier: "SuperGrok",
        },
        "grok@example.com",
      ),
    ).toEqual({
      status: "ok",
      accountEmail: "grok@example.com",
      planLabel: "SuperGrok",
      windows: [
        {
          label: "Weekly limit",
          usedPercent: 43,
          resetsAt: "2026-09-18T00:00:00Z",
        },
      ],
    });
  });

  it("reports no windows when the billing payload has no credit percent", () => {
    expect(
      normalizeGrokUsage({ config: {}, subscriptionTier: "SuperGrok" }, null),
    ).toEqual({
      status: "ok",
      accountEmail: null,
      planLabel: "SuperGrok",
      windows: [],
    });
  });
});
