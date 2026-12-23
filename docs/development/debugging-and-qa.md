# 调试与 QA

- `scripts/dev-node pnpm dev` 会打印当前 frontend URL、Server API URL、Host daemon 端口、数据目录和日志目录；开发端口不应假定为固定值。
- `scripts/dev-node pnpm start:worktree` 构建生产产物，并从 checkout 专属 dev server URL 提供优化后的 App bundle，同时保留同一开发数据目录和确定的 Server／Host-daemon 端口；它没有 Vite dev server 或热重载。
- `scripts/dev-node pnpm start:worktree-remote` 是 `start:worktree` 的可信网络变体，会绑定所有 IPv4 接口。
- 打包 App 默认 Server／frontend 为 `:38886`、Host daemon 为 `:38887`、正式版数据目录为 `~/.thinkdeepwide/`、日志在 `~/.thinkdeepwide/logs/`。
- URL 中的实体 ID（`proj_*`、`thr_*`）是主键。直接在活动数据目录查询，例如 `sqlite3 <data>/bb.db "SELECT * FROM threads WHERE id = 'thr_xxx';"`。
- API 路由位于 `/api/v1/`，例如 `GET /api/v1/threads/:id`；以 `curl` 请求 Server API 可区分前端与 Server 问题。
- 用 CLI 查看状态：`scripts/dev-node pnpm tdw thread show <id>`、`scripts/dev-node pnpm tdw project list`、`scripts/dev-node pnpm tdw status`。源码开发实例使用 `scripts/dev-node pnpm tdw:dev`。

## 本地开发 QA 启动器

在 desktop dev App 验证改动或从此 checkout 协助 QA 时使用 `scripts/bb-dev-app`：

- `pnpm dev:status` runs `scripts/bb-dev-app status` to print the active branch, Node runtime, dev URLs, data dir, and logs.
- `scripts/bb-dev-app current` restarts the dev server on the current branch.
- Source `pnpm dev` and `scripts/bb-dev-app` use `~/.thinkdeepwide` for sessions, the same directory as the packaged app, and discover `~/.thinkdeepwide-legacy` when the new directory is absent. Electron user data and the named desktop binary stay in `~/.thinkdeepwide-dev/<instance>/`. `--isolated-data` is the escape hatch to the checkout-only database. `BB_DEV_DATA_DIR` still overrides the Server data dir.
- macOS 正式版与 Dev 按数据目录复用同一个后台。后台地址由先启动的一方决定，后启动的 Dev 只运行自己的 Vite 页面，实际 Server/Host 地址以 `pnpm dev` 输出为准；源码 Server 也提供已构建的正式前端。修改 Server/Host 源码时，先核对当前后台是否来自源码；连接安装包后台的 Dev 不会热更新安装包里的服务代码。
- 正式版启动的后台独立运行，退出一个 Desktop 只释放该客户端连接；最后一个客户端退出后约 1.5 秒停止后台。Dev 启动的源码服务由启动器管理，退出 Dev 窗口不停止它；`dev:stop` 或重启源码服务会影响所有连接的窗口。不要把停止开发后台当成关闭一个窗口。
- 本机复用协议版本为 1，协调地址由真实数据目录的 SHA-256 派生到 loopback 端口 53000–62999；不同数据目录或协议不匹配时拒绝复用，不猜测、不停止其他服务。进程退出由操作系统释放端口，不需要删除陈旧锁。已运行的旧版后台没有协调入口时，升级前先正常停止一次。
- `scripts/bb-dev-app ensure` starts only the pieces that are not already running. The macOS `ThinkDeepWide Dev.app` launcher uses `ensure --desktop`.
- `scripts/bb-dev-app main` fetches `origin/main`, fast-forwards `main`, and launches the dev server from this checkout.
- `scripts/bb-dev-app branch <branch>` switches to a local branch, or creates it from `origin/<branch>`, then launches the dev server.
- `pnpm dev:stop` runs `scripts/bb-dev-app stop` to stop the launcher-managed dev server and desktop.
- `scripts/bb-dev-app logs dev` and `scripts/bb-dev-app logs desktop` follow logs.

默认启动器只启动 dev server（web frontend、Server、Host daemon）并打印 URL，不打开浏览器。以 `--open` 启动后打开浏览器；以 `--desktop`（例如 `scripts/bb-dev-app current --desktop`）再启动 Electron desktop shell，用于必须验证真实 Electron 的交互。优先复用或 `ensure --desktop`，不要只为观察改动重启用户窗口。

### 新增工作区模块后的 Vite 解析失败

若日常 Dev 报 `Failed to resolve import`，先核对消费包的 workspace 依赖链接、目标源文件和 `exports`，再读取实际报错模块的开发 HTTP 响应。2026-09-15 曾出现长期运行的 Vite 返回 `app-surface.ts` 500，但同服务直接读取 `native-send-fetch.ts` 为 200；刷新 Vite 后该导入与 `native-send-error` 均正常。不能用类型检查通过推断现有开发页面已恢复，也不要关闭错误浮层。

