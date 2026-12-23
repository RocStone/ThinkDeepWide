import { useCallback, useEffect, useState } from "react";
import { formatTokenValue } from "@bb/shared-ui/token-value";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@bb/shared-ui/tooltip";
import {
  useComposerView,
  useRealtime,
  useRpc,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import type { PlaybackSnapshot } from "./playback.js";
import { TreeNodeDiagnostics } from "./TreeNodeDiagnostics.js";
import { isChatTreeFilmMode } from "./film-director.js";
import { treeMessage, type TreeLocale } from "./i18n.js";
import type {
  TreeNodeDiagnostic,
  TreeNodeMetadata,
  TreeTurnUsageProjection,
  TreeUsageProjection,
} from "./rpc.js";
import { chatTreeRpcContract } from "./rpc.js";
import { effectiveNodeSummary } from "./tree-model.js";

interface SelectedNodeUsageState {
  diagnosticsAvailable: boolean;
  diagnostic: TreeNodeDiagnostic | null;
  nodes: readonly TreeNodeMetadata[];
  selectedNodeId: string | null;
  sealedThreadIds: readonly string[];
  turnUsages: readonly TreeTurnUsageProjection[];
}

const EMPTY: SelectedNodeUsageState = {
  diagnosticsAvailable: false,
  diagnostic: null,
  nodes: [],
  selectedNodeId: null,
  sealedThreadIds: [],
  turnUsages: [],
};

/** Cache comparison plus optional diagnostics directly beneath the composer. */
export function SelectedNodeUsageBanner({
  locale,
  selectedNodeId: selectedNodeIdOverride,
  filmSnapshot,
}: {
  locale: TreeLocale;
  selectedNodeId?: string | null;
  filmSnapshot?: PlaybackSnapshot;
}) {
  const composer = useComposerView();
  const rpc = useRpc<typeof chatTreeRpcContract>();
  const settings = useSettings();
  const [state, setState] = useState<SelectedNodeUsageState>(EMPTY);
  const hideDiagnostics =
    !state.diagnosticsAvailable || settings.values?.hideDiagnostics !== false;
  const selectedNodeId =
    selectedNodeIdOverride ?? composer.experimental_selectedConversationNodeId;
  const threadId =
    composer.scope.kind === "thread" ? composer.scope.threadId : null;

  const load = useCallback(() => {
    if (!threadId || !selectedNodeId) {
      setState(EMPTY);
      return () => {};
    }
    let cancelled = false;
    void rpc.call("listNodes", { activeThreadId: threadId }).then(
      (result) => {
        if (cancelled) return;
        setState({
          diagnosticsAvailable: result.diagnosticsAvailable === true,
          diagnostic:
            result.diagnostics.find(
              (entry) => entry.nodeId === selectedNodeId,
            ) ?? null,
          nodes: result.nodes,
          selectedNodeId,
          sealedThreadIds: result.sealedThreadIds,
          turnUsages: result.turnUsages,
        });
      },
      () => {
        if (cancelled) return;
      },
    );
    return () => {
      cancelled = true;
    };
  }, [rpc, selectedNodeId, threadId]);

  useEffect(() => load(), [load]);
  useRealtime("tree-changed", load);

  const stateMatchesSelection = state.selectedNodeId === selectedNodeId;
  const selectedNode = stateMatchesSelection
    ? state.nodes.find((node) => node.nodeId === selectedNodeId)
    : undefined;
  const filmMarker = isChatTreeFilmMode() ? (
    <span
      aria-hidden="true"
      className="hidden"
      data-thinkdeepwide-film-usage-banner=""
      data-thinkdeepwide-film-usage-node-count={state.nodes.length}
      data-thinkdeepwide-film-usage-selected-node={selectedNodeId ?? ""}
      data-thinkdeepwide-film-usage-state={
        threadId === null
          ? "no-thread"
          : selectedNodeId === null
            ? "no-selection"
            : !stateMatchesSelection
              ? "loading"
              : selectedNode === undefined
                ? "missing-node"
                : "ready"
      }
      data-thinkdeepwide-film-usage-thread={threadId ?? ""}
    />
  ) : null;
  if (selectedNode === undefined) return filmMarker;

  const pathContext = buildSelectedNodeContext(
    selectedNode,
    state.nodes,
    state.sealedThreadIds,
  );
  const selectedNodeContext = hideDiagnostics ? null : pathContext;
  const diagnostic =
    hideDiagnostics || !state.diagnosticsAvailable || !stateMatchesSelection
      ? null
      : state.diagnostic;
  const showCacheSummary = pathContext !== null;
  if (
    !showCacheSummary &&
    selectedNodeContext === null &&
    diagnostic === null
  ) {
    return filmMarker;
  }

  return (
    <TooltipProvider>
      <div className="contents text-xs text-muted-foreground">
        {filmMarker}
        {showCacheSummary ? (
          <TreeCacheSummary
            locale={locale}
            nodes={state.nodes}
            selectedNodeId={selectedNodeId ?? null}
            turnUsages={
              filmSnapshot && isChatTreeFilmMode()
                ? state.turnUsages.map((entry) => {
                    const n = state.nodes.find(
                      (n) =>
                        n.acceptedTurnId === entry.turnId &&
                        n.owningThreadId === entry.threadId,
                    );
                    const cache = n
                      ? filmSnapshot.cacheByNodeId[n.nodeId]
                      : null;
                    const available =
                      n &&
                      filmSnapshot.visibleNodeIds.includes(n.nodeId) &&
                      !filmSnapshot.generatingNodeIds.includes(n.nodeId) &&
                      cache?.cachedInputTokens != null &&
                      cache?.uncachedInputTokens != null;
                    return {
                      ...entry,
                      usage: available
                        ? {
                            ...entry.usage,
                            state: "available",
                            cachedInputTokens: cache.cachedInputTokens,
                            uncachedInputTokens: cache.uncachedInputTokens,
                          }
                        : {
                            ...entry.usage,
                            state: "running",
                            cachedInputTokens: null,
                            uncachedInputTokens: null,
                          },
                    };
                  })
                : state.turnUsages
            }
          />
        ) : null}
        {selectedNodeContext === null && diagnostic === null ? null : (
          <div className="basis-full w-full min-w-0">
            {selectedNodeContext === null ? null : (
              <SelectedNodeContext
                locale={locale}
                context={selectedNodeContext}
              />
            )}
            {diagnostic === null ? null : (
              <details
                className="mt-1 rounded border border-border/80 bg-muted/20 px-2 py-1"
                open
              >
                <summary className="cursor-pointer font-medium text-foreground">
                  {treeMessage(locale, "usageDetails")}
                </summary>
                <div className="pt-1.5">
                  <TreeNodeDiagnostics
                    diagnostic={diagnostic}
                    locale={locale}
                  />
                </div>
              </details>
            )}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}

export function TreeCacheSummary({
  locale,
  nodes,
  selectedNodeId,
  turnUsages,
}: {
  locale: TreeLocale;
  nodes: readonly TreeNodeMetadata[];
  selectedNodeId: string | null;
  turnUsages: readonly TreeTurnUsageProjection[];
}) {
  const selectedNode = nodes.find((node) => node.nodeId === selectedNodeId);
  if (selectedNode === undefined) return null;
  const context = buildSelectedNodeContext(selectedNode, nodes, []);
  return context === null ? null : (
    <SelectedCacheComparison
      locale={locale}
      path={context.path}
      turnUsages={turnUsages}
    />
  );
}

function useFilmUsageHover(): "conversation" | "session" | null {
  const [scope, setScope] = useState<"conversation" | "session" | null>(null);
  useEffect(() => {
    if (!isChatTreeFilmMode()) return;
    const receive = (event: Event) => {
      const requested = (event as CustomEvent<unknown>).detail;
      setScope(
        requested === "conversation" || requested === "session"
          ? requested
          : null,
      );
    };
    window.addEventListener("thinkdeepwide-film-usage-hover", receive);
    return () =>
      window.removeEventListener("thinkdeepwide-film-usage-hover", receive);
  }, []);
  return scope;
}

interface CacheScopeUsage {
  state: TreeUsageProjection["state"];
  cachedInputTokens: number | null;
  uncachedInputTokens: number | null;
}

function SelectedCacheComparison({
  locale,
  path,
  turnUsages,
}: {
  locale: TreeLocale;
  path: readonly TreeNodeMetadata[];
  turnUsages: readonly TreeTurnUsageProjection[];
}) {
  const filmUsageHover = useFilmUsageHover();
  const currentNode = path.at(-1);
  if (currentNode === undefined) return null;

  const usageByTurn = new Map(
    turnUsages.map((entry) => [
      `${entry.threadId}\u0000${entry.turnId}`,
      entry.usage,
    ]),
  );
  const current = usageForNode(currentNode, usageByTurn);
  const session = aggregatePathUsage(path, usageByTurn);

  const turnLabel = treeMessage(locale, "currentConversation");
  const sessionLabel = treeMessage(locale, "currentSession");
  const turnScope = {
    kind: "conversation" as const,
    label: turnLabel,
    usage: current,
  };
  const sessionScope = {
    kind: "session" as const,
    label: sessionLabel,
    usage: session,
  };
  const turnRate = visibleCacheRate(locale, current);
  const sessionRate = visibleCacheRate(locale, session);
  const chips = cacheRateChips(turnScope, sessionScope, turnRate, sessionRate);

  return (
    <TooltipProvider>
      <div
        aria-label={treeMessage(locale, "cacheEfficiency")}
        className="flex h-6 min-w-0 shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap"
        data-cache-summary=""
        role="region"
      >
        {chips.map((chip) => (
          <CacheRateChip
            key={chip.scope}
            filmOpen={
              filmUsageHover !== null &&
              chip.scopes.some((entry) => entry.kind === filmUsageHover)
            }
            locale={locale}
            {...chip}
          />
        ))}
      </div>
    </TooltipProvider>
  );
}

interface CacheScopeView {
  kind: "conversation" | "session";
  label: string;
  usage: CacheScopeUsage;
}

interface VisibleCacheRate {
  share: number | null;
  text: string | null;
}

function visibleCacheRate(
  locale: TreeLocale,
  usage: CacheScopeUsage,
): VisibleCacheRate {
  const cached = usage.state === "available" ? usage.cachedInputTokens : null;
  const uncached =
    usage.state === "available" ? usage.uncachedInputTokens : null;
  if (cached === null || uncached === null) {
    return { share: null, text: null };
  }
  const rate = cacheHitRate(cached, uncached);
  return {
    share: rate,
    text: rate === null ? null : formatCacheRate(locale, rate),
  };
}

function cacheRateChips(
  turn: CacheScopeView,
  session: CacheScopeView,
  turnRate: VisibleCacheRate,
  sessionRate: VisibleCacheRate,
): readonly {
  accent: boolean;
  display: string;
  hitShare: number | null;
  scope: "combined" | "conversation" | "session";
  scopes: readonly CacheScopeView[];
}[] {
  if (turnRate.text !== null && turnRate.text === sessionRate.text) {
    return [
      {
        accent: false,
        display: turnRate.text,
        hitShare: sessionRate.share,
        scope: "combined",
        scopes: [turn, session],
      },
    ];
  }

  const chips: Array<{
    accent: boolean;
    display: string;
    hitShare: number | null;
    scope: "combined" | "conversation" | "session";
    scopes: readonly CacheScopeView[];
  }> = [];
  if (turnRate.text !== null) {
    chips.push({
      accent: false,
      display: turnRate.text,
      hitShare: turnRate.share,
      scope: "conversation",
      scopes: [turn],
    });
  }
  if (sessionRate.text !== null) {
    chips.push({
      accent: chips.length > 0,
      display: sessionRate.text,
      hitShare: sessionRate.share,
      scope: "session",
      scopes: [session],
    });
  }
  const onlyChip = chips.length === 1 ? chips[0] : undefined;
  if (onlyChip !== undefined) {
    return [{ ...onlyChip, scopes: [turn, session] }];
  }
  if (chips.length === 0) {
    chips.push({
      accent: false,
      display: "—",
      hitShare: null,
      scope: "combined",
      scopes: [turn, session],
    });
  }
  return chips;
}

function CacheRateChip({
  accent,
  display,
  filmOpen,
  hitShare,
  locale,
  scope,
  scopes,
}: {
  accent: boolean;
  display: string;
  filmOpen: boolean;
  hitShare: number | null;
  locale: TreeLocale;
  scope: "combined" | "conversation" | "session";
  scopes: readonly CacheScopeView[];
}) {
  return (
    <Tooltip
      delayDuration={0}
      disableHoverableContent
      open={filmOpen ? true : undefined}
    >
      <TooltipTrigger asChild>
        <span
          aria-label={scopes
            .map((entry) => cacheScopeAccessibleName(locale, entry))
            .join(". ")}
          className={
            accent
              ? "inline-flex h-6 shrink-0 items-center rounded-md px-1.5 text-xs tabular-nums text-timeline-accent outline-none focus-visible:ring-2 focus-visible:ring-ring"
              : "inline-flex h-6 shrink-0 items-center rounded-md px-1.5 text-xs tabular-nums text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          }
          data-cache-hit-share={
            hitShare === null ? "none" : hitShare.toFixed(1)
          }
          data-cache-scope={scope}
          tabIndex={0}
        >
          {display}
        </span>
      </TooltipTrigger>
      <TooltipContent
        data-film-usage-tooltip={scope}
        disableAnimation
        className="grid gap-2 border border-border bg-popover p-2 text-xs text-popover-foreground shadow-md"
      >
        {scopes.map((entry) => (
          <CacheScopeTooltipBody
            key={entry.label}
            locale={locale}
            scope={entry}
          />
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

function cacheScopeAccessibleName(
  locale: TreeLocale,
  scope: CacheScopeView,
): string {
  const cachedInputTokens =
    scope.usage.state === "available" ? scope.usage.cachedInputTokens : null;
  const uncachedInputTokens =
    scope.usage.state === "available" ? scope.usage.uncachedInputTokens : null;
  const available = cachedInputTokens !== null && uncachedInputTokens !== null;
  const rate = available
    ? cacheHitRate(cachedInputTokens, uncachedInputTokens)
    : null;
  const rateText =
    rate === null
      ? treeMessage(locale, "cacheRateUnavailable")
      : formatCacheRate(locale, rate);
  if (!available) {
    return `${scope.label}. ${usageMessage(locale, scope.usage.state)}`;
  }
  const unit = treeMessage(locale, "tokens");
  return [
    scope.label,
    `${scope.label} · ${treeMessage(locale, "cachedInputTokens")}: ${formatTokenValue(cachedInputTokens, locale).full} ${unit}`,
    `${scope.label} · ${treeMessage(locale, "uncachedInputTokens")}: ${formatTokenValue(uncachedInputTokens, locale).full} ${unit}`,
    `${scope.label} · ${treeMessage(locale, "cacheHitRate")}: ${rateText}`,
  ].join(". ");
}

function CacheScopeTooltipBody({
  locale,
  scope,
}: {
  locale: TreeLocale;
  scope: CacheScopeView;
}) {
  const cachedInputTokens =
    scope.usage.state === "available" ? scope.usage.cachedInputTokens : null;
  const uncachedInputTokens =
    scope.usage.state === "available" ? scope.usage.uncachedInputTokens : null;
  const available = cachedInputTokens !== null && uncachedInputTokens !== null;
  const rate = available
    ? cacheHitRate(cachedInputTokens, uncachedInputTokens)
    : null;
  const unit = treeMessage(locale, "tokens");
  const rateText =
    rate === null
      ? treeMessage(locale, "cacheRateUnavailable")
      : formatCacheRate(locale, rate);

  return (
    <div className="grid gap-1.5">
      <div className="font-medium text-foreground">{scope.label}</div>
      {available ? (
        <>
          <div className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-timeline-accent"
            />
            <span>
              {treeMessage(locale, "cachedInput")}:{" "}
              {formatTokenValue(cachedInputTokens, locale).full} {unit}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-warning"
            />
            <span>
              {treeMessage(locale, "uncachedInput")}:{" "}
              {formatTokenValue(uncachedInputTokens, locale).full} {unit}
            </span>
          </div>
          <div className="text-timeline-accent">
            {treeMessage(locale, "cacheHitRate")}: {rateText}
          </div>
        </>
      ) : (
        <div>{usageMessage(locale, scope.usage.state)}</div>
      )}
    </div>
  );
}

function usageForNode(
  node: TreeNodeMetadata,
  usageByTurn: ReadonlyMap<string, TreeUsageProjection>,
): CacheScopeUsage {
  return (
    usageByTurn.get(`${node.owningThreadId}\u0000${node.acceptedTurnId}`) ?? {
      state: "unavailable",
      cachedInputTokens: null,
      uncachedInputTokens: null,
    }
  );
}

function aggregatePathUsage(
  path: readonly TreeNodeMetadata[],
  usageByTurn: ReadonlyMap<string, TreeUsageProjection>,
): CacheScopeUsage {
  const usages = path.map((node) => usageForNode(node, usageByTurn));
  const measured = usages.filter(
    (usage) =>
      usage.state === "available" &&
      usage.cachedInputTokens !== null &&
      usage.uncachedInputTokens !== null,
  );
  if (measured.length > 0) {
    return {
      state: "available",
      cachedInputTokens: measured.reduce(
        (sum, usage) => sum + (usage.cachedInputTokens ?? 0),
        0,
      ),
      uncachedInputTokens: measured.reduce(
        (sum, usage) => sum + (usage.uncachedInputTokens ?? 0),
        0,
      ),
    };
  }
  if (usages.some((usage) => usage.state === "running")) {
    return {
      state: "running",
      cachedInputTokens: null,
      uncachedInputTokens: null,
    };
  }
  if (
    usages.length === 0 ||
    usages.every((usage) => usage.state === "not-eligible")
  ) {
    return {
      state: "not-eligible",
      cachedInputTokens: null,
      uncachedInputTokens: null,
    };
  }
  return {
    state: "unavailable",
    cachedInputTokens: null,
    uncachedInputTokens: null,
  };
}

function cacheHitRate(cached: number, uncached: number): number | null {
  const total = cached + uncached;
  return total === 0 ? null : (cached / total) * 100;
}

function formatCacheRate(locale: TreeLocale, rate: number): string {
  return `${new Intl.NumberFormat(locale === "zh-Hans" ? "zh-CN" : "en", {
    maximumFractionDigits: 1,
  }).format(rate)}%`;
}

interface SelectedNodeContextState {
  isHistorical: boolean;
  isSealed: boolean;
  path: readonly TreeNodeMetadata[];
  willBranch: boolean;
}

function buildSelectedNodeContext(
  selectedNode: TreeNodeMetadata,
  nodes: readonly TreeNodeMetadata[],
  sealedThreadIds: readonly string[],
): SelectedNodeContextState | null {
  const nodesById = new Map(nodes.map((node) => [node.nodeId, node]));
  const path: TreeNodeMetadata[] = [];
  const visited = new Set<string>();
  let current: TreeNodeMetadata | undefined = selectedNode;

  while (current !== undefined && !visited.has(current.nodeId)) {
    path.push(current);
    visited.add(current.nodeId);
    current =
      current.parentNodeId === null
        ? undefined
        : nodesById.get(current.parentNodeId);
  }

  if (current !== undefined || path.at(-1)?.parentNodeId !== null) {
    return null;
  }

  path.reverse();
  const isLatestInOwningThread = !nodes.some(
    (node) =>
      node.owningThreadId === selectedNode.owningThreadId &&
      node.nodeKind === "accepted" &&
      node.acceptedEventSeq > selectedNode.acceptedEventSeq,
  );
  const isSealed = sealedThreadIds.includes(selectedNode.owningThreadId);
  const willBranch = !isLatestInOwningThread || isSealed;
  return {
    isHistorical: !isLatestInOwningThread,
    isSealed,
    path,
    willBranch,
  };
}

function SelectedNodeContext({
  context,
  locale,
}: {
  context: SelectedNodeContextState;
  locale: TreeLocale;
}) {
  const selectedNode = context.path.at(-1);
  if (selectedNode === undefined) return null;

  return (
    <section
      aria-label={treeMessage(locale, "selectedNodeContext")}
      className="grid gap-0.5 rounded border border-border/70 bg-muted/20 px-2 py-1.5"
    >
      <p className="font-medium text-foreground">
        {treeMessage(locale, "selectedNodeContext")}:{" "}
        {nodePathLabel(locale, selectedNode)}
      </p>
      <div>
        <span className="font-medium text-foreground">
          {treeMessage(locale, "selectedNodePath")}:
        </span>{" "}
        <ol
          aria-label={treeMessage(locale, "selectedNodePath")}
          className="inline-flex flex-wrap items-baseline gap-x-1"
        >
          {context.path.map((node, index) => (
            <li
              className="inline-flex items-baseline gap-x-1"
              key={node.nodeId}
            >
              {index === 0 ? null : <span aria-hidden="true">→</span>}
              <span title={node.nodeId}>{nodePathLabel(locale, node)}</span>
            </li>
          ))}
        </ol>
      </div>
      <p>
        <span className="font-medium text-foreground">
          {treeMessage(locale, "selectedNodeSendTarget")}:
        </span>{" "}
        {context.willBranch
          ? treeMessage(locale, "selectedNodeSendNewBranch")
          : treeMessage(locale, "selectedNodeSendCurrentThread")}
      </p>
      {context.isHistorical ? (
        <p role="status">
          {treeMessage(locale, "selectedNodeBranchHistorical")}
        </p>
      ) : null}
      {context.isSealed ? (
        <p role="status">{treeMessage(locale, "selectedNodeBranchSealed")}</p>
      ) : null}
    </section>
  );
}

function nodePathLabel(locale: TreeLocale, node: TreeNodeMetadata): string {
  return (
    effectiveNodeSummary(node).value ??
    node.label?.trim() ??
    `${treeMessage(locale, "turn")} ${node.acceptedEventSeq}`
  );
}

function usageMessage(
  locale: TreeLocale,
  state: TreeNodeDiagnostic["mainTurnUsage"]["state"],
) {
  return state === "running"
    ? treeMessage(locale, "usageRunning")
    : state === "not-eligible"
      ? treeMessage(locale, "usageNotEligible")
      : treeMessage(locale, "usageUnavailable");
}
