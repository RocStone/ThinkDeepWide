# Codex App Server

本仓库不保留上游 Codex app-server README 的副本。需要理解该接口时，使用以下来源：

- 上游参考：[openai/codex app-server README](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md)
- 本地生成类型：`plugins/provider-codex/src/generated/codex-app-server/**`
- 本地 Codex 适配器：`plugins/provider-codex/src/**`

要确认 bb 当前消费哪些 Codex 通知，读取生成 schema 以及 `plugins/provider-codex/src/delta-translation.ts` 中的归一化逻辑。上游文档描述接口本身，不替代本分支对已消费事件和产品行为的实现证据。
