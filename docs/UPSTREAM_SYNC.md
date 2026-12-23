# Upstream Sync

This repository is based cleanly on [get-bb/bb](https://github.com/get-bb/bb) at commit `7d5de7301544de3073996b4f8a8c33b311ecb2db`, with `upstream` configured as read-only (`pushurl = DISABLED`).

Never push to `get-bb/bb`, `openai/codex`, or `xai-org/grok-build`.

## Tracked Repositories

| Component | Upstream (read-only) | Companion Fork | Manifest |
| --- | --- | --- | --- |
| ThinkDeepWide App | `https://github.com/get-bb/bb` | `https://github.com/RocStone/ThinkDeepWide` | `package.json` |
| Codex App Server | `https://github.com/openai/codex` | `https://github.com/RocStone/thinkdeepwide-engine-codex` | [ENGINE_BUILD_MANIFEST.yaml](ENGINE_BUILD_MANIFEST.yaml) |
| Grok ACP Engine | `https://github.com/xai-org/grok-build` | `https://github.com/RocStone/thinkdeepwide-engine-grok` | [GROK_ENGINE_BUILD_MANIFEST.yaml](GROK_ENGINE_BUILD_MANIFEST.yaml) |

The official `codex` CLI is used only for login, version checks, schema inspection, and diagnostics. Do not patch the official CLI.

## Sync Workflow

1. Fetch upstream into a dedicated integration branch:

   ```bash
   git fetch upstream
   git checkout -b sync/upstream-<date>
   ```

2. Review [FORK_DELTA.md](FORK_DELTA.md) and its sub-documents to check every affected capability boundary before merging.
3. Run a three-way merge against the pinned upstream commit:

   ```bash
   git merge --no-commit --no-ff <upstream-commit>
   ```

4. Resolve conflicts while preserving:
   - MIT copyright notices in `LICENSE`.
   - Telemetry disabled by default (`DEFAULT_BB_TELEMETRY = false`, `DEFAULT_BB_POSTHOG_API_KEY = ""`).
   - Desktop bundle identity `com.thinkdeepwide.app` and unsigned local macOS build support.
   - Plain JSON-RPC / ACP provider bridges without capability-challenge gates.
   - Sibling engine discovery at `../thinkdeepwide-engine-codex` and `../thinkdeepwide-engine-grok`.
5. Run full verification:

   ```bash
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run prepare
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run build
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run typecheck
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run lint
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run test
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run test:integration
   node scripts/check-docs.mjs
   ```

6. Re-verify companion engines on both macOS and Linux x86_64 SSH hosts when updating engine pins.
