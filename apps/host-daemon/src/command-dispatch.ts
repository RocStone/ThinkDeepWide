import {
  providerCliInstallEventSchema,
  type HostDaemonCommand,
  type HostDaemonCommandResult,
  type HostDaemonOnlineRpcCommand,
  type HostDaemonOnlineRpcCommandType,
  type HostDaemonOnlineRpcResult,
  type HostDaemonSettledCommandType,
  type ProviderCliInstallEvent,
} from "@bb/host-daemon-contract";
import fs from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import {
  ExpectedCommandDispatchError,
  requireExistingEnvironment,
  resolveRuntimeBridgeLaunch,
  type CommandOf,
  type CommandDispatchOptions,
} from "./command-dispatch-support.js";
import { executeTypedMcpComputerUseAction } from "./computer-use/typed-mcp-client.js";
import { resolveCodexComputerUseHostPaths } from "./codex-computer-use.js";
import {
  cancelEnvironmentProvision,
  provisionEnvironment,
} from "./command-handlers/environment.js";
import {
  inspectHostGitSource,
  listHostBranchOptions,
} from "./command-handlers/host-branches.js";
import {
  installGlobalSkills,
  readGlobalSkillsStatus,
} from "./command-handlers/install-global-skills.js";
import { listHostCommands } from "./command-handlers/list-commands.js";
import {
  deleteHostSkill,
  listHostSkills,
  writeHostSkill,
} from "./command-handlers/list-skills.js";
import {
  browseHostDirectory,
  checkHostPathsExist,
  listHostFiles,
  listHostPaths,
  preflightWorkspacePaths,
  readHostFile,
  readHostFileMetadata,
  readHostRelativeFile,
} from "./command-handlers/host-files.js";
import { writeHostFile } from "./command-handlers/file-write.js";
import {
  mkdirHostPath,
  moveHostPath,
  removeHostPath,
} from "./command-handlers/path-mutations.js";
import { resolveInteractiveRequest } from "./command-handlers/interactive.js";
import { pickHostFolder } from "./command-handlers/native-folder-picker.js";
import {
  listProviderMcp,
  loginProviderMcp,
  cancelProviderMcp,
  reloadProviderMcp,
} from "./command-handlers/provider-mcp.js";
import {
  ProviderInstallationInProgressError,
  streamProviderInstallation,
} from "./provider-installation.js";
import type {
  ProviderInstallationStatus,
  ProviderInstallationVerification,
} from "@bb/provider-bridge-protocol";
import {
  discardThreadRewind,
  ensureThreadRuntime,
  prepareThreadRewind,
  startThread,
  submitTurn,
} from "./command-handlers/thread.js";
import {
  listGitHubActionsRuns,
  readGitHubActionsRunDetails,
  WorkspaceError,
} from "@bb/host-workspace";
import { squashMerge } from "./command-handlers/workspace.js";

import {
  cloneProject,
  inspectProjectPath,
  resolveProjectCloneDefaultPath,
} from "./command-handlers/project.js";
import {
  requireResolvedWorkspaceForCommand,
  resolveWorkspaceForCommand,
  workspaceResolutionFailureFromError,
} from "./workspace-resolution.js";
import { userExecutableProcessOptions } from "./user-executable-env.js";

const THREAD_STOP_ACTIVE_TURN_WAIT_MS = 5_000;
const COMPUTER_USE_ACTION_TIMEOUT_MS = 45_000;

async function computerUseHostPaths(options: CommandDispatchOptions) {
  return (
    options.codexComputerUseHostPaths ??
    (await resolveCodexComputerUseHostPaths({
      ...(options.codexHome === undefined
        ? {}
        : { codexHome: options.codexHome }),
    }))
  );
}
const CODEX_THREAD_PRIVATE_ARTIFACT_SUBDIRECTORIES = [
  "thread-writer-locks",
  "shell_snapshots",
] as const;

