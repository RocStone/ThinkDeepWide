# 配置参考

本页区分已打包的 bb-app 与本仓库源码实例。`npx bb-app` 会从 npm registry 取得上游包，不能作为 ThinkDeepWide 的启动、配置或验证入口。当前检出目录的开发实例从仓库根目录以 `scripts/bb-dev-app current` 启动，CLI 调用为 `scripts/dev-node pnpm tdw:dev -- <命令>`；命令必须在仓库根目录运行。

打包 ThinkDeepWide 的持久配置位于 `~/.thinkdeepwide/config.json`，Provider 环境值位于 `~/.thinkdeepwide/env.json`，客户端 SSH target 映射位于 `~/.thinkdeepwide/client.json`。源码 `pnpm dev` 默认与正式包共享 `~/.thinkdeepwide`；设置 `BB_DEV_USE_ISOLATED_DATA=1` 后才使用按 checkout 派生的 `~/.thinkdeepwide-dev/<checkout-instance>/`；官方 `~/.bb` 仍是上游 bb 的独立配置作用域。

对打包 bb-app，使用 `bb-app config` 写入非秘密配置；对当前源码实例，把示例开头替换为 `scripts/dev-node pnpm tdw:dev -- config`：

```bash
bb-app config set BB_APP_URL https://<machine>.<tailnet>.ts.net
bb-app config set BB_INFERENCE codex/gpt-5.6-luna
bb-app config set BB_INFERENCE_FALLBACK codex/gpt-5.5
bb-app config set BB_TRANSCRIPTION codex/gpt-transcribe
bb-app config list
bb-app config unset BB_APP_URL
bb-app config refresh
```

对打包 bb-app，使用 `bb-app env` 写入 Provider 凭据和 Provider 专属环境；源码实例相应使用 `scripts/dev-node pnpm tdw:dev -- env`：

```bash
bb-app env set OPENAI_API_KEY <key>
bb-app env list
bb-app env unset OPENAI_API_KEY
```

## 仓库 worktree hook

受管理 worktree 需要仓库初始化时，提交 `.bb-env-setup.sh`；ThinkDeepWide 删除该 worktree 前必须释放外部资源时，提交 `.bb-env-teardown.sh`。生命周期、环境、超时和失败契约见 [Worktrees, setup scripts, and teardown scripts](../guides/worktrees.md)。

`bb-app config list` 显示非秘密值。`bb-app env list` 会隐藏每个值，只显示 key 是否已设置。

Add machine 安装器还可能在 `config.json` 中与 `serverUrl` 一起保存 `machineCredential` 和 `connectMachineId`。该凭据是由 bb connect 管理的秘密：不能复制、编辑或提交。两个字段都会有意从 `bb-app config list` 省略。运行时，它们会以 `BB_CONNECT_MACHINE_CREDENTIAL` 和 `BB_CONNECT_MACHINE_ID` 传给独立 Host daemon 及其内置 `tdw` CLI。这些是安装器管理的传输细节，不是用户配置项；应重新添加机器，不能手工设置。

使用 `bb-app client ssh-target` 让本地 helper 能在本地编辑器中打开远程 ThinkDeepWide Server 的文件。SSH target 是本地执行 `ssh` 后可用的值，例如 `devbox`、`user@devbox`，或 `~/.ssh/config` 中的 `Host` entry：

```bash
bb-app client ssh-target set https://bb.example.test devbox --host-id host_abc
bb-app client ssh-target list
bb-app client ssh-target remove https://bb.example.test --host-id host_abc
```

Server 有多台机器时必须使用 `--host-id`，ID 从 `tdw machine list` 取得。`set` 时省略该参数可保留单机自动选择；`remove` 时省略则移除该 Server 的全部 mapping。

## SSH 机器

Settings → Machines → Add SSH host 和 `tdw ssh-connection` 会将 `~/.ssh/config` 的 Host alias 添加为以该 alias 命名的 Machine。它们既不是 join-code pairing，也不是 `bb-app client ssh-target` 的 editor mapping。

```bash
tdw ssh-connection list
tdw ssh-connection add Linux SSH Host
tdw ssh-connection restart Linux SSH Host
tdw ssh-connection disable Linux SSH Host
tdw ssh-connection enable Linux SSH Host
tdw ssh-connection remove Linux SSH Host --yes
tdw machine remove Linux SSH Host --yes
```

添加 alias 会创建 Machine、打开 reverse tunnel 并启动远程 Host daemon。启用连接立即返回，引擎安装在后台进行；Settings → Machines 显示阶段进度。机器名称是 alias（例如 `Linux SSH Host`），不是远程 hostname。移除机器会停止 tunnel、取消 Host 注册并删除该 Host 上的 ThinkDeepWide project record；远程磁盘文件仍保留。`--remote-port` 是在远程 `127.0.0.1` 上绑定、并转发到本 Server 的端口。省略时，Server 按 Host id 在 `42100-42999` 中选择端口，避免同一 login node 上两台 SSH 机器共用 `28634`。远程 daemon 将本 Server 的 host package 安装在 `~/.thinkdeepwide-machines/ssh-<hostId>`，并占用独立 loopback API port；它不使用共享 `~/.bb` lock 或 `38888`。同一 Host 的既有实例可从 `~/.thinkdeepwide-machines` 或旧 `~/.bb-machines` 原位读取，运行中的根目录不搬移。新连接会将 `provider-env` 写入当前 ThinkDeepWide 机器根，以取得 `BB_GROK_CLI_PATH` 等 Host-local Engine path。`--start-command` 可选，会在 tunnel 建立后通过 SSH 运行。状态文件为 `<data-dir>/runtime/ssh-connections/state.json`。

## 优先级

配置按下列顺序解析：

1. 显式 launcher flag，例如 `--data-dir`、`--server-port` 或 `--server-bind-host`。
2. 持久化的 `bb-app config`、`bb-app env` 和 client 值。
3. 当前 shell 的环境变量。
4. 内置默认值。

打包 app 应优先使用 `bb-app config`、`bb-app env` 和 launcher flag，而不是 shell variable。环境仍是内部与部署层；源码开发命令仍会加载 `.env` 文件。

BBE Engine isolation key 全部由 `bb-app config` 保存，且均为 Host-local：

| Key                           | 何时设置                | 用途                                                                                                                                            |
| ----------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `BB_CODEX_CLI_PATH`           | 使用自定义 Codex Engine | 完整 Codex CLI，负责登录、版本、schema、诊断和 fallback `app-server`。默认 `codex`。                                                            |
| `BB_CODEX_APP_SERVER_PATH`    | 可选覆盖                | 独立 Codex App Server。保持未设置时，launcher 使用同级 `thinkdeepwide-engine-codex` binary；SSH Host 使用该 Host 的 `engines/codex-app-server`。 |
| `BB_CODEX_SESSION_STATE_HOME` | 可选 Host 覆盖          | 仅 BBE 的 Codex Session，默认 `<BB_DATA_DIR>/runtime/codex/session-state`。绝不能指向官方 `CODEX_HOME`。                                        |
| `BB_CODEX_SQLITE_HOME`        | NFS-backed Host 必需    | Host-local Codex SQLite database，必须留在本地文件系统。                                                                                        |
| `BB_GROK_CLI_PATH`            | 可选覆盖                | 修改版 Grok CLI。保持未设置时，launcher 使用同级 `thinkdeepwide-engine-grok` binary；SSH Host 使用该 Host 的 `engines/xai-grok-pager`。          |
| `BB_GROK_SESSION_STATE_HOME`  | 可选 Host 覆盖          | 仅 BBE 的 Grok session，默认 `<BB_DATA_DIR>/runtime/grok/session-state`。绝不能指向官方 `GROK_HOME`。                                           |

源码开发的 `pnpm dev` 自动注入 `BB_DEV_CONNECT_BASE_URL=http://bb.localhost:<worktree-cloud-port>`。Connect plugin 只有在 `NODE_ENV=development` 时接受这个 loopback origin，并且只将其作为未配对默认值。显式 `tdw connect --server ...` 或 `--base-url ...` 优先；打包／生产 ThinkDeepWide 仍默认使用 `https://getbb.app`。该值由 launcher 管理，不是 `bb-app config` setting。

`bb-app config` 写入 `~/.thinkdeepwide/config.json` 或 `bb-app env` 写入 `~/.thinkdeepwide/env.json` 后，会请求正在运行的本地 Server reload。ThinkDeepWide 未运行时，新值在下次启动时生效。若手动编辑文件，运行 `bb-app config refresh` 使正在运行的 Server 应用它们。

live reload 会应用 `BB_APP_URL`、`BB_INFERENCE`、`BB_INFERENCE_FALLBACK`、`BB_TRANSCRIPTION` 等 config key，以及 `OPENAI_API_KEY` 等明确在运行时读取的 env 值。如果把其中 config key 存到 `bb-app env`，它只会在启动时生效；需要 live change 时应使用 `bb-app config`。

`BB_LOG_LEVEL` 是 startup-only 的 `bb-app config` key。完整的 startup-only Server／launcher env entry 为：

