import { access, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

export const REMOTE_ENGINE_INSTALL_NAMES = [
  "codex-app-server",
  "codex-code-mode-host",
  "xai-grok-pager",
] as const;

export const REMOTE_ENGINE_PIN_NAME = "pin.json";

export const REMOTE_ENGINE_PLATFORMS = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-x64",
] as const;

export const PUBLISHED_REMOTE_ENGINE_PLATFORMS = [
  "darwin-arm64",
  "darwin-x64",
  "linux-x64",
] as const;

export const REMOTE_ENGINE_UNAVAILABLE_ISSUE_URL =
  "https://github.com/RocStone/ThinkDeepWide/issues/new?title=Remote+engine+unavailable";

export type RemoteEngineInstallName =
  (typeof REMOTE_ENGINE_INSTALL_NAMES)[number];
export type RemoteEnginePlatform = (typeof REMOTE_ENGINE_PLATFORMS)[number];

export interface RemoteEnginePinEntry {
  sha256: string;
  modifiedCommit?: string;
}

export type RemoteEnginePin = {
  [name in RemoteEngineInstallName]?: RemoteEnginePinEntry;
};

export function isRemoteEngineInstallName(
  name: string,
): name is RemoteEngineInstallName {
  return (REMOTE_ENGINE_INSTALL_NAMES as readonly string[]).includes(name);
}

export function isRemoteEnginePlatform(
  platform: string,
): platform is RemoteEnginePlatform {
  return (REMOTE_ENGINE_PLATFORMS as readonly string[]).includes(platform);
}

export function remoteEngineInstallPath(args: {
  dataDir: string;
  name: string;
  platform: RemoteEnginePlatform;
}): string {
  return join(args.dataDir, "remote-engines", args.platform, args.name);
}

function engineSearchRoots(args: {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
}): string[] {
  const packaged = args.env?.BB_DESKTOP_PACKAGED_REMOTE_ENGINES_DIR?.trim();
  return [
    ...(packaged ? [packaged] : []),
    join(args.dataDir, "remote-engines"),
  ];
}

async function readExistingFile(
  path: string,
): Promise<{ body: Buffer<ArrayBuffer>; size: number } | undefined> {
  try {
    await access(path);
    const info = await stat(path);
    if (!info.isFile()) {
      return undefined;
    }
    return {
      body: await readFile(path),
      size: info.size,
    };
  } catch {
    return undefined;
  }
}

export async function readLinuxEngineInstallFile(args: {
  dataDir: string;
  name: string;
  platform: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ body: Buffer<ArrayBuffer>; size: number } | undefined> {
  if (!isRemoteEnginePlatform(args.platform)) {
    return undefined;
  }
  if (args.name === REMOTE_ENGINE_PIN_NAME) {
    const pin = await readRemoteEnginePin({
      dataDir: args.dataDir,
      platform: args.platform,
      env: args.env,
    });
    if (pin === undefined) {
      return undefined;
    }
    const body = Buffer.from(`${JSON.stringify(pin, null, 2)}\n`);
    return { body, size: body.length };
  }
  if (!isRemoteEngineInstallName(args.name)) {
    return undefined;
  }
  for (const root of engineSearchRoots({
    dataDir: args.dataDir,
    env: args.env,
  })) {
    const file = await readExistingFile(join(root, args.platform, args.name));
    if (file !== undefined) {
      return file;
    }
  }
  return undefined;
}

export async function readRemoteEnginePin(args: {
  dataDir: string;
  platform: RemoteEnginePlatform;
  env?: NodeJS.ProcessEnv;
}): Promise<RemoteEnginePin | undefined> {
  for (const root of engineSearchRoots({
    dataDir: args.dataDir,
    env: args.env,
  })) {
    const file = await readExistingFile(
      join(root, args.platform, REMOTE_ENGINE_PIN_NAME),
    );
    if (file !== undefined) {
      try {
        return JSON.parse(file.body.toString("utf8")) as RemoteEnginePin;
      } catch {
        continue;
      }
    }
  }
  const pin: RemoteEnginePin = {};
  for (const name of REMOTE_ENGINE_INSTALL_NAMES) {
    const file = await readLinuxEngineInstallFile({
      dataDir: args.dataDir,
      name,
      platform: args.platform,
      env: args.env,
    });
    if (file === undefined) {
      continue;
    }
    pin[name] = {
      sha256: createHash("sha256").update(file.body).digest("hex"),
    };
  }
  return Object.keys(pin).length > 0 ? pin : undefined;
}
