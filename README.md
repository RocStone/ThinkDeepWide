# ThinkDeepWide

ThinkDeepWide is an open-source, MIT-licensed desktop and web workbench for branching AI coding conversations into navigable trees. It is built on top of [get-bb/bb](https://github.com/get-bb/bb) (MIT License) and keeps a clean upstream base at commit `7d5de7301544de3073996b4f8a8c33b311ecb2db`.

Currently verified platforms are macOS Desktop and Linux x86_64 SSH hosts. Native Windows foundations exist in the repository but have not been verified end-to-end on Windows hardware.

Telemetry is disabled by default (`DEFAULT_BB_TELEMETRY = false`, `DEFAULT_BB_POSTHOG_API_KEY = ""`).

## Key Features

- **Branching conversation trees:** Continue from any historical node to run concurrent branches while separating logical tree nodes from underlying provider execution threads.
- **Reference-backed lineage:** Child executions store only their own suffix and reference the exact ancestor truncation point.
- **Node knowledge & memory:** Automatic summaries, editable labels and notes, explicit cross-node `@` references, and bounded Node Memory tools for agents.
- **Export workflows:** Copy the selected root-to-node Markdown path, export a whole tree without duplicating shared ancestors, or export native Codex/Grok sessions.
- **Unified host routing:** Drive local and SSH remote hosts through a single Server and Host Daemon architecture.
- **Local-first & open source:** No account login, licensing gate, or commercial runtime required to build or run from source.

## Repository Layout

This repository contains the desktop app, web UI, server, host daemon, CLI, built-in plugins, and developer tooling:

| Path | Description |
| --- | --- |
| `apps/app`, `apps/server`, `apps/host-daemon`, `apps/desktop`, `apps/cli` | Core workbench application, server, host daemon, Electron shell, and `tdw` CLI |
| `packages/` | Shared contracts, database schema (`packages/db`), config (`packages/config`), runtime, and SDK |
| `plugins/` | Built-in plugins including `chat-tree` and provider adapters |
| `engines/` | Instructions for building companion Codex and Grok engines |
| `docs/` | Architecture, product specifications, reference docs, and contributor guides |
| `website/` | Bilingual static website (EN `/` + ZH `/zh/`), Privacy Policy, GitHub Releases download card, and optional release-update subscription UI |
| `cloud/` | Optional, self-hostable Cloudflare Workers + D1 + AWS SES/SNS release-update email subscription service (opt-in only; not required by the desktop app) |

## Companion Engines

Modified, capability-gate-free engines live in sibling repositories:

| Engine | Repository | Runtime Entry |
| --- | --- | --- |
| Codex | [RocStone/thinkdeepwide-engine-codex](https://github.com/RocStone/thinkdeepwide-engine-codex) | `codex-app-server` |
| Grok | [RocStone/thinkdeepwide-engine-grok](https://github.com/RocStone/thinkdeepwide-engine-grok) | `xai-grok-pager agent stdio` |

The launcher automatically discovers sibling checkouts at `../thinkdeepwide-engine-codex` and `../thinkdeepwide-engine-grok`. You can override binary paths at runtime with `BB_CODEX_APP_SERVER_PATH` and `BB_GROK_CLI_PATH`. See [engines/README.md](engines/README.md) for build instructions.

Users authenticate providers directly with their own credentials. Never commit or copy `auth.json`, API keys, or session databases.

## Getting Started from Source

Prerequisites:

- Git
- Node.js matching [`.nvmrc`](.nvmrc)
- pnpm matching `packageManager` in [`package.json`](package.json)

```bash
git clone https://github.com/RocStone/ThinkDeepWide.git
cd ThinkDeepWide
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run prepare
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm dev
```

On macOS, launch the development desktop shell against the shared checkout runtime:

```bash
scripts/bb-dev-app ensure --desktop
```

On Windows (experimental source foundation), run:

```powershell
node scripts/dev-node.mjs pnpm dev
node scripts/dev-node.mjs pnpm --filter @bb/desktop dev
```

## Local macOS Packaging (Unsigned / Ad-hoc)

You can build a local macOS app bundle without an Apple Developer ID certificate or notarization secrets. Bundled engines are optional; when omitted, the app falls back to `BB_CODEX_APP_SERVER_PATH`, `BB_GROK_CLI_PATH`, or `PATH`.

```bash
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm exec turbo run build --filter=bb-app --filter=@bb/desktop
CSC_IDENTITY_AUTO_DISCOVERY=false COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node node apps/desktop/scripts/run-electron-builder.mjs --mac --dir --arm64 --publish never
```

Packaged desktop identity uses `com.thinkdeepwide.app` (with `.dev` and `.nightly` suffixes for dev and nightly channels). User data lives under `~/.thinkdeepwide` (`~/.thinkdeepwide-dev` and `~/.thinkdeepwide-nightly` for dev/nightly).

## Verification Commands

```bash
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run build
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run typecheck
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run lint
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run test
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run test:integration
node scripts/check-docs.mjs
```

## Documentation & Contributing

- Documentation index: [docs/README.md](docs/README.md)
- Contributing guide: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security policy: [SECURITY.md](SECURITY.md)
- Architecture overview: [docs/thinkdeepwide-architecture.md](docs/thinkdeepwide-architecture.md)
- Release changelog: [CHANGELOG.md](CHANGELOG.md)
- Upstream changelog: [UPSTREAM_CHANGELOG.md](UPSTREAM_CHANGELOG.md)

## License & Attribution

ThinkDeepWide is released under the [MIT License](LICENSE). Original work is copyright Michael Yong (`get-bb/bb`); ThinkDeepWide modifications are copyright ThinkDeepWide Contributors.
