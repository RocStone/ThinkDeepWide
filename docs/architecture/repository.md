# 源码地图

本页按运行职责定位源码；目录名不是行为边界的替代品。跨越 Server、Host、Provider 或 plugin 时，同时读取相应合约和调用方。

| 路径                                                                   | 职责                                                                                |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`packages/bb-app`](../../packages/bb-app)                             | 发布的 npm 包、`npx bb-app@latest` 启动器、打包后的 `tdw` CLI 入口和公开 SDK 导出。 |
| [`apps/app`](../../apps/app)                                           | Web App：Project／Thread 工作台、Timeline、设置、实时状态与插件宿主界面。           |
| [`apps/desktop`](../../apps/desktop)                                   | Electron Desktop 壳及其本机启动边界。                                               |
| [`apps/server`](../../apps/server)                                     | 持久化产品状态、HTTP／WebSocket API、命令编排、Host 注册和插件服务。                |
| [`apps/host-daemon`](../../apps/host-daemon)                           | Host 本地运行时：准备工作目录、运行 Provider 进程、处理 Host RPC。                  |
| [`packages/agent-runtime`](../../packages/agent-runtime)               | Provider 会话与进程生命周期、运行时命令，以及 daemon 的运行时桥接。                 |
| [`packages/domain`](../../packages/domain)                             | 共享领域类型、生命周期和 ID／事件定义。                                             |
| [`packages/server-contract`](../../packages/server-contract)           | 客户端与 Server 的公开 HTTP／WebSocket 合约。                                       |
| [`packages/host-daemon-contract`](../../packages/host-daemon-contract) | Server 与 Host daemon 的版本化线协议。                                              |
| [`packages/thread-view`](../../packages/thread-view)                   | 从事件流构建 Timeline 与展示投影。                                                  |
| [`packages/sdk`](../../packages/sdk)                                   | CLI、包 SDK 和程序化客户端使用的 TypeScript SDK。                                   |
| [`plugins`](../../plugins)                                             | Provider、产品功能和 UI 插件；`chat-tree` 维护 Logical Tree 与其界面。              |
| [`packages/plugin-sdk`](../../packages/plugin-sdk)                     | 插件公开 SDK；新增公开面需遵循实验 API 与审计规则。                                 |
| [`packages/config`](../../packages/config)                             | 开发／发布配置、环境变量和 Engine 路径发现。                                        |
| [`scripts`](../../scripts)                                             | 开发、验证、文档和受控维护入口；不替代产品运行时边界。                              |
