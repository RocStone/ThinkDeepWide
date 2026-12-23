# tdw app settings reference

Server-backed preferences in Settings. They are persisted on the server, so
every window and client sees the same value.

## Setting values

- `tdw settings general <key> <value>` accepts any key listed under
  `generalSettings` in `tdw settings show`. Boolean preferences take `true`,
  `false`, `on`, or `off`; `null` clears a preference that can be unset.
- Unknown keys and values of the wrong shape are rejected; the error names the
  keys tdw knows.

## Keyboard shortcuts

- `showKeyboardHints` defaults to true. Set it with
  `tdw settings keyboard hints <true|false|on|off>` to control whether
  delayed shortcut badges appear while holding Command or Control. It does not
  disable the shortcuts themselves.
- Settings → Keyboard records sparse per-command chord overrides. `Mod` means
  Command on macOS and Control on Windows/Linux.
- Reset removes the override and follows ThinkDeepWide's current default. Clear stores an
  explicit disabled value.
- Bindings for non-native actions apply in browser and desktop clients. Command
  contexts and native-only availability remain server-owned. Reusing a chord
  can be intentional when contexts do not overlap; the UI identifies reuse.
- New Thread, New Window, New Tab, Close, and Settings in the desktop menu use
  the same resolved shortcuts as renderer commands.
- The complete default table is in `docs/reference/configuration.md` in the tdw source
  repository.

## Unhandled provider events

- `showUnhandledProviderEvents` defaults to false. Set it with
  `tdw settings general showUnhandledProviderEvents <true|false|on|off>`.
- When enabled, packaged builds show raw provider events that tdw has persisted
  but does not yet understand. These diagnostic payloads can be noisy.
- Development builds always show unhandled provider events regardless of the
  saved preference.

## Active-thread Enter behavior

- `steerActiveThreadOnEnter` defaults to `false` (Queue). Set it with
  `tdw settings general steerActiveThreadOnEnter <true|false|on|off>`.
- Outside an open composer typeahead menu, keeping it disabled makes Enter
  queue a follow-up (which can be steered immediately from the queued row or
  with Command+Enter). When enabled, those actions are reversed.
- Shift+Enter inserts a newline. On coarse-pointer touch devices, the
  software-keyboard Return path stays a newline; iPadOS WebKit preserves the
  Enter shortcuts for a connected Magic Keyboard.

## Streamer mode

- `streamerMode` defaults to false. Set it with
  `tdw settings general streamerMode <true|false|on|off>`.
- When enabled, every `customModels` entry from `~/.bb/config.json` is hidden
  in all model lists: the pickers, `tdw provider models`, and
  `sdk.providers.models`. Use it during a screen share so a private or
  early-access model id does not appear.
- The entries stay in `config.json`. A thread request that names a hidden model
  explicitly still runs with it, and default model resolution for a new thread
  keeps the full list.
- A composer whose stored selection is a hidden model falls back to the
  provider default, and the next send records that default. Select the custom
  model again after you turn streamer mode off.

## Computer Use

- `computerUseEnabled` defaults to false. Set it with
  `tdw settings general computerUseEnabled <true|false|on|off>`.
- Turning it on authorizes BB to borrow Computer Use from Codex Desktop
  installed on this Host and searches that Host for the signed runtime.
- Codex Desktop must be installed locally. BB does not copy or redistribute
  that proprietary runtime. If the signed app is missing, Computer Use stays
  unavailable.

## Worktree branch prefix

- `managedBranchPrefix` defaults to `thinkdeepwide/`. Set it with
  `tdw settings general managedBranchPrefix <prefix>`.
- ThinkDeepWide puts the prefix in front of every branch name it creates for a managed
  worktree or a new checkout branch, so the default gives
  `thinkdeepwide/fix-login-flow-thr_ab12cd34ef`. A stored upstream default of `bb/`
  is rewritten to `thinkdeepwide/`.
- A prefix does not need a trailing slash. `sawyer/wt-` gives
  `sawyer/wt-fix-login-flow-thr_ab12cd34ef`, and an empty prefix gives
  `fix-login-flow-thr_ab12cd34ef`.
- tdw rejects a prefix that cannot start a valid git branch name, such as one
  with a space or a leading `-`. The maximum length is 64 characters.
- The new prefix applies to branches tdw creates after the change. It does not
  rename an existing branch or worktree.

## Provider order and default

- `providerOrder` defaults to `[]`. Set it to a JSON array of provider IDs.
- `defaultProviderId` defaults to `null`. Set a provider ID or use `null` to
  clear it.

## Message edits

- The `editMessages` experiment defaults to true. It controls edits of
  eligible accepted root user messages.

## Provider session release

- BB releases restorable provider sessions after 30 idle minutes.
- Active turns, commands, agents, workflows, and monitors keep sessions loaded.

## Mobile app

- The `mobileApp` experiment defaults to false while the bb mobile app is in
  early access.
- Enable it with `tdw settings experiment mobileApp true`. It shows the
  **Add mobile device** card under Settings → Remote access.

## Changelog preview

- The `changelogPreview` experiment defaults to false.
- Enable it with `tdw settings experiment changelogPreview true` to show the
  latest release notes on Settings → Updates.

## Sidebar progressive disclosure

- The `sidebarProgressiveDisclosure` experiment defaults to false.
- Enable it with `tdw settings experiment sidebarProgressiveDisclosure true`.
- In **By project** and **By machine**, it shows the first five groups in the
  current sort order, keeps attention groups visible, and reveals ten more per
  **Show more** click. Revealed groups stay visible through activity and
  sort-order changes. **Manually** is unchanged.

## Timeline windowing

- The `timelineWindowing` experiment defaults to false.
- Enable it with `tdw settings experiment timelineWindowing true`.
- It keeps stable timeline wrappers while mounting only rows near the active
  main or nested detail scrollport.
