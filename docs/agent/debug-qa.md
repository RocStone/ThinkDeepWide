# 调试与真实 QA

观察真实状态：日志、数据库、Server API 和 `tdw` CLI。端口与数据目录见[调试运行](../development/debugging-and-qa.md)。

用户2026-09-18最新安排：常规App独立开发先在Dev完成实现与有界验证，同类改动合并检查，最后集中打包正式版；不因日常正式包尚未更新另建缺陷，也不为每个UI小改重打安装包。签名、升级、包内资源及正式原生授权等必须依赖发行产物的最终验收仍使用正式安装包，Dev通过不能替代这些发布证据。历史Dev冷启动与负载追查不因本安排自动重开。

## 启动器

开发期间保持启动器运行，不要只为看改动而冷重启。批次结束则按批次收尾关闭本批 Dev/QA 与相关后台；不能把本条当作遗留开发实例的理由。

| 修改位置                       | 操作                                                |
| ------------------------------ | --------------------------------------------------- |
| `plugins/**`                   | 无需操作；`tdw plugin dev` 会重载 UI 和 `server.ts` |
| `apps/server/**`               | `pnpm dev:restart-server`                           |
| `apps/host-daemon/**`          | `pnpm dev:restart-host-daemon`                      |
| `apps/desktop/**` or DB schema | launcher restart                                    |
| 冷启动路径本身                 | `scripts/bb-dev-app current --desktop`              |

插件重载会丢失 UI 状态；检查需要的状态应重新建立。

Desktop 自动化和 Session 卫生使用 `live validation checks`；它负责精确 CDP target 选择及安全复用既有启动器。截图清理见截图与验收证据清理。

## 真实会话

使用 `live validation checks`，以 `scripts/live-workspace` 创建 workspace，绝不使用本源码 checkout。

- Mac root: `<local-test-workspaces>/`
- Linux SSH Host root: `<remote-test-workspaces>/`
- SSH alias: `Linux SSH Host` only. Do not touch `secondary-host` or its LaunchAgent.
- 模型选择、独立存储和清理条件由 live skill 负责，不重复维护另一份规则。
- 不带 `--machine` 的 `tdw thread spawn` 使用 Project 唯一 source Host，因此仅 Linux SSH Host source 的 Project 运行在 Linux SSH Host；source 横跨多台机器时必须指定 `--machine`。

## Node

本产品使用 Node 26。通过 `scripts/dev-node` 运行 `node`／`pnpm`／`turbo`。
