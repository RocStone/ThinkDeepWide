import { treeMessage, type TreeLocale } from "./i18n.js";
import {
  compactHelperTokenTotal,
  type TreeHelperDiagnostic,
  type TreeNodeDiagnostic,
} from "./tree-diagnostics.js";

export function TreeNodeDiagnostics({
  diagnostic,
  locale,
}: {
  diagnostic: TreeNodeDiagnostic;
  locale: TreeLocale;
}) {
  const value = (identity: string | null) =>
    identity ?? treeMessage(locale, "diagnosticValueUnavailable");
  const tokenCount = (amount: number | null) =>
    amount === null
      ? treeMessage(locale, "diagnosticValueUnavailable")
      : `${new Intl.NumberFormat(locale, {
          maximumFractionDigits: 0,
          useGrouping: true,
        }).format(amount)} ${treeMessage(locale, "tokens")}`;
  return (
    <section
      aria-label={treeMessage(locale, "usageDetails")}
      className="text-xs text-muted-foreground"
    >
      <dl className="grid gap-x-2 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]">
        <dt>{treeMessage(locale, "logicalTreeId")}</dt>
        <dd className="break-all font-mono text-foreground">
          {diagnostic.logicalTreeId}
        </dd>
        <dt>{treeMessage(locale, "productNodeId")}</dt>
        <dd className="break-all font-mono text-foreground">
          {diagnostic.nodeId}
        </dd>
        <dt>{treeMessage(locale, "bbThreadId")}</dt>
        <dd className="break-all font-mono text-foreground">
          {diagnostic.bbThreadId}
        </dd>
        <dt>{treeMessage(locale, "executionThread")}</dt>
        <dd className="break-all font-mono text-foreground">
          {diagnostic.executionThreadId}
        </dd>
        <dt>{treeMessage(locale, "acceptedProviderTurn")}</dt>
        <dd className="break-all font-mono text-foreground">
          {diagnostic.acceptedTurnId}
        </dd>
        <dt>{treeMessage(locale, "acceptedSend")}</dt>
        <dd className="break-all font-mono text-foreground">
          {diagnostic.acceptedRequestId}
        </dd>
        <dt>{treeMessage(locale, "backendSession")}</dt>
        <dd className="break-all font-mono text-foreground">
          {diagnostic.backendSession.state === "established"
            ? diagnostic.backendSession.value
            : treeMessage(locale, "diagnosticValueNotEstablished")}
        </dd>
        <dt>{treeMessage(locale, "promptCacheGroup")}</dt>
        <dd className="text-foreground">
          {treeMessage(locale, "promptCacheUnavailable")}
        </dd>
        <dt>{treeMessage(locale, "promptCacheKey")}</dt>
        <dd className="text-foreground">
          {treeMessage(locale, "promptCacheUnavailable")}
        </dd>
        <dt>{treeMessage(locale, "model")}</dt>
        <dd className="break-all text-foreground">
          {value(diagnostic.mainTurnUsage.model)}
        </dd>
        <dt>{treeMessage(locale, "cachedInputTokens")}</dt>
        <dd className="text-foreground">
          {tokenCount(diagnostic.mainTurnUsage.cachedInputTokens)}
        </dd>
        <dt>{treeMessage(locale, "uncachedInputTokens")}</dt>
        <dd className="text-foreground">
          {tokenCount(diagnostic.mainTurnUsage.uncachedInputTokens)}
        </dd>
        {diagnostic.helpers.map((helper) => (
          <HelperUsageDiagnostics
            key={helper.kind}
            helper={helper}
            locale={locale}
            tokenCount={tokenCount}
          />
        ))}
        <dt>{treeMessage(locale, "accountingScope")}</dt>
        <dd className="text-foreground">
          {treeMessage(locale, "accountingScopeDescription")}
        </dd>
      </dl>
    </section>
  );
}

function HelperUsageDiagnostics({
  helper,
  locale,
  tokenCount,
}: {
  helper: TreeHelperDiagnostic;
  locale: TreeLocale;
  tokenCount: (amount: number | null) => string;
}) {
  return (
    <>
      <dt>
        {treeMessage(
          locale,
          helper.kind === "quick-summary"
            ? "quickSummaryHelper"
            : "finalEnrichmentHelper",
        )}
      </dt>
      <dd className="break-all text-foreground">
        {helperState(locale, helper.state)}
      </dd>
      <dt>{treeMessage(locale, "model")}</dt>
      <dd className="break-all text-foreground">
        {helper.model ?? treeMessage(locale, "diagnosticValueUnavailable")}
      </dd>
      <dt>{treeMessage(locale, "helperInputTokens")}</dt>
      <dd className="text-foreground">
        {tokenCount(helper.usage.inputTokens)}
      </dd>
      <dt>{treeMessage(locale, "helperCachedInputTokens")}</dt>
      <dd className="text-foreground">
        {tokenCount(helper.usage.cachedInputTokens)}
      </dd>
      <dt>{treeMessage(locale, "helperOutputTokens")}</dt>
      <dd className="text-foreground">
        {tokenCount(helper.usage.outputTokens)}
      </dd>
      <dt>{treeMessage(locale, "helperTotalTokens")}</dt>
      <dd className="text-foreground">
        {tokenCount(compactHelperTokenTotal(helper.usage))}
      </dd>
    </>
  );
}

function helperState(locale: TreeLocale, state: string | null) {
  if (state === null) return treeMessage(locale, "helperUsageUnavailable");
  const key =
    state === "cancelled"
      ? "helperStateCancelled"
      : state === "failed"
        ? "helperStateFailed"
        : state === "pending"
          ? "helperStatePending"
          : state === "running"
            ? "helperStateRunning"
            : state === "skipped"
              ? "helperStateSkipped"
              : state === "succeeded"
                ? "helperStateSucceeded"
                : state === "timed-out"
                  ? "helperStateTimedOut"
                  : null;
  return key === null
    ? treeMessage(locale, "diagnosticValueUnavailable")
    : treeMessage(locale, key);
}
