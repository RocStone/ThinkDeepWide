# Documentation Index

Start at [README.md](../README.md) for product overview and setup, or [AGENTS.md](../AGENTS.md) for contributor and agent entry points. This index links every active document in `docs/`.

## Navigation

| Topic | Documents |
| --- | --- |
| Product & requirements | [Product Requirements](PRODUCT_REQUIREMENTS.md), [Upstream bb Vision](requirements/vision.md) |
| Architecture & glossary | [Architecture Index](thinkdeepwide-architecture.md), [Glossary](architecture/glossary.md), [Repository Map](architecture/repository.md), [Foundations & Ownership](architecture/foundations-and-ownership.md), [bb System](architecture/bb-system.md), [Lifecycle Diagrams](architecture/lifecycle-diagrams.md), [Node Memory](architecture/node-memory.md), [Tree UI](architecture/tree-ui.md), [ADR 0001](adr/0001-tree-node-is-a-conversation-point.md) |
| Engines & lineage | [Engine Setup](../engines/README.md), [Codex App Server Boundary](architecture/codex-app-server.md), [Modified Engine & Lineage](architecture/modified-engine-and-lineage.md), [Compatibility Gate Contract](architecture/compatibility-gate-contract.md), [Codex Manifest](ENGINE_BUILD_MANIFEST.yaml), [Grok Manifest](GROK_ENGINE_BUILD_MANIFEST.yaml) |
| Configuration & usage | [Configuration Reference](reference/configuration.md), [Platform Support](reference/platform-support.md), [Multiple Devices](guides/multiple-devices.md), [Worktrees](guides/worktrees.md) |
| Plugins & provider APIs | [Provider Plugin API](reference/provider-plugin-api.md), [Provider Bridge Protocol](reference/provider-bridge-protocol.md), [Plugin API Audit](reference/plugin-api-audit.md) |
| Fork maintenance | [Fork Delta](FORK_DELTA.md), [Upstream Sync](UPSTREAM_SYNC.md), [Fork Delta Walkthrough](development/fork-delta-walkthrough.md) |
| Contributor & agent guides | [Product & Fork](agent/product-and-fork.md), [Code](agent/code.md), [UI](agent/ui.md), [Build & Test](agent/build-test.md), [Change Workflow](agent/change-workflow.md), [Test Workflow](agent/test-workflow.md), [Debug & QA](agent/debug-qa.md) |
| Development references | [Debugging & QA](development/debugging-and-qa.md), [UI Performance](development/ui-performance.md), [Chat Tree Film Replay](development/chat-tree-film-replay.md), [Code Review](development/code-review.md), [CLI Guide & Skill](development/cli-guide-and-skill.md), [Filing Issues](development/filing-issues.md) |

## Requirements Sub-documents

- [Product Scope & Acceptance](requirements/product-scope-and-acceptance.md)
- [TreeView & Navigation](requirements/treeview-and-navigation.md)
- [Timeline, Composer & Branching](requirements/timeline-composer-and-branching.md)
- [Execution History & Cache Lineage](requirements/execution-history-and-cache-lineage.md)
- [Node Metadata & Memory](requirements/node-metadata-and-memory.md)
- [Cache, Token & Diagnostics](requirements/cache-token-and-diagnostics.md)
- [Hosts, Files & Preview](requirements/hosts-files-and-preview.md)
- [Codex Controls & Attention](requirements/codex-controls-and-attention.md)
- [Computer Use & Automation](requirements/computer-use-and-automation.md)
- [i18n, Accessibility & Visual Recovery](requirements/i18n-accessibility-visual-recovery.md)

## Fork Delta Sub-documents

- [Governance & Maintenance](fork-delta/governance-and-maintenance.md)
- [CLI Command](fork-delta/cli-command.md)
- [Provider, Engine & Runtime](fork-delta/provider-engine-and-runtime.md)
- [Server, Host & Workspace](fork-delta/server-host-workspace.md)
- [Tree Plugin & Projection](fork-delta/tree-plugin-projection.md)
- [Upstream Watchpoints](fork-delta/upstream-watchpoints.md)

## Keeping Documentation Updated

Update the relevant document in the same commit whenever user-visible behavior, configuration, or architecture changes. Run `node scripts/check-docs.mjs` to ensure zero broken local links and that every file under `docs/` remains reachable from `README.md`, `AGENTS.md`, or `docs/README.md`.
