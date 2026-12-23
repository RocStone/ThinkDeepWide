# 产品与 fork

所有权、fork delta 或上游同步读本页。产品行为仍由[产品需求](../PRODUCT_REQUIREMENTS.md)和[架构](../thinkdeepwide-architecture.md)定义。

## 所有权

- bb 拥有 Logical Tree、Tree Node、导航、标签、任务状态和 plugin UI。
- Codex App Server 拥有执行 thread、Turn、审批、问题、工具、请求构造和原始 telemetry。
- OpenAI 拥有推理和提示缓存。
- Tree Node 共用选定 unmanaged Environment 与工作目录，不能每个 Node 创建 Git worktree。
- 用户主路径使用包内魔改 App Server 和应用内登录。官方 Codex CLI 仅开发对照、schema 与诊断，不是装上就能用的前提；不修改它，也不把它的版本当 Engine pin。

## Fork

- `get-bb/bb` 是只读的 `bb-official`，绝不向其 push。
- Modified Codex is `RocStone/thinkdeepwide-engine-codex`. Official `codex-official` is fetch-only.
- Modified Grok is `RocStone/thinkdeepwide-engine-grok`. Official `grok-official` is fetch-only.
- 优先 bb config／plugin surface，再用 fork 自有模块，最后才使用窄 extension point；只有已接受需求证明前三者不足时才改 bb core。
- Record every fork capability in [docs/FORK_DELTA.md](../FORK_DELTA.md). A new scanned file vs `bb-official/main` must land in an Owning files entry in the same change. Run `node scripts/check-fork-delta-coverage.mjs`. The script lists paths **this branch changed**. Official-only new files are not in that list. Do not add official bb features to the inventory.
- 不用的旧文件以 `git mv` 移进 `recycle-bin/` 并保留原相对路径；用户验收 App 后明确要求前不得清空。

## 上游同步

User saying「upstream sync」means update all three, on this Mac and on the SSH Host, or the work is not done: roc bb, modified Codex App Server, modified Grok. Linux Engine rebuilds on Linux SSH Host are part of the sync, not a later Gate. Follow [docs/UPSTREAM_SYNC.md](../UPSTREAM_SYNC.md). Before merging official bb, `node scripts/check-fork-delta-coverage.mjs` must print `fork-delta coverage ok`. Then prepare an uncommitted candidate with `node scripts/check-fork-delta-coverage.mjs --merge`. Resolve and stage conflicts, review changed baseline paths and every frozen capability, complete full local and required Mac/Linux SSH Host checks, use `--verify-merge`, commit that candidate and use `--finish-sync` before integrating into product main. Do not add a Stop hook that fails every turn.

When you change modified Codex or Grok source on this Mac, also rebuild and install the SSH Host engine for the same commit. Do not ask. The source is the same; the binaries are not.

## Skills

- `$develop-thinkdeepwide-fork` for modified Codex, launch paths, history/cache, Server/Host protocol, shared schema/domain, Plugin API, bb core, upstream compatibility, or final capability verification.
- `live validation checks` before real Desktop, Linux SSH Host, Provider Session, cache/recovery, or Compatibility Gate. Never point a Provider Session at this source checkout.
