# 基础与所有权

> 本页是权威二级文档。入口页把读者引到这里；把文字移出入口页不降低本页的产品权威性。

## 运行时所有权

```mermaid
flowchart LR
  UI["ThinkDeepWide Desktop/Web + Tree plugin"] --> BS["ThinkDeepWide Server"]
  BS --> DB["ThinkDeepWide SQLite + plugin data"]
  BS --> HD["ThinkDeepWide Host Daemon"]
  HD --> CA["Codex provider adapter"]
  CA --> AS["独立魔改 codex-app-server"]
  HD --> GA["Grok ACP adapter"]
  GA --> GS["魔改 grok agent stdio"]
  CLI["完整 Codex CLI"] --> AUTH["Codex 登录与诊断"]
  AS --> OA["OpenAI 推理和提示缓存后端"]
  GS --> XA["xAI 推理和提示缓存后端"]
  AS --> HOST["Mac 或 Linux SSH Host 文件与工具"]
  GS --> HOST
```

ThinkDeepWide Server 拥有产品策略和持久产品状态；Host Daemon 拥有 Host 本地进程、runtime session 与工作目录执行。ThinkDeepWide adapter 将产品命令和事件转换成 App Server JSON-RPC。Grok adapter 通过 ACP `agent stdio` 对接同级魔改 Engine，清单见 `docs/GROK_ENGINE_BUILD_MANIFEST.yaml`。两个 Engine 都不拥有 chat-tree UI 或产品策略，Grok TUI 不在范围内。

macOS 正式版与 Dev 按真实产品数据目录复用同一套 Server/Host；各自的窗口与浏览器存储独立，Dev 页面仍由 Vite 提供。正式版创建的后台由客户端连接租约维持，最后一个客户端退出后关闭；源码后台仍归开发启动器管理。

## 身份与生命周期

完整定义见[术语表](glossary.md)。以下说明这些身份的所有权与约束。

- **Logical Tree**：一个可见根 Task 拥有的 ThinkDeepWide 产品对象，汇集相关会话分支，但不是 Engine 缓存身份。
- **Tree Node**：一条已接受的直接用户提示及其用户可见会话点。它有产品 Node ID、`parentNodeId`、accepted-send／Turn 身份、所属 bb Thread ID 和 Provider Execution Thread ID。Working output、工具调用、审批、仅助手事件和 Turn 内 subagent 都不创建 Node。
- **root-to-node path**：从选中 Node 沿 `parentNodeId` 到根，再按根到选中节点排序得到的产品路径，包含选中 Node。每次选中时重新计算，分叉点可跨越执行所有权。
- **Execution branch**：可独立追加、恢复的执行路线。它把根到分叉点前缀作为 Provider context，却只拥有该路线产生的新后缀；多个连续 Node 可共用它。
- **bb Thread**：bb 的持久工作单元与事件流，一个 Thread 可含线性多个 Tree Node。manager Thread 或 Turn 内 subagent 不自动成为 Tree Node；`parentThreadId` 专用于 manager／delegation，普通 chat-tree 执行分支保持 `null`。
- **Execution Thread**：Codex App Server 拥有的 Provider thread，一个 Thread 可含多个连续 Tree Node。从历史 Node 或无法安全追加到当前空闲 tip 的位置发送时，需要新的隔离 Execution Thread。当前 Codex 设计中，一个 Execution branch 对应一个 bb Thread 和一个 Execution Thread；branch 是 Provider 中立的产品／runtime 角色，Thread 是供 RPC 使用的 Provider 身份和状态。
- **Backend/Cache Session**：同一 Logical Tree 中合格 Node 可共享的稳定魔改 Engine `sessionId`。它由 Provider execution 建立，不能由 plugin UUID 拼造，也不能替代 Execution Thread ID。
- **Prompt Cache Group/Key**：合格请求实际使用的缓存路由身份。它在已接受的魔改 Engine 上可与 Backend/Cache Session 相同，但诊断必须区分二者。
- **Environment**：ThinkDeepWide 的 Host 与 workspace 绑定。多个必须编辑同一工作目录的 Tree Node 使用明确选定的 unmanaged Environment。
- **Node Memory**：在当前 root-to-node path 外向 Node 渐进披露的、Logical Tree 作用域上下文。Directory、Index、Detail、Response、Read State 与 Context Reference 都是 ThinkDeepWide 产品数据，不等同于 Codex Memory 或提示缓存。

初始数据模型必须分别保存 Logical Tree ID、Backend/Cache Session ID、Prompt Cache Group/Key、Execution Thread ID 和 bb Thread ID。若把 `parentThreadId` 重用为产品 Tree 谱系、缓存 key、Provider Thread ID 或 Task owner，就会耦合无关生命周期，使恢复含糊。

## Codex 启动与存储边界

ThinkDeepWide adapter 能表达自定义进程命令和参数列表，但正常 registry 与 Host Daemon 路径默认仍为 `codex app-server`。fork 必须端到端明确区分：

- `codexCliPath`：完整 CLI，只用于 `codex login`、版本探测、生成 schema、确实需要 CLI 的仓库发现和维护诊断。
- `codexAppServerPath`：可选独立 App Server，用于真实 Thread session 和 App Server probe；直接以 App Server 参数启动，不追加 `app-server` 子命令。

