# Compatibility Gate 架构合约

> 本页是权威二级文档。入口页把读者引到这里；把文字移出入口页不降低本页的产品权威性。

## Compatibility Gate

Gate 同时针对当前官方 Codex 构建和候选魔改 Engine 运行。记录二进制路径、版本、提交、模型、传输方式、历史模式、`CODEX_HOME`、`CODEX_SESSION_STATE_HOME`、`CODEX_SQLITE_HOME`、工作目录、请求前缀指纹、Backend/Cache Session、`prompt_cache_key`、Execution Thread ID、rollout 标识及大小、`history_base` 截断点、时间戳、TTFT、缓存写入／命中／未命中用量，以及父分支／同级分支哨兵。

每个真实 Gate 场景只能在已批准的本机或 Linux SSH Host `thinkdeepwide-test-workspaces` 根目录下新建唯一目录。harness 会拒绝源码 checkout、根目录外路径和 `realpath`／符号链接逃逸。无论成功、失败还是中断，只永久删除该场景拥有的 Provider Session 和场景文件。完成时不得留下活跃或归档的 Codex 数据库行、rollout 文件、writer lock、shell snapshot、该场景的 Claude project-session 目录或场景目录；清理或核验任一步失败即 Gate 失败。直接 Discovery Gate 不创建 bb 数据。之后的 bb Integration Gate 负责清理 bb 记录，并证明 bb 归一化字段等于相应原始 Provider 字段。

每次 Gate 都有唯一的 Host 本地 SQLite 目录和唯一的 Provider Session 状态目录。Linux SSH Host Gate 使用 `<remote-build-path>` 与 `<remote-build-path>` 下同一 run-id 的子目录，不能复用官方 Codex 或常驻 BBE 目录。创建 Provider Session 前，Gate 必须在运行中的 Host daemon 上核对两个精确值；`CODEX_HOME` 只共享认证和配置。

bb Integration Gate 只有在真实 Desktop 会话证明下列全部条件时才通过：

1. ChatGPT 订阅认证通过正常 Codex 凭据存储工作。
2. 根 Tree Node 经由引用式历史 fork 成两个同级 bb Thread 与两个隔离的 Codex Execution Thread，且不复制祖先 rollout 内容。
3. 两个同级分支在同一 unmanaged Environment 并发运行，不创建 worktree。
4. 合格的同级请求保留预期稳定祖先缓存路线，并发时实质复用完全相同的父前缀，且报告缓存写入、已缓存和未缓存 token 遥测；缺失值不能解释为零。
5. 重启 bb Server、Host Daemon 和 App Server 后，谱系仍保存且两个分支都能恢复。
6. 命令与文件变更审批、用户问题、执行中补充指令、取消和流式事件到达正确 Tree Node。
7. 三节点 TreeView 在重启后仍可实时使用、导航和持久化。
8. 断开再重连后，相同流程可在已注册的 Linux SSH Host Host 上完成。

运行更大的 Desktop 矩阵前，以上的中等规模 P0 Discovery run 必须在清单固定的、使用 paginated／引用式历史的魔改 Engine 上通过。它最多八个短输出 Turn，并证明至少三个可复用的分叉前缀；它不测试无边界的分支数量或保留时间。目标失败会阻止采用 paginated history，并要求基于证据诊断，不能直接扩大 Engine 改写范围。

官方 Codex 的失败可说明魔改 Engine 仍有必要；魔改 Engine 的失败会阻止该候选能力被产品采用。
