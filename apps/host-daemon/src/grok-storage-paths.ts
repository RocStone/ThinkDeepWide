import { resolve } from "node:path";

export interface ResolveBbeGrokStoragePathsArgs {
  dataDir: string;
  grokSessionStateHome?: string;
}

export function resolveBbeGrokStoragePaths(
  args: ResolveBbeGrokStoragePathsArgs,
): { sessionStateHome: string } {
  return {
    sessionStateHome: resolve(
      args.grokSessionStateHome ??
        resolve(args.dataDir, "runtime", "grok", "session-state"),
    ),
  };
}