async function removeCodexThreadPrivateArtifacts(args: {
  sessionStateHome: string;
  providerThreadId: string;
}): Promise<void> {
  for (const subdirectory of CODEX_THREAD_PRIVATE_ARTIFACT_SUBDIRECTORIES) {
    const directory = path.resolve(args.sessionStateHome, subdirectory);
    let fileNames: string[];
    try {
      fileNames = await fs.readdir(directory);
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        continue;
      }
      throw error;
    }
    const ownedFileNames = fileNames.filter(
      (fileName) =>
        fileName === `${args.providerThreadId}.lock` ||
        fileName.startsWith(`${args.providerThreadId}.`),
    );
    await Promise.all(
      ownedFileNames.map((fileName) =>
        fs.rm(path.resolve(directory, fileName), { force: true }),
      ),
    );
  }
}

function threadStorageCleanupPath(args: {
  threadId: string;
  threadStorageRootPath: string;
}): string {
  // `threadId` is product data, not an arbitrary Host path. Keep the cleanup
  // target to one direct child of the daemon-owned storage root even if a
  // malformed command reaches this boundary.
  if (
    args.threadId === "." ||
    args.threadId === ".." ||
    args.threadId.includes("/") ||
    args.threadId.includes("\\")
  ) {
    throw new ExpectedCommandDispatchError(
      "invalid_path",
      "Thread storage cleanup requires a single Thread identifier",
    );
  }
  const rootPath = path.resolve(args.threadStorageRootPath);
  const targetPath = path.resolve(rootPath, args.threadId);
  if (path.dirname(targetPath) !== rootPath) {
    throw new ExpectedCommandDispatchError(
      "invalid_path",
      "Thread storage cleanup escapes the daemon storage root",
    );
  }
  return targetPath;
}

export {
  CommandDispatchError,
  getErrorCode,
  type CommandDispatchOptions,
} from "./command-dispatch-support.js";

type CommandHandlerMap = {
  [TType in HostDaemonSettledCommandType]: (
    command: Extract<HostDaemonCommand, { type: TType }>,
    options: CommandDispatchOptions,
  ) => Promise<HostDaemonCommandResult<TType>>;
};

type OnlineRpcHandlerMap = {
  [TType in HostDaemonOnlineRpcCommandType]: (
    command: Extract<HostDaemonOnlineRpcCommand, { type: TType }>,
    options: CommandDispatchOptions,
  ) => Promise<HostDaemonOnlineRpcResult<TType>>;
};

function throwExpectedWorkspacePathNotFoundOrRethrow(error: unknown): never {
  if (error instanceof WorkspaceError && error.code === "path_not_found") {
    throw new ExpectedCommandDispatchError(error.code, error.message);
  }
  throw error;
}

function providerCliEnvFromShellEnv(
  shellEnv: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return shellEnv.PATH ? { ...process.env, PATH: shellEnv.PATH } : process.env;
}

function handleProviderCliInstallEventLine(
  line: string,
  events: ProviderCliInstallEvent[],
): void {
  const trimmedLine = line.trim();
  if (trimmedLine.length === 0) {
    return;
  }
  events.push(providerCliInstallEventSchema.parse(JSON.parse(trimmedLine)));
}

function collectProviderCliInstallEventLines(
  buffer: string,
  events: ProviderCliInstallEvent[],
): string {
  const lines = buffer.split(/\r?\n/u);
  const lastLine = lines.pop();
  for (const line of lines) {
    handleProviderCliInstallEventLine(line, events);
  }
  return lastLine ?? "";
}

async function readProviderCliInstallEvents(
  stream: ReadableStream<Uint8Array>,
): Promise<ProviderCliInstallEvent[]> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const events: ProviderCliInstallEvent[] = [];
  let buffer = "";

  while (true) {
    const result = await reader.read();
    if (result.done) {
      break;
    }
    buffer += decoder.decode(result.value, { stream: true });
    buffer = collectProviderCliInstallEventLines(buffer, events);
  }

  buffer += decoder.decode();
  handleProviderCliInstallEventLine(buffer, events);
  return events;
}

