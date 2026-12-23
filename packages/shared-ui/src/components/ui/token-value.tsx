import * as React from "react";

import { cn } from "../../lib/utils";

export type TokenValueMagnitude =
  | "neutral"
  | "blue"
  | "teal"
  | "purple"
  | "orange";

export interface TokenValuePresentation {
  compact: string;
  full: string;
  magnitude: TokenValueMagnitude;
}

const TOKEN_VALUE_MAGNITUDE_CLASS: Record<TokenValueMagnitude, string> = {
  neutral: "text-muted-foreground",
  blue: "text-blue-700 dark:text-blue-300",
  teal: "text-teal-700 dark:text-teal-300",
  purple: "text-purple-700 dark:text-purple-300",
  orange: "text-orange-700 dark:text-orange-300",
};

function requireNonnegativeInteger(value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError("Token values must be nonnegative integers");
  }
}

/**
 * Returns the one visual magnitude vocabulary used for token counts. This is
 * deliberately independent of token/accounting state: color communicates
 * scale, never whether a provider is running, missing telemetry, or cached.
 */
export function tokenValueMagnitude(value: number): TokenValueMagnitude {
  requireNonnegativeInteger(value);
  if (value >= 10_000_000) return "orange";
  if (value >= 1_000_000) return "purple";
  if (value >= 10_000) return "teal";
  if (value >= 1_000) return "blue";
  return "neutral";
}

export function tokenValueMagnitudeClass(value: number): string {
  return TOKEN_VALUE_MAGNITUDE_CLASS[tokenValueMagnitude(value)];
}

function formatOneDecimal(value: number, locale: Intl.LocalesArgument): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
    useGrouping: false,
  }).format(value);
}

/**
 * Formats the product's compact token vocabulary without rounding. Token
 * counts use K/M in every locale so neighbouring cache values remain easy to
 * compare; exact localized integers remain available through `full`.
 */
function formatCompactTokenValue(
  value: number,
  locale: Intl.LocalesArgument,
): string {
  if (value === 0) return "0.0K";
  if (value < 1_000) {
    return `${formatOneDecimal(Math.max(1, Math.floor(value / 100)) / 10, locale)}K`;
  }
  if (value < 1_000_000) return `${Math.floor(value / 1_000)}K`;
  return `${formatOneDecimal(Math.floor(value / 100_000) / 10, locale)}M`;
}

export function formatTokenValue(
  value: number,
  locale: Intl.LocalesArgument,
): TokenValuePresentation {
  requireNonnegativeInteger(value);
  return {
    compact: formatCompactTokenValue(value, locale),
    full: new Intl.NumberFormat(locale, {
      maximumFractionDigits: 0,
      useGrouping: true,
    }).format(value),
    magnitude: tokenValueMagnitude(value),
  };
}

export interface TokenValueProps extends Omit<
  React.ComponentPropsWithoutRef<"span">,
  "aria-label" | "children" | "title"
> {
  /** A known, nonnegative integer. Missing telemetry must be rendered upstream. */
  value: number;
  /** Locale passed to Intl.NumberFormat, for example "en" or "zh-CN". */
  locale: Intl.LocalesArgument;
  /** Expanded localized accounting label, included with the full value for assistive tech. */
  label: string;
  /** Localized unit appended to the exact integer in titles and accessible names. */
  unit?: string;
}

/**
 * A compact visual token count with a localized full value for both hover and
 * assistive technology. It is deliberately non-interactive.
 */
export function TokenValue({
  className,
  label,
  locale,
  unit = "tokens",
  value,
  ...props
}: TokenValueProps) {
  const presentation = formatTokenValue(value, locale);
  const accessibleLabel = `${label}: ${presentation.full} ${unit}`;

  return (
    <span
      aria-label={accessibleLabel}
      className={cn(
        "inline-flex tabular-nums text-xs font-medium",
        TOKEN_VALUE_MAGNITUDE_CLASS[presentation.magnitude],
        className,
      )}
      title={accessibleLabel}
      {...props}
    >
      {presentation.compact}
    </span>
  );
}
