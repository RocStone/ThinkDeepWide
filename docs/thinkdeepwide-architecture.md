# ThinkDeepWide 架构

本页是架构入口；链接的二级文档分别拥有其术语与边界的详细定义。产品需求说明用户可见行为，架构文档说明数据、运行时和所有权边界。

## 按边界阅读

| 要处理的边界                                           | 权威说明                                                                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------- |
| 运行时所有权、术语、启动路径、认证                     | [基础与所有权](architecture/foundations-and-ownership.md)                  |
| Logical Tree 投影、TreeView、Timeline、元数据与分支 UI | [树形界面](architecture/tree-ui.md)                                        |
| 跨节点上下文、Directory／Detail／Response、引用与 FTS  | [Node Memory](architecture/node-memory.md)                                 |
| 魔改 Codex、rollout 谱系与模型上下文                   | [魔改 Engine 与 rollout 谱系](architecture/modified-engine-and-lineage.md) |
| Gate 用例、不变量与证据边界                            | [Compatibility Gate 合约](architecture/compatibility-gate-contract.md)     |

## 从现象定位责任模块

先确定哪一层拥有错误状态，再沿边界核对输入和输出。字段同名并不表示两个 ID 或两份状态相同。

| 现象                                                   | 先看的源码                                                                                                                                                 | 还必须核对的边界                                                                                                                      |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 选择历史节点却显示当前内容，或从历史位置发送到错误位置 | `apps/app/src/views/thread-detail/ThreadDetailView.tsx`、`useHistoricalBranchSend.ts`、`apps/app/src/hooks/queries/thread-queries.ts`                      | UI 的选中节点与执行线程不同；Server 的 Timeline 快照和稳定事件序号决定展示范围，不能用当前尾部缓存冒充历史                            |
| fork 继承了错误的历史或身份                            | `apps/server/src/services/threads/thread-fork.ts`、`plugins/provider-codex/src/bridge/bridge.ts`                                                           | Server 选择历史截断位置；Host/Runtime 传递命令；Engine 执行 fork。Execution Thread 是 RPC 目标，Backend Session 才是继承身份          |
| 断线重连后任务仍显示运行，或答复消失                   | `apps/server/src/internal/turn-completed-events.ts`、`packages/thread-view/src/{build-event-projection,group-event-projection-turns}.ts`                   | Server 持久化状态和事件；`thread-view` 生成展示投影。传输恢复不等于完成事件已重放，也不等于 UI 已展示                                 |
| 原生会话删除后仍有残留，或并发请求被终止               | `apps/host-daemon/src/command-router.ts`、`packages/agent-runtime/src/runtime.ts`                                                                          | Host 按 Environment（机器与工作目录的绑定）排队；不同 Environment 仍可共用 Provider 进程。进程退出同时受存活线程和未返回 RPC 请求约束 |
| 缓存数字不正确                                         | `plugins/provider-codex/src/delta-translation.ts`、Engine 请求和 usage 证据                                                                                | 分别核对原始 usage、归一化 usage 和 UI 展示；服务端是否命中缓存不由 bb 保证                                                           |
| 拖动卡顿                                               | `apps/app/src/components/secondary-panel/usePanelResizeSnap.ts`、`apps/app/src/components/ui/markdown-preview.tsx`、`plugins/chat-tree/src/TreeCanvas.tsx` | 输入、样式与布局、React 更新和实际绘制是不同阶段；先按[现有回归入口](development/ui-performance.md)判断是否真的退化                   |

这些边界必须保持分离。跨边界字段变更时，同步更新生产者、协议、持久化、投影、消费者和相应测试；只改 UI 或只通过类型检查，不能证明整条链路正确。

## 阅读规则

先读本页和拥有当前改动的架构页。协议或领域模型跨边界时，通常还要读基础与所有受影响的叶页。最终兼容性复核只读所宣称能力需要的合约；评估整个产品时才读完整合约集合。