- `BB_APP_SURFACE`、`BB_APP_URL`、`BB_DATA_DIR`、`BB_DEV_APP_PORT`、`BB_DEV_DATA_DIR`、`BB_DEV_USE_ISOLATED_DATA`、`BB_EXTERNAL_URL`
- `BB_HOST_DAEMON_PORT`、`BB_INFERENCE`、`BB_INFERENCE_FALLBACK`、`BB_INHERITED_SKILLS_ROOTS`
- `BB_LOG_LEVEL`、`BB_MANAGED_DEV_BUILTIN_PLUGIN_HOT_RELOAD`、`BB_MARKETPLACE_URL`、`BB_POSTHOG_API_KEY`、`BB_TELEMETRY`
- `BB_SERVER_BIND_HOST`、`BB_SERVER_PORT`、`BB_TRANSCRIPTION` 及全部 `BB_FF_*` feature flag

设置或取消其中某项仍会触发 reload，以应用其他待生效变更；运行中的进程会保留当前值。必须完整重启 launcher（`bb-app stop && bb-app start`）或重启 desktop app 才会应用。尤其是修改或取消 `BB_SERVER_BIND_HOST`，不会在重启前关闭已有的 `0.0.0.0` listener。

`bb-app config refresh` 也会提示 `config.json` 或 `env.json` 中存在的 startup-only key；这些值会在下一次完整重启时生效。

目标是非默认运行实例时，向 `bb-app config` 或 `bb-app env` 命令传入相同的 `--data-dir` 和 `--server-port`，使它们写入正确文件并刷新正确 Server。

## 停止运行中的 ThinkDeepWide

运行中的 `bb-app start` 会写入 `<dataDir>/bb-app-runtime.json`，退出时删除。该文件记录 launcher process id、Server URL、version、start time 和 ThinkDeepWide 的启动方式，不能编辑。

两个组件读取该文件：

- `bb-app stop` 停止拥有该数据目录的 ThinkDeepWide。若启动时不是默认 `~/.thinkdeepwide/`，必须传入相同的 `--data-dir`。
- macOS desktop app 在使用并非由它启动的 ThinkDeepWide 前会询问，并提供停止该副本的选项。

两者都会确认记录的 process 确实为 `bb-app` launcher 才发送 signal，因此 crash 留下的 stale file 不会停止无关进程。

## 常用 Key

| Key                     | 命令                                      | 何时设置             | 用途                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ----------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BB_APP_URL`            | `bb-app config`                           | 远程使用时可选       | 面向用户的 app URL，用于生成 link 和允许 browser origin。本地专用时留空。                                                                                                                                                                                                                                              |
| `BB_INFERENCE`          | `bb-app config`                           | 可选                 | Server 端 helper 的主模型，格式为 `<service>/<model>`。`<service>` 可是已加载 plugin 注册的 AI service（`tdw settings ai-services` 可列出；`codex` 由 codex plugin 提供，使用 Codex CLI 凭据，reasoning 优先 none，不支持时才 low），也可是 Server 用其 API key 直连的 pi-ai provider。默认 `codex/gpt-5.6-luna`。                            |
| `BB_INFERENCE_FALLBACK` | `bb-app config`                           | 可选                 | 主模型发生 transient timeout、rate limit 或 service-unavailable failure 后使用的 helper model。默认 `codex/gpt-5.5`。                                                                                                                                                                                             |
| `BB_TRANSCRIPTION`      | `bb-app config`                           | 可选                 | 语音转写模型，格式 `<service>/<model>`：可为 plugin 注册 AI service（装有 codex plugin 的 `codex`，音频最多 5MB），也可为有 `OPENAI_API_KEY` 的 `openai/<model>`。默认 `codex/gpt-transcribe`。                                                                                                                        |
| `BB_MARKETPLACE_URL`    | `bb-app env` 或环境                       | startup-only 测试    | 保留的 `bb-community` plugin marketplace manifest URL，默认 `https://getbb.app/marketplace/v2/marketplace.json`。默认 v2 请求返回 404 时 Server 请求 v1。设置另一 URL 可测试 catalog refresh；Server 对该 URL 不作 fallback。它只改变 `bb-community`，其他 marketplace 用 `tdw marketplace add` 添加。变更后重启 app。 |
| `BB_SERVER_URL`         | `bb-app config`                           | 远程 CLI／Host 使用  | 本机独立 `tdw` CLI 和 `host-daemon` 命令的 Server URL。未设置时 CLI 默认 `http://127.0.0.1:38886`。                                                                                                                                                                                                                    |
| `BB_SERVER_BIND_HOST`   | `bb-app env`、环境或 `--server-bind-host` | startup-only         | Server listener host。默认 `127.0.0.1`，只接受 `127.0.0.1` 或 `0.0.0.0`。持久化设置或取消后必须完整重启 launcher 或 desktop app；此前已有 `0.0.0.0` listener 仍暴露。这不是 `bb-app config` key。                                                                                                                      |
| `BB_SERVER_PORT`        | `bb-app env`、环境或 `--server-port`      | startup-only         | HTTP listener port，默认 `38886`。持久化设置或取消后必须完整重启 launcher 或 desktop app。                                                                                                                                                                                                                             |
| `BB_HOST_DAEMON_PORT`   | `bb-app env`、环境或 `--host-daemon-port` | startup-only         | 本地 host-daemon API port，默认 `38887`。持久化设置或取消后必须完整重启 launcher 或 desktop app。                                                                                                                                                                                                                      |
| `BB_LOG_LEVEL`          | `bb-app config`                           | startup-only 调试    | log level：`trace`、`debug`、`info`、`warn`、`error` 或 `fatal`。必须完整重启 launcher 或 desktop app。                                                                                                                                                                                                                |
| `OPENAI_API_KEY`        | `bb-app env`                              | 选择 OpenAI route 时 | 仅显式选择 `openai/gpt-4o-mini` 或 `openai/gpt-transcribe` 等 OpenAI provider route 时必需。                                                                                                                                                                                                                           |

Grok Thread 的节点 helper 和自动标题固定使用 `grok/grok-4.6`，备用 `grok/grok-4.5`，不读取全局 Codex 模型作为备用。节点 helper 的模型不可用、限流、服务暂不可用可触发一次备用；两次共享总时限，取消或结果不明的超时不重放。两家 Host 请求均优先 `none`，服务明确拒绝 `none` 才降为 `low`。

默认的 helper inference 和 voice transcription 使用 Host daemon 中的 Codex credentials。请在 Host 上运行 `<BB_CODEX_CLI_PATH> login`，未设置该路径时运行 `codex login`。两条启动路径只为了登录与配置共享 `CODEX_HOME`；BBE Session state 和 SQLite 使用上文隔离根目录。Grok 也只可为了登录与配置共享 `GROK_HOME`，其 BBE Grok session 使用 `BB_GROK_SESSION_STATE_HOME`。不要为 ChatGPT subscription path 设置 `OPENAI_API_KEY`；只有选择非-Codex provider route 才设置 Provider env key。

使用 ChatGPT subscription 登录时，`codex/` voice transcription 会向受 Cloudflare bot protection 保护的 `chatgpt.com` endpoint 发请求。一些网络会让 Cloudflare challenge 该请求；ThinkDeepWide 会重试，随后报告 “Voice transcription is temporarily unavailable”，并在 Server log 记录 Cloudflare challenge。经常发生时，改用 API key route：运行 `codex login --with-api-key`，或将 `BB_TRANSCRIPTION` 设为带 `OPENAI_API_KEY` 的 `openai/gpt-transcribe`。

Settings → Voice Input 的 microphone picker 仅作用于 client。它将选定 browser `MediaDevices` 的 device id 以 `bb.voiceInput.audioInputDeviceId` 存入 localStorage，不改变 `bb-app config` 或 Server 端 transcription model。

内置 Push notifications plugin 的 relay URL 由 `expoPushUrl` 控制，默认 `https://exp.host/--/api/v2/push/send`。运行 `tdw plugin config push-notifications set expoPushUrl <url>` 修改。plugin 发送消息时读取该值。互相独立的 `mobileEnabled`、`webEnabled`、`desktopEnabled` boolean 默认都是 true；例如运行 `tdw plugin config push-notifications set webEnabled false` 修改 web channel，其他 channel key 同理。web 与 desktop client 在 ThinkDeepWide tab 或 window 保持打开时接收 system notification；browser 要求 HTTPS 或 localhost 及每台设备的 notification permission。Settings → Push notifications 提供授权和测试控件。`tdw push-notifications test <web|desktop>` 向已连接且获授权的 client 广播测试，它不确认 OS 是否显示。

内置 Keep Awake plugin 只有一个自动保存的配置页面，包含 enable switch 和 all-or-selected host picker。启用后，它在选定 macOS Host 上执行 `/usr/bin/caffeinate -i -w <worker-pid>`，在 ThinkDeepWide 运行时阻止系统 idle sleep。它只阻止 idle sleep：合上 laptop lid 或手动选择 Sleep 仍会让 Mac 睡眠。可通过 Agent 或 terminal 配置：

```sh
tdw keep-awake status [--json]
tdw keep-awake enable [--json]
tdw keep-awake disable [--json]
tdw keep-awake hosts all
tdw keep-awake hosts <host-id>...
```

内置 Concurrency limit plugin 在 Extensions → Plugins 下有自动保存页面。全局 limit 默认 unlimited；每个 Host 默认 Auto，即每个可用 processor 一个 Thread。Host field 留空恢复 Auto，设置为 0 会暂停该 scope 的新工作。可通过 Agent 或 terminal 配置：

