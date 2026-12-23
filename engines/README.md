# Companion Engines

ThinkDeepWide integrates with two optional, gate-free companion engine repositories. Both are maintained separately from this repository; compiled binaries and provider credentials are never committed to Git.

| Engine | Repository | Runtime Entry |
| --- | --- | --- |
| Codex | [RocStone/thinkdeepwide-engine-codex](https://github.com/RocStone/thinkdeepwide-engine-codex) | `codex-app-server` |
| Grok | [RocStone/thinkdeepwide-engine-grok](https://github.com/RocStone/thinkdeepwide-engine-grok) | `xai-grok-pager agent stdio` |

Verified platforms are macOS (`arm64`) and Linux (`x86_64`). Windows `.exe` discovery exists in source, but Windows engine builds have not been verified end-to-end.

## Directory Layout

The development launcher automatically discovers sibling checkouts next to this repository:

```text
<projects>/
  ThinkDeepWide/
  thinkdeepwide-engine-codex/
  thinkdeepwide-engine-grok/
```

Clone the companion engines alongside `ThinkDeepWide`:

```bash
git clone https://github.com/RocStone/thinkdeepwide-engine-codex.git ../thinkdeepwide-engine-codex
git clone https://github.com/RocStone/thinkdeepwide-engine-grok.git ../thinkdeepwide-engine-grok
```

## Building Codex App Server

Inside `../thinkdeepwide-engine-codex/codex-rs/`:

```bash
cargo build -p codex-app-server --bin codex-app-server
```

For Linux `x86_64` release builds with V8 sandbox enabled, set `RUSTY_V8_ARCHIVE` and `RUSTY_V8_SRC_BINDING_PATH` to the matching `openai/codex` `rusty-v8-v<crate>` prebuilt archive (`ptrcomp_sandbox_release`). Only set `V8_FROM_SOURCE=1` if linking exceeds glibc 2.28.

Models that require Code Mode also expect the matching official `codex-code-mode-host` companion beside `codex-app-server`. Install it with:

```bash
node scripts/install-codex-code-mode-host.mjs --app-server-path <path-to-codex-app-server>
```

Keep the official `codex` CLI (`codexCliPath`) separate from `codexAppServerPath`. The official CLI handles login and diagnostics.

## Building Grok ACP Engine

Inside `../thinkdeepwide-engine-grok/`:

```bash
cargo build -p xai-grok-pager-bin --bin xai-grok-pager
```

## Runtime Configuration

Override auto-discovered paths with `BB_CODEX_APP_SERVER_PATH` and `BB_GROK_CLI_PATH` (see [Configuration Reference](../docs/reference/configuration.md)). On remote SSH hosts, install binaries matching the target OS and CPU architecture; never copy macOS binaries to Linux or Windows.

Build manifests documenting upstream base commits and runtime contracts live at:

- [docs/ENGINE_BUILD_MANIFEST.yaml](../docs/ENGINE_BUILD_MANIFEST.yaml)
- [docs/GROK_ENGINE_BUILD_MANIFEST.yaml](../docs/GROK_ENGINE_BUILD_MANIFEST.yaml)

Authenticate each provider directly using your own credentials. Never share or commit `auth.json`, personal configs, or session databases.
