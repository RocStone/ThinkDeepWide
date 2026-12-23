# Configuration and skill management

## Environment Setup And Teardown Scripts

- To make a repo work with tdw worktrees, run `tdw guide environments`. It
  documents the repo-level `.bb-env-setup.sh` and `.bb-env-teardown.sh` hooks,
  and the `.worktreeinclude` file.
- A new worktree checks out tracked files only. Commit a `.worktreeinclude`
  file at the repo root to list untracked files, such as `.env`, that tdw must
  copy from the source checkout. It uses gitignore pattern syntax. tdw copies
  the matches before it runs `.bb-env-setup.sh`.

## App settings

- Read `references/app-settings.md` for every general key, experiment, default,
  and effect.
- Use `tdw settings show` and `tdw settings ai-services` for current values.
- Use `tdw settings general <key> <value>` or
  `tdw settings experiment <key> <value>` for updates.
- Use `tdw settings keyboard list`, `set`, and `reset` for shortcut overrides.
- Use `tdw settings usage [--machine <id-or-name>]` for provider limits.
  `--host` is an alias for `--machine`.
- Use `tdw settings version [--force]` for release information.
- Use `tdw settings reload` to reload BB-managed configuration.
- These commands support `--json`.

## SSH machines

- Settings → Machines → Add SSH host and `tdw ssh-connection` add a Host
  alias from `~/.ssh/config` as a Machine named after that alias. This is
  not join-code pairing and not `bb-app client ssh-target`.
- `tdw ssh-connection list` shows saved SSH machines and unused SSH hosts.
- `tdw ssh-connection add <alias> [--remote-port <port>] [--start-command <command>]`
  creates the Machine, opens the reverse tunnel, and starts the remote host
  daemon. `--remote-port` is the remote `127.0.0.1` bind that forwards to
  this Server. When omitted, the Server picks a port in `42100-42999` from
  the Host id. The remote daemon installs into
  `~/.bb-machines/ssh-<hostId>` and does not use `38888` or `~/.bb`.
  `--start-command` is an optional override after the tunnel is up.
- `tdw ssh-connection enable|disable|restart <id-or-alias>` toggles or
  restarts the tunnel. `tdw ssh-connection remove` and `tdw machine remove`
  delete the machine: they stop the tunnel, unenroll the Host, and delete ThinkDeepWide
  project records on that Host. Remote files stay. `remove` confirms unless
  `--yes` is passed.

## Provider plugin settings

- Read provider settings with `tdw plugin config <plugin-id>` and change them
  with `tdw plugin config <plugin-id> set <key> <value>`.
- Claude Code's `idleQueryReleaseEnabled` setting opts into closing its native
  process after 30 seconds of quiescence while keeping the ThinkDeepWide thread resumable.
  It defaults to `false`; changes apply on the next start, resume, or turn.
- Claude Code's `chromeEnabled` setting starts its process with `--chrome` so
  tdw threads get the Claude in Chrome browser tools. It defaults to `false`;
  the host needs the Chrome extension and a claude.ai login. A change restarts
  the thread's Claude process before its next turn without losing context.

## Agent Instructions

- Add `AGENTS.md` to the tdw data dir (usually `~/.bb/AGENTS.md`) to inject
  user-level default instructions for every provider-backed thread across all
  projects.
- Add `.bb/AGENTS.md` at a workspace root to inject repo-specific instructions
  into every thread that runs there. Track the workspace file with git so fresh
  managed worktrees include it.
- tdw appends data-dir instructions first, then workspace instructions, to the
  thread system prompt for all providers when a provider session starts.
- Only the plural `AGENTS.md` is read, only from those exact locations (no
  parent-directory walk); an empty file is ignored. Run
  `tdw guide agent-configuration` for details (it also covers project
  `.bb/skills/`).

## Skills

- Use `tdw skill list` to inspect installed and discovered skills. It defaults to
  `BB_PROJECT_ID`, then the personal project; pass `--project` or
  `--environment` to select another workspace.
- Copy the opaque ID from `tdw skill list`, then use `tdw skill show <skill-id>`
  or `tdw skill files <skill-id>` to read that exact skill.
- `tdw skill show <skill-id> --json` returns the revision. Pass that revision,
  plus `--file`, to `tdw skill update <skill-id>`. Use update or delete only when
  the list says editable.
- Use `tdw skill search [query]` for live skills.sh results. With no query it
  lists what is trending. The page defaults to zero, and the page size defaults
  to 24. The `ranking` field names the selected leaderboard.
- In JSON, `installs` is the ranking-window count. `lifetimeInstalls` is the
  resolved lifetime count or `null`. Resolution covers at most 48 rows and can
  fail at any page size. Human output prints `—` for an unresolved lifetime
  count.
- Inspect metadata and the bounded file preview with
  `tdw skill registry detail <registry-skill-id>`.
  Install with `tdw skill install <registry-skill-id>`; never infer an install
  source from a display name.
- `tdw skill install-cli-skills` copies ThinkDeepWide's built-in CLI skills into a machine's
  global agent skill roots (`~/.agents/skills` and `~/.claude/skills`) so agents
  outside ThinkDeepWide can drive it. It targets every connected machine unless you pass
  the repeatable `--machine <id-or-name>`, and reports each machine's outcome.
  Settings → Skills has the same action; it confirms first, and asks which
  machines only when more than one is enrolled.
- `tdw skill cli-skills-status` reports per machine whether the installed copy is
  `installed`, `outdated`, `missing`, or `unknown` (disconnected or unreachable).
