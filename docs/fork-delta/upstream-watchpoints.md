# 上游兼容性核对点

本页列出上游变化时需要重新核对的边界；各项持续差异的实现和验证要求由[Fork 差异清单](../FORK_DELTA.md)中的责任能力维护。本页不是新的功能待办。

- `packages/agent-runtime/src/codex-launch-env.ts`、Provider 注册与 `plugins/provider-codex/src/bridge/`负责独立 App Server 启动和修改版 Engine 环境。区分独立程序与官方 CLI 的启动参数，Tree Session 开关仅作用于独立 Codex 进程。
- `apps/host-daemon` 负责创建 Provider 进程和 Host 本机配置。新增协议字段必须核对旧 Daemon 的兼容性；未经验证兼容时提升 `HOST_DAEMON_PROTOCOL_VERSION`。
- 仓库发现与维护使用各自解析后的 App Server 启动方式；登录、schema、升级和诊断使用 CLI。逐个审查调用方，不全局替换所有 `codex` 路径。
- 树 UI 由 `chat-tree` 插件管理，通过 bb 右侧面板的 `threadPanelAction` 打开；左侧原生项目与 Thread 导航继续有效。产品边与元数据保存在插件存储中。core 的紧凑投影只接收明确保存的 Node ID，不改成时间线读取或全项目 Thread 扫描。插件 SDK 包装、面板状态和分页导航变化时逐项复核。
- bb 的 Host 路径浏览器已有按单层目录请求与取消机制，Thread 时间线也有自己的加载状态。对本地和远程数据复用这些路径，不新增递归扫描 Workspace 或第二套时间线缓存。
- Tree Session 与缓存遥测需要归一化 Provider 事件时，原始协议转换留在 adapter，产品投影留在 Server 或插件；不让修改版 Engine 的原始数据结构扩散到 App。
- 分页引用历史的当前版本需要核对 `history_base` 持久性、精确历史截止点、`RolloutLineage`、模型上下文压缩、缓存断点与保留祖先时的删除行为。已有历史验收记录不自动适用于变化后的产物；Legacy 复制历史仅作为有明确诊断需要时的对照。

实现或修复持续差异时，将确切文件、行为、测试与升级检查写入责任能力条目；本页只维护跨能力的核对边界。