```sh
tdw concurrency-limit status [--json]
tdw concurrency-limit global [unlimited|<limit>] [--json]
tdw concurrency-limit host <host-id> [auto|<limit>] [--json]
```

Settings → General 的 “Show unhandled provider events” 会显示 ThinkDeepWide 尚未理解的原始 Provider 事件。打包版本默认关闭，因为诊断载荷很嘈杂；开发版本无论开关状态都会继续显示。用 `tdw settings general showUnhandledProviderEvents <true|false>` 设置持久化偏好。

Settings → General 的 “Default thread followup behavior” 选择器会在没有输入建议时改变当前 Thread 编辑器的快捷键。队列消息会等待并在 Agent 停止后运行；引导消息会在当前运行中送入 Agent。默认 “Queue”：Enter 排队，Command+Enter 引导；“Steer” 则交换两者：Enter 引导，Command+Enter 排队。排队中的消息也可以点击队列项上的立即发送按钮直接介入当前运行。用 `tdw settings general steerActiveThreadOnEnter <true|false>` 设置，其中 `true` 表示 “Steer”。

Settings → General 的 “Streamer mode” 会从全部模型列表隐藏 `~/.thinkdeepwide/config.json` 的每一项 `customModels`，包括网页／移动端选择器、`tdw provider models` 和 `sdk.providers.models`。屏幕共享前可打开，避免显示私有或早期访问模型标识。默认关闭。这些项仍保留在 `config.json`；Thread 明确指定隐藏模型时仍会用该模型运行。新 Thread 解析默认模型时仍保留完整列表，因此某个 Provider 即使只有自定义模型也能启动。编辑器中已保存的模型若被隐藏，会被视为不可用并回退到 Provider 默认模型；下次发送会记录该默认值，因此关闭 streamer mode 后须重新选择自定义模型。用 `tdw settings general streamerMode <true|false>` 设置。

Settings → General 的 “Worktree branch prefix” 为 ThinkDeepWide 创建的每个受管理 worktree 或新检出分支设置分支名前缀。默认 `thinkdeepwide/`，例如 `thinkdeepwide/fix-login-flow-thr_ab12cd34ef`。改为 `sawyer/` 可归入自己的命名空间；清空会生成无前缀的 `fix-login-flow-thr_ab12cd34ef`。ThinkDeepWide 会拒绝不能作为有效 git 分支名开头的前缀，例如含空格或以 `-` 开头的前缀，且前缀最多 64 个字符。它只作用于更改后新建的分支，不重命名已有分支或 worktree。已存的上游默认 `bb/` 会按兼容规则读出并改成 `thinkdeepwide/`。用 `tdw settings general managedBranchPrefix <prefix>` 设置。

Settings → General 的 “Computer Use” 授权 ThinkDeepWide 使用安装在该 Host 上的 Codex Desktop Computer Use 功能。默认关闭；打开后会在该 Host 搜索已登录的 Codex Desktop 运行时。Codex Desktop 必须安装在本机，ThinkDeepWide 不打包该运行时。用 `tdw settings general computerUseEnabled <true|false>` 设置。

Settings → Providers 按模型选择器顺序列出每个已注册 Agent Provider。上下移动 Provider 可改变顺序，并确定新 Thread 的默认值。两项都是持久化偏好：`providerOrder` 是排在选择器前面的 ID 列表（未列出的 ID 按 plugin 安装顺序排列；不存在已注册 Provider 的 ID 会被忽略）；`defaultProviderId` 是调用方和 Project 都未选择 Provider 时新 Thread 使用的 Provider（`null` 表示选择器顺序中的第一个可用 Provider）。用 `tdw settings general providerOrder '["claude-code","codex"]'` 和 `tdw settings general defaultProviderId claude-code`（或 `null`）设置。

每个 Provider 的专属选项都保存在其 plugin 中：Codex 的 memory 和 native subagent 位于 Codex Provider plugin；Claude Code 的 memory、native subagent、Workflow tool 和可选择的 idle process release 位于 Claude Code Provider plugin。idle process release 会在 Claude process 静止 30 秒后关闭它，同时保持 ThinkDeepWide Thread 可恢复；它在试运行期间默认关闭，并在下一次启动、恢复或执行 turn command 时生效。可像普通 plugin setting 一样读取和设置，例如 `tdw plugin config provider-claude-code set idleQueryReleaseEnabled true`。

ThinkDeepWide 运行 Claude Code 时，不会启动 Claude in Chrome browser tool，即使交互式 `claude` CLI 默认启用 Chrome。用 `tdw plugin config provider-claude-code set chromeEnabled true` 为 ThinkDeepWide Thread 启用后，ThinkDeepWide 会以 `--chrome` 启动 Claude Code。Host 需要 Claude in Chrome extension 和 claude.ai 登录；API-key session 仍关闭 Chrome。改动会在 Thread 下一次 turn 前重启其 Claude process，并保留对话。

未打开输入建议菜单时，Shift+Enter 插入换行。在粗指针触摸设备上，软件键盘的 Return 插入换行，发送按钮才会发送。iPadOS WebKit 还会为已连接的 Magic Keyboard 保留上文的 Enter 与 Command+Enter 快捷键。

## 键盘快捷键

`Mod+Shift+P` 打开快捷命令面板：输入可筛选，按 Enter 执行。它只列出适用于当前界面的命令、显示各命令快捷键，并优先列出最近执行的命令。数字快捷键组和相对循环命令仍可重新绑定，但不会列出；plugin 可在 “Plugins” 下添加自己的行。

Settings → Keyboard 用于编辑 app 命令快捷键。覆盖值保存在 Server 数据库，会实时应用到所有已连接窗口，并在重启后保留。重置快捷键会移除覆盖值，使后续 ThinkDeepWide release 仍可更新默认值；清空快捷键会明确禁用该命令。命令上下文和仅 native client 可用的限制由 Server 管理，不能编辑。两个 client 都支持的操作在 browser 和 desktop app 使用同一套解析后的快捷键，但 browser 仍可能在 ThinkDeepWide 收到前保留某些组合键。

`Mod` 在 macOS 表示 Command，在 Windows/Linux 表示 Control。数字 Thread/pane shortcut 遵循 Slack 的 browser-safe 约定：web 在 macOS 用 `Control+1…9`，在 Windows/Linux 用 `Ctrl+Shift+1…9`；desktop 使用 `Mod+1…9`。web alias 不会触碰 browser 原生 `Mod+1…9` tab switching。前后 Thread 在 desktop 使用 `Mod+Shift+[/]`，在 web 使用 `Control+Shift+[/]`。

“Show keyboard hints when holding CMD / Control” 默认开启。用 `tdw settings keyboard hints <true|false>` 设置；关闭只隐藏延迟出现的 shortcut badge，不禁用任何 shortcut。

| 区域      | 命令                                      | 默认值                            | 可用性                   |
| --------- | ----------------------------------------- | --------------------------------- | ------------------------ |
| Palette   | Quick palette                             | `Mod+Shift+P`                     | 全部 client              |
| Threads   | New thread                                | `Mod+N` / `Mod+Shift+O`           | Desktop / web            |
| Threads   | Search threads                            | `Mod+K`                           | 全部 client              |
| Threads   | Rename focused thread                     | 未分配                            | Thread view              |
| Threads   | Archive focused thread                    | 未分配                            | Thread view              |
| Threads   | Previous / next thread                    | 上述 surface 默认值               | Desktop / web            |
| Threads   | Open visible thread 1–9                   | 上述 platform 默认值              | Web / desktop            |
| Layout    | Previous / next chat pane                 | 未分配                            | split 时                 |
| Layout    | Focus chat pane 1–8                       | 上述 platform 默认值              | Split（web / desktop）   |
| Layout    | Maximize / restore chat pane              | `Mod+Shift+E`                     | split 时                 |
| Layout    | Close focused chat pane                   | `Mod+Shift+X`                     | split 时                 |
| Window    | New window                                | `Mod+Shift+N`                     | Desktop                  |
| Window    | Settings                                  | `Mod+,`                           | 全部 client              |
| Layout    | Toggle sidebar                            | `Mod+\`                           | 全部 client              |
| Panel     | New tab / close tab / toggle              | `Mod+T` / `Mod+W` / `Mod+J`       | 全部 client              |
| Workspace | Quick open file / toggle diff             | `Mod+P` / `Mod+D`                 | 全部 client              |
| Workspace | Open terminal                             | `Mod+Shift+Enter` / `Mod+Shift+T` | Web / desktop            |
| Workspace | Open in preferred app                     | `Mod+O`                           | 全部 client              |
| Composer  | Focus composer                            | `Mod+Shift+C`                     | 全部 client              |
| Composer  | Toggle model picker                       | `Mod+Shift+M`                     | 全部 client              |
| Composer  | Cycle model forward / backward            | `Alt+M` / `Alt+Shift+M`           | 全部 client              |
| Composer  | Cycle provider forward / backward         | `Alt+P` / `Alt+Shift+P`           | 全部 client              |
| Composer  | Cycle reasoning effort forward / backward | `Alt+T` / `Alt+Shift+T`           | 全部 client              |
| Browser   | Focus location / reload / find in page    | `Mod+L` / `Mod+R` / `Mod+F`       | Desktop embedded browser |
| Questions | Choose visible answer 1–9                 | `1` … `9`                         | question 打开时          |

循环命令在两个方向都会回绕。推理强度循环只按由低到高的规范等级顺序遍历当前模型支持的强度，不按 Provider 返回的顺序。循环快捷键只在当前编辑器或已打开的选择器中生效；其他可编辑控件仍保留 Option 组合字符输入。已配置的 app 快捷键在可编辑控件中优先；没有命令处理某个组合键时，控件保留原生行为。

desktop application menu 对 New Thread、New Window、New Tab、Close、Settings 使用同一套解析后的快捷键，没有单独的菜单快捷键配置。

`BB_SERVER_URL` 不改变完整 `bb-app` 启动时的本地监听地址。它用于需要指定已运行 Server 的命令，例如内置 `tdw` CLI 或独立 Host daemon。目标是默认本地打包 Server `http://127.0.0.1:38886` 时可省略；远程或非默认 Server 则应设置它。

