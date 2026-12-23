import {
  spawn,
  type ChildProcess,
  type SpawnOptions,
} from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  directoryListingSchema,
  type HostDaemonOnlineRpcResult,
} from "@bb/host-daemon-contract";
import { sanitizeInheritedChildProcessEnv } from "@bb/process-utils";
import { z } from "zod";
import {
  CommandDispatchError,
  ExpectedCommandDispatchError,
  type CommandOf,
} from "../command-dispatch-support.js";

const DIRECTORY_BROWSER_DEADLINE_MS = 7_000;
const DIRECTORY_BROWSER_MAX_ACTIVE_PROCESSES = 2;
const DIRECTORY_BROWSER_MAX_STDOUT_BYTES = 8 * 1024 * 1024;
const DIRECTORY_BROWSER_MAX_STDERR_BYTES = 64 * 1024;

const directoryBrowserChildResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), result: directoryListingSchema }).strict(),
  z
    .object({
      ok: z.literal(false),
      errorCode: z.string().min(1),
      errorMessage: z.string(),
    })
    .strict(),
]);

interface DirectoryBrowserLaunch {
  args: string[];
  command: string;
}

export type SpawnDirectoryBrowserProcess = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

export interface DirectoryBrowserProcessOptions {
  deadlineMs?: number;
  maxActiveProcesses?: number;
  resolveLaunch?: () => DirectoryBrowserLaunch;
  spawnProcess?: SpawnDirectoryBrowserProcess;
}

export interface DirectoryBrowseRunner {
  browse(
    command: CommandOf<"host.browse_directory">,
  ): Promise<HostDaemonOnlineRpcResult<"host.browse_directory">>;
  shutdown(): void;
}

function resolveDefaultDirectoryBrowserLaunch(): DirectoryBrowserLaunch {
  const bundledChildPath = fileURLToPath(
    new URL("./bb-directory-browser-child.mjs", import.meta.url),
  );
  if (existsSync(bundledChildPath)) {
    return { command: process.execPath, args: [bundledChildPath] };
  }

  // Source checkouts run the daemon through tsx. Production builds always
  // take the sibling bundle branch above, so installed Hosts do not need tsx.
  const sourceChildPath = fileURLToPath(
    new URL("./directory-browser-child.ts", import.meta.url),
  );
  return {
    command: process.execPath,
    args: ["--conditions=source", "--import", "tsx", sourceChildPath],
  };
}

function defaultSpawnDirectoryBrowserProcess(
  command: string,
  args: readonly string[],
  options: SpawnOptions,
): ChildProcess {
  return spawn(command, [...args], options);
}

function appendBoundedChunk(args: {
  chunks: Buffer[];
  chunk: Buffer | string;
  currentBytes: number;
  maxBytes: number;
}): number | null {
  const bytes = Buffer.isBuffer(args.chunk)
    ? args.chunk
    : Buffer.from(args.chunk, "utf8");
  const nextBytes = args.currentBytes + bytes.byteLength;
  if (nextBytes > args.maxBytes) return null;
  args.chunks.push(bytes);
  return nextBytes;
}

export class DirectoryBrowserProcess implements DirectoryBrowseRunner {
  private readonly activeProcesses = new Set<ChildProcess>();
  private readonly deadlineMs: number;
  private readonly maxActiveProcesses: number;
  private readonly resolveLaunch: () => DirectoryBrowserLaunch;
  private readonly spawnProcess: SpawnDirectoryBrowserProcess;

  constructor(options: DirectoryBrowserProcessOptions = {}) {
    this.deadlineMs = options.deadlineMs ?? DIRECTORY_BROWSER_DEADLINE_MS;
    this.maxActiveProcesses =
      options.maxActiveProcesses ?? DIRECTORY_BROWSER_MAX_ACTIVE_PROCESSES;
    this.resolveLaunch =
      options.resolveLaunch ?? resolveDefaultDirectoryBrowserLaunch;
    this.spawnProcess =
      options.spawnProcess ?? defaultSpawnDirectoryBrowserProcess;
  }

  get activeProcessCount(): number {
    return this.activeProcesses.size;
  }

