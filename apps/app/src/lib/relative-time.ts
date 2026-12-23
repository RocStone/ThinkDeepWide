import type { AppLocale } from "@bb/domain";

interface FormatRelativeTimeArgs {
  timestamp: number;
  now: number;
  locale?: AppLocale;
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

export function formatRelativeTime({
  timestamp,
  now,
  locale = "en",
}: FormatRelativeTimeArgs): string {
  const chinese = locale === "zh-Hans";
  const diffMs = now - timestamp;
  if (diffMs < MINUTE_MS) {
    return chinese ? "刚刚" : "just now";
  }
  if (diffMs < HOUR_MS) {
    const minutes = Math.floor(diffMs / MINUTE_MS);
    return chinese ? `${minutes} 分钟前` : `${minutes}m ago`;
  }
  if (diffMs < DAY_MS) {
    const hours = Math.floor(diffMs / HOUR_MS);
    return chinese ? `${hours} 小时前` : `${hours}h ago`;
  }
  const days = Math.floor(diffMs / DAY_MS);
  if (days === 1) {
    return chinese ? "昨天" : "Yesterday";
  }
  if (diffMs < WEEK_MS) {
    return chinese ? `${days} 天前` : `${days}d ago`;
  }
  if (diffMs < 5 * WEEK_MS) {
    const weeks = Math.floor(diffMs / WEEK_MS);
    return chinese ? `${weeks} 周前` : `${weeks}w ago`;
  }
  return new Date(timestamp).toLocaleDateString(
    chinese ? "zh-CN" : undefined,
    {
      month: "short",
      day: "numeric",
    },
  );
}

interface FormatScheduledTimeArgs {
  timestamp: number;
  now: number;
}

export function formatScheduledTime({
  timestamp,
  now,
}: FormatScheduledTimeArgs): string {
  const target = new Date(timestamp);
  const clock = target.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const daysAhead = Math.floor(
    (target.getTime() - startOfToday.getTime()) / DAY_MS,
  );
  if (daysAhead === 0) {
    return clock;
  }
  if (daysAhead === 1) {
    return `Tomorrow ${clock}`;
  }
  const date = target.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  return `${date} ${clock}`;
}
