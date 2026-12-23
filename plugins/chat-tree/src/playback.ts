export interface PlaybackNodeInput {
  summaryText?: string;
  assistantText: string;
  acceptedAt: number;
  acceptedTurnId: string;
  cachedInputTokens: number | null;
  completedAt: number | null;
  helperInputTokens: number | null;
  nodeId: string;
  parentNodeId: string | null;
  uncachedInputTokens: number | null;
  userPrompt: string;
}

export interface PlaybackCacheSnapshot {
  cachedInputTokens: number | null;
  helperInputTokens: number | null;
  uncachedInputTokens: number | null;
}

export type PlaybackPhase = "idle" | "select" | "type" | "generate";

export interface PlaybackSnapshot {
  cacheByNodeId: Record<string, PlaybackCacheSnapshot>;
  composerText: string;
  displayElapsedByNodeId: Record<string, number>;
  durationMs: number;
  elapsedMs: number;
  generatingNodeId: string | null;
  generatingNodeIds: string[];
  generatingTurnId: string | null;
  originAcceptedAt: number;
  phase: PlaybackPhase;
  revealedReferenceCount: number;
  revealUntil: number;
  selectedNodeId: string | null;
  selectedTurnId: string | null;
  streamedAssistantText: string;
  streamedTextByNodeId: Record<string, string>;
  userPromptByNodeId: Record<string, string>;
  visibleNodeIds: string[];
  visibleTurnIds: string[];
}

export const PLAYBACK_CHAR_MS = 35;
export const PLAYBACK_TYPE_CHARS_PER_SEC = 1_000 / PLAYBACK_CHAR_MS;
export const PLAYBACK_MIN_TYPE_MS = 400;
export const PLAYBACK_SELECT_MS = 400;
export const PLAYBACK_OPENING_HOLD_MS = 3_000;
export const PLAYBACK_GENERATE_COMPRESS = 10;
export const PLAYBACK_MIN_GENERATE_MS = 400;
export const PLAYBACK_STREAM_CHARS_PER_SEC = 100;
export const PLAYBACK_STREAM_CHAR_MS = 1_000 / PLAYBACK_STREAM_CHARS_PER_SEC;
export const PLAYBACK_SPEEDS = [1, 2, 3, 4] as const;
export const PLAYBACK_SIBLING_GAP_MS = 280;
export const PLAYBACK_REF_STAGGER_MS = 380;

export interface PlaybackNodeTiming {
  generateWaitMs?: number;
  responseCharsPerSecond?: number;
  typeCharsPerSecond?: number;
}

export interface PlaybackDirectorTiming {
  allowConcurrentSiblings?: boolean;
  generateCompress?: number;
  minGenerateMs?: number;
  nodeTimingById?: Readonly<Record<string, PlaybackNodeTiming | undefined>>;
  openingHoldMs?: number;
  responseCharsPerSecond?: number;
  selectMs?: number;
  siblingGapMs?: number;
  typeCharsPerSecond?: number;
}

interface PlaybackWindow {
  generateEnd: number;
  node: PlaybackNodeInput;
  originalGenerateMs: number;
  selectStart: number;
  sendAt: number;
  streamEnd: number;
  typeStart: number;
}

export interface PlaybackSchedule {
  durationMs: number;
  referenceStartMs: number;
  windows: readonly PlaybackWindow[];
}

export function emptyPlaybackSnapshot(): PlaybackSnapshot {
  return {
    cacheByNodeId: {},
    composerText: "",
    displayElapsedByNodeId: {},
    durationMs: 0,
    elapsedMs: 0,
    generatingNodeId: null,
    generatingNodeIds: [],
    generatingTurnId: null,
    originAcceptedAt: 0,
    phase: "idle",
    revealedReferenceCount: 0,
    revealUntil: 0,
    selectedNodeId: null,
    selectedTurnId: null,
    streamedAssistantText: "",
    streamedTextByNodeId: {},
    userPromptByNodeId: {},
    visibleNodeIds: [],
    visibleTurnIds: [],
  };
}