  browse(
    command: CommandOf<"host.browse_directory">,
  ): Promise<HostDaemonOnlineRpcResult<"host.browse_directory">> {
    if (this.activeProcesses.size >= this.maxActiveProcesses) {
      throw new ExpectedCommandDispatchError(
        "directory_browser_busy",
        "Host directory browsing is busy; retry after the current request finishes",
      );
    }

    const launch = this.resolveLaunch();
    const encodedCommand = Buffer.from(
      JSON.stringify(command),
      "utf8",
    ).toString("base64url");
    let child: ChildProcess;
    try {
      child = this.spawnProcess(
        launch.command,
        [...launch.args, encodedCommand],
        {
          env: sanitizeInheritedChildProcessEnv({ env: process.env }),
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
    } catch (error) {
      throw new CommandDispatchError(
        "directory_browser_unavailable",
        error instanceof Error ? error.message : String(error),
      );
    }

    this.activeProcesses.add(child);
    return new Promise((resolve, reject) => {
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let settled = false;

      const settleResolve = (
        result: HostDaemonOnlineRpcResult<"host.browse_directory">,
      ): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve(result);
      };
      const settleReject = (error: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(error);
      };
      const terminateAndReject = (error: Error): void => {
        child.kill("SIGKILL");
        settleReject(error);
      };
      const timeout = setTimeout(() => {
        terminateAndReject(
          new ExpectedCommandDispatchError(
            "directory_browser_timeout",
            `Host directory browsing timed out after ${this.deadlineMs}ms`,
          ),
        );
      }, this.deadlineMs);
      timeout.unref();

      if (!child.stdout || !child.stderr) {
        terminateAndReject(
          new CommandDispatchError(
            "directory_browser_unavailable",
            "Directory browser child did not attach stdout and stderr",
          ),
        );
        return;
      }

      child.stdout.on("data", (chunk: Buffer | string) => {
        const nextBytes = appendBoundedChunk({
          chunks: stdoutChunks,
          chunk,
          currentBytes: stdoutBytes,
          maxBytes: DIRECTORY_BROWSER_MAX_STDOUT_BYTES,
        });
        if (nextBytes === null) {
          terminateAndReject(
            new CommandDispatchError(
              "directory_browser_response_too_large",
              "Directory browser child response exceeded the safe output limit",
            ),
          );
          return;
        }
        stdoutBytes = nextBytes;
      });
      child.stderr.on("data", (chunk: Buffer | string) => {
        const nextBytes = appendBoundedChunk({
          chunks: stderrChunks,
          chunk,
          currentBytes: stderrBytes,
          maxBytes: DIRECTORY_BROWSER_MAX_STDERR_BYTES,
        });
        if (nextBytes === null) {
          terminateAndReject(
            new CommandDispatchError(
              "directory_browser_response_too_large",
              "Directory browser child error output exceeded the safe limit",
            ),
          );
          return;
        }
        stderrBytes = nextBytes;
      });
      child.once("error", (error) => {
        this.activeProcesses.delete(child);
        settleReject(
          new CommandDispatchError(
            "directory_browser_unavailable",
            error.message,
          ),
        );
      });
      child.once("close", (status, signal) => {
        this.activeProcesses.delete(child);
        if (settled) return;
        if (status !== 0) {
          const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
          settleReject(
            new CommandDispatchError(
              "directory_browser_failed",
              stderr ||
                `Directory browser child exited with ${status ?? signal ?? "unknown status"}`,
            ),
          );
          return;
        }

        try {
          const response = directoryBrowserChildResponseSchema.parse(
            JSON.parse(Buffer.concat(stdoutChunks).toString("utf8")),
          );
          if (!response.ok) {
            settleReject(
              new CommandDispatchError(
                response.errorCode,
                response.errorMessage,
              ),
            );
            return;
          }
          settleResolve(response.result);
        } catch (error) {
          settleReject(
            new CommandDispatchError(
              "directory_browser_invalid_response",
              error instanceof Error ? error.message : String(error),
            ),
          );
        }
      });
    });
  }

  shutdown(): void {
    for (const child of this.activeProcesses) {
      child.kill("SIGKILL");
    }
  }
}
