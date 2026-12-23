# bb 基础运行结构

## 运行组件

| 组件 | 职责 |
| --- | --- |
| **Server** | 中央协调器。将持久状态写入 SQLite，提供 HTTP API，并通过 WebSocket 推送变更。数据库记录是持久数据；订阅和活动命令只在当前进程中存在。Server 经由活跃的 daemon WebSocket 向 Host 派发工作。 |
| **Host daemon** | 运行在每台已注册执行机器上。它连接 Server、处理 Host RPC、准备工作目录、运行 Agent Provider 进程并回传事件。它还提供本机 HTTP API，供同机 App 和 CLI 打开编辑器、选择目录或检查 daemon 状态。 |
| **App** | 用于查看项目与任务、跟随进度和控制任务的 Web UI。 |
| **CLI**（`bb`） | 面向用户和 Agent 的一等界面，能力与 App 对应，并适合脚本调用。 |

## 数据模型

**Project** 是顶层容器，通常对应一个仓库。一个 Project 可有多个说明代码位置的 **source**；每个本地路径 source 属于一台已注册 Host，因此同一 Project 可以映射到多台机器的路径。

**Thread** 是工作单元。它保存一段与 Agent Provider 的会话、生命周期状态和只追加的 **event** 流（消息、工具调用、文件变更等）。Thread 可以是直接执行工作的 **standard**，也可以是协调子 Thread 的 **manager**。

**Environment** 是 Thread 的执行上下文，绑定一台 Host 与磁盘上的工作目录。它可以是指向既有目录的 **unmanaged**，也可以由 bb 管理。由 bb 管理的 Environment 在不再被任何未归档 Thread 使用后会被清理；多个 Thread 可共享一个 Environment。

**Host** 是运行工作的长生命周期 daemon 身份。一个 Server 有主 Host，也可注册远程 Host；Project source 与 Environment 均保留 Host 边界。

**命令与事件**：Server 经由活跃 daemon WebSocket 发送 Host RPC。准备 Environment、启动或停止 Thread 等生命周期工作对 API 调用者可以是异步的，daemon 返回 RPC 结果时 Server 才结算命令副作用。daemon 另行批量上报 Provider 和 Thread 进度事件。

## 合约和边界

两个合约包定义组件边界：

- **`@bb/server-contract`**：App、CLI 等客户端与 Server 之间的 HTTP 与 WebSocket API，包括路由 schema、请求／响应类型和 WebSocket 通知类型。
- **`@bb/host-daemon-contract`**：Server 与 Host daemon 之间的协议，包括命令、事件、会话生命周期以及面向 App／CLI 的本机 API。

实现包不得跨越这些边界直接导入。Server 不知道工作目录怎样准备；daemon 只根据命令理解 Thread 和 Project。
