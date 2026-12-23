# bb-app (Workspace Package)

> This workspace package is marked `"private": true` in the ThinkDeepWide open-source repository so it is never accidentally published under the upstream `bb-app` npm package name. For setup, development, packaging, and companion engines, see the [ThinkDeepWide README](../../README.md).

This package bundles the compiled ThinkDeepWide server, web app, host daemon, and `tdw` CLI into a single local runtime layout used by `@bb/desktop` and local source runs.

## Common Scripts

From the repository root:

```bash
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm exec turbo run build --filter=bb-app
```

For configuration keys, provider authentication, and multi-device usage, see:

- [Configuration reference](../../docs/reference/configuration.md)
- [Platform support](../../docs/reference/platform-support.md)
- [Multiple devices guide](../../docs/guides/multiple-devices.md)
- [Worktrees guide](../../docs/guides/worktrees.md)
