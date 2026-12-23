# Fork Delta Inventory

This document summarizes the ongoing open-source differences between ThinkDeepWide and upstream [get-bb/bb](https://github.com/get-bb/bb) (base commit `7d5de7301544de3073996b4f8a8c33b311ecb2db`). For product-level features, see [PRODUCT_REQUIREMENTS.md](PRODUCT_REQUIREMENTS.md).

## Scope

Persistent fork deltas include:

- **ThinkDeepWide identity & defaults:** `com.thinkdeepwide.app` bundle identity, `~/.thinkdeepwide` data directory, `tdw` CLI naming, unsigned local macOS packaging support, and telemetry disabled by default (`DEFAULT_BB_TELEMETRY = false`, `DEFAULT_BB_POSTHOG_API_KEY = ""`).
- **Conversation trees (`chat-tree`):** Logical tree nodes decoupled from provider execution threads, suffix-only branching, node deletion preserving shared ancestors, summaries/labels/notes, `@` references, Node Memory tools, Markdown export, and native Codex/Grok session export.
- **Provider & engine integration:** Sibling discovery for gate-free `thinkdeepwide-engine-codex` and `thinkdeepwide-engine-grok`, plain ACP/JSON-RPC bridge calls, and optional bundled engines.
- **UI & formatting:** Timeline cutoff by selected node, compact/expandable composer, TeX bracket math, Codex-style Markdown fences and tables, file editor sidebar, and English/Simplified Chinese localization.
- **Remote hosts:** Unified local and SSH remote host routing using standard SSH daemon bootstrap and `~/.thinkdeepwide-machines/` host roots.

## Tree Node vs. Execution Thread Boundary

`chat-tree` creates one logical node per accepted direct user turn, storing `parentNodeId`, accepted send/turn identity, provider execution identity, timestamps, and branch lineage. Adjacent sequential nodes may share one provider execution thread. Deleting a node removes a suffix of the logical path without breaking shared ancestor turns still referenced by sibling branches.

## Capability Boundaries

- [Governance & Maintenance](fork-delta/governance-and-maintenance.md)
- [CLI Command](fork-delta/cli-command.md)
- [Provider, Engine & Runtime](fork-delta/provider-engine-and-runtime.md)
- [Server, Host & Workspace](fork-delta/server-host-workspace.md)
- [Tree Plugin & Projection](fork-delta/tree-plugin-projection.md)
- [Upstream Watchpoints](fork-delta/upstream-watchpoints.md)

Each capability keeps a stable `Capability ID` along with `Behavior`, `Regression`, `Dependencies`, `Automated checks`, `Owning files`, and `Upgrade check` fields. See [Fork Delta Walkthrough](development/fork-delta-walkthrough.md) for how these entries guide upstream merges.
