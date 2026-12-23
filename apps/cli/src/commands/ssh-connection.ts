import { Command } from "commander";
import { action } from "../action.js";
import { createCliBbSdk } from "../client.js";
import { renderBorderlessTable } from "../table.js";
import { outputJson } from "./helpers.js";
import { confirmDestructiveAction } from "./helpers.js";

interface JsonOption {
  json?: boolean;
}

export function registerSshConnectionCommands(
  program: Command,
  getUrl: () => string,
): void {
  const sshConnection = program
    .command("ssh-connection")
    .description("Add SSH hosts from this Mac as Machines");

  sshConnection
    .command("list")
    .description("List SSH machines and unused SSH config hosts")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (options: JsonOption) => {
        const listed = await createCliBbSdk(getUrl()).sshConnections.list();
        if (outputJson(options, listed)) return;
        if (listed.connections.length === 0) {
          console.log("No SSH machines.");
        } else {
          const rows = listed.connections.map((connection) => [
            connection.alias,
            connection.id,
            connection.status,
            String(connection.remoteTunnelPort),
          ]);
          console.log(
            renderBorderlessTable(
              {
                head: ["Alias", "ID", "Status", "Port"],
                colWidths: [16, 24, 14, 8],
                trimTrailingWhitespace: true,
              },
              rows,
            ),
          );
        }
        if (listed.availableAliases.length > 0) {
          console.log(
            `Unused SSH hosts: ${listed.availableAliases.join(", ")}`,
          );
        }
      }),
    );

  sshConnection
    .command("add")
    .description("Add an SSH config host as a Machine and start it")
    .argument("<alias>", "SSH config Host alias")
    .option("--remote-port <port>", "Remote tunnel port", (value) => {
      const port = Number.parseInt(value, 10);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error("--remote-port must be an integer from 1024 to 65535");
      }
      return port;
    })
    .option(
      "--start-command <command>",
      "Command to run over SSH after connect",
    )
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(
        async (
          alias: string,
          options: JsonOption & {
            remotePort?: number;
            startCommand?: string;
          },
        ) => {
          const sdk = createCliBbSdk(getUrl());
          const created = await sdk.sshConnections.create({
            alias,
            ...(options.remotePort === undefined
              ? {}
              : { remoteTunnelPort: options.remotePort }),
            ...(options.startCommand === undefined
              ? {}
              : { remoteStartCommand: options.startCommand }),
          });
          const started = await sdk.sshConnections.update({
            id: created.id,
            enabled: true,
          });
          if (outputJson(options, started)) return;
          console.log(
            `Added ${started.alias} as a machine (${started.status})`,
          );
        },
      ),
    );

  sshConnection
    .command("enable")
    .description("Open the SSH tunnel for a connection")
    .argument("<id-or-alias>", "Connection ID or SSH alias")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (target: string, options: JsonOption) => {
        const updated = await createCliBbSdk(getUrl()).sshConnections.update({
          id: target,
          enabled: true,
        });
        if (outputJson(options, updated)) return;
        console.log(`${updated.alias} ${updated.status}`);
      }),
    );

  sshConnection
    .command("disable")
    .description("Close the SSH tunnel for a connection")
    .argument("<id-or-alias>", "Connection ID or SSH alias")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (target: string, options: JsonOption) => {
        const updated = await createCliBbSdk(getUrl()).sshConnections.update({
          id: target,
          enabled: false,
        });
        if (outputJson(options, updated)) return;
        console.log(`${updated.alias} ${updated.status}`);
      }),
    );

  sshConnection
    .command("restart")
    .description("Restart the SSH tunnel for a connection")
    .argument("<id-or-alias>", "Connection ID or SSH alias")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (target: string, options: JsonOption) => {
        const updated = await createCliBbSdk(getUrl()).sshConnections.restart({
          id: target,
        });
        if (outputJson(options, updated)) return;
        console.log(`${updated.alias} ${updated.status}`);
      }),
    );

  sshConnection
    .command("remove")
    .description("Remove the SSH machine")
    .argument("<id-or-alias>", "Connection ID or SSH alias")
    .option("--yes", "Skip the confirmation prompt")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(
        async (target: string, options: JsonOption & { yes?: boolean }) => {
          const sdk = createCliBbSdk(getUrl());
          const listed = await sdk.sshConnections.list();
          const connection = listed.connections.find(
            (entry) => entry.id === target || entry.alias === target,
          );
          const name = connection?.alias ?? target;
          if (
            !options.yes &&
            !(await confirmDestructiveAction(
              `Remove machine ${name}? This deletes ThinkDeepWide project records on that machine. Remote files stay.`,
            ))
          )
            return;
          const result =
            connection === undefined
              ? await sdk.sshConnections.remove({ id: target })
              : await sdk.hosts.delete({ hostId: connection.hostId });
          if (outputJson(options, result)) return;
          console.log(`Removed ${name}`);
        },
      ),
    );
}