function failProviderInstallationVerification(args: {
  providerId: string;
  events: ProviderCliInstallEvent[];
  message: string;
}): ProviderCliInstallEvent[] {
  const verifiedEvents = [...args.events];
  const completedIndex = verifiedEvents.findIndex(
    (event) => event.type === "completed" && event.success,
  );
  const completedEvent = verifiedEvents[completedIndex];
  if (completedEvent?.type !== "completed") {
    return args.events;
  }
  verifiedEvents[completedIndex] = { ...completedEvent, success: false };
  verifiedEvents.splice(completedIndex, 0, {
    type: "error",
    provider: args.providerId,
    message: args.message,
  });
  return verifiedEvents;
}

function installationVerificationPassed(
  verification: ProviderInstallationVerification,
  status: ProviderInstallationStatus,
): boolean {
  switch (verification.kind) {
    case "installed":
      return status.installed;
    case "version_at_least": {
      const actual =
        status.currentVersion === null
          ? null
          : semver.valid(status.currentVersion);
      const expected = semver.valid(verification.version);
      return (
        actual !== null && expected !== null && semver.gte(actual, expected)
      );
    }
    case "version_changed": {
      const actual = status.currentVersion;
      if (actual === null) return false;
      const parsedActual = semver.valid(actual);
      const parsedPrevious = semver.valid(verification.previousVersion);
      return parsedActual !== null && parsedPrevious !== null
        ? semver.gt(parsedActual, parsedPrevious)
        : actual !== verification.previousVersion;
    }
  }
  return false;
}

async function runProviderInstallationOnHost(
  command: CommandOf<"provider.installation.run">,
  options: CommandDispatchOptions,
): Promise<HostDaemonOnlineRpcResult<"provider.installation.run">> {
  try {
    const env = providerCliEnvFromShellEnv(
      options.runtimeManager.getShellEnv(),
    );
    const bridgeLaunch = await resolveRuntimeBridgeLaunch(
      command.bridgeLaunch,
      options,
    );
    const maintenanceArgs = {
      providerId: command.providerId,
      ...(command.cwd !== undefined ? { cwd: command.cwd } : {}),
      bridgeLaunch,
    };
    const run = await options.providerInstallationRun({
      ...maintenanceArgs,
      action: command.action,
    });
    if (!run.available) {
      return {
        events: [
          {
            type: "error",
            provider: command.providerId,
            message: run.message,
          },
        ],
      };
    }
    const stream =
      options.streamProviderInstallation ?? streamProviderInstallation;
    let events = await readProviderCliInstallEvents(
      stream({
        providerId: command.providerId,
        plan: run.command,
        env,
      }),
    );
    if (events.some((event) => event.type === "completed" && event.success)) {
      try {
        const status =
          await options.providerInstallationStatus(maintenanceArgs);
        if (!installationVerificationPassed(run.verification, status)) {
          events = failProviderInstallationVerification({
            providerId: command.providerId,
            events,
            message: `${command.providerId} ${command.action} exited successfully, but the provider could not verify the installed result.`,
          });
        }
      } catch {
        events = failProviderInstallationVerification({
          providerId: command.providerId,
          events,
          message: `${command.providerId} ${command.action} exited successfully, but its installation status could not be verified.`,
        });
      }
    }
    if (events.some((event) => event.type === "completed" && event.success)) {
      await options.runtimeManager.invalidateProviderMaintenanceRuntime();
    }
    return { events };
  } catch (error) {
    if (error instanceof ProviderInstallationInProgressError) {
      return {
        events: [
          {
            type: "error",
            provider: command.providerId,
            message: error.message,
          },
        ],
      };
    }
    throw error;
  }
}

