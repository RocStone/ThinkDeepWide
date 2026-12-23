import { Command } from "commander";
import type {
  McpCancelResult,
  McpListResult,
  McpLoginResult,
  McpReloadResult,
} from "@bb/sdk";
import { action } from "../action.js";
import { createCliBbSdk } from "../client.js";
import { resolveMachineHostId } from "./machine.js";
import { outputJson, type JsonOutputOptions } from "./helpers.js";

interface McpTargetOptions extends JsonOutputOptions {
  machine?: string;
  provider?: string;
  thread?: string;
}

interface McpListOptions extends McpTargetOptions {
  cursor?: string;
  limit?: string;
}

interface McpLoginOptions extends McpTargetOptions {
  name?: string;
}

interface McpCancelOptions extends McpTargetOptions {
  operationId?: string;
}

function addMcpTargetOptions(command: Command): Command {
  return command
    .requiredOption(
      "--machine <id-or-name>",
      "Machine whose MCP servers should be used",
    )
    .requiredOption("--provider <id>", "Provider ID")
    .option("--thread <id>", "Thread-scoped MCP servers")
    .option("--json", "Print machine-readable JSON output");
}

function parsePositiveInteger(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${flag} must be a positive integer.`);
  }
  return parsed;
}

async function resolveTarget(
  options: McpTargetOptions,
  serverUrl: string,
): Promise<{ hostId: string; providerId: string; threadId?: string }> {
  if (options.machine === undefined || options.provider === undefined) {
    throw new Error("--machine and --provider are required.");
  }
  return {
    hostId: await resolveMachineHostId({
      serverUrl,
      target: options.machine,
    }),
    providerId: options.provider,
    ...(options.thread === undefined ? {} : { threadId: options.thread }),
  };
}

function printUnsupported(result: { supported: false }): void {
  console.log(JSON.stringify(result, null, 2));
}

function printMcpList(result: McpListResult, options: JsonOutputOptions): void {
  if (outputJson(options, result)) return;
  if (!result.supported) {
    printUnsupported(result);
    return;
  }
  console.log(JSON.stringify(result, null, 2));
}

function printMcpLogin(
  result: McpLoginResult,
  options: JsonOutputOptions,
): void {
  if (!result.supported) {
    if (!outputJson(options, result)) printUnsupported(result);
    return;
  }
  if (options.json) {
    console.log(JSON.stringify({ authorizationUrl: result.authorizationUrl }, null, 2));
    return;
  }
  console.log(result.authorizationUrl);
}

function printMcpMutation(
  result: McpCancelResult | McpReloadResult,
  options: JsonOutputOptions,
): void {
  if (outputJson(options, result)) return;
  console.log(JSON.stringify(result, null, 2));
}

export function registerMcpCommands(
  program: Command,
  getUrl: () => string,
): void {
  const mcp = program
    .command("mcp")
    .description("Inspect and manage provider MCP servers");

  addMcpTargetOptions(mcp.command("list"))
    .description("List provider MCP servers and OAuth operations")
    .option("--cursor <cursor>", "Continue from a previous page")
    .option("--limit <count>", "Maximum servers to return")
    .action(
      action(async (options: McpListOptions) => {
        const serverUrl = getUrl();
        const target = await resolveTarget(options, serverUrl);
        const result = await createCliBbSdk(serverUrl).mcp.list({
          ...target,
          ...(options.cursor === undefined
            ? {}
            : { cursor: options.cursor }),
          ...(options.limit === undefined
            ? {}
            : { limit: parsePositiveInteger(options.limit, "--limit") }),
        });
        printMcpList(result, options);
      }),
    );

  addMcpTargetOptions(mcp.command("login"))
    .description("Start OAuth login for one provider MCP server")
    .requiredOption("--name <server-name>", "MCP server name")
    .action(
      action(async (options: McpLoginOptions) => {
        const serverUrl = getUrl();
        const target = await resolveTarget(options, serverUrl);
        if (options.name === undefined) {
          throw new Error("--name is required.");
        }
        const result = await createCliBbSdk(serverUrl).mcp.login({
          ...target,
          name: options.name,
        });
        printMcpLogin(result, options);
      }),
    );

  addMcpTargetOptions(mcp.command("cancel"))
    .description("Cancel one provider MCP OAuth operation")
    .requiredOption("--operation-id <id>", "Exact OAuth operation ID")
    .action(
      action(async (options: McpCancelOptions) => {
        const serverUrl = getUrl();
        const target = await resolveTarget(options, serverUrl);
        if (options.operationId === undefined) {
          throw new Error("--operation-id is required.");
        }
        const result = await createCliBbSdk(serverUrl).mcp.cancel({
          ...target,
          operationId: options.operationId,
        });
        printMcpMutation(result, options);
      }),
    );

  addMcpTargetOptions(mcp.command("reload"))
    .description("Request provider MCP configuration reload")
    .action(
      action(async (options: McpTargetOptions) => {
        const serverUrl = getUrl();
        const target = await resolveTarget(options, serverUrl);
        const result = await createCliBbSdk(serverUrl).mcp.reload(target);
        printMcpMutation(result, options);
      }),
    );
}