## 客户端 SSH 目标

`~/.thinkdeepwide/client.json` 属于显示 UI 的本机。CLI 解析 remote Server 的 Host ID，并将 server/work-host 映射保存为本机可用的 SSH target；远程 Server 不读取该文件。

```json
{
  "servers": {
    "https://bb.example.test": {
      "hosts": { "host_abc": { "sshAuthority": "devbox" } }
    }
  }
}
```

远程 ThinkDeepWide page 要求 local helper 打开 work-host path 时，helper 用此 mapping 经 SSH 启动支持远程的 editor 与 terminal。没有 helper 的 browser 或 device 仍可使用 ThinkDeepWide，只是 local editor action 不可用。

## 自定义 ACP Agent

已知 ACP Agent 在其 CLI 已安装于 Host 时显示：`opencode` 在 PATH 且可运行 `opencode acp` 时提供 `acp-opencode`；`omp`（oh-my-pi）在 PATH 时提供 `acp-omp`；Hermes 的 `hermes` CLI 在 PATH 时提供 `acp-hermes-agent`；`acp-cursor` 始终列出。Grok 不经此路径重复出现：`grok` 始终指向 `BB_GROK_CLI_PATH` 配置的修改版 Engine。

在 ACP providers plugin 的 `customAgents` setting 中添加自定义 Agent；它保存 JSON array。app 中的位置是 Settings → Plugins → ACP providers 的 multi-line editor；CLI 为：

```bash
tdw plugin config provider-acp set customAgents '[
  {"id": "amp", "displayName": "Amp", "command": "amp", "args": ["acp"]}
]'
```

每项需要 `id`（小写字母、数字和 dash）、`displayName`、`command`。ThinkDeepWide 派生 provider id `acp-<id>`，Thread 使用过后不再改变。ThinkDeepWide 始终列出的 id（`cursor`）被保留；仅在 Agent 已安装时列出的 id（`opencode`、`omp`、`grok`、`hermes-agent`）不保留，因此同 id entry 会**替换** shipped Agent。替换 entry 除非自行设置，否则保留 shipped Agent 的 `nativeSkillRoots`；无论哪种情况，ThinkDeepWide 都继续列出该 Agent Host config 声明的 root（config directory、compat tree、configured path、plugin）。

可选 field：`args`、`env`、`cwd`、`modelCli`（CLI model 列出与选择）、`reasoningCli`（启动时 reasoning flag）、`nativeReasoning`（ACP `session/set_config_option` reasoning）、`nativeSkillRoots`（composer 中的 native skill，格式为 `{"user": [...], "project": [...]}` relative path；一项可为 path，也可为 `{"path": ..., "recursive": true, "ancestors": true}`，供会嵌套 skill 或从每个 ancestor directory 读取 skill 的 Agent 使用）、`permissionCli`（permission-mode 启动 flag）、`supportsManualCompaction`（仅 Agent 接受显式 compaction request 时设定，否则 ThinkDeepWide 隐藏 `/compact`）与 `dialect`（ThinkDeepWide 为 Agent 读取的 vendor side channel：`cursor`、`opencode`、`omp` 或 `grok`）。

改变立即生效：setting 改变时 plugin 会重新注册 provider，不需要 restart 或 `config refresh`。配置 Agent 的 command 属于本地代码执行，只能在 daemon 同机时工作。

### 已弃用的 `customAcpAgents` config array

ACP Agent 归 plugin 所有之前，自定义 Agent 存在 `~/.thinkdeepwide/config.json` 的 `customAcpAgents` 中。ThinkDeepWide 仍会**读取**该 array，以保持已有 Agent 工作；对每项写 deprecation warning，但永不写回。支持在 0.41 结束，应将每项移到上面的 `customAgents` setting。两种 shape 相同，唯独 setting 没有 `logo`：plugin 注册 provider 的 icon 是 Host glyph 或 plugin 自带 asset，因此配置 Agent 显示 generic tool glyph，读取旧 array 时 ThinkDeepWide 会丢弃该 field。同一 `id` 的 setting entry 优先于 config entry。

## 自定义模型

编辑 `~/.thinkdeepwide/config.json` 顶层的 `customModels` 可注册额外 model picker model，适用于 provider 接受但不列出的 model，例如非公开 preview id。该 list 没有 set/unset CLI：编辑 JSON 后运行 `bb-app config refresh` 或重启 ThinkDeepWide；`bb-app config list` 会打印这些 entry。源码实例改用 `scripts/dev-node pnpm tdw:dev -- config refresh`。

```json
{
  "customModels": [
    { "providerId": "claude-code", "model": "claude-example-preview" },
    {
      "providerId": "acp-my-agent",
      "model": "my-proxy/my-model",
      "displayName": "My Proxy Model"
    }
  ]
}
```

`providerId` 可以是内置 provider id（`codex`、`claude-code`、`pi`、`acp-cursor`），或任意 `acp-*` provider id：已安装 plugin provider（如 `acp-opencode`）或 custom ACP Agent 派生的 `acp-<id>`。`displayName` 可选；省略时 ThinkDeepWide 从 model id 派生 label。无效 entry 会记录 warning，但其余 config 仍保留。

每项会出现在 `tdw provider models <providerId>` 及 provider 自身 catalog 后的 model picker。model id 冲突时 provider catalog 优先。General 的 “Streamer mode”（`tdw settings general streamerMode true`）会隐藏所有这些 entry，直至再次关闭。

`customModels` 只让 id 可选择；provider 仍须接受它。`claude-code`、`codex` 等内置 provider 接受未列 id。ACP Agent 在 session start 经 protocol 收到 id，可以拒绝。OpenCode 会拒绝不在自身 catalog 的 model，因此不能在此固定 OpenCode model：应将 model 添加到 OpenCode config，ThinkDeepWide 会自动发现。

OpenCode 的 “agent”（build、plan 或 custom primary agent）是 session mode，不是 model，不应放在 `customModels`。ThinkDeepWide 不选择 OpenCode Agent；应在 OpenCode config 中设置默认 Agent。

## Agent 指令

ThinkDeepWide 会将 user-level 与 workspace-level Agent instruction 和 skills convention 一起注入每个 provider-backed Thread 的 system prompt。

跨 Project 的 user default：在 ThinkDeepWide data dir 创建 `AGENTS.md`：

```
<dataDir>/AGENTS.md
```

仓库专用指导：在 workspace root 创建 `.bb/AGENTS.md`：

```
<workspace>/.bb/AGENTS.md
```

provider session start 时，文件内容会追加到 ThinkDeepWide 标准 Agent instruction，因此不论哪个 provider 运行都适用。两个文件都存在时，先追加 `<dataDir>/AGENTS.md`，再追加 `<workspace>/.bb/AGENTS.md`。空文件或只含 whitespace 的文件视为不存在。

没有 Agent 会原生加载 `.bb/AGENTS.md`；provider 原生 instruction file（Claude Code 的 `CLAUDE.md`、Codex 的 repo-root `AGENTS.md`）仍只属于各 provider。ThinkDeepWide 自行读取并注入上列文件，因此要为每个 ThinkDeepWide Thread 提供相同 guidance 时使用它们。

## Skill

user-level tdw skill 位于 `<dataDir>/skills/<name>/SKILL.md`；打包 ThinkDeepWide 通常是 `~/.thinkdeepwide/skills`。Project skill 位于 `<workspace>/.bb/skills/<name>/SKILL.md`，会覆盖同名 user 或 built-in skill。运行中的 plugin 构成第三层：plugin 加载时，已安装 plugin 内每个 `skills/<name>/SKILL.md`（可由 manifest 的 `bb.skills` field 改位置）都会自动导入；它会被 Project/user skill 同名覆盖，同时覆盖 built-in skill。

在 **Extensions → Browse skills** 打开注册表条目后，可以直接安装该技能。安装目标始终是当前 Server 的 `bb-user` skill，即 `<dataDir>/skills/<name>/SKILL.md`；它不写入 Project skill 目录，也不安装到 Provider 自己的 skill root。安装成功后，详情显示“已安装”；重新打开或刷新 Browse skills 时仍根据同一 `bb-user` 安装记录显示该状态。**Extensions → My skills** 会列出该副本，并沿用既有的编辑和删除操作。删除后，Server 从 `bb-user` 目录移除该技能，下一次技能列表不再显示它。