确认源文件与依赖声明齐全且问题只在现有 Vite 状态后，可在本 checkout 执行 `touch apps/app/vite.dev.config.ts`，触发 Vite 自己重启和依赖重新优化。此操作不改文件内容，不需要冷重启 Desktop、Server 或 Host。操作后检查日志出现 `server restarted`、原失败模块返回 200，并在实际浏览器中确认页面渲染、没有导入错误。只有新增模块或依赖变更确实出现这个问题时才使用；真实缺文件或错误导出需要修其源码。证据见 Vite 开发恢复记录。

Node/pnpm/turbo: `scripts/dev-node …`. This product uses Node 26.

A bb connect shared-port URL is a different browser origin from localhost. If
QA through that URL needs the browser-local host daemon, restart the dev app
with the share origin configured after exposing its app port:

```bash
BB_APP_URL=https://<handle>--<app-port>.getbb.app scripts/bb-dev-app current
```

The port remains stable for the checkout, so the existing share continues to
work after the restart. The host daemon intentionally rejects remote origins
that are not configured; otherwise any webpage could drive its local editor
API.

Branch switches intentionally keep dirty work in this checkout; git will stop if a local file would be overwritten. Set `BB_DEV_APP_STASH_DIRTY=1` for a one-off launch that stashes first.

对 dev instance 做 CLI QA 前，先运行 `eval "$(scripts/bb-dev-app env)"`。它设定 `BB_SERVER_URL`、`BB_HOST_DAEMON_PORT` 和 `BB_PROJECT_ID=proj_personal`，避免 `scripts/dev-node pnpm tdw:dev ...` 意外指向打包 App。

Do not use `gpt-6-astra` or any Astra model. Diagnostic smoke uses `gpt-5.6-luna`. `tdw thread spawn` without `--machine` uses the project's only source Host; a project with sources on more than one machine requires `--machine`.

模型 smoke 使用 live skill 和现有 Gate 的隔离/清理入口；不要向 `env` 默认的个人项目发送测试消息。

## Desktop 数据隔离与启动验证

账号双窗口 QA 的独立超时清理与未解决的 Electron 退出边界见2026-09-15 账号退出诊断。`smoke-account.mjs` 仅结束自己的 POSIX 进程组；超时仍失败，不能用强制清理代替自然退出验收。

macOS GUI 测试必须保留真实 `HOME`。不要把 `HOME` 指向临时工作区来模拟新用户：这会改变系统用户目录环境，并能触发 Keychain Not Found 系统提示。应用数据用显式 `BB_DATA_DIR`、Electron `--user-data-dir` 和对应 Provider 的会话目录分别隔离；只有在测试认证时才访问所需账号。

首次导入流程使用显式源/目标目录参数。运行 `scripts/dev-node node apps/desktop/scripts/smoke-production-data-dialog.mjs <live-workspace>`，其中工作区由 `scripts/live-workspace create` 创建。入口先核对 `HOME` 与系统用户目录一致，否则在启动 Electron 前拒绝运行。测试在隐藏的真实 Electron 窗口中点击 HTML 按钮，保存导入与重试页面截图，覆盖取消、Escape、关闭、空白、导入及重复进入；不启动 Provider，也不修改个人数据。测试专用 `--use-mock-keychain`／`--password-store=basic` 仅用于这个无账号场景，不能带入正式启动器或作为真实认证验收证据。完成后保存脱敏结果，再使用 `scripts/live-workspace rm` 清理。

正式包启动回归使用 `scripts/dev-node node apps/desktop/scripts/smoke-packaged-startup.mjs <app-bundle> <live-workspace>`。它在隐藏窗口中运行真实 Server 和前端，检查冷启动、第二客户端自动复用、刷新、启动客户端退出后后台保留、最后客户端退出后后台停止及重新启动；另外验证前端资源失效时 HTTP 返回503。测试只移动自己复制的应用资源并在清理时恢复，保持真实 `HOME`，不发送模型请求。正式版没有诊断设置本身即符合隐藏规则，不要求旧开发设置仍存在。旧 `smoke:packaged` 的桥接检查不能代替这些路径。页面断言通过 renderer CDP 直接读取；失败时保留页面与窗口诊断。2026-09-09 启动与品牌验收中的 Connect 选择页和恢复按钮属于旧行为，不能作为当前共享后台的预期；该旧恢复页不在当前脚本的通过声明内。

打包器会拒绝清理仍有进程引用的输出目录。验证需要保留旧实例时，使用 `--config.directories.output=<独立目录>`，不要为了构建而结束用户的实例；打包输出也不应作为长期安装位置，日常运行使用 `/Applications/ThinkDeepWide.app`。

当前共享后台包的结果见2026-09-17 本机更新验收：正常安装与菜单退出已验证，但隔离脚本最后客户端退出超时仍未解决。不得将正常菜单退出的成功推广为整份调试脚本通过。

