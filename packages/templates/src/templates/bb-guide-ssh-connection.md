---
kind: instruction
title: tdw Guide — SSH connections
summary: Command reference for SSH machines added from this Mac.
intent: Explain how to add, enable, restart, and remove SSH hosts that appear as Machines.
editingNotes: SSH hosts are Machines named after the SSH alias. This is the SSH connection method for Settings → Machines, not a second object list.
---
SSH connection commands

SSH hosts use aliases from `~/.ssh/config` on the machine running this ThinkDeepWide
Server. Adding an alias creates a Machine with that name, opens a reverse
tunnel, and starts the remote host daemon. The machine is named after the
alias, not the remote hostname.

  tdw ssh-connection list                  List connections and unused SSH hosts
    --json
  tdw ssh-connection add <alias>           Add a Host alias
    --remote-port <port>                  Remote 127.0.0.1 tunnel port; default is a Host-id hash in 42100-42999
    --start-command <command>             Optional command after the tunnel is up
    --json
  tdw ssh-connection enable <id-or-alias>  Open the reverse tunnel
  tdw ssh-connection disable <id-or-alias> Close the reverse tunnel
  tdw ssh-connection restart <id-or-alias> Restart the reverse tunnel
  tdw ssh-connection remove <id-or-alias> [--yes]