ThinkDeepWide 会为每个 provider 的 `/` command menu 索引 native skill root。每个 provider plugin 声明 Agent 保存 skill 与 slash command 的位置，并在 Host 上解析只有该 machine/workspace 知道的情况（移动后的 config directory、已装 vendor plugin、config file entry）；ThinkDeepWide 自身不掌握 Agent layout。Skills page 与 `tdw skill list` 显示所有 plugin 声明或解析出 root 的 provider 的 native skill。下表列出 shipped plugin 的声明和解析：

| Provider     | User root                                                                                              | Project root                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Codex        | `~/.agents/skills`、`$CODEX_HOME/skills`                                                               | 从 repository root 到 current directory 的 `.agents/skills`，及 `.codex/skills`                   |
| Claude Code  | `$CLAUDE_CONFIG_DIR/skills` 或 `~/.claude/skills`，及 enabled plugin skill                             | 从 repository root 到 current directory 的 `.claude/skills`，及 enabled plugin skill              |
| Pi           | `~/.pi/agent/skills`、`~/.agents/skills`                                                               | 从 repository root 到 current directory 的 `.pi/skills`、`.agents/skills`                         |
| Cursor       | `~/.cursor/skills`、`~/.agents/skills`、`~/.claude/skills`、`~/.codex/skills`                          | workspace 中相同四个 root                                                                         |
| OpenCode     | `~/.config/opencode/skills`、`~/.claude/skills`、`~/.agents/skills`                                    | 从 repository root 到 current directory 的 `.opencode/skills`、`.claude/skills`、`.agents/skills` |
| omp          | active `~/.omp/.../agent` root 和支持的 Pi、Agents、Claude、Codex、OpenCode root                       | 从 repository root 到 current directory 的 `.omp/skills` 及支持的 compatibility root              |
| Grok Build   | `$GROK_HOME/skills` 或 `~/.grok/skills`，及 `~/.agents/skills`、`~/.claude/skills`、`~/.cursor/skills` | 从 repository root 到 current directory 的相同四个 root                                           |
| Hermes Agent | `$HERMES_HOME/skills` 或 `~/.hermes/skills`                                                            | 无                                                                                                |

存在该变量时，OpenCode 还使用 `$OPENCODE_CONFIG_DIR/skills`，Pi 与 omp 使用 `$PI_CODING_AGENT_DIR`。omp 还用 `$OMP_PROFILE` 或 `$PI_PROFILE` 选择 active profile root。Cursor 与 Hermes 可在 category directory 中组织 skill，ThinkDeepWide 会递归扫描这些 root。Pi setting/package 可添加 skill path；omp 从 YAML config 读取 `skills.customDirectories`；Hermes 从 `config.yaml` 读取 `skills.external_dirs`。

Grok 从 `config.toml` 的 `[skills].paths` 读取递归 path，也读取启用的 Grok 与 Claude-compatible plugin skill；其 Cursor/Claude compatibility root 服从相关 config/environment switch。

## 多机执行

Settings → Machines 可以注册、rename、remove machine；Project settings 可以在每台机器添加 path 或 clone source；创建 Thread 时可选择任何已注册且有可用 source 的 machine。CLI 对应为 `tdw machine list`、`tdw project create --machine <id-or-name> ...`、`tdw project source add --machine <id-or-name> ...`、`tdw thread spawn --machine <id-or-name> ...`。

多机执行独立于 browser access。Tailscale 与 bb connect 让另一浏览器访问 ThinkDeepWide Server；multi-machine support 则让该 Server 向非 primary Host daemon 调度任务。Settings → Machines 安装器可使用已配对 bb connect account 将 daemon 与其 CLI 路由回 Server；machine credential 仍按本文开头所述在本地管理。

每台 machine 有 permission ceiling（`maxPermissionMode`，默认 `full`）。Server 将该 machine 上每个 Thread 的 permission 解析到 ceiling 以内，因此配对 sandbox machine 可保持 Full Access，而个人 machine 可保持 Approve for me 或 Accept Edits。没有任何 mode 位于 ceiling 内的 provider 会在该 machine 上被拒绝。只有 owner session 可在 machine page 设置它（Settings → Machines → 该 machine；页面也显示其 Project、provider CLI、update state、rename/remove）；SDK 与 `tdw` CLI 有意不提供这一项，machine credential 会在 bb connect gate 与 Server 双方被拒绝。它保护的是 machine-to-machine 边界：已运行在 Server machine 上的 process 具备 数据目录 和 Server 本身，因此和 rename/remove machine 一样在此被信任为 owner。当前值可由 Host API 与 `tdw machine list --json` 读取。

machine 安装与 daemon protocol repair 都以所属 Server 为 distribution source：`/install/version` 报告 Server package/protocol，`/install/bb-app.tgz` 以 SHA-256 digest 与 strong ETag 提供其精确 host-only package。package 包含 daemon、worker、native dependency 与 bundled `tdw` CLI，不含 Server/web app。安装器验证 digest；其记录的 installed digest 得到 `304 Not Modified` 时跳过下载和 npm install。仅 package route 返回 404 才回退 npm registry。package 安装到 machine 的 ThinkDeepWide 数据目录，而不是 npm system-wide prefix，所以注册不需要 `sudo` 或全局 npm configuration。已安装 service 启用 `--auto-update`；从 launchd plist 或 systemd user unit 删除该 flag 并重新加载 service 可退出。更新只进入较新 Server protocol，失败使用持久化 exponential backoff（5 秒至 5 分钟）重试，且 daemon 从不降级。短暂失败后，Settings → Machines 与 `tdw machine retry-update <id-or-name>` 可跳过当前 backoff。

## Thread split

Thread split 启用 app multi-pane Thread view 及其 sidebar、menu、keyboard split control，最多八个 pane。edge placement 可创建至第八 pane；到达八 pane 后，用 edge placement 打开新 Thread 会替换 focused pane。每个 pane header 可临时 maximize pane，不 unmount 或 resize 底层 split tree；同一控件会精确恢复布局。maximization 随 focus 和新打开 pane 改变；关闭 maximized pane 会恢复其余布局；reload 后 split tree 与 maximized pane 都会恢复。compact viewport 显示普通 single-page surface，同时保留 desktop layout state。

它还通过 `tdw thread open <thread-id> --split right|down|left|top|replace` 与对应 SDK request 支持显式 split placement；通过 `tdw thread pane maximize|restore|toggle|spotlight|clear-spotlight [thread-id]` 与 `sdk.threads.paneAction({ threadId, action })` 支持 pane presentation control。pane action 只在目标 Thread 已在 multi-pane app window 打开时适用；response 会报告有多少 connected client 收到 broadcast。`spotlight` focus 目标 pane 并持续 dim 其他 pane；`clear-spotlight` focus 目标 pane 并持续恢复无 dim 的 split。

## Account Pooler（实验性）

内置 Account Pooler plugin 在新安装时关闭。它将非秘密 Claude/Codex account metadata 存在 plugin KV，将 quota observation 存在 plugin SQLite database，并将每个 account token 与 per-machine hub token 存在 `<data-dir>/plugins/account-pool/secrets/accounts/` 下 mode `0600` 的文件。启用并添加至少一个 account：

```sh
tdw plugin enable account-pool
tdw pool account add --provider claude --login
printf '%s\n' "$CLAUDE_AUTH_CODE" | tdw pool account login-complete --session <id> --code-stdin
tdw pool account add --provider codex --login
tdw pool account login-poll --session <id>
tdw pool account add --provider claude --import
tdw pool account add --provider codex --import
printf '%s\n' "$ANTHROPIC_API_KEY" | tdw pool account add --provider claude --api-key-stdin [--label <text>] [--priority <n>]
```

Claude 登录启动命令会创建十分钟的内存内 PKCE session，打印 browser authorization URL 和 session ID 后退出。登录完成后，将 Anthropic manual callback page 显示的代码通过该 session ID 管道传给 `account login-complete`。browser 可与 ThinkDeepWide Server 不在同一 machine，代码不会进入 process argument。Codex 登录命令会打印 ChatGPT device verification URL、一次性代码、session ID，以及等待授权完成或过期的 `account login-poll` 命令。Account Pooler plugin 设置页提供 **Sign in to Claude**、**Sign in to Codex**、Claude 导入、API-key、启用／禁用与移除控件。

CLI 导入路径读取 ThinkDeepWide Server Host 上的 Claude Code/Codex 登录信息。`--api-key-stdin` 从管道标准输入精确读取一个非空 key，是 Agent 默认的 API-key 输入方式。兼容写法 `--api-key <key>` 仍可用，但会将 secret 暴露在 process argument、shell history 和 Agent transcript 中。hub 会立即启动，新添加或启用的账户不需要 plugin reload 即可使用。

