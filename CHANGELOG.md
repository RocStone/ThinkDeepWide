# Changelog

All notable changes to the open-source ThinkDeepWide repository are documented here.
Earlier upstream history inherited from `get-bb/bb` is archived in [UPSTREAM_CHANGELOG.md](UPSTREAM_CHANGELOG.md).

## 0.42.6

### Initial open-source release

- Built on upstream [`get-bb/bb`](https://github.com/get-bb/bb) at commit `7d5de7301544de3073996b4f8a8c33b311ecb2db`.
- Adds the ThinkDeepWide branching conversation tree (`chat-tree`), reference-backed execution lineage, node summaries/labels/notes/references, Node Memory search tools, and Markdown/native-session export.
- Supports local macOS Desktop and Linux x86_64 SSH hosts with sibling engine discovery for gate-free `thinkdeepwide-engine-codex` and `thinkdeepwide-engine-grok`.
- Removes commercial account, billing, trial, capability-gate, and proprietary release-distribution subsystems.
- Defaults telemetry off (`DEFAULT_BB_TELEMETRY = false`, `DEFAULT_BB_POSTHOG_API_KEY = ""`).
- Switches desktop packaging identifier to `com.thinkdeepwide.app` and allows unsigned/ad-hoc local macOS builds (`CSC_IDENTITY_AUTO_DISCOVERY=false`).