如果出现意外系统弹窗，停止并清理该次 GUI 测试，先定位环境前提，不反复重启，也不点击重置钥匙串。必要原生操作无法由脚本和 Computer Use 完成时，按工作流暂停并明确请求用户集中协助。

## 记录 Provider Bridge 流量

Export `BB_PROVIDER_BRIDGE_RECORD_DIR` before you start the dev app and every
provider bridge records its runtime and provider wires as NDJSON:

```bash
BB_PROVIDER_BRIDGE_RECORD_DIR=$HOME/.bb/provider-recordings/raw scripts/bb-dev-app current
eval "$(scripts/bb-dev-app env)"
ls ~/.bb/provider-recordings/raw/codex/
```

The layout is `<dir>/<providerId>/<threadId>/<direction>.ndjson`, plus a
`_process` scope for lines that belong to no thread. See
[provider-bridge-protocol.md](../reference/provider-bridge-protocol.md), "Record mode",
for the entry format. Raw recordings can contain secrets and absolute paths.
Run `node scripts/provider-recordings/redact.mjs <raw-dir> <out-dir>` before
you share one, and never commit a raw recording.

To compare two checkouts' bridges on the committed recordings, run
`pnpm parity --old <checkout> --new . [--provider <id>] [--cell <name>]`.
Each leg replays every cell through its own bridge, assembler, and timeline
projection; the run prints a PASS/FAIL line per cell with event and row
counts and exits non-zero on any diff outside
`packages/provider-bridge-protocol/recordings/parity-allowlist.json`.

## 性能 fixture 数据库

Use `pnpm seed:perf` to fill a dev database with a large, realistic fixture:
many projects, ~1,200 threads, and ~400k event rows with production-like
payloads. Use it to reproduce performance problems that only appear at scale.

- Start the dev app once first (`scripts/bb-dev-app current`), then stop it and
  seed. The fixture then attaches to the real local host, so agents still run.
- By default the command seeds this checkout's dev data dir. Pass
  `--data-dir <path>` for another target. The command refuses to touch `~/.bb`.
- Scale flags: `--projects`, `--threads`, `--events`, `--seed`. `--reset`
  deletes the database file first. Without `--reset` the fixture appends.
- Example: `pnpm seed:perf -- --reset --events 400000`.

## Provider 语料

只在验证生产历史投影或语料性能时读取 [语料命令与比较规则](../../scripts/provider-corpus/README.md)。
入口为 `scripts/provider-corpus/snapshot-rows.sh compare`；脚本执行 Turbo 并生成结果摘要。
真实语料和原始记录不提交，更新基线和 allowlist 的权限条件由该命令文档负责。

## 本地 Cloud

Run the Cloud dashboard and Connect worker against one local D1 database:

```bash
pnpm cloud:dev
```

The command applies migrations and prints the dashboard URL. Create a local
email/password account, claim a handle, create a pairing code, and run the
displayed `tdw connect` command against a bb started with `pnpm dev`. The same
worktree-specific local origin serves the dashboard at `bb.localhost` and
routes `<handle>.bb.localhost` through the Connect worker. Email/password auth
is enabled only for this loopback workflow; production remains GitHub-only.
`pnpm dev` automatically sets `BB_DEV_CONNECT_BASE_URL` to that worktree's
local Cloud origin. While the bb is unpaired, Settings → Installed plugins → Connect
therefore opens the local dashboard and a pasted code redeems locally. An
explicit `tdw connect --server ...` or `--base-url ...` still wins, so the dev bb
can still pair with getbb.app.
Local machine enrollment follows the same origin: local `http:` server URLs
produce `ws:` machine tunnels and `http:` share URLs, while non-local machine
enrollment remains HTTPS-only.

Ctrl-C stops the local services. Local D1 state is kept under
`.wrangler/cloud-dev`.

## Provider 字面量 ratchet（G1）

`node scripts/check-provider-literal-ratchet.mjs` counts provider-_id_ literals
(`"codex"`, `"claude-code"`, `"acp-…"`, `providerId === "…"`, `isAcpProviderId`, …)
in core (everything outside `plugins/provider-*` and `examples/`) and compares a
per-file count against `scripts/provider-literal-baseline.json`. Ordinary changes may only reduce
the count. Existing fork capabilities require a per-file `baseExceptions` entry with an exact count,
a registered Capability ID, a real Fork Delta evidence file, and an allowlist reason, owner, and
removal condition. An ordinary allowlist cannot bypass the baseline comparison. New provider-id
branches still require local verification and review. When you remove literals, regenerate the
baseline with `--write` and commit it so the reduction is recorded. `--list` prints every hit. When the baseline reaches zero, delete
it and the guard. This is guardrail G1 of the provider-plugin migration
(the provider-plugin API design (docs/reference/provider-plugin-api.md, added by the v3 contract PR; overview at https://get-bb.github.io/reports/design/provider-plugin-api.html)).