plugin 存在 secret file 可读且有效的已启用账户时，会自动为每台 Host 上的 Claude Code/Codex session 提供该 Provider 的 hub 路由和机器专属 secret token。Claude Code 另会收到 `ENABLE_TOOL_SEARCH=true`；Codex 会收到 `CODEX_OPENAI_BASE_URL` 与 secret `CODEX_POOL_AUTH_TOKEN`，ThinkDeepWide 在启动 `codex app-server` 时应用二者而不写入 `~/.codex/config.toml`。Claude Code 默认在 custom base URL 后关闭 tool search；hub 会原样转发 `tool_reference` block，因此该覆盖值使其保持开启。CLI 从不打印 token。plugin 启动时以及 `tdw pool status` 都会删除不再注册的机器对应 token file。状态会列出 token 创建／最后使用时间，以及机器没有可用本地 Claude 登录的最近路由 Thread。`tdw pool token rotate --machine <id-or-name>` 可轮换一台机器的 token；旧 token 保持有效十分钟，以便进行中的 request 排空。用 `tdw pool bypass <thread-id>` 绕过一条 Thread 的路由，用 `tdw pool bypass <thread-id> --off` 恢复。可用 `tdw pool account list|enable|disable|remove` 列出、启用、禁用、移除账户。Provider 路由独立持久化且默认开启；`tdw pool routing <claude|codex> --off` 停止为一个 Provider 提供 pool 环境和 health，省略 `--off` 则重新开启。

OAuth 账户在添加或启用时，以及空闲期间每五分钟，都会从 Anthropic usage endpoint 刷新配额。`account list` 增加 Anthropic 报告的模型家族配额列；JSON 状态在 `familyWeekly` 下给出利用率、重置时间、状态、观测时间，以及 `header` 或 `usage` 来源。请求会绕开其模型家族配额耗尽的账户，但不会因此为其他模型家族禁用该账户。导入和新登录的账户都保留 Anthropic account UUID；hub 会将现有 `metadata.user_id` 的账户部分对齐到所选账户。

三个由 plugin 保存的配置值控制路由：`switchThreshold` 是账户停止接收相应流量时的共享或请求模型家族配额比例，默认 `0.98`；`anthropicUpstreamBaseUrl` 默认 `https://api.anthropic.com`；`codexUpstreamBaseUrl` 默认 `https://chatgpt.com/backend-api/codex`。Codex 使用 hub 的 HTTP Responses/models 路由，并优先使用 WebSocket Responses 路由；hub 保持下游 WebSocket session 语义，同时用 HTTPS SSE 转发上游。两个 URL 仅供使用受控假上游服务的测试和 QA。检查或修改完整的 plugin KV 配置：

```sh
tdw pool config
tdw pool config set switchThreshold 0.98
tdw pool config set anthropicUpstreamBaseUrl http://127.0.0.1:9000
tdw pool config set codexUpstreamBaseUrl http://127.0.0.1:9001
```

从通过 `bb.settings` 保存这些值的旧 Account Pooler build 升级时，threshold 和两个仅 QA 的 upstream override 会重置为默认值；旧值不迁移。

## bb connect

`tdw connect --code <code> --server https://<handle>.getbb.app` 会为本 ThinkDeepWide Server 配对 `<handle>.getbb.app` 的浏览器访问地址（在 https://getbb.app 认领 handle 并复制命令）。remote access 由内置 **connect plugin**（`plugins/connect/`）管理：配对会兑换代码，并将长期凭据存入 plugin 的 KV 存储（`bb.db`）；plugin 的后台服务持有 connect tunnel，连接 gate、将中继请求代理到 Server 自身的 loopback（提供 SPA、`/api`、`/ws`），再以有上限的退避重连。只要 ThinkDeepWide Server 正在运行且 plugin 已启用，tunnel 就一直存在并在重启后重建；没有前台 client。本 fork 未将这一上游能力作为默认部署路线；不要在未安装当前 ThinkDeepWide package 的机器上使用 `npx -p bb-app@latest` 配对，因为它会取得上游包。应从当前检出目录运行 `scripts/dev-node pnpm tdw:dev -- connect …`，或使用该 Server 提供的已安装 host-only package 中的 `tdw`。

`tdw connect status` 显示 connect 状态和每个 share 的 Host/URL；`tdw connect off` 断开并清除配对。配对后，在 Thread 中执行 `tdw connect expose <port>` 会共享该 Thread 环境的已注册 Host。Server Host URL 保持 `https://<server-label>--<port>.getbb.app`；其他机器使用 `https://<machine-label>--<port>.getbb.app`，并直接代理到所属 daemon。Thread 外执行命令默认使用 Server Host；`--host <name-or-id>` 覆盖 Host 解析。访问需要 owner 的 getbb.app session，不是 public link。`tdw connect unexpose <port>`、`tdw connect shares` 使用相同 Host 解析并接受相同 `--host` 覆盖；JSON 行包含 `hostId`、`hostName`、`port`、`url`，`shares --json` 还包括解析出的 `host`。没有有效 Connect 注册的机器会快速失败，并提示先在 Settings → Machines 移除后重新添加。`tdw plugin disable connect` 会切断全部 remote access；`tdw plugin enable connect` 恢复。

Tunnel client 位于 `plugins/connect/`；CLI 命令会代理给 plugin，Settings → Connect 会调用 plugin RPC，包括 shared port。

### 配对上游 bb mobile app

上游 bb mobile app 经同一 connect 路径访问已配对 ThinkDeepWide Server。它注册为 connect **machine**，在 getbb.app account 上拥有独立且可单独撤销的 credential，与 Server pairing secret 不同；因此配对从 bb connect 开始，而不是从手机开始。app 正式可用前，两个配对入口都受 `mobileApp` experiment 控制（Settings → Experiments → **Mobile app**，或 `tdw settings experiment mobileApp true`）。connect plugin 每次调用都会从 `/system/config` 读取 experiment，因此切换无需 plugin reload：

- Settings → Remote access → **Add mobile device** 生成 one-time code，并显示 QR code、可复制文本和倒计时。
- `tdw connect machine-code` 打印同一 code、Server URL、connect apex、expiry；`tdw connect machine-code --json` 返回 `{code, serverUrl, apex, expiresAt}`（QR 编码这份 JSON）。

在 mobile app 扫描或输入 code。code 有效十分钟且只能使用一次。手机随后出现在 getbb.app dashboard machine list，可在那里撤销。每个 enrollment 占一个 account machine slot（desktop app、remote execution machine、phone 都计算在内），machine-limit error 需要先撤销未使用 device。两处入口都要求 experiment 已开、ThinkDeepWide 已配对（`tdw connect --code …`）且 connect plugin 启用；experiment 关闭时 panel 隐藏该 section，`tdw connect machine-code` 以 exit 1 并提示该 toggle。

## Experiment

在 Settings → Experiments 或通过 `tdw settings experiment <key> <true|false>` 改变 experimental surface。多数默认关闭；`editMessages` 默认开启，其 toggle 用于 opt-out。默认关闭的 `changelogPreview` 在 Settings → Updates 显示最新 release note 的 compact、可 dismiss card。`editMessages` 支持替换 Codex、Claude Code 或 Pi Thread 中符合条件且已接受的 root user message，包括 failed/incomplete turn；关闭会隐藏 editor。grouped multi-message request 尚不可编辑。打开 editor 不改变 history；Thread 正在运行时，提交会停止当前 turn，等待稳定后 atomically 替换该 message 及全部后续 turn，同时保留 workspace change。

`mobileApp` experiment 启用上游 bb mobile app 配对：Settings → Remote access 的 **Add mobile device** card 和 `tdw connect machine-code` command（见上节）。app 处于 early access 时它默认关闭。

ThinkDeepWide 在 provider session idle 30 分钟后释放可恢复 session；daemon 每五分钟检查一次。active turn、command、Agent、workflow、monitor 会保持 session loaded。

`sidebarProgressiveDisclosure` 默认关闭。处于 **By project** 和 **By machine** 时，它按当前 sort order 显示前五组，保持 attention group 可见，并且每次点击 **Show more** 再显示十组；已显示 group 会跨 activity/sort-order change 保持可见。**Manually** 不变。用 `tdw settings experiment sidebarProgressiveDisclosure <true|false>` 切换。

`timelineWindowing` 默认关闭。开启后，long timeline 与 large expanded timeline detail 保留稳定且保高的 wrapper，只 mount 其 active scrollport 附近的 row。用 `tdw settings experiment timelineWindowing <true|false>` 切换。

## Thread 时间线窗口

Thread timeline window 同时受 segment（user message）count 与 event count 限制。仅限制 segment 是很弱的工作量界限，因为一个 agentic turn 可以产生数千 event：21 条 user message、21k event 的 Thread 曾在每次 timeline request 都重投影完整 history。该 projection 同步执行，阻塞 Server event loop，也延迟 Host daemon 在每次 dynamic tool call 和每次注册 interactive request 前等待的 `/internal/session/events` endpoint；因此一条慢 Thread 会减慢 Host 上**所有** Thread 的 Agent work。

window 受 `BB_FF_TIMELINE_WINDOW_EVENT_BUDGET` event 限制（默认 1500），返回能容纳的完整 turn。向已加载 window 顶部滚动会自动加载旧 turn；不渲染 scroll body 的 surface，及某页加载失败后，保留手动 “Load older messages” button，使 broken fetch 按请求重试而不循环。所有内容仍可到达：pagination 仍遍历完整 history；head-state banner（goal、pending todo、running workflow、background command）由 Thread-scope lookup 而非扫描 window 取得，所以较窄 window 不会在 session 中丢失它们。

单个 turn 在**运行中**超过全部 budget 时会在 budget 处切断，因此观看极长 turn 每次更新只消耗 budget，向上滚动可加载前段。turn 完成后再次完整渲染，因为完成 turn 折叠为一个 summary row，不能由两个 page 各自拥有。因此 budget 约束 running turn 和 long Thread，不约束单个完成但过大的 turn。