export function chatTreePlaybackAvailable(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.BB_CHAT_TREE_PLAYBACK === "0") return false;
  if (env.BB_CHAT_TREE_PLAYBACK === "1") return true;
  return env.BB_DEV_APP_PORT !== undefined && env.BB_DEV_APP_PORT !== "";
}

export function effectivePlaybackElapsedMs(
  elapsedMs: number,
  speed: number,
): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return 0;
  if (!Number.isFinite(speed) || speed <= 0) {
    return Math.floor(elapsedMs);
  }
  return Math.floor(elapsedMs * speed);
}

export function playbackClockIsArmed(originWallMs: number): boolean {
  return Number.isFinite(originWallMs) && originWallMs > 0;
}

export function playbackFilmElapsedMs(args: {
  durationMs: number;
  originElapsedMs: number;
  originWallMs: number;
  speed: number;
  wallMs: number;
}): number {
  const originElapsed = Math.max(0, args.originElapsedMs);
  const clamp = (value: number): number => {
    if (!Number.isFinite(args.durationMs) || args.durationMs <= 0) {
      return Math.floor(value);
    }
    return Math.min(Math.floor(args.durationMs), Math.floor(value));
  };
  if (!playbackClockIsArmed(args.originWallMs)) {
    return clamp(originElapsed);
  }
  const delta = args.wallMs - args.originWallMs;
  if (!Number.isFinite(delta) || delta < 0) {
    return clamp(originElapsed);
  }
  const speed = Number.isFinite(args.speed) && args.speed > 0 ? args.speed : 1;
  return clamp(originElapsed + delta * speed);
}

function unicodeChars(text: string): string[] {
  return Array.from(text);
}

function prefixChars(text: string, count: number): string {
  return unicodeChars(text).slice(0, Math.max(0, count)).join("");
}

export function playbackPlainCardText(text: string): string {
  let result = text.replaceAll("**", "");
  result = result.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  if (result.startsWith("*")) result = result.slice(1);
  return result.replace(/\s+/g, " ").trim();
}

export function sortPlaybackNodes(
  nodes: readonly PlaybackNodeInput[],
): PlaybackNodeInput[] {
  return [...nodes]
    .filter((node) => node.acceptedAt > 0)
    .sort((left, right) => {
      if (left.acceptedAt !== right.acceptedAt) {
        return left.acceptedAt - right.acceptedAt;
      }
      return left.nodeId.localeCompare(right.nodeId);
    });
}

export function typeDurationMs(text: string): number {
  return typeDurationMsAtRate(text, PLAYBACK_TYPE_CHARS_PER_SEC);
}

