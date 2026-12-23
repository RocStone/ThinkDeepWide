---
name: bb-cli
description: Use this when controlling ThinkDeepWide. The tdw CLI inspects and manages threads, environments, projects, machines, providers, notifications, skills, plugins, settings, terminals, and other BB services.
---

# ThinkDeepWide CLI

Use tdw for BB state and actions. Inspect the current context before you choose
IDs, machines, workspaces, providers, or models.

## Start with context

```sh
tdw status --json
```

Use JSON when command output controls later work. Use human output for quick
inspection.

Run `tdw --version` for the CLI version. Use `tdw --help` or `tdw help [command]`
for help. Run tdw guide for the system overview. Run tdw guide <chapter> for one
area. Use tdw <group> --help for current flags and defaults. Plugin commands use the same form, for example `tdw chat-tree --help`.

A standalone CLI targets http://127.0.0.1:38886. Use BB_SERVER_URL and
BB_HOST_DAEMON_PORT only for an intentional non-default target.

## Read only the relevant reference

- Read references/command-index.md to find the exact core command path. Use
  live help for current flags and defaults.
- Read references/configuration.md for settings, agent instructions, skills,
  remote clients, and environment setup scripts.
- Read references/thread-creation.md before you spawn or fork threads, create
  projects, select machines, or create environments.
- Read references/thread-operation.md for messages, queues, interactions,
  panes, terminals, inspection, historical timeline cutoffs (`thread log --through-seq`),
  and long-running commands.
- Read references/failure-recovery.md when a thread fails, stops, or needs plan
  or goal recovery.
- Read references/theme-commands.md for palette and favicon commands. Read
  references/theming.md before you create or edit theme CSS.
- Read references/plugins.md for plugin discovery, install, build, update,
  configuration, runtime, and contributed commands.
- Read references/app-settings.md for complete app setting keys and effects.

## Command habits

- Resolve names and IDs with a list or show command before mutation.
- Pass an explicit project when a command can act across projects.
- Pass an environment or machine selector when the default host is uncertain.
- Query provider models on the machine that will run the thread.
- `tdw settings ai-services` lists helper services and global defaults. Grok thread summaries and titles select their own Grok models; see the configuration reference before changing helper models.
- Prefer non-interactive commands and machine-readable output for automation.
- Pass `--yes` for a confirmed destructive command in a non-interactive shell.
- Treat plugin commands as normal top-level commands after installation.
- 在 Chat tree 任务内，`tdw chat-tree rename-tree --title <text>` 修改 Tree 与侧栏共用的根任务标题；`rename-node --node <id> --label <text>` 修改节点名称。清除节点名称使用 `edit --node <id> --clear-label`。
- Unpublished and dev-only: `tdw chat-tree playback [--elapsed <ms>] [--speed <n>] [--tape]` replays the current Logical Tree in place from persisted events. It does not send. Packaged ThinkDeepWide does not register this command.

The builtin Account Pooler plugin is disabled by default. Enable it, add Claude
or Codex credentials, and inspect its proxy routes and account quota with:

```sh
tdw plugin enable account-pool
tdw pool account add --provider claude --login
printf '%s\n' "$CLAUDE_AUTH_CODE" | tdw pool account login-complete --session <id> --code-stdin
tdw pool account add --provider codex --login
tdw pool account login-poll --session <id>
tdw pool account add --provider claude --import
tdw pool account add --provider codex --import
printf '%s\n' "$ANTHROPIC_API_KEY" | tdw pool account add --provider claude --api-key-stdin [--label <text>] [--priority <n>]
tdw pool account add --provider claude --api-key <key> [--label <text>] [--priority <n>]
tdw pool account list [--json]
tdw pool account remove <id>
tdw pool account enable <id>
tdw pool account disable <id>
tdw pool status [--json]
tdw pool routing <claude|codex> [--off]
tdw pool config
tdw pool config set <anthropicUpstreamBaseUrl|codexUpstreamBaseUrl|switchThreshold> <value>
tdw pool token rotate --machine <id-or-name>
tdw pool bypass <thread-id> [--off]
```

Claude `--login` starts a PKCE session, prints a browser URL and session ID,
then exits. Pipe the manual callback code to `account login-complete` with that
session ID within ten minutes. Codex `--login` prints a device verification
URL, one-time code, session ID, and an `account login-poll` command that waits
for authorization. The Claude code stays out of process arguments, and either
browser may be on a different machine from the ThinkDeepWide server. Newly added or
enabled accounts are available without a plugin reload. With an
enabled account whose secret file remains readable and valid, matching Claude
Code or Codex sessions receive the pool route and a distinct secret token for
their machine.
Codex receives `CODEX_OPENAI_BASE_URL` and the secret
`CODEX_POOL_AUTH_TOKEN`; tdw applies them as in-memory app-server config.
Tokens are never printed. `status` prunes tokens for unenrolled machines and
shows token timestamps plus recently routed threads whose machines need a
local Claude login before the pool can be disabled safely. Rotation keeps the
prior token valid for ten minutes. Agents should pipe API keys to
`--api-key-stdin`;
`--api-key <key>` is an unsafe compatibility form that exposes the key in
process arguments, shell history, and agent transcripts. Prefer `--import` for
an existing Claude Code login. The CLI Codex import path reads
`~/.codex/auth.json` on the ThinkDeepWide server host. OAuth quota refreshes on add or
enable and every five minutes while an account is idle. Account tables add columns for observed
model-family buckets; JSON status exposes their utilization, reset, status,
observation time, and source under `familyWeekly`. Selection skips an account
whose requested family is spent while retaining it for other families. A
present `metadata.user_id` account UUID is aligned with the selected OAuth
account. Use `tdw pool config` to inspect the full routing configuration and
`tdw pool config set <key> <value>` to update one value. The upstream URL keys
are QA-only overrides; `switchThreshold` must be greater than 0 and at most 1.

- Inspect real status, logs, API results, or diffs instead of assumptions.
- Keep file paths on the machine that owns the selected workspace.

## Common checks

```sh
tdw project list --json
tdw machine list --json
tdw machine directory <id-or-name> [path] --json
tdw machine workspace-paths preflight <id-or-name> <path...> --json
tdw provider list --environment "$BB_ENVIRONMENT_ID" --json
tdw thread show "$BB_THREAD_ID" --json
tdw environment status "$BB_ENVIRONMENT_ID" --json
tdw plugin list --json
tdw skill list --environment "$BB_ENVIRONMENT_ID" --json
```

## Completion

Confirm the command result and any affected thread, environment, plugin, or
remote service. Report the stable ID or URL that the user needs next.

## Plugin configuration

Use `tdw plugin config <id>` to inspect the plugin’s configuration and
`tdw plugin config <id> set <key> <value>` to change it. Read the plugin’s own
guidance for its delivery commands and supported clients. A server-side
notification switch does not grant browser or operating system permission;
that permission is granted from the target client’s settings.