将 budget 提得远高于默认值会恢复原来实际无界的行为；这是 Server start 的 operator escape hatch，不是 product setting。timeline build 超过 150ms 会以每 stage breakdown 记录 `Thread timeline build blocked the event loop`；event-loop stall 超过 500ms 会记录 `Event loop stalled`。两者均为 `info`，无需提高 `BB_LOG_LEVEL` 即可在 `~/.thinkdeepwide/logs/` 看见。

## Plugin

plugin 默认启用。包括 connect 在内的 builtin plugin 随 ThinkDeepWide 提供；user-installed plugin 来自 `tdw plugin install` 或 bundled official store。

plugin state 位于 data dir：

```
<dataDir>/plugins/<id>/data.db     每个 plugin 的 SQLite database
<dataDir>/plugins/<id>/secrets/    secret setting 与 plugin HTTP token
<dataDir>/plugins/<id>/logs/       `bb.log` 输出（plugin.log、JSONL、5MB 轮转；用 `tdw plugin logs <id>` 读取）
<dataDir>/plugins/git/, npm/       git:/npm: source 的 managed install
<dataDir>/marketplaces/staging/    git: marketplace refresh 读取 manifest 的临时 checkout；catalog 存入后立即删除
<dataDir>/skills-generated/        Server 生成的 skill（列出 plugin CLI command、注入 Agent Thread 的 plugin-commands skill）
```

ThinkDeepWide 的官方 plugin（GitHub、Docs、Memory、Tasks）内置于 app，从本地 bundled copy install，不经网络或 remote catalog。可用 `tdw plugin search` 或 Extensions → Plugins → Browse 发现；用户不能添加、删除或配置 bundled official plugin set。已安装 official plugin 固定为 bundled copy，随 ThinkDeepWide app release 更新。local path install 可直接使用 `tdw plugin install ./path` 或 `path:...`；direct `npm:`/`git:` install 仍支持。

marketplace catalog 与其验证过的 icon byte 存在 ThinkDeepWide database，不在 disk。`tdw marketplace add|list|refresh|remove` 和 Settings → Plugin marketplaces 管理它们；保留的 `bb-community` marketplace 来自 `BB_MARKETPLACE_URL`，不能添加或移除。添加 marketplace 不会安装 plugin；移除 marketplace 会保留其 installed plugin 作为 direct install。

### 多 plugin repository

一个 repository 可包含多个 plugin。每个 plugin directory 保留独立 `package.json` 与 ThinkDeepWide plugin manifest；repository root 可选 `.bb/plugins.json` collection manifest 为它们建立索引：

```json
{
  "$schema": "https://getbb.app/schemas/plugins.schema.json",
  "schemaVersion": 1,
  "name": "acme-plugins",
  "plugins": [
    { "name": "notes", "source": "./plugins/notes" },
    { "name": "status", "source": "./plugins/status" }
  ]
}
```

该文件严格校验：`schemaVersion` 必须为 `1`；name 必须匹配 `^[a-z0-9][a-z0-9-]*$`；unknown field 与 duplicate name 被拒绝；每个 `source` 必须是以 `./` 开始的 repository-relative directory，绝对 path、`..`、empty segment 与 repository root 本身均拒绝。文件无效会整体拒绝。manifest 只是索引，绝不覆盖 plugin identity、branding、entry point 或 engine range。

用 `tdw plugin install git:<url>[@<ref|semver-range>] --plugin <name>` 安装 repository 中一个 plugin（解析 collection entry），或用 `--subdirectory <relative-path>`（primitive，不需要 collection manifest）。两个 flag 都支持 `path:` source，且彼此互斥。同 repository/commit 的 install 共享一个 cached checkout，install record 保存 selected subdirectory，因此 `tdw plugin outdated`、`update`、rollback、`remove` 都按 plugin 作用。repository 有 collection manifest 而自身不是 plugin 时，未指定的 install 会被拒绝并列出 entry name。

### Plugin 更新

bundled builtin/official plugin 随 ThinkDeepWide app release 更新。direct `git:`/`npm:` install 的更新需手动应用：`tdw plugin outdated` 或 Plugins page “Check for updates” 读取 tracking source；`tdw plugin update <id>`、`tdw plugin update --all` 或 “Update x.y.z” pill 应用 compatible candidate。Server 还每六小时检查所有 installed plugin（任意 plugin 没有 recorded check，或最旧 check 超过六小时即触发首次／下一次；最多四个 plugin 并行）；手动检查会加入已在进行的 sweep。check 只记录可用版本，绝不 install 或运行 plugin code。没有 automatic update application 或 update audit feed。拒绝重新安装已经 installed 的 managed plugin，应使用 `tdw plugin update`。activation 前，ThinkDeepWide snapshot plugin database、Host-managed setting/storage/schedule、secret、registration；activation 失败会恢复 snapshot 并在 plugin 记录最新 failure，使其可显示为需要 attention。

### Provider retry plugin

内置 Provider retry plugin 在新安装时启用。turn 因报告 reset time 的 structured Codex/Claude Code subscription-window limit 失败时，它会把 turn queue 到窗口开启之后。它也以 exponential backoff 加 jitter 重试 structured provider overload。先前 output/tool activity 不阻止恢复。provider 已接受失败 input 时，core 发送 agent-only continuation；provider 在启动前拒绝 input 时，core 以 agent-only 重新发送原消息。在 Extensions → Plugins 或用 `tdw plugin disable provider-retry` 禁用。

它从不阻止 send。已记住 rate limit 只是 provider state 的过时视图，因此 plugin 不会据此拒绝 dispatch；提高 plan 或窗口提前开启后，下一次 send 会直接成功。代价是同一耗尽 subscription 的多条 Thread 都会先失败一次，然后各自安排 retry；jitter 使它们不在同一瞬间唤醒。overload retry 在 5–10 秒后开始，每失败一次 delay 加倍，并与 limit retry 共享总计五次 attempt cap。`maximumWait` 默认 `6 hours`，超过该范围的 reset 不安排 retry。可在 plugin setting 选 `24 hours` 或 `No limit`，或运行：

```bash
tdw plugin config provider-retry set maximumWait "24 hours"
```

pending retry 是 Thread 上的 queued row，不是 in-process timer，故重启后仍存在；composer 上方 queue card 会显示 reason/time，是唯一叙述等待的 surface。用 `tdw provider-retry status` 查看，在该 card 或 `tdw provider-retry cancel <thread-id>` 取消；用 `tdw provider-retry retry <thread-id>` 立即发送而不是等待。credit/spend-control exhaustion 这类没有时钟 reset 的 limit 不安排 retry，因为等待无效。

### Workflows plugin

内置 Workflows plugin 在新安装时关闭。在 Extensions → Plugins 或运行 `tdw plugin enable workflows` 启用。六个 setting 都是有边界 integer，可在 Extensions → Plugins 的 number input 中编辑，或用 `tdw plugin config workflows set <key> <value>`：

| Key                    |       默认 |            允许范围 | 行为                                        |
| ---------------------- | ---------: | ------------------: | ------------------------------------------- |
| `maxActiveRuns`        |        `4` |            `1`–`32` | plugin 内 concurrent run；变更即时生效。    |
| `maxConcurrentAgents`  |        `8` |            `1`–`64` | 单个 run 内 concurrent Agent call。         |
| `maxAgentCalls`        |      `100` |          `1`–`1000` | 单个 run 内 Agent call 总数。               |
| `totalRunTimeoutMs`    | `86400000` | `60000`–`604800000` | run 最大总时长，单位毫秒。                  |
| `retentionDays`        |        `7` |          `1`–`3650` | completed workflow data 的保留天数。        |
| `maxNotificationBytes` |    `16384` |     `1024`–`262144` | completion notification 的最大 UTF-8 大小。 |

除 `maxActiveRuns` 外的五项在每个新 run 创建时 snapshot。setting 改变不需要 plugin reload。

`tdw plugin install npm:<package>[@<version|tag|range>]` 要求 PATH 中有 `npm`，package 以 `--ignore-scripts` 安装。Git plugin 同样借助禁用 lifecycle script 的 npm，可能依赖 third-party package；ThinkDeepWide 随后构建其 Server/frontend bundle。`node_modules` 会保留，因为 dependency 可加载 bundling 无法 inline 的 data file。已提交 `dist/` 总会被 ThinkDeepWide 构建的 bundle 替换。dependency resolution/bundling 仅在 install/update-apply 运行；update check 只读取 manifest 后结束。省略 npm spec 时追踪最新 compatible stable release；range 在范围内追踪；dist-tag 追踪 tag；exact version 固定。bare HTTP(S) Git repository URL 或 `git:<url>[@<ref|semver-range>]` 要求 `git`：省略 ref 追踪 repository default branch，明确 branch 追踪其 head，tag/commit 固定。semver range（`git:<url>@^1.2.0`，或明确意图的 `@semver:<range>`）追踪 repository 的 `[<tag-prefix>]vX.Y.Z` release tag：ThinkDeepWide 安装 range 允许的最高 release，除非 range 指定否则排除 prerelease，记录 tag 与其所指 commit，并在 tag 后来移动时拒绝它。`--tag-prefix <prefix>` 用于多 plugin repository 中一个 plugin 的 tag range。bare range 若同时是 literal branch/tag name，install 失败并要求使用 `@semver:` 或 `@ref:`。local path install 原地注册 directory，永不删除。builtin plugin 用 `builtin:<name>`，除非被移除否则随 ThinkDeepWide 提供。managed（`git:`/`npm:`）install 会拒绝可选 `engines.bb`/`engines.bbPluginSdk` range 与运行 ThinkDeepWide/SDK 不匹配的 plugin，也拒绝 `dist/*.meta.json` plugin identity 与 package manifest 不匹配的 plugin；non-builtin source 派生 id 与 builtin name（automations、connect、custom-instructions、inline-vis、secrets、workflows）冲突也被拒绝。

