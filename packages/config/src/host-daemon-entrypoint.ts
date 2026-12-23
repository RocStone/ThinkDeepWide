import type { HostType } from "@bb/domain";
import {
  discoverModifiedEnginePaths,
  resolveRepoRootFromCwd,
} from "./engine-paths.js";
import {
  readOptionalEnvVar,
  resolveEnvLoader,
  type EnvLoaderArgs,
} from "./env.js";
import {
  BB_BRIDGE_DIR_ENV,
  BB_CLI_DIR_ENV,
  BB_CODEX_CLI_PATH_ENV,
  BB_CODEX_SESSION_STATE_HOME_ENV,
  BB_CODEX_SQLITE_HOME_ENV,
  BB_GROK_SESSION_STATE_HOME_ENV,
  BB_CONNECT_MACHINE_CREDENTIAL_ENV,
  BB_CONNECT_MACHINE_ID_ENV,
  BB_HOST_ENROLL_KEY_ENV,
  BB_HOST_DAEMON_AUTO_UPDATE_ENV,
  BB_HOST_ID_ENV,
  BB_HOST_NAME_ENV,
  BB_HOST_TYPE_ENV,
} from "./env-vars.js";
import { assignIfDefined } from "./objects.js";

export interface HostDaemonEntrypointConfig {
  BB_BRIDGE_DIR?: string;
  BB_CLI_DIR?: string;
  BB_CODEX_APP_SERVER_PATH?: string;
  BB_CODEX_CLI_PATH?: string;
  BB_CODEX_SESSION_STATE_HOME?: string;
  BB_CODEX_SQLITE_HOME?: string;
  BB_GROK_CLI_PATH?: string;
  BB_GROK_SESSION_STATE_HOME?: string;
  BB_CONNECT_MACHINE_CREDENTIAL?: string;
  BB_CONNECT_MACHINE_ID?: string;
  BB_HOST_ENROLL_KEY?: string;
  BB_HOST_DAEMON_AUTO_UPDATE?: boolean;
  BB_HOST_ID?: string;
  BB_HOST_NAME?: string;
  BB_HOST_TYPE?: HostType;
}

type LoadHostDaemonEntrypointConfigArgs = EnvLoaderArgs & {
  repoRoot?: string;
};

export function loadHostDaemonEntrypointConfig(
  args: LoadHostDaemonEntrypointConfigArgs = {},
): HostDaemonEntrypointConfig {
  const loader = resolveEnvLoader(args);
  const config: HostDaemonEntrypointConfig = {};
  const bridgeDir = readOptionalEnvVar({
    context: loader.context,
    definition: BB_BRIDGE_DIR_ENV,
    env: loader.env,
  });
  const cliDir = readOptionalEnvVar({
    context: loader.context,
    definition: BB_CLI_DIR_ENV,
    env: loader.env,
  });
  const codexCliPath = readOptionalEnvVar({
    context: loader.context,
    definition: BB_CODEX_CLI_PATH_ENV,
    env: loader.env,
  });
  const codexSqliteHome = readOptionalEnvVar({
    context: loader.context,
    definition: BB_CODEX_SQLITE_HOME_ENV,
    env: loader.env,
  });
  const codexSessionStateHome = readOptionalEnvVar({
    context: loader.context,
    definition: BB_CODEX_SESSION_STATE_HOME_ENV,
    env: loader.env,
  });
  const discoveredEngines = discoverModifiedEnginePaths({
    dataDir: loader.env.BB_DATA_DIR,
    env: loader.env,
    repoRoot:
      args.repoRoot ??
      (process.env.VITEST === undefined
        ? resolveRepoRootFromCwd(process.cwd())
        : undefined),
  });
  const grokSessionStateHome = readOptionalEnvVar({
    context: loader.context,
    definition: BB_GROK_SESSION_STATE_HOME_ENV,
    env: loader.env,
  });
  const enrollKey = readOptionalEnvVar({
    context: loader.context,
    definition: BB_HOST_ENROLL_KEY_ENV,
    env: loader.env,
  });
  const autoUpdate = readOptionalEnvVar({
    context: loader.context,
    definition: BB_HOST_DAEMON_AUTO_UPDATE_ENV,
    env: loader.env,
  });
  const machineCredential = readOptionalEnvVar({
    context: loader.context,
    definition: BB_CONNECT_MACHINE_CREDENTIAL_ENV,
    env: loader.env,
  });
  const connectMachineId = readOptionalEnvVar({
    context: loader.context,
    definition: BB_CONNECT_MACHINE_ID_ENV,
    env: loader.env,
  });
  const hostId = readOptionalEnvVar({
    context: loader.context,
    definition: BB_HOST_ID_ENV,
    env: loader.env,
  });
  const hostName = readOptionalEnvVar({
    context: loader.context,
    definition: BB_HOST_NAME_ENV,
    env: loader.env,
  });
  const hostType = readOptionalEnvVar({
    context: loader.context,
    definition: BB_HOST_TYPE_ENV,
    env: loader.env,
  });

  assignIfDefined({
    key: "BB_BRIDGE_DIR",
    target: config,
    value: bridgeDir,
  });
  assignIfDefined({
    key: "BB_CONNECT_MACHINE_ID",
    target: config,
    value: connectMachineId,
  });
  assignIfDefined({
    key: "BB_CLI_DIR",
    target: config,
    value: cliDir,
  });
  assignIfDefined({
    key: "BB_CODEX_APP_SERVER_PATH",
    target: config,
    value: discoveredEngines.BB_CODEX_APP_SERVER_PATH,
  });
  assignIfDefined({
    key: "BB_CODEX_CLI_PATH",
    target: config,
    value: codexCliPath,
  });
  assignIfDefined({
    key: "BB_CODEX_SESSION_STATE_HOME",
    target: config,
    value: codexSessionStateHome,
  });
  assignIfDefined({
    key: "BB_CODEX_SQLITE_HOME",
    target: config,
    value: codexSqliteHome,
  });
  assignIfDefined({
    key: "BB_GROK_CLI_PATH",
    target: config,
    value: discoveredEngines.BB_GROK_CLI_PATH,
  });
  assignIfDefined({
    key: "BB_GROK_SESSION_STATE_HOME",
    target: config,
    value: grokSessionStateHome,
  });
  assignIfDefined({
    key: "BB_CONNECT_MACHINE_CREDENTIAL",
    target: config,
    value: machineCredential,
  });
  assignIfDefined({
    key: "BB_HOST_DAEMON_AUTO_UPDATE",
    target: config,
    value: autoUpdate,
  });
  assignIfDefined({
    key: "BB_HOST_ENROLL_KEY",
    target: config,
    value: enrollKey,
  });
  assignIfDefined({
    key: "BB_HOST_ID",
    target: config,
    value: hostId,
  });
  assignIfDefined({
    key: "BB_HOST_NAME",
    target: config,
    value: hostName,
  });
  assignIfDefined({
    key: "BB_HOST_TYPE",
    target: config,
    value: hostType,
  });

  return config;
}
