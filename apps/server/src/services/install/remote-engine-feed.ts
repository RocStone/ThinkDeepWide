import {
  isRemoteEngineInstallName,
  isRemoteEnginePlatform,
  REMOTE_ENGINE_PIN_NAME,
  type RemoteEngineInstallName,
  type RemoteEnginePlatform,
} from "./linux-engines.js";

export const REMOTE_ENGINE_FEED_REPO = "RocStone/ThinkDeepWide";

export const EXPECTED_LINUX_X64_ENGINE_PIN = {
  codexCommit: "d01de3f55a04117af01e03a8b037550d09f12fde",
  grokCommit: "5602b060abb7e35eca52d7987b28c283a81048f9",
} as const;

export type RemoteEngineFeedDownload = (args: {
  env: NodeJS.ProcessEnv;
  name: string;
  repo: string;
  tag: string;
}) => Promise<Buffer>;

export type RemoteEngineFeedFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

const inflight = new Map<string, Promise<Buffer>>();
const REMOTE_ENGINE_FEED_TIMEOUT_MS = 5 * 60 * 1000;

function isSafeGithubPathComponent(value: string): boolean {
  return (
    value.length > 0 &&
    value !== "." &&
    value !== ".." &&
    /^[A-Za-z0-9._-]+$/u.test(value)
  );
}

function normalizeGithubRepo(repo: string): string | undefined {
  const parts = repo.trim().split("/");
  if (
    parts.length !== 2 ||
    !isSafeGithubPathComponent(parts[0] ?? "") ||
    !isSafeGithubPathComponent(parts[1] ?? "")
  ) {
    return undefined;
  }
  return `${parts[0]}/${parts[1]}`;
}

function normalizeGithubTag(tag: string): string | undefined {
  const normalized = tag.trim();
  return isSafeGithubPathComponent(normalized) ? normalized : undefined;
}

function normalizeRemoteEngineAssetName(
  name: string,
): RemoteEngineInstallName | typeof REMOTE_ENGINE_PIN_NAME | undefined {
  return name === REMOTE_ENGINE_PIN_NAME || isRemoteEngineInstallName(name)
    ? name
    : undefined;
}

export function remoteEngineReleaseTag(args: {
  platform: RemoteEnginePlatform;
  codexCommit: string;
  grokCommit: string;
}): string {
  return `remote-engines-${args.platform}-${args.codexCommit.slice(0, 12)}-${args.grokCommit.slice(0, 12)}`;
}

export function linuxX64EngineFeedIdentity(): { repo: string; tag: string } {
  return {
    repo: REMOTE_ENGINE_FEED_REPO,
    tag: remoteEngineReleaseTag({
      platform: "linux-x64",
      ...EXPECTED_LINUX_X64_ENGINE_PIN,
    }),
  };
}

export function remoteEngineAssetUrl(args: {
  name: string;
  repo: string;
  tag: string;
}): string {
  const repo = normalizeGithubRepo(args.repo);
  const tag = normalizeGithubTag(args.tag);
  const name = normalizeRemoteEngineAssetName(args.name);
  if (repo === undefined || tag === undefined || name === undefined) {
    throw new Error("Invalid remote engine feed identity");
  }
  const [owner, project] = repo.split("/");
  return `https://github.com/${encodeURIComponent(owner!)}/${encodeURIComponent(project!)}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

export async function downloadRemoteEngineAssetWithHttps(args: {
  fetch?: RemoteEngineFeedFetch;
  name: string;
  repo: string;
  tag: string;
}): Promise<Buffer> {
  const url = remoteEngineAssetUrl(args);
  const fetchImpl = args.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REMOTE_ENGINE_FEED_TIMEOUT_MS,
  );
  try {
    const response = await fetchImpl(url, {
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(
        `GET ${url} failed (${response.status} ${response.statusText})`,
      );
    }
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timeout);
  }
}

export function isRemoteEngineInstallRequestName(
  name: string,
): name is RemoteEngineInstallName | typeof REMOTE_ENGINE_PIN_NAME {
  return normalizeRemoteEngineAssetName(name) !== undefined;
}

export async function resolveRemoteEngineAsset(args: {
  name: string;
  platform: string;
  env?: NodeJS.ProcessEnv;
  download?: RemoteEngineFeedDownload;
  fetch?: RemoteEngineFeedFetch;
}): Promise<{ body: Buffer<ArrayBuffer>; size: number } | undefined> {
  if (
    !isRemoteEnginePlatform(args.platform) ||
    !isRemoteEngineInstallRequestName(args.name)
  ) {
    return undefined;
  }
  const env = args.env ?? process.env;

  if (args.platform !== "linux-x64") {
    return undefined;
  }

  const repo = normalizeGithubRepo(
    env.BB_REMOTE_ENGINE_FEED_REPO?.trim() || REMOTE_ENGINE_FEED_REPO,
  );
  if (repo === undefined) {
    return undefined;
  }
  const tag = remoteEngineReleaseTag({
    platform: "linux-x64",
    ...EXPECTED_LINUX_X64_ENGINE_PIN,
  });
  const key = `${args.platform}:${repo}:${tag}:${args.name}`;
  const existing = inflight.get(key);
  const download: RemoteEngineFeedDownload =
    args.download ??
    ((downloadArgs) =>
      downloadRemoteEngineAssetWithHttps({
        ...downloadArgs,
        fetch: args.fetch,
      }));
  const pending = (
    existing ?? download({ env, name: args.name, repo, tag })
  ).finally(() => {
    inflight.delete(key);
  });
  if (existing === undefined) {
    inflight.set(key, pending);
  }
  try {
    const body = Buffer.from(await pending);
    return { body, size: body.length };
  } catch {
    return undefined;
  }
}
