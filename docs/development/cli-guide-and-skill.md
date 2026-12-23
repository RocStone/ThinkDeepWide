# CLI、使用指南与内置 skill

新增或修改 `bb` 命令、参数或用户可配置项（环境变量、`.bb/` 文件、Settings 字段）时，在同一批改动中同步可发现的说明：

- 修改 `packages/templates/src/templates/bb-guide-*.md`；Turbo 在构建、类型检查和测试前生成 `packages/templates/src/generated/templates.generated.ts`，生成文件不提交。
- 修改 `apps/server/src/services/skills/builtin-skills/bb-cli/SKILL.md`；配置项的详细说明由[配置参考](../reference/configuration.md)维护。
- 沿用原有章节结构，按实际行为更新相邻说明，不重复建立参数清单。产品功能变化还应遵守[文档维护规则](../README.md#随功能维护文档)。
