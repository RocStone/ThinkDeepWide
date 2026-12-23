# 构建与测试

改动分级和统一入口见 测试工作流。先生成影响计划，再使用下列 Turbo 命令或统一入口执行。

- 构建和 typecheck 只能经 Turbo：`scripts/dev-node pnpm exec turbo run <task> --filter=@bb/<pkg>`。
- 除非刻意绕过编排，否则不直接运行包脚本或原始 `tsc`。
- 首发合批使用 `--only` 复用依赖时，先确认插件实际消费的是源码还是已发布SDK运行包。修改SDK打包进去的桥接代码后，先单独强制构建 `@get-bb/plugin-sdk#build`（`--only` 不重跑未变化的 `build:types`），再强制 `bb-app#build` 生成内置插件；不能只改桥接源码或只强制拷贝任务。进入 Electron/Linux 打包前核对实际插件产物，检查失败则不启动打包，不以缓存命中认定修复已进入发行包。
- 生成模块均被 gitignore：`packages/templates/src/generated/`、`packages/plugin-build/src/generated/`、`packages/plugin-sdk/bundled-types/`。不得提交，也不得为单个模块增加 `--check`；新增生成模块需有包含 `inputs`／`outputs` 与消费者依赖边的 Turbo task。
- 所需的已声明开发依赖缺失时，按项目环境恢复该依赖，再执行规定命令；一次性工具优先复用已提供的运行时和标准能力，不为绕过环境问题替换验证方法。
- 测试应覆盖实际会损坏的行为，不为简单 getter 或框架接线写测试。
- 对已定位的 Vitest 文件，使用 `scripts/dev-node pnpm exec turbo run test --filter=<workspace package> -- <包内测试路径>`；再用同一 filter 运行 `typecheck`。例如 `--filter=@bb/app -- src/components/ui/theme.test.ts` 中的路径相对 `apps/app`。
- 同机运行 App、Server 等大套件时，同时限制 Turbo 包级并发和 Vitest 工作进程数量；`--concurrency=2` 不会限制每个 Vitest 自己创建的进程。大套件优先顺序执行，并向 Vitest 传入 `--maxWorkers=2`。出现跨文件超时后，先保留已通过结果，再在有限工作进程下复核失败文件，确认资源竞争与真实断言错误，不能直接放宽超时或反复运行整个套件。
- 重复或昂贵检查使用 `scripts/verify-run.mjs survey <批次标识> -- <命令>` 发现问题；定位后用 `run <原子问题标识> -- <命令>` 定向验证。失败后按归因规则执行 assess，确认同一问题后才累计预算。输出包括结构化退出状态、耗时和本地日志路径；读取日志成功不代表测试成功。
- Codex 直接协议验收使用 `scripts/dev-node node scripts/verify-run.mjs protocol <稳定问题标识> <codex-app-server绝对路径>`：先检查程序，再由 Turbo 准备依赖、运行现有清单/隔离/协议测试，最后保存 Vitest 数量与退出状态；协议测试跳过也算失败。此入口不发送模型 Turn，不能替代缓存命中验收。
- 运行前先确认所需生成产物和测试程序。可用 `--require-executable=<路径>` 阻止缺少程序时启动；Engine core 测试尤其要检查 `test_stdio_server`，不为补测试程序改动官方 CLI/TUI 构建边界。
- `vitest.config.ts` 使用 `vitest.shared.ts` 的 `sharedWorkerProjects`；测试修改的状态必须恢复。

## 拖动性能回归

修改消息排版、面板尺寸更新或树渲染路径后，按 [UI_PERFORMANCE.md](../development/ui-performance.md) 的同条件生产前端流程采样并运行 `scripts/ui-perf/check-resize-trace.mjs`。采用用户已接受的 2026-09-07 基线和容差；连续两次超限是待判断的回归信号；是否值得优化遵循 成本边界，不能因 51ms 相对 50ms 的轻微偏差长时间死磕。
