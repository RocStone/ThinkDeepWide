Stop your Mac from going to idle sleep while ThinkDeepWide runs long agent work. Enable Keep Awake once, and ThinkDeepWide keeps the selected machines awake for as long as the app is running.

## What you get

- One switch in the plugin settings that turns idle-sleep prevention on or off.
- A choice between all hosts and a list of specific hosts.
- Automatic reconnection. When a host connects again, ThinkDeepWide applies the setting again.

## How it works

The plugin runs on each selected host and holds an idle-sleep assertion while ThinkDeepWide is running. When ThinkDeepWide stops, the assertion stops with it. The display can still turn off. Closing the lid or choosing Sleep still puts the Mac to sleep.

Use the settings page or the CLI to manage the plugin:

- `tdw keep-awake status` shows the current state and the host selection.
- `tdw keep-awake enable` and `tdw keep-awake disable` change the switch.
- `tdw keep-awake hosts all` selects every host. `tdw keep-awake hosts` followed by one or more host ids selects specific hosts.

Add `--json` to any command for machine-readable output.

## Requirements

Only macOS hosts are supported. On a Linux or Windows host, the plugin does nothing and writes a warning to the log.
