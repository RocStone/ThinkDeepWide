# 产品范围与验收要求

> 本文件是权威的二级需求文档。总览将相关工作路由至此；不在总览重复，不会降低其产品约束力。

## 隐私与产品边界

- ChatGPT 订阅认证是默认路径。API key 计费是用户明确选择的可选路径，不能因继承环境变量而被意外选中。
- 凭据保存在标准 Codex 或 bb 密钥存储中。不得把 token、`auth.json`、私有 SSH 地址或敏感日志写入仓库、issue tracking 描述、截图或诊断。
- 本私有 fork 默认关闭 bb 匿名产品遥测。OpenAI 模型请求和用户明确配置的外部集成仍受各自服务边界约束。
- 产品不提交工作到 Codex Cloud Tasks，也不要求 Codex TUI。

## 上游可维护性

- 优先使用 bb 插件和配置界面，再使用 fork 自有模块，最后才增加范围窄且可复用的扩展点。只有已接受需求无法通过前两者满足时才修改 bb 核心。
- 每项 fork 特有能力都必须在 `docs/FORK_DELTA.md` 中有条目，写明精确文件、上游边界、原因、测试和升级核验。
- 上游更新由用户决定；接受前必须完成兼容性审查、聚焦测试、Desktop smoke 和修改版 Codex Gate。当前私有阶段 GitHub Actions 保持关闭，因此本地检查不能称为“CI 已通过”，也不能把 GitHub CI 作为当前验收前提。
- 用户已批准建设公开仓库 `RocStone/ThinkDeepWide` 的产品更新通道；正式版检查、后台下载、就绪提示和用户确认重启按桌面发布与安装引导执行，Dev 不接正式更新。不得请求官方 bb 或旧私有仓库的更新。当前无 Developer ID/公证不阻止实现，但不代表真实跨版本升级已验收。

## 当前上游同步验收

以下是 Codex、bb 与 Grok Build 上游同步的完成合约，不以集成分支或仅编译证据满足。

1. **功能与服务**
   - 三个上游完成同步并解决冲突后，只有经用户接受才成为产品基线。
   - 所需 ThinkDeepWide 行为仍可用，包括通过 SSH 连接持久远程 Host。
   - App 能运行修改版 Grok 与 Codex/GPT；二者使用同一 Chat Tree UI，且都能在本地 Host 与 SSH 远程 Host 运行。
2. **淘汰代码回收箱**
   - 同步期间不再使用的旧文件移入项目 `recycle-bin/`，开发过程中不得永久删除。
   - 只有用户端到端接受 App 后，才可清空 `recycle-bin/`。

功能与服务是此 Gate 的第一部分；清空回收箱是第二部分，必须取得用户明确确认。

## 最终产品验收

项目不会因仅通过 Engine Gate 或最小 TreeView 而完成。当前 ThinkDeepWide 完成要求：

1. 本总览列出的每项当前能力及其叶文档要求已实现，并链接到可审查的 issue tracking 验证证据；
2. 官方与修改版 Engine 的 Gate 在要求的范围内通过，并可见缓存和未缓存 token 用量；
3. macOS Desktop 在英语和简体中文下完成真实交互验收；
4. 每项必需交互完成键盘/焦点验收；
5. 本地与 Linux SSH Host 并发 Tree 完成验收，包括完整断线与重连；
6. Desktop、Server、Host Daemon 与 App Server 的重启恢复通过；
7. 完成与改动相称的聚焦测试、必需完整测试集、格式化、lint、typecheck、Desktop build/smoke。私有阶段 GitHub Actions 已关闭，恢复启用前没有“GitHub CI 通过”可供验收；恢复后应把成功的对应 CI 作为证据，而不是以关闭状态伪称通过；
8. 没有未关闭的必需 issue tracking issue、未经用户明确同意跳过的需求，或已知可复现 P0/P1 缺陷。

每个里程碑之后，Agent 沿依赖图继续完成当前授权范围的独立工作。只有新产品决定或确实需要外部权限时才询问用户，不能因为初始端到端切片通过就停止。

## ThinkDeepWide 当前不包含的范围

- 公共 marketplace 或公开发行。
- DMG/ZIP/AppImage/NSIS 发布矩阵、签名、公证和 x64 构建，除非用户另有要求。
- 自动或一键 bb/Codex 上游升级。
- 每个 Tree Node 创建一个 Git worktree 的隔离方式。
- Codex TUI 与 Codex Cloud Tasks 定制。
- 英语和简体中文以外的界面语言。
- 专用的 Code Review 入口或审查面板。普通 Agent 审查可继续通过提示、Skills、Git diff 和既有 GitHub 界面完成，但 Codex Desktop 审查对等不是产品要求。
- 全双工语音；只有用户明确提升优先级后才实施。
- 为了对齐 Codex Desktop 而追求全面功能对等。Computer Use 以及既有 BB 自动化与工作流的集成是 [Computer Use 与自动化](computer-use-and-automation.md) 已定义的当前需求；其他差距必须有来源明确的产品决定，不能仅因官方客户端已有该功能而成为需求。

## 保留的后续需求：移动端远程访问

前 CodexMonitor 项目记录了经用户管理的 Tailscale 网络使用 iOS 客户端远程查看和控制工作的需求。后续可让移动端通过相同 bb Server/Host 模型查看和引导远程工作，终端和仅本地 Desktop 的集成可以仍不可用。该项不是当前 macOS 桌面版完成 Gate 的一部分，除非维护者明确将移动端交付提升为活跃 epic。

## 已进入当前范围的原生会话导出

用户于 2026-09-07 将会话导出提升为当前产品范围。历史上称为 portable handoff 的方案是向 `codex://new` 预填简要说明、写入剪贴板，并在未来提供结构化导出；它已由本节的导出合约替代，不再是独立的待实现产品能力。当前合约从选中节点得到从根到节点的正式对话，并在本产品配置的 Engine 中创建一条新的**本地原生会话**。

选中节点的导出只保留从根到该节点的正式对话：每个祖先片段只出现一次，排除兄弟和后代；运行中或被保留策略限制的范围保留 Markdown 局部状态标记。整棵 Tree 的 Markdown 使用[时间线、编辑器与分支](timeline-composer-and-branching.md)规定的确定性分支文件和索引。

完成的 Codex 或 Grok 路径仍保留用户提示和正式助手回复时，导出会以 App 本地 Host 中用户选定的目录作为新原生会话的工作区。配置的 Engine 负责在目标原生 home 中持久化与注册，不在所选项目中额外创建 `thinkdeepwide-native-*` 文件包。成功后以可确认关闭的窗口显示所选项目目录，并提示打开对应原生客户端，不显示 rollout 路径或会话 ID。原生 CLI/Desktop 的新进程列举和读取必须发现该会话，并保留所选正式消息。导出不转移运行中的工作状态、认证/凭据、推理、隐藏工具输出、可执行审批或源会话缓存身份。

2026-09-08 的分支并发与原生导出证据记录了 Markdown 复制、目录取消、整树导出、Codex/Grok 两条原生导出路径和永久清理；它只对其中的 Engine、版本和环境成立。后续上游变更可以替换内部导入机制，但必须重新核验精确消息、本地目标、原生可发现性和清理合约。
