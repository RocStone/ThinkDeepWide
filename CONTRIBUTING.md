# Contributing to ThinkDeepWide

Thank you for contributing to ThinkDeepWide. This project is an open-source fork of [get-bb/bb](https://github.com/get-bb/bb) released under the MIT License.

## Development Setup

1. Install Git, Node.js matching [`.nvmrc`](.nvmrc), and pnpm matching [`package.json`](package.json).
2. Install dependencies and run workspace generators:

   ```bash
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run prepare
   ```

3. Start the development server:

   ```bash
   COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm dev
   ```

See [README.md](README.md) and [engines/README.md](engines/README.md) for optional companion engine setup and macOS packaging.

## Making Changes

- Keep changes focused and scoped to the issue or PR.
- Update relevant documentation in the same PR when user-visible behavior, configuration, or architecture changes (see [docs/README.md](docs/README.md)).
- Never commit secrets, API tokens, `auth.json` files, personal paths, or private session databases.
- Keep telemetry disabled by default.
- Preserve upstream MIT copyright notices in `LICENSE`.

## Verification Before Opening a Pull Request

Run the checks relevant to your change (full suite before larger refactors):

```bash
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run build
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run typecheck
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run lint
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 scripts/dev-node pnpm run test
node scripts/check-docs.mjs
```

## Issues and Pull Requests

- For bug reports and feature requests, please use the GitHub issue templates in `.github/ISSUE_TEMPLATE/`.
- Please include exact reproduction steps, OS/architecture, Node/pnpm versions, and which checks you ran (and did not run).
- Read [docs/development/filing-issues.md](docs/development/filing-issues.md) for tips on concise reports.
