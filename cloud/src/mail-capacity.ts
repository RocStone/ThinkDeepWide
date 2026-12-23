import { z } from "zod";

const count = z.number().int().nonnegative().safe();
const limits = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unknown") }),
  z.object({ kind: z.literal("unlimited") }),
  z
    .object({
      kind: z.literal("capped"),
      included: count.positive(),
      stopAt: count.positive(),
    })
    .refine((value) => value.stopAt >= value.included),
]);

export const mailCapacitySnapshotSchema = z
  .object({
    provider: z.literal("ses"),
    sampledAt: count,
    limitRevision: z.string().min(1).max(128),
    pendingRecipients: count,
    recentWindows: z
      .array(
        z.object({
          durationMs: count.positive(),
          attemptedRecipients: count,
        }),
      )
      .min(1)
      .max(3),
    buckets: z
      .array(
        z.object({
          scope: z.enum(["daily", "monthly"]),
          window: z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("calendar"), resetsAt: count }),
            z.object({ kind: z.literal("rolling") }),
          ]),
          used: count,
          limits,
        }),
      )
      .min(1)
      .max(2),
  })
  .refine(
    (value) =>
      new Set(value.buckets.map((b) => b.scope)).size === value.buckets.length,
  );

type Level = "ok" | "notice" | "urgent" | "critical" | "unknown";
const ranks: Record<Level, number> = {
  ok: 0,
  notice: 1,
  urgent: 2,
  critical: 3,
  unknown: 4,
};
const HOUR = 3_600_000;

/** Read-only rolling quota evaluation policy. Never sends mail or alters limits. */
export function assessMailCapacity(raw: unknown, now: number) {
  const parsed = mailCapacitySnapshotSchema.safeParse(raw);
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !parsed.success ||
    parsed.data.sampledAt > now + 60_000 ||
    now - parsed.data.sampledAt > 5 * 60_000 ||
    parsed.data.buckets.some(
      (b) => b.window.kind === "calendar" && b.window.resetsAt <= now,
    )
  ) {
    return {
      provider: parsed.success ? parsed.data.provider : null,
      limitRevision: parsed.success ? parsed.data.limitRevision : null,
      periodKey: "unavailable",
      level: "unknown" as Level,
      buckets: [],
      reason: "usage_unavailable_or_stale",
    };
  }
  const snapshot = parsed.data;
  const demandPerMs = Math.max(
    ...snapshot.recentWindows.map((w) => w.attemptedRecipients / w.durationMs),
  );
  const buckets = snapshot.buckets.map((bucket) => {
    if (bucket.limits.kind !== "capped") {
      return {
        scope: bucket.scope,
        level: (bucket.limits.kind === "unknown" ? "unknown" : "ok") as Level,
        remainingRecipients: null,
        estimatedRunwayMs: null,
        includedFraction: null,
      };
    }
    const ratio = bucket.used / bucket.limits.included;
    const remaining = Math.max(
      0,
      bucket.limits.stopAt - bucket.used - snapshot.pendingRecipients,
    );
    const runway =
      remaining === 0 ? 0 : demandPerMs > 0 ? remaining / demandPerMs : null;
    let level: Level =
      ratio >= 0.9
        ? "critical"
        : ratio >= 0.8
          ? "urgent"
          : ratio >= 0.6
            ? "notice"
            : "ok";
    if (
      runway !== null &&
      (bucket.window.kind === "rolling" ||
        runway < bucket.window.resetsAt - now)
    ) {
      const forecast: Level =
        runway <= HOUR
          ? "critical"
          : runway <= 6 * HOUR
            ? "urgent"
            : runway <= 24 * HOUR
              ? "notice"
              : "ok";
      if (ranks[forecast] > ranks[level]) level = forecast;
    }
    return {
      scope: bucket.scope,
      level,
      remainingRecipients: remaining,
      estimatedRunwayMs: runway,
      includedFraction: ratio,
    };
  });
  return {
    provider: snapshot.provider,
    limitRevision: snapshot.limitRevision,
    periodKey: JSON.stringify(
      snapshot.buckets
        .map((b) => [
          b.scope,
          b.window.kind === "calendar" ? b.window.resetsAt : "rolling",
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ),
    level: buckets.reduce<Level>(
      (level, b) => (ranks[b.level] > ranks[level] ? b.level : level),
      "ok",
    ),
    buckets,
    reason: buckets.some((b) => b.level === "unknown")
      ? "quota_limit_unverified"
      : null,
  };
}

export interface MailCapacityAlertState {
  provider: string | null;
  limitRevision: string | null;
  periodKey: string;
  level: Level;
  lastNotifiedAt: number | null;
}

export function planMailCapacityAlert(
  previous: MailCapacityAlertState | null,
  current: ReturnType<typeof assessMailCapacity>,
  now: number,
) {
  const changedPlan =
    previous &&
    previous.provider === current.provider &&
    previous.limitRevision !== null &&
    current.limitRevision !== null &&
    previous.limitRevision !== current.limitRevision;
  const recovered =
    previous && previous.level !== "ok" && current.level === "ok";
  const worsening = previous && ranks[current.level] > ranks[previous.level];
  const reminderDue =
    previous?.lastNotifiedAt !== null &&
    previous?.lastNotifiedAt !== undefined &&
    now - previous.lastNotifiedAt >= 6 * HOUR;
  const notify = !!(
    changedPlan ||
    recovered ||
    (current.level !== "ok" &&
      (!previous ||
        worsening ||
        previous.periodKey !== current.periodKey ||
        reminderDue))
  );
  const state: MailCapacityAlertState = {
    provider: current.provider,
    limitRevision: current.limitRevision,
    periodKey: current.periodKey,
    level: current.level,
    lastNotifiedAt: notify ? now : (previous?.lastNotifiedAt ?? null),
  };
  return { notify, state };
}
