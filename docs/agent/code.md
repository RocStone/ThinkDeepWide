# 代码、合约、CLI 与插件

## 注释

禁止注释，语义性工具指令和 Plugin SDK 声明注释除外。

## 类型

- 在系统边界解析，之后传递有类型的值。
- `unknown`／`as X` 只用于确实未知的边界，并立即收窄。
- 一次性类型留在使用处；共享包只放真实跨包合约。
- 字段仅在省略本身有含义时 optional／nullable。默认值在 Server 边界填充一次，随后显式传递。
- 禁止接受却忽略的路由或命令字段。

## Server 与 daemon

- Server 拥有产品策略。
- Host daemon 拥有 Host 本地原语、Provider 转换、runtime／session 和 workspace 执行。
- daemon 返回原始 Host 数据，Server 组装产品行为。
- 当前改动没有要求时，不移动此边界。
- Server↔daemon wire 任一变化都要提升 `HOST_DAEMON_PROTOCOL_VERSION`；TypeScript 构建通过不代表 wire 兼容。

## CLI 与 Plugin API

- 面向用户的 CLI／配置改动必须同时更新可发现界面，见[CLI 文档入口](../development/cli-guide-and-skill.md)。
- 终端用户功能与 UI 同批提供 SDK 和 `tdw` CLI。
- 新公开 plugin API 成员以 `experimental_*` 发布，并登记到[插件 API 审核](../reference/plugin-api-audit.md)；移除前缀才表示稳定。
- Plugin Guide（`plugin-api-docs`／`packages/plugin-api-map`）是唯一插件 API 文档；新 surface 同批在 `packages/plugin-api-map/src/surfaces.ts` 增加卡片。

修改 Plugin API 时，同批更新 Server 端可用成员清单、SDK 公开成员快照、类型化测试替身和构造该合约的调用者。先完成提供方合约，再通过 Turbo 生成 SDK 的 bundled declarations 并检查提供方，随后检查消费者；其他 Agent 仍在修改共享合约时，不反复对尚未稳定的消费者运行检查。

## 数据

- 查询使用 `WHERE`／`JOIN`，不能加载全部行后在 JavaScript 过滤。
- 索引只为新增或改变的查询而加。
- 改 Drizzle schema 后再生成；禁止手改 snapshot JSON。
- 测试使用 `createConnection(":memory:")` 加 `migrate(db)`，不得 mock 数据库。