const commandHandlers: CommandHandlerMap = {
  "thread.rewind.discard": async (command, options) => {
    const release =
      await options.runtimeManager.retainEnvironmentForThreadCommand(
        command.environmentId,
        command.threadId,
      );
    try {
      return await discardThreadRewind(command, options);
    } finally {
      release();
    }
  },
  "thread.rewind.prepare": async (command, options) => {
    const release =
      await options.runtimeManager.retainEnvironmentForThreadCommand(
        command.environmentId,
        command.threadId,
      );
    try {
      return await prepareThreadRewind(command, options);
    } finally {
      release();
    }
  },
  "thread.start": async (command, options) => {
    const release =
      await options.runtimeManager.retainEnvironmentForThreadCommand(
        command.environmentId,
        command.threadId,
      );
    try {
      return await startThread(command, options);
    } finally {
      release();
    }
  },
  "turn.submit": async (command, options) => {
    const release =
      await options.runtimeManager.retainEnvironmentForThreadCommand(
        command.environmentId,
        command.threadId,
      );
    try {
      const entry = await ensureThreadRuntime(command, options);
      return await submitTurn(command, entry, options);
    } finally {
      release();
    }
  },
  "thread.stop": async (command, options) => {
    const released =
      await options.runtimeManager.releaseThreadFromOtherEnvironments({
        activeTurn: "interrupt",
        environmentId: command.environmentId,
        threadId: command.threadId,
      });
    const entry = await options.runtimeManager.getOrAwait(
      command.environmentId,
    );
    if (!entry) {
      await options.eventSink.flush();
      return {
        providerCheckpointId: released.providerCheckpointId,
      };
    }
    let providerCheckpointId = released.providerCheckpointId;
    if (entry.runtime.hasThread(command.threadId)) {
      if (command.intent === "release") {
        if (entry.runtime.getActiveTurnId(command.threadId) !== null) {
          await options.eventSink.flush();
          return { providerCheckpointId };
        }
      } else {
        await entry.runtime.waitForActiveTurn(command.threadId, {
          timeoutMs: THREAD_STOP_ACTIVE_TURN_WAIT_MS,
        });
      }
      const result = await entry.runtime.stopThread({
        threadId: command.threadId,
      });
      providerCheckpointId =
        result.providerCheckpointId ?? providerCheckpointId;
    }
    await options.eventSink.flush();
    return { providerCheckpointId };
  },
  "thread.goal.clear": async (command, options) => {
    const entry = await ensureThreadRuntime(command, options);
    const result = await entry.runtime.clearThreadGoal({
      threadId: command.threadId,
    });
    await options.eventSink.flush();
    return result;
  },
  "thread.goal.set": async (command, options) => {
    const entry = await ensureThreadRuntime(command, options);
    const result = await entry.runtime.setThreadGoal({
      threadId: command.threadId,
      objective: command.objective,
      status: command.status,
    });
    await options.eventSink.flush();
    return result;
  },
  "thread.goal.status.set": async (command, options) => {
    const entry = await ensureThreadRuntime(command, options);
    const result = await entry.runtime.setThreadGoal({
      threadId: command.threadId,
      status: command.status,
    });
    await options.eventSink.flush();
    return result;
  },
  "thread.plan.cancel": async (command, options) => {
    const owners = options.runtimeManager.listThreadOwnerEntries(
      command.threadId,
    );
    if (owners.length === 0) {
      throw new ExpectedCommandDispatchError(
        "unknown_thread_runtime",
        `No provider runtime available for thread ${command.threadId}`,
      );
    }
    const owner = owners.find(
      (entry) =>
        entry.runtime.getActiveTurnId(command.threadId) ===
        command.expectedTurnId,
    );
    if (!owner) {
      return { cancelled: false };
    }
    await owner.runtime.stopThread({ threadId: command.threadId });
    await options.eventSink.flush();
    return { cancelled: true };
  },
  "thread.rename": async (command, options) => {
    const entry = await options.runtimeManager.getOrAwait(
      command.environmentId,
    );
    if (!entry) {
      return {};
    }
    await entry.runtime.renameThread({
      threadId: command.threadId,
      title: command.title,
    });
    return {};
  },
  "thread.archive": async (command, options) => {
    const entry = await requireResolvedWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    const bridgeLaunch = await resolveRuntimeBridgeLaunch(
      command.bridgeLaunch,
      options,
    );
    await entry.runtime.archiveThread({
      threadId: command.threadId,
      providerId: command.providerId,
      providerThreadId: command.providerThreadId,
      bridgeLaunch,
    });
    return {};
  },
  "thread.delete_cleanup": async (command, options) => {
    let disposition: "deleted" | "retained" = "deleted";
    const providerThreadId = command.providerThreadId;
    if (providerThreadId !== null) {
      const environmentEntry = await options.runtimeManager.getOrAwait(
        command.environmentId,
      );
      if (environmentEntry?.runtime.hasThread(command.threadId)) {
        // An idle Codex Thread can still have a live rollout writer owned by
        // its environment App Server. Stop forgets the hosted Thread and waits
        // for that thread-scoped process to exit before maintenance deletes
        // the rollout through a separate App Server process.
        await environmentEntry.runtime.stopThread({
          threadId: command.threadId,
        });
      }
      const providerThreadTarget = {
        threadId: command.threadId,
        providerId: command.providerId,
        providerThreadId,
        ...(command.bridgeLaunch !== undefined
          ? {
              bridgeLaunch: await resolveRuntimeBridgeLaunch(
                command.bridgeLaunch,
                options,
              ),
            }
          : {}),
      };
      try {
        await options.runtimeManager.withProviderMaintenanceRuntime(
          { dataDir: options.dataDir },
          (runtime) => runtime.deleteThread(providerThreadTarget),
        );
      } catch (error) {
        if (
          command.providerId !== "codex" ||
          !(error instanceof Error) ||
          error.message !==
            `cannot delete thread ${providerThreadId}: forked history still references it`
        ) {
          throw error;
        }
        // The Engine is authoritative for rollout references. A protected
        // permanent delete rejects a retained ancestor; archive that same
        // execution Thread so surviving descendants can still resolve it.
        const retainedArchiveLaunch =
          command.bridgeLaunch !== undefined
            ? await resolveRuntimeBridgeLaunch(command.bridgeLaunch, options)
            : undefined;
        await options.runtimeManager.withProviderMaintenanceRuntime(
          { dataDir: options.dataDir },
          (runtime) =>
            runtime.archiveThread({
              threadId: command.threadId,
              providerId: command.providerId,
              providerThreadId,
              ...(retainedArchiveLaunch !== undefined
                ? { bridgeLaunch: retainedArchiveLaunch }
                : {}),
            }),
        );
        disposition = "retained";
      }
      if (
        command.providerId === "codex" &&
        options.codexSessionStateHome !== undefined
      ) {
        await removeCodexThreadPrivateArtifacts({
          sessionStateHome: options.codexSessionStateHome,
          providerThreadId,
        });
      }
    }

    await fs.rm(
      threadStorageCleanupPath({
        threadId: command.threadId,
        threadStorageRootPath: options.threadStorageRootPath,
      }),
      { recursive: true, force: true },
    );
    return { disposition };
  },
  "thread.unarchive": async (command, options) => {
    const bridgeLaunch = await resolveRuntimeBridgeLaunch(
      command.bridgeLaunch,
      options,
    );
    await options.runtimeManager.withProviderMaintenanceRuntime(
      { dataDir: options.dataDir },
      (runtime) =>
        runtime.unarchiveThread({
          threadId: command.threadId,
          providerId: command.providerId,
          providerThreadId: command.providerThreadId,
          bridgeLaunch,
        }),
    );
    return {};
  },
  "interactive.resolve": resolveInteractiveRequest,
  "environment.provision": provisionEnvironment,
  "project.clone": (command, options) =>
    cloneProject({
      dataDir: options.dataDir,
      projectSlug: command.projectSlug,
      remoteUrl: command.remoteUrl,
      ...userExecutableProcessOptions(options.runtimeManager.getShellEnv()),
      ...(command.targetPath !== undefined
        ? { targetPath: command.targetPath }
        : {}),
    }),
  "environment.provision.cancel": cancelEnvironmentProvision,
  "environment.destroy": async (command, options) => {
    const transcript: HostDaemonCommandResult<"environment.destroy">["transcript"] =
      [];
    const resolution = await resolveWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    if (!resolution.ok) {
      if (resolution.failure.code === "path_not_found") {
        return { transcript };
      }
      throw new ExpectedCommandDispatchError(
        resolution.failure.code,
        resolution.failure.message,
      );
    }
    await options.terminalManager?.closeEnvironmentTerminals({
      environmentId: command.environmentId,
      reason: "environment-destroyed",
    });
    await options.runtimeManager.destroyEnvironment(command.environmentId, {
      timeoutMs: command.teardownTimeoutMs,
      onProgress: (entry) => transcript.push(entry),
    });
    return { transcript };
  },
  "workspace.commit": async (command, options) => {
    const entry = await requireResolvedWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      requireGit: true,
      requireManagedWorktree: true,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    return entry.workspace.commit({
      message: command.message,
      noVerify: true,
    });
  },
  "workspace.push": async (command, options) => {
    const entry = await requireResolvedWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      requireGit: true,
      requireManagedWorktree: true,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    return entry.workspace.push();
  },
  "workspace.squash_merge": squashMerge,

  "workspace.pull_request_action": async (command, options) => {
    const entry = await requireResolvedWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      requireGit: true,
      requireManagedWorktree: true,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    const cliOptions = userExecutableProcessOptions(
      options.runtimeManager.getShellEnv(),
    );
    switch (command.operation) {
      case "ready":
        await entry.workspace.runPullRequestAction(
          { operation: "ready" },
          cliOptions,
        );
        break;
      case "draft":
        await entry.workspace.runPullRequestAction(
          { operation: "draft" },
          cliOptions,
        );
        break;
      case "merge":
        await entry.workspace.runPullRequestAction(
          {
            operation: "merge",
            method: command.method,
          },
          cliOptions,
        );
        break;
      default: {
        const _exhaustive: never = command;
        throw new Error(`Unhandled pull request operation: ${_exhaustive}`);
      }
    }
    return {};
  },
  "computer_use.action.execute": async (command, options) => {
    const launchPaths = await computerUseHostPaths(options);
    if (!launchPaths) {
      return {
        outcome: "not-executed",
        checkedAt: Date.now(),
        failureCode: "driver-missing",
        failureMessage: "The signed Codex Computer Use driver is unavailable",
      };
    }
    const environment = await requireExistingEnvironment(
      command.environmentId,
      options.runtimeManager,
    );
    const execute = (signal?: AbortSignal) =>
      executeTypedMcpComputerUseAction({
        approvedProposal: command.proposal,
        providerThreadId: command.providerThreadId,
        providerToolCallId: command.providerToolCallId,
        providerTurnId: command.providerTurnId,
        launch: {
          ...launchPaths,
          sandboxCwd: environment.path,
        },
        ...(signal ? { signal } : {}),
      });
    return options.computerUseActionController
      ? options.computerUseActionController.run({
          actionId: command.actionId,
          threadId: command.threadId,
          timeoutMs: COMPUTER_USE_ACTION_TIMEOUT_MS,
          execute,
        })
      : execute();
  },
};

