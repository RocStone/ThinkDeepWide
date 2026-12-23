# Product Requirements Overview

ThinkDeepWide is an open-source desktop and web workbench built on top of [get-bb/bb](https://github.com/get-bb/bb) (MIT License). It organizes linear AI coding conversations into navigable, branching conversation trees across local and SSH remote hosts.

- Product name: **ThinkDeepWide** (CLI command: `tdw`, bundle ID: `com.thinkdeepwide.app`).
- Default telemetry: disabled (`DEFAULT_BB_TELEMETRY = false`, `DEFAULT_BB_POSTHOG_API_KEY = ""`).
- Commercial accounts, billing, trials, capability gates, and proprietary distribution pipelines are excluded from this open-source release.

## Verified Platforms

- **macOS Desktop** (`darwin`/`arm64`): local development and unsigned/ad-hoc packaging supported.
- **Linux x86_64 SSH hosts**: remote Host Daemon bootstrap and engine execution supported.
- **Windows (native)**: source foundations (Node entrypoint, platform detection, terminal shell selection, engine binary discovery, desktop build config) exist in the repo, but end-to-end Windows native verification has not been completed.

See [Platform Support](reference/platform-support.md) for details.

## Core Capabilities

| Area | Summary | Requirement Reference |
| --- | --- | --- |
| Projects, workspaces & top-level threads | Manage repositories, checkouts/worktrees, and visible top-level threads across local and SSH hosts. | [Hosts, Files & Preview](requirements/hosts-files-and-preview.md) |
| Logical conversation trees | Every direct user turn creates a persistent tree node decoupled from underlying provider execution threads. | [TreeView & Navigation](requirements/treeview-and-navigation.md) |
| Branching & concurrent execution | Continue from any historical node to run isolated concurrent branches with suffix-only execution history. | [Execution History & Cache Lineage](requirements/execution-history-and-cache-lineage.md) |
| Timeline, composer & exports | Formal conversation rendering with Markdown/LaTeX, Rewind, root-to-node Markdown copy, whole-tree export, and native Codex/Grok session export. | [Timeline, Composer & Branching](requirements/timeline-composer-and-branching.md) |
| Node metadata & memory | Non-blocking summaries, editable labels and notes, explicit cross-node `@` references, and bounded Node Memory tools for agents. | [Node Metadata & Memory](requirements/node-metadata-and-memory.md) |
| Token, cache & diagnostics | Separate main-turn, selected-path, and auxiliary usage projections with explicit missing vs. zero states. | [Cache, Token & Diagnostics](requirements/cache-token-and-diagnostics.md) |
| Controls, MCP & attention | Goal controls, MCP OAuth status and reload, skill browsing/installation, notifications, and sub-agent inspection. | [Codex Controls & Attention](requirements/codex-controls-and-attention.md) |
| Computer Use & automation | Host-local, user-authorized automation adapters with audit boundaries and workflow scheduling. | [Computer Use & Automation](requirements/computer-use-and-automation.md) |
| i18n, accessibility & visual recovery | English and Simplified Chinese UI, keyboard navigation, themes, and responsive recovery states. | [i18n, Accessibility & Visual Recovery](requirements/i18n-accessibility-visual-recovery.md) |

See [Product Scope & Acceptance](requirements/product-scope-and-acceptance.md) for acceptance boundaries and [Upstream bb Vision](requirements/vision.md) for inherited upstream context.
