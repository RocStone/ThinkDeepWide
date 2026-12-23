---
kind: instruction
title: tdw Terminal Guide
summary: Creating and managing persistent terminals across thread, environment, and machine scopes.
intent: Help agents route terminal sessions explicitly and manage them by terminal ID.
editingNotes: Keep scope selectors and ID-only commands aligned with tdw terminal --help.
---
Terminal commands

Use terminals for long-running commands that should stay alive for the user,
such as dev servers, watch tasks, REPLs, and database consoles. A terminal is a
real persistent PTY and appears in the tdw UI.

List and create require exactly one explicit scope:

  tdw terminal list --thread <thread-id>
  tdw terminal list --environment <environment-id>
  tdw terminal list --machine <id-or-name> [--cwd <path>]

  tdw terminal create --thread <thread-id> --command "pnpm dev"
  tdw terminal create --environment <environment-id>
  tdw terminal create --machine <id-or-name> [--cwd <path>]
    --host <id-or-name>                   Alias for --machine
    --title <title>                       Display title
    --cols <n>                            Initial terminal columns
    --rows <n>                            Initial terminal rows
    --attach                              Attach after creating
    --json                                Print machine-readable output

Machine names are resolved to an explicit machine ID. No scope defaults to the
primary machine, and --cwd is valid only with --machine or --host.

All other operations need only the terminal ID:

  tdw terminal show <terminal-id>
  tdw terminal attach <terminal-id>        Ctrl-B d detaches
  tdw terminal send <terminal-id> --text <text> [--enter]
    --stdin                               Read bytes from stdin instead of --text
  tdw terminal resize <terminal-id> --cols <n> --rows <n>
  tdw terminal rename <terminal-id> <title>
  tdw terminal restart <terminal-id>       Atomically replaces it with a shell; does not replay the original command
  tdw terminal close <terminal-id> [--if-clean]

  tdw terminal output <terminal-id>
    --since-seq <n>                       Read output chunks from a sequence
    --tail-bytes <n>                      Bound output to latest N bytes
    --limit-chunks <n>                    Bound output to latest N chunks
    --json                                Print chunks, nextSeq, and truncated

  tdw terminal wait <terminal-id>
    --contains <text>                     Wait for new output containing text
    --regex <pattern>                     Wait for new output matching regex
    --exit                                Wait until the terminal exits
    --from-start                          Include existing scrollback
    --timeout <seconds>                   Timeout
    --poll-interval <ms>                  Polling interval

For a dev server, prefer:

  tdw terminal create --thread <thread-id> --title "pnpm dev" --command "pnpm dev"
  tdw terminal wait <terminal-id> --contains "Local:" --timeout 120

Do not run long-lived servers as one-off foreground commands when the user will
need to inspect logs, refresh the page, or stop the process later.