const onlineRpcHandlers: OnlineRpcHandlerMap = {
  "computer_use.action.cancel": async (command, options) => ({
    cancelled:
      options.computerUseActionController?.cancelAction({
        actionId: command.actionId,
        threadId: command.threadId,
      }) ?? false,
  }),
  "computer_use.capability.read": async (_command, options) => {
    const launchPaths = await computerUseHostPaths(options);
    return {
      state:
        process.platform !== "darwin"
          ? "unsupported"
          : launchPaths
            ? "ready"
            : "unavailable",
      supportedActions:
        process.platform === "darwin" && launchPaths ? ["scroll"] : [],
      reasonCode:
        process.platform !== "darwin"
          ? "unsupported-platform"
          : launchPaths
            ? null
            : "driver-missing",
      checkedAt: Date.now(),
    };
  },
  "connect-tunnel.ensure-identity": async (_command, options) => {
    if (!options.ensureConnectTunnelIdentity) {
      throw new Error("bb connect tunnel identity is unavailable");
    }
    return options.ensureConnectTunnelIdentity();
  },
  "host.list_files": listHostFiles,
  "host.list_paths": listHostPaths,
  "host.mkdir": mkdirHostPath,
  "host.move_path": moveHostPath,
  "host.remove_path": removeHostPath,
  "host.browse_directory": browseHostDirectory,
  "host.paths_exist": checkHostPathsExist,
  "host.preflight_workspace_paths": preflightWorkspacePaths,
  "project.inspect": async (command, options) =>
    inspectProjectPath(
      command.path,
      userExecutableProcessOptions(options.runtimeManager.getShellEnv()),
    ),
  "project.clone_default_path": async (command, options) => ({
    path: resolveProjectCloneDefaultPath(options.dataDir, command.projectSlug),
  }),
  "host.pick_folder": pickHostFolder,
  "plugin.host.call": async () => {
    throw new Error("plugin.host.call must be routed by CommandRouter");
  },
  "plugin.host.cancel": async () => {
    throw new Error("plugin.host.cancel must be routed by CommandRouter");
  },
  "plugin.host.dispose": async () => {
    throw new Error("plugin.host.dispose must be routed by CommandRouter");
  },
  "host.list_commands": listHostCommands,
  "host.list_skills": listHostSkills,
  "host.delete_skill": deleteHostSkill,
  "host.write_skill": writeHostSkill,
  "host.install_global_skills": installGlobalSkills,
  "host.global_skills_status": async (command) =>
    readGlobalSkillsStatus(command, {}),
  "host.inspect_git_source": inspectHostGitSource,
  "host.list_branch_options": listHostBranchOptions,
  "host.file_metadata": readHostFileMetadata,
  "host.read_file": readHostFile,
  "host.read_file_relative": readHostRelativeFile,
  "host.write_file": writeHostFile,
  "provider.list_models": async (command, options) => {
    const bridgeLaunch = await resolveRuntimeBridgeLaunch(
      command.bridgeLaunch,
      options,
    );
    return options.listModels({
      providerId: command.providerId,
      ...(command.cwd !== undefined ? { cwd: command.cwd } : {}),
      bridgeLaunch,
    });
  },
  "provider.health": async (command, options) => {
    const bridgeLaunch = await resolveRuntimeBridgeLaunch(
      command.bridgeLaunch,
      options,
    );
    return options.providerHealth({
      providerId: command.providerId,
      ...(command.cwd !== undefined ? { cwd: command.cwd } : {}),
      bridgeLaunch,
    });
  },
  "provider.usage": async (command, options) => {
    const bridgeLaunch = await resolveRuntimeBridgeLaunch(
      command.bridgeLaunch,
      options,
    );
    return options.providerUsage({
      providerId: command.providerId,
      ...(command.cwd !== undefined ? { cwd: command.cwd } : {}),
      bridgeLaunch,
    });
  },
  "provider.mcp.list": listProviderMcp,
  "provider.mcp.oauth.login": loginProviderMcp,
  "provider.mcp.oauth.cancel": cancelProviderMcp,
  "provider.mcp.reload": reloadProviderMcp,
  "provider.installation.status": async (command, options) => {
    const bridgeLaunch = await resolveRuntimeBridgeLaunch(
      command.bridgeLaunch,
      options,
    );
    return options.providerInstallationStatus({
      providerId: command.providerId,
      ...(command.cwd !== undefined ? { cwd: command.cwd } : {}),
      ...(command.requirement !== undefined
        ? { requirement: command.requirement }
        : {}),
      bridgeLaunch,
    });
  },
  "provider.installation.run": runProviderInstallationOnHost,
  "workspace.status": async (command, options) => {
    const resolution = await resolveWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      requireGit: true,
      requireManagedWorktree: true,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    if (!resolution.ok) {
      return { outcome: "unavailable", failure: resolution.failure };
    }
    try {
      return {
        outcome: "available",
        workspaceStatus: await resolution.entry.workspace.getStatus({
          mergeBaseBranch: command.mergeBaseBranch,
          maxUntrackedLineStatFiles: command.maxUntrackedLineStatFiles,
          maxUntrackedLineStatBytes: command.maxUntrackedLineStatBytes,
        }),
      };
    } catch (error) {
      return {
        outcome: "unavailable",
        failure: workspaceResolutionFailureFromError({
          error,
          workspacePath: command.workspaceContext.workspacePath,
        }),
      };
    }
  },
  "workspace.diff": async (command, options) => {
    const resolution = await resolveWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      requireGit: true,
      requireManagedWorktree: true,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    if (!resolution.ok) {
      return { outcome: "unavailable", failure: resolution.failure };
    }
    try {
      return {
        outcome: "available",
        diff: await resolution.entry.workspace.getDiff({
          target: command.target,
          maxDiffBytes: command.maxDiffBytes,
          maxFileListBytes: command.maxFileListBytes,
          maxUntrackedFiles: command.maxUntrackedFiles,
        }),
      };
    } catch (error) {
      return {
        outcome: "unavailable",
        failure: workspaceResolutionFailureFromError({
          error,
          workspacePath: command.workspaceContext.workspacePath,
        }),
      };
    }
  },
  "workspace.diffFiles": async (command, options) => {
    const resolution = await resolveWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      requireGit: true,
      requireManagedWorktree: true,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    if (!resolution.ok) {
      return { outcome: "unavailable", failure: resolution.failure };
    }
    try {
      return {
        outcome: "available",
        ...(await resolution.entry.workspace.diffFiles({
          target: command.target,
          maxFiles: command.maxFiles,
        })),
      };
    } catch (error) {
      return {
        outcome: "unavailable",
        failure: workspaceResolutionFailureFromError({
          error,
          workspacePath: command.workspaceContext.workspacePath,
        }),
      };
    }
  },
  "workspace.diffPatch": async (command, options) => {
    const resolution = await resolveWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      requireGit: true,
      requireManagedWorktree: true,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    if (!resolution.ok) {
      return { outcome: "unavailable", failure: resolution.failure };
    }
    try {
      return {
        outcome: "available",
        patches: await resolution.entry.workspace.diffPatch({
          target: command.target,
          paths: command.paths,
          maxBytesPerFile: command.maxBytesPerFile,
        }),
      };
    } catch (error) {
      return {
        outcome: "unavailable",
        failure: workspaceResolutionFailureFromError({
          error,
          workspacePath: command.workspaceContext.workspacePath,
        }),
      };
    }
  },
  "workspace.pull_request": async (command, options) => {
    const resolution = await resolveWorkspaceForCommand({
      dataDir: options.dataDir,
      environmentId: command.environmentId,
      requireGit: true,
      requireManagedWorktree: true,
      runtimeManager: options.runtimeManager,
      workspaceContext: command.workspaceContext,
    });
    if (!resolution.ok) {
      return resolution.failure.code === "not_git_repo"
        ? { outcome: "absent" }
        : { outcome: "unavailable", message: resolution.failure.message };
    }
    const lookup = await resolution.entry.workspace.getPullRequest(
      userExecutableProcessOptions(options.runtimeManager.getShellEnv()),
    );
    switch (lookup.outcome) {
      case "found":
        return { outcome: "available", pullRequest: lookup.pullRequest };
      case "none":
        return { outcome: "absent" };
      case "unavailable":
        return { outcome: "unavailable", message: lookup.message };
    }
  },
  "github.actions_runs": async ({ repository, branch, commitSha }) => ({
    runs: await listGitHubActionsRuns({ repository, branch, commitSha }),
  }),
  "github.actions_run_details": async ({ repository, runId }) => ({
    source: "github-actions" as const,
    trust: "untrusted" as const,
    content: await readGitHubActionsRunDetails({ repository, runId }),
  }),
};

export async function dispatchCommand<
  TType extends HostDaemonSettledCommandType,
>(
  command: Extract<HostDaemonCommand, { type: TType }>,
  options: CommandDispatchOptions,
): Promise<HostDaemonCommandResult<TType>> {
  try {
    return await commandHandlers[command.type](command, options);
  } catch (error) {
    throwExpectedWorkspacePathNotFoundOrRethrow(error);
  }
}

export async function dispatchOnlineRpcCommand<
  TType extends HostDaemonOnlineRpcCommandType,
>(
  command: Extract<HostDaemonOnlineRpcCommand, { type: TType }>,
  options: CommandDispatchOptions,
): Promise<HostDaemonOnlineRpcResult<TType>> {
  try {
    return await onlineRpcHandlers[command.type](command, options);
  } catch (error) {
    throwExpectedWorkspacePathNotFoundOrRethrow(error);
  }
}