未设置 `codexAppServerPath` 时保留上游行为。配置决定启动形式，代码不得依二进制文件名猜测；实现时逐一审计 `spawn("codex", ["app-server", ...])`，区分 session、probe、schema generation、登录与维护。

每台 Host 本地保存 `BB_CODEX_CLI_PATH`、可选 `BB_CODEX_APP_SERVER_PATH`、BBE 专用 Host 本地 SQLite 目录 `BB_CODEX_SQLITE_HOME` 和 Provider Session 状态目录 `BB_CODEX_SESSION_STATE_HOME`。后两项缺失时，本地 ThinkDeepWide 从 `<BB_DATA_DIR>/runtime/codex/` 推导。Host Daemon 以 Codex 命令行配置覆盖传入 SQLite 目录，以 `CODEX_SESSION_STATE_HOME` 传入 Session 目录。打包安装可用 `bb-app config` 持久化，独立 Linux SSH Host daemon 可设相同环境变量；它们不是 Server 设置，也不放入 Host command 或 session payload。只读 `provider_cli.status` 会报告解析后的 Codex runtime 身份、自报版本和官方稳定版观察，以准确展示各本机／Linux SSH Host Host；结果字段属于 Host Daemon 协议，当前版本以 `packages/host-daemon-contract/src/protocol.ts` 为准。

`CODEX_HOME` 只可共享认证、配置、Skill、plugin 与 hook。官方 Codex、常驻 BBE daemon 和每次 Gate 必须使用不同 Session state root 与不同本地文件系统 SQLite 目录。Session state 包含活跃及归档 JSONL rollout、writer lock、shell snapshot 和由 Session 派生的 memory；SQLite 不得位于 NFS。这些均为 Host 本地部署设置，不改变 Server↔Host 协议。

`GROK_HOME` 同样只可共享认证、配置、Skill、plugin 与 hook。官方 Grok Build、常驻 BBE daemon 和每次 Gate 使用不同 Session state root；Host Daemon 将该 root 作为 `GROK_SESSION_STATE_HOME` 传给魔改 Engine。未设置时本地 ThinkDeepWide 从 `<BB_DATA_DIR>/runtime/grok/session-state` 推导。官方 `grok` CLI 不得列出或恢复 BBE session 文件。

真实 Provider session、模型列表 probe、经 `thread/list` 的仓库发现和基于 App Server 的归档维护使用解析后的 App Server 启动形式；Provider CLI health、`login`、生成 schema 和开发版本诊断使用完整 CLI。私有 fork 没有一键 Codex 更新：观察到官方发布只提供信息，每次 Engine 更改都必须人工审源码、重建、固定版本并通过 Compatibility Gate。其他 Provider 可有各自独立支持的安装／更新流；两种 Codex 启动形式继承同一个 `CODEX_HOME`。

当 `codexAppServerPath` 指向清单固定的魔改 Engine，Codex adapter 设定 `CODEX_CHAT_TREE_INHERIT_FORK_SESSION_ID=1`。Engine 为持续 fork 保留根 `sessionId` 作为 Backend/Cache Session 与默认 `prompt_cache_key`，同时为每个同级生成不同 Execution Thread ID 和 rollout。回退 CLI 路径不获得该 fork 专用环境变量，因此官方 Engine 保留原生行为以便比较。

同一独立路径在 `thread/start` 显式请求 `historyMode: "paginated"`。历史 fork 选择不晚于选中稳定 event sequence 的最新根 Provider Turn，经 Server、Host Daemon、AgentRuntime 传到 `thread/fork.lastTurnId`；delegated child Turn 不可作截断点。Engine 返回的 `Thread.id`、`Thread.sessionId`、`Thread.forkedFromId` 与历史模式会保存为 Provider identity snapshot。`Thread.sessionId` 是 Backend/Cache Session；ThinkDeepWide 不从它伪造观测到的 `prompt_cache_key`，实际 key 仍属魔改 Engine 的缓存 telemetry。这些请求和事件字段属于 Server↔Host 协议；修改时必须同步当前协议版本及两端实现。

ThinkDeepWide 为每条 Codex Thread 启用 `features.default_mode_request_user_input`，并把 App Server `item/tool/requestUserInput` 转换为既有 pending-interaction 合约。无自动期限的 default-mode 请求一直 pending 到用户答复；秘密问题和有有限自动解决期限的非阻塞请求会可见失败，因为 ThinkDeepWide 没有秘密输入界面或无竞态自动解决策略。该转换复用既有 Host 命令和待处理交互的数据结构；历史实现时未因这次转换单独增加协议版本。

## 订阅认证

Codex 支持 ChatGPT 订阅和 API key 认证；ThinkDeepWide 默认走 ChatGPT：

1. 用完整 CLI 运行 `codex login`，或走 App Server `account/login/start` 的 ChatGPT 流。
2. 将凭据存入配置的 `CODEX_HOME` 下正常 Codex credential store。
3. 用同一个 `CODEX_HOME` 启动独立魔改 App Server。
4. 确认 `account/read` 报告 `authMode: "chatgpt"` 与预期 `planType`。
5. 接受集成前确认 `account/rateLimits/read` 成功。

订阅路径的 ThinkDeepWide Provider 环境不得设 `OPENAI_API_KEY`；API key 会选择按量 API 计费，而不是 ChatGPT plan credits。
