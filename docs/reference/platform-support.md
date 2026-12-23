<!-- Diátaxis: reference -->

# Platform Support

## Current Support Matrix

| Platform | Status | Notes |
| --- | --- | --- |
| macOS Desktop (`arm64`) | Verified | Local dev shell (`scripts/bb-dev-app`) and unsigned/ad-hoc `.app` packaging (`CSC_IDENTITY_AUTO_DISCOVERY=false`). |
| Linux x86_64 SSH Host | Verified | Remote Host Daemon bootstrapped over standard SSH; companion engines discovered via host env or `PATH`. |
| Linux Desktop (`x64`) | Best-effort | AppImage build configuration inherited from upstream `get-bb/bb`. |
| Windows via WSL2 | Inherited upstream path | Run Node, pnpm, Git, and provider CLIs inside WSL2 with Linux paths. |
| Native Windows | Experimental foundation | Platform detection, PowerShell/CMD terminal selection, and `.exe` engine discovery exist in source; unverified end-to-end on Windows hardware. |
| Mobile (`apps/mobile`) | Inherited upstream client | Expo/React Native client connecting to a ThinkDeepWide Server; no store release. |

Node.js version is defined by `.nvmrc` and `package.json`. Install dependencies natively on each target OS and architecture; never copy `node_modules` across platforms.

## Data Directories & Identity

- Bundle ID: `com.thinkdeepwide.app` (dev: `com.thinkdeepwide.app.dev`, nightly: `com.thinkdeepwide.app.nightly`).
- Default data directory: `~/.thinkdeepwide` (dev isolated: `~/.thinkdeepwide-dev/<checkout-instance>/`, nightly: `~/.thinkdeepwide-nightly`).
- Remote SSH host daemon root: `~/.thinkdeepwide-machines/ssh-<hostId>`.
- Explicit `BB_DATA_DIR` always overrides defaults.

## Local macOS Packaging (Unsigned / Ad-hoc)

Local builds do not require an Apple Developer ID certificate, notarization secrets, or bundled engines:

```bash
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm exec turbo run build --filter=bb-app --filter=@bb/desktop
CSC_IDENTITY_AUTO_DISCOVERY=false COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node node apps/desktop/scripts/run-electron-builder.mjs --mac --dir --arm64 --publish never
```

Packaged app names are `ThinkDeepWide.app`, `ThinkDeepWide Dev.app`, and `ThinkDeepWide Nightly.app`. Companion engines are optional at build time; when omitted, the app discovers external binaries through `BB_CODEX_APP_SERVER_PATH`, `BB_GROK_CLI_PATH`, or `PATH`. Set `TDW_REQUIRE_MACOS_SIGNING=1` or `TDW_REQUIRE_BUNDLED_ENGINES=1` only when building signed/bundled release artifacts.

When opening an unsigned or unnotarized local build on macOS, approve it in System Settings → Privacy & Security → Open Anyway if prompted.

## Windows Development Foundation

On native Windows, run all commands through `scripts/dev-node.mjs` (or `scripts\dev-node.cmd`):

```powershell
node scripts/dev-node.mjs pnpm dev
node scripts/dev-node.mjs pnpm --filter @bb/desktop dev
```

Current implemented foundations include `win32` host identification (distinct from `wsl`), PowerShell/CMD terminal spawning, `.exe` engine path discovery, and `package:win` unpacked build configuration. Windows installers, signing, auto-update, POSIX hook equivalents, and full end-to-end runtime QA remain unverified.

## Dependency & Native Addon Policy

Native addons (`better-sqlite3`, `node-pty`, `@parcel/watcher`) are kept as runtime dependencies and compiled for the target host OS/architecture. If Node.js is upgraded, reinstall dependencies or run `npm rebuild better-sqlite3`.

Workspace conventions favor minimal cross-platform utilities: `cross-env`, `rimraf`, `cross-spawn`, and `open`.

## Setup Hooks & Line Endings

- Supported setup hook: POSIX `.bb-env-setup.sh`.
- Supported teardown hook: POSIX `.bb-env-teardown.sh`.
- Line endings are normalized to LF via [`.gitattributes`](../../.gitattributes).

## CI & Verification

GitHub Actions workflows under `.github/workflows/` run on standard GitHub-hosted runners (`ubuntu-latest`, `macos-15`):

- `ci.yml`: build, typecheck, lint, tests, and package smoke.
- `build-desktop.yml`: manual macOS/Linux desktop artifact build (unsigned macOS build supported when signing secrets are omitted).
- `version-lockstep.yml`: version lockstep checks.
