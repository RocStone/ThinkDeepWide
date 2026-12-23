Use one tdw workspace with the coding agents you already run on your machine. This plugin connects tdw to agents that speak the Agent Client Protocol (ACP). Each agent appears as a provider in the thread composer.

## What you get

- Ready-made providers for Cursor, opencode, omp, Grok Build, and Hermes Agent.
- A `Custom agents` setting. Add any other ACP agent as a JSON array with an `id`, a `displayName`, and a `command`.
- Permission modes `accept-edits` and `full` for every ACP provider.
- Reasoning levels and a model picker where the agent reports them.
- Skills from the agent's own skill directories, listed next to tdw skills.

## How it works

The plugin launches the agent command on the host machine and talks to it over ACP. Cursor is always visible. The other agents appear after tdw finds their command on a connected host. A background probe checks what each installed agent supports and updates the provider.

## Requirements

- For Grok Build in the packaged app, select a Host and open **Settings → Grok account → Sign in with Grok**. Complete the browser/device-code flow there; credentials stay on the selected Host.
- Other ACP providers require their agent CLI on the Host, then their own sign-in command, for example `cursor-agent login` or `opencode auth login`.
- A custom agent needs a command that starts an ACP server on stdio.