`engines.bbPluginSdk` 是 floor，不是 ceiling。ThinkDeepWide 读取 range 允许的最低 version，在同一 major 内可用任何更高 SDK 运行 plugin，因此 `^0.4.1` 在 SDK 到 `0.4.3` 或更晚 `0.x` 后仍可工作。只有 plugin 要求比当前 ThinkDeepWide 提供的更新 SDK，或固定在不同 major，才不兼容。声明所需最旧 SDK（`>=0.4.3`）；breaking plugin API change 会提升 major。

同一 tracking intent 驱动 update：`tdw plugin outdated` 检查 compatible candidate（并报告被阻塞的不兼容较新 release）；`tdw plugin update <id>`／`tdw plugin update --all` 应用。update 不会扩大 pinned source intent；要选择其他 source intent，先 remove 再 install。development build（ThinkDeepWide `0.0.0`）不强制 `engines.bb`，并在 check result 标注。update confirmation 与 install 相同：full-trust code；`--yes` 可跳过；无 TTY 且未传 `--yes` 会拒绝。plugin 是在 ThinkDeepWide Server process 中运行的 full-trust code，可读取所有本地 ThinkDeepWide data，包括其他 plugin 的 secret。

## 启动参数

启动参数用于指定单次启动的细节。`scripts/bb-dev-app current` 只接受 `--open` 和 `--desktop`，不会把 Server 参数传下去；它会按当前检出目录派生隔离的数据目录和端口。若需指定数据目录或端口，应使用本仓库已经构建的 `bb-app` 可执行文件：

```bash
bb-app --data-dir ~/.thinkdeepwide-test --server-port 48886 --host-daemon-port 48887
```

不能以 `npx bb-app` 替代它，因为 npx 会下载 npm 上的上游包。

Server 默认监听 `127.0.0.1`。只有可信网络边界必须直接访问监听端口时，才设置 `--server-bind-host 0.0.0.0`（或 `BB_SERVER_BIND_HOST=0.0.0.0`）。公共 API 没有认证且允许命令执行、文件读取，因此绝不能把通配地址监听的 Server 暴露给不可信网络。只接受 `127.0.0.1` 和 `0.0.0.0` 两个监听地址；该仅启动时生效的设置不能通过 `bb-app config` 写入。

启动时的 `Server listening` 和 `app` 行显示实际监听地址。通配地址监听时显示 `http://0.0.0.0:<port>`，但 ThinkDeepWide 健康检查和同机 Host daemon 仍经 `127.0.0.1` 连接；这个本地连接不会缩小监听范围。`0.0.0.0` 仅暴露 IPv4 接口；ThinkDeepWide 当前不支持 IPv6 通配监听。

数据目录保存全部由 ThinkDeepWide 管理的状态：SQLite 数据库、日志、Host 身份、Thread 存储、自定义主题（`theme/`，包括可选的 Pierre／VS Code `pierre-dark.json`、`pierre-light.json`）及 plugin。ThinkDeepWide 打包 app 默认使用 `~/.thinkdeepwide/`；源码 `pnpm dev` 默认复用该目录，需要隔离时使用 `~/.thinkdeepwide-dev/<checkout-instance>/`；nightly 使用 `~/.thinkdeepwide-nightly/`。旧 `~/.thinkdeepwide-legacy`、`~/.chattree-dev` 和旧 nightly 目录仅作为兼容发现来源保留。将 `--data-dir` 指向其他目录，可让打包 app 的不同实例完全隔离。

默认端口被占用时，启动前指定端口：

```bash
bb-app --server-port 48886 --host-daemon-port 48887
```

Settings → Machines 安装器为每个已注册的独立 Host daemon 分配稳定的本地 API 端口，使其能与 desktop app 和注册到其他 Server 的 daemon 共存。新连接使用 `~/.thinkdeepwide-machines/host-daemon-ports/`；同一 Host 的既有 `~/.thinkdeepwide-machines/` 或 `~/.bb-machines/` 根目录可原位读取，正在运行的根目录不搬移。生成的命令需要明确端口时接受 `--host-daemon-port <port>`。

## 源码开发

仅源码开发时，`pnpm dev`、`pnpm start:worktree`、`pnpm start:worktree-remote`、`pnpm start` 会加载仓库根目录的 dotenv 层级。只有需要覆盖本文默认值时才添加仓库根目录 `.env`。

源码开发遵循标准 [dotenv-cli](https://github.com/entropitor/dotenv-cli) 层级。`scripts/bb-dev-app current` 为当前检出目录派生的 Server 端口并非固定 `38886`；运行 `scripts/bb-dev-app status` 查看实际 URL 与端口。`pnpm dev` 依次加载 `.env`、`.env.local`、`.env.development`、`.env.development.local`，再以检出目录路径派生的确定值覆盖实例选择参数：Server URL/端口、Host-daemon 本地 API 端口和 Vite 端口。源码 `BB_DATA_DIR` 默认是 `~/.thinkdeepwide`，与正式包共用会话；若新目录不存在，launcher/CLI 会发现旧产品目录并继续读取。设置 `BB_DEV_DATA_DIR` 或 `BB_DEV_USE_ISOLATED_DATA=1` 才使用 checkout 隔离目录 `~/.thinkdeepwide-dev/<checkout-instance>/`。SQLite 数据库路径始终由 `BB_DATA_DIR` 派生。主 Server 与 Vite app 默认只监听 loopback；显式 `BB_DEV_APP_HOST` 仍可覆盖 Vite 监听地址。使用 `BB_DEV_APP_HOST` 进行远程 HTTP 开发时，realtime update 还要求 `BB_SERVER_BIND_HOST=0.0.0.0`；Tailscale Serve 的 HTTPS 路径因 WebSocket 经 Vite proxy 转发而无需此项。

`pnpm start:worktree` 加载相同的 development dotenv 层级，使用同一套与检出目录绑定的数据目录、Server 端口和 Host-daemon 端口。它构建 production artifact，并由主 Server 提供 frontend bundle，因此没有独立 Vite listener 或 hot reload。该源码开发命令仍关闭 telemetry。它的数据目录、端口、继承的 skill、监听地址、没有 Vite 端口以及 telemetry policy，优先于该实例 `config.json` 或 `env.json` 中的冲突值。`pnpm start:worktree-remote` 应用相同策略，但把主 Server 监听在 `0.0.0.0`，供可信网络直接访问。API 没有认证且允许命令执行、文件读取，必须以 Tailscale 等可信网络边界和 Host firewall 保护端口。`pnpm start` 加载 `.env`、`.env.local`、`.env.production`、`.env.production.local`。

从源码进行 production startup 时，launcher 仍遵循打包 app 的策略，但直接读取 `apps/app`、`apps/server`、`apps/host-daemon` 的构建产物。`pnpm start:host-daemon` 继续运行打包入口 `packages/bb-app/dist/bb-app.js host-daemon`。仅用于源码的脚本不决定 production 端口或数据目录默认值。

`pnpm tdw`、`pnpm tdw:dev`、`pnpm reset` 等源码命令都经由 `@bb/scripts` 的轻量封装。封装会把 `NODE_ENV` 固定为预期模式，避免当前 Shell 的环境变量悄然改变 ThinkDeepWide 的目标。日常从当前检出目录调用 CLI 应使用 `scripts/dev-node pnpm tdw:dev -- <command>`；启动当前检出目录使用 `scripts/bb-dev-app current`。构建打包入口时，从仓库根目录运行 `scripts/dev-node pnpm turbo run build --filter=bb-app`。该 Turbo 任务会执行 `bb-app` 的 `node scripts/build.mjs`，生成 `packages/bb-app/dist/bb-app.js`，并保证相关 `@bb/app`、Server、Host 的构建产物已就绪。普通源码开发不需要构建这个包。

使用 `pnpm reset` 或 `pnpm reset:dev` 清理数据目录；它们只删除 ThinkDeepWide 管理的状态，不删除 Provider credential。

在 Host daemon 环境中设置 `BB_PROVIDER_BRIDGE_RECORD_DIR=<dir>` 会开启 bridge record mode：每个 provider bridge 会将跨 runtime/provider wire 的行，以 NDJSON 写到 `<dir>/<providerId>/<threadId>/`。它是默认关闭的 development/diagnostics 开关，不会传入 provider child。见 [provider-bridge-protocol.md](provider-bridge-protocol.md) 的 “Record mode” 和 [debugging-and-qa.md](../development/debugging-and-qa.md)。原始记录可能含 secret，分享前必须用 `scripts/provider-recordings/redact.mjs` 脱敏。