function finitePositive(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function nonNegative(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function typeDurationMsAtRate(text: string, charsPerSecond: number): number {
  return Math.max(
    PLAYBACK_MIN_TYPE_MS,
    Math.ceil((unicodeChars(text).length * 1_000) / charsPerSecond),
  );
}

export function originalGenerateMs(node: PlaybackNodeInput): number {
  return Math.max(1, (node.completedAt ?? node.acceptedAt) - node.acceptedAt);
}

export function compressedGenerateMs(
  node: PlaybackNodeInput,
  timing?: Pick<PlaybackDirectorTiming, "generateCompress" | "minGenerateMs"> &
    PlaybackNodeTiming,
): number {
  if (timing?.generateWaitMs !== undefined) {
    return Math.floor(
      nonNegative(timing.generateWaitMs, PLAYBACK_MIN_GENERATE_MS),
    );
  }
  return Math.max(
    nonNegative(timing?.minGenerateMs, PLAYBACK_MIN_GENERATE_MS),
    Math.ceil(
      originalGenerateMs(node) /
        finitePositive(timing?.generateCompress, PLAYBACK_GENERATE_COMPRESS),
    ),
  );
}

export function assistantStreamDurationMs(
  node: PlaybackNodeInput,
  charsPerSecond = 1_000 / PLAYBACK_STREAM_CHAR_MS,
): number {
  const chars = unicodeChars(node.assistantText).length;
  if (chars <= 0) return 0;
  return Math.ceil(
    (chars * 1_000) /
      finitePositive(charsPerSecond, PLAYBACK_STREAM_CHARS_PER_SEC),
  );
}

function cacheOf(node: PlaybackNodeInput): PlaybackCacheSnapshot {
  return {
    cachedInputTokens: node.cachedInputTokens,
    helperInputTokens: node.helperInputTokens,
    uncachedInputTokens: node.uncachedInputTokens,
  };
}

export function directedPlaybackWaves(
  nodes: readonly PlaybackNodeInput[],
): PlaybackNodeInput[][] {
  const sorted = sortPlaybackNodes(nodes);
  if (sorted.length === 0) return [];
  const root = sorted.find((node) => node.parentNodeId === null) ?? sorted[0]!;
  const children = sorted.filter((node) => node.parentNodeId === root.nodeId);
  const used = new Set<string>([
    root.nodeId,
    ...children.map((node) => node.nodeId),
  ]);
  const continuations: PlaybackNodeInput[] = [];
  for (const child of children) {
    const next = sorted.find((node) => node.parentNodeId === child.nodeId);
    if (next === undefined) continue;
    continuations.push(next);
    used.add(next.nodeId);
  }
  const rest = sorted.filter((node) => !used.has(node.nodeId));
  return [[root], children, continuations, rest].filter(
    (wave) => wave.length > 0,
  );
}

export function buildPlaybackSchedule(
  nodes: readonly PlaybackNodeInput[],
  incomingReferenceCount = 0,
  timing?: PlaybackDirectorTiming,
): PlaybackSchedule {
  const waves = directedPlaybackWaves(nodes);
  const windows: PlaybackWindow[] = [];
  const byId = new Map<string, PlaybackWindow>();
  let composerFreeAt = nonNegative(
    timing?.openingHoldMs,
    PLAYBACK_OPENING_HOLD_MS,
  );
  let lastSelectedId: string | null = null;

  for (const wave of waves) {
    let previousSendAt = Number.NEGATIVE_INFINITY;
    for (const [index, node] of wave.entries()) {
      const nodeTiming = timing?.nodeTimingById?.[node.nodeId];
      const parent =
        node.parentNodeId === null ? null : byId.get(node.parentNodeId);
      const afterParent = parent?.streamEnd ?? 0;
      const afterSibling =
        index === 0
          ? 0
          : previousSendAt +
            nonNegative(timing?.siblingGapMs, PLAYBACK_SIBLING_GAP_MS);
      const needsSelect =
        node.parentNodeId !== null && node.parentNodeId !== lastSelectedId;
      const selectMs = needsSelect
        ? nonNegative(timing?.selectMs, PLAYBACK_SELECT_MS)
        : 0;
      const typeMs = typeDurationMsAtRate(
        node.userPrompt,
        finitePositive(
          nodeTiming?.typeCharsPerSecond ?? timing?.typeCharsPerSecond,
          PLAYBACK_TYPE_CHARS_PER_SEC,
        ),
      );
      const start = Math.max(composerFreeAt, afterParent, afterSibling);
      const selectStart = start;
      const typeStart = start + selectMs;
      const sendAt = typeStart + typeMs;
      const generateEnd =
        sendAt +
        compressedGenerateMs(node, {
          ...timing,
          ...nodeTiming,
        });
      const streamEnd =
        generateEnd +
        assistantStreamDurationMs(
          node,
          nodeTiming?.responseCharsPerSecond ?? timing?.responseCharsPerSecond,
        );
      const window: PlaybackWindow = {
        generateEnd,
        node,
        originalGenerateMs: originalGenerateMs(node),
        selectStart,
        sendAt,
        streamEnd,
        typeStart,
      };
      windows.push(window);
      byId.set(node.nodeId, window);
      composerFreeAt = timing?.allowConcurrentSiblings ? sendAt : streamEnd;
      lastSelectedId = node.nodeId;
      previousSendAt = sendAt;
    }
  }

  const lastEnd = windows.reduce(
    (latestEnd, window) => Math.max(latestEnd, window.streamEnd),
    0,
  );
  const referenceStartMs = lastEnd;
  const durationMs =
    lastEnd + Math.max(0, incomingReferenceCount) * PLAYBACK_REF_STAGGER_MS;
  return { durationMs, referenceStartMs, windows };
}

function streamedAssistantForWindow(
  window: PlaybackWindow,
  elapsedMs: number,
): string {
  const text = window.node.assistantText;
  if (elapsedMs >= window.streamEnd) return text;
  if (elapsedMs < window.generateEnd) return "";
  const streamMs = window.streamEnd - window.generateEnd;
  if (streamMs <= 0) return text;
  const total = unicodeChars(text).length;
  const chars = Math.min(
    total,
    Math.floor(((elapsedMs - window.generateEnd) / streamMs) * total),
  );
  return prefixChars(text, chars);
}

export function snapshotPlayback(
  nodes: readonly PlaybackNodeInput[],
  elapsedMs: number,
  options?: {
    incomingReferenceCount?: number;
    timing?: PlaybackDirectorTiming;
  },
): PlaybackSnapshot {
  const sorted = sortPlaybackNodes(nodes);
  if (sorted.length === 0) return emptyPlaybackSnapshot();
  const schedule = buildPlaybackSchedule(
    sorted,
    options?.incomingReferenceCount ?? 0,
    options?.timing,
  );
  const durationMs = schedule.durationMs;
  const t = Math.max(0, Math.min(Math.floor(elapsedMs), durationMs));
  const visible: PlaybackWindow[] = [];
  const generating: PlaybackWindow[] = [];
  const displayElapsedByNodeId: Record<string, number> = {};
  const streamedTextByNodeId: Record<string, string> = {};
  const userPromptByNodeId: Record<string, string> = {};
  const cacheByNodeId: Record<string, PlaybackCacheSnapshot> = {};

  for (const window of schedule.windows) {
    if (t < window.sendAt) continue;
    visible.push(window);
    const streamed = streamedAssistantForWindow(window, t);
    streamedTextByNodeId[window.node.nodeId] = streamed;
    userPromptByNodeId[window.node.nodeId] = window.node.userPrompt;
    cacheByNodeId[window.node.nodeId] = cacheOf(window.node);
    if (t >= window.sendAt && t < window.streamEnd) {
      generating.push(window);
      const compressed = window.generateEnd - window.sendAt;
      const into = Math.min(compressed, Math.max(0, t - window.sendAt));
      displayElapsedByNodeId[window.node.nodeId] = Math.min(
        window.originalGenerateMs,
        Math.round(
          (into / Math.max(1, compressed)) * window.originalGenerateMs,
        ),
      );
    }
  }

  let selectedNodeId: string | null = visible.at(-1)?.node.nodeId ?? null;
  let composerText = "";
  let phase: PlaybackPhase = generating.length > 0 ? "generate" : "idle";
  const typing = schedule.windows.find(
    (window) => t >= window.selectStart && t < window.sendAt,
  );
  if (typing !== undefined) {
    if (t < typing.typeStart) {
      selectedNodeId = typing.node.parentNodeId;
      composerText = "";
      phase = "select";
    } else {
      selectedNodeId = typing.node.parentNodeId;
      const typeMs = Math.max(1, typing.sendAt - typing.typeStart);
      const typed = Math.min(
        unicodeChars(typing.node.userPrompt).length,
        Math.floor(
          ((t - typing.typeStart) / typeMs) *
            unicodeChars(typing.node.userPrompt).length,
        ),
      );
      composerText = prefixChars(typing.node.userPrompt, typed);
      phase = "type";
    }
  } else if (generating.length > 0) {
    selectedNodeId = generating.at(-1)!.node.nodeId;
    composerText = "";
    phase = "generate";
  }

  const selectedWindow =
    selectedNodeId === null
      ? undefined
      : schedule.windows.find(
          (window) => window.node.nodeId === selectedNodeId,
        );
  let revealUntil = 0;
  if (phase === "select" || phase === "type") {
    const previous = visible.at(-1);
    revealUntil = previous?.node.completedAt ?? previous?.node.acceptedAt ?? 0;
  } else if (selectedWindow !== undefined && t >= selectedWindow.sendAt) {
    if (t < selectedWindow.generateEnd) {
      revealUntil =
        selectedWindow.node.acceptedAt +
        (displayElapsedByNodeId[selectedWindow.node.nodeId] ?? 0);
    } else {
      revealUntil =
        selectedWindow.node.completedAt ?? selectedWindow.node.acceptedAt;
    }
  }

  const primaryGenerating = generating.at(-1) ?? null;
  const revealedReferenceCount = Math.min(
    options?.incomingReferenceCount ?? 0,
    Math.max(
      0,
      Math.floor((t - schedule.referenceStartMs) / PLAYBACK_REF_STAGGER_MS),
    ),
  );

  return {
    cacheByNodeId,
    composerText,
    displayElapsedByNodeId,
    durationMs,
    elapsedMs: t,
    generatingNodeId: primaryGenerating?.node.nodeId ?? null,
    generatingNodeIds: generating.map((window) => window.node.nodeId),
    generatingTurnId: primaryGenerating?.node.acceptedTurnId ?? null,
    originAcceptedAt: sorted[0]!.acceptedAt,
    phase,
    revealedReferenceCount,
    revealUntil,
    selectedNodeId,
    selectedTurnId: selectedWindow?.node.acceptedTurnId ?? null,
    streamedAssistantText:
      primaryGenerating === null
        ? ""
        : (streamedTextByNodeId[primaryGenerating.node.nodeId] ?? ""),
    streamedTextByNodeId,
    userPromptByNodeId,
    visibleNodeIds: visible.map((window) => window.node.nodeId),
    visibleTurnIds: visible.map((window) => window.node.acceptedTurnId),
  };
}

export function treePlaybackFrameFromSnapshot(
  snapshot: PlaybackSnapshot,
  presentationTape?: readonly PlaybackNodeInput[],
): {
  experimental_turnText?: Readonly<
    Record<string, { userPrompt: string; assistantText: string }>
  >;
  collapseSidebar: true;
  displayElapsedMs: number | null;
  emptyTimeline: boolean;
  generatingTurnId: string | null;
  hideUnstableWarnings: true;
  revealUntil: number;
  streamedAssistantText: string | null;
  visibleTurnIds: readonly string[];
} {
  const generatingId = snapshot.generatingNodeId;
  return {
    ...(presentationTape === undefined
      ? {}
      : {
          experimental_turnText: Object.fromEntries(
            presentationTape.map((node) => [
              node.acceptedTurnId,
              {
                userPrompt: node.userPrompt,
                assistantText: node.assistantText,
              },
            ]),
          ),
        }),
    collapseSidebar: true,
    displayElapsedMs:
      generatingId === null
        ? null
        : (snapshot.displayElapsedByNodeId[generatingId] ?? 0),
    emptyTimeline: snapshot.visibleNodeIds.length === 0,
    generatingTurnId: snapshot.generatingTurnId,
    hideUnstableWarnings: true,
    revealUntil: snapshot.revealUntil,
    streamedAssistantText:
      snapshot.generatingTurnId === null
        ? null
        : snapshot.streamedAssistantText,
    visibleTurnIds: snapshot.visibleTurnIds,
  };
}
