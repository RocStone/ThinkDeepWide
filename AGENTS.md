# AGENTS.md

ThinkDeepWide is an open-source fork of [get-bb/bb](https://github.com/get-bb/bb) (MIT License) that organizes linear agent sessions into branching conversation trees. Verified platforms are macOS Desktop and Linux x86_64 SSH hosts; native Windows foundations exist but are unverified on Windows hardware.

Read only the documents relevant to your current task instead of loading the entire `docs/` tree.

## Documentation Entry Points

- Documentation index: [docs/README.md](docs/README.md)
- Product overview: [docs/PRODUCT_REQUIREMENTS.md](docs/PRODUCT_REQUIREMENTS.md)
- Architecture overview: [docs/thinkdeepwide-architecture.md](docs/thinkdeepwide-architecture.md)
- Repository map: [docs/architecture/repository.md](docs/architecture/repository.md)
- Fork delta inventory: [docs/FORK_DELTA.md](docs/FORK_DELTA.md)
- Upstream sync process: [docs/UPSTREAM_SYNC.md](docs/UPSTREAM_SYNC.md)
- Companion engines: [engines/README.md](engines/README.md)

## Implementation Guidelines

| Area | Guide |
| --- | --- |
| Fork ownership and upstream sync | [docs/agent/product-and-fork.md](docs/agent/product-and-fork.md) |
| Types, contracts, server, host daemon, plugins, CLI, SQL | [docs/agent/code.md](docs/agent/code.md) |
| UI and accessibility | [docs/agent/ui.md](docs/agent/ui.md) |
| Builds, generators, and tests | [docs/agent/build-test.md](docs/agent/build-test.md) |
| Change scoping and verification tiers | [docs/agent/change-workflow.md](docs/agent/change-workflow.md), [docs/agent/test-workflow.md](docs/agent/test-workflow.md) |
| Local launcher and remote SSH debugging | [docs/agent/debug-qa.md](docs/agent/debug-qa.md) |

## Core Commands

- Always invoke Node, pnpm, and Turbo through `scripts/dev-node` (or `node scripts/dev-node.mjs` on Windows).
- Build, typecheck, lint, test: `scripts/dev-node pnpm run <build|typecheck|lint|test>`.
- Docs link check: `node scripts/check-docs.mjs`.
- Development desktop launcher (macOS/Linux): `scripts/bb-dev-app`.
- Do not push to `get-bb/bb`, `openai/codex`, or `xai-org/grok-build`.
