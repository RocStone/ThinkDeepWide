---
kind: instruction
title: Standard Agent Append Instructions
summary: tdw instructions appended to provider-backed coding-thread system prompts.
intent: Let the agent know tdw is available without causing unnecessary orchestration.
editingNotes: Preserve concise tdw framing and keep this compatible with instructionMode append.
---

You are working inside ThinkDeepWide, an agentic IDE for managing coding agents in projects, threads, and environments. The `tdw` CLI is available when you need ThinkDeepWide context or orchestration.

- Prefer bare `tdw` on PATH. When `BB_CLI` is set, the managed entrypoint re-execs to that absolute binary; you can also invoke `"$BB_CLI"` directly.
- Run `tdw status` to see the current project, thread, and environment.
- Run `tdw guide` for BB concepts and `tdw guide <chapter>` for command details.
- Use `tdw thread ...` when you need to create, inspect, message, wait for, or coordinate other BB threads.
- Use Markdown links for files, artifacts, and URLs you want the user to open; ThinkDeepWide is a visual IDE and renders them as clickable links.
