# 魔改 Engine 与 rollout 谱系架构

> 本页是权威二级文档。入口页把读者引到这里；把文字移出入口页不降低本页的产品权威性。

## 魔改 Engine 的边界

当前 Engine 基于 Codex `rust-v0.153.4`。它让并发 fork 的 Execution Thread 保持独立，同时让合格的同级请求共享稳定缓存谱系。当前产物身份见 [ENGINE_BUILD_MANIFEST.yaml](../ENGINE_BUILD_MANIFEST.yaml)。fork 保留完整上游 Codex 源码树以便同步，但日常构建只包含 `codex-app-server`；TUI 与 Cloud Tasks 不在本产品的构建、运行和测试范围内。

Engine 不拥有也不持久化第二套产品 ThinkDeepWide。经审计的早期 fork 曾新增 `chatTree/read`、`chatTree/setCurrent`、`chatTree/nodeMetadata/set`、`chatTree/updated`、持久 Engine Node 事件、按节点历史快照和 Engine 侧摘要请求。bb 从未调用这些 RPC，且刻意丢弃该通知；插件拥有的 Logical Tree 已提供产品状态和导航。该重复层已在 Engine 提交 `1c2e1d7b8cde07e22028af4abb051d659ef4b64d` 删除。Provider 历史、fork 谱系、compact、恢复、缓存身份和 遥测 仍属于以下边界。

## 引用式 rollout 谱系与模型上下文

产品历史和 Provider 持久化故意采用不同物理粒度。bb SQLite 为每个已接受的直接 Turn 保存一个 Tree Node、精确 `parentNodeId`、已接受发送的身份、所属 bb Thread、Provider Execution Thread、元数据和事件边界。Codex 为每个持久 Execution Thread 保存一个本地 Provider rollout 片段；一个片段 可追加多个连续 Turn。

旧版复制式历史会把完整源前缀写入每个子 rollout。根有十个等长 Turn、分支 A 新增二十个、分支 B 新增五个时，旧版存储是 `10 + (10 + 20) + (10 + 5) = 55` 单位。引用式历史只保留一次十单位根，并保存二十和五单位后缀，即 `10 + 20 + 5 = 35` 单位加谱系元数据。假设每 Turn 一个物理文件，唯一内容量近似相同，却会产生更多对象。bb 已有精确的 每个 Turn 的产品记录，除非实测 Gate 证明 执行线程的片段边界不够，Engine 不得改成每个 Tree Node 一个 Provider 文件。

第一个被接受的 Engine 路径是上游 paginated lineage。持久 fork 保存自己的本地片段 和 `history_base`；其 `thread_id`、不包含该位置的序号和字节偏移 固化精确源前缀。`RolloutLineage` 解析有序物理片段 并拒绝环或无效截断。模型上下文路径遍历这些片段、上下文压缩或替代历史检查点 以及精确 fork 边界，在内存中产生 模型上下文投影；它不盲目拼接原始 JSONL，也不为每次请求持久化一次性完整 rollout。

只要后代还引用内部祖先片段，它就必须保留。非活动父节点可从普通导航消失，却不能把其字节的排他所有权交给某个子节点；永久删除需要引用感知清理或显式安全的 历史实体化／重写，删除被引用祖先文件就是数据损坏。上下文压缩后模型投影排除的内容也不能自动删除，因为 Timeline、Tree 导航、导出、诊断和恢复仍可能需要它。

每个并发分支有独立 Execution Thread ID、本地 rollout 片段、流、审批／问题范围和恢复状态。魔改 Engine 允许合格 fork 继承根 `session_id`；当前 Codex 请求构造将它作为默认 `prompt_cache_key`。该 key 是缓存路由身份，不是缓存条目。OpenAI 在该路由下匹配完全相同的提示前缀，因此多个分叉前缀状态可以并存，共同前缀可共享，而 A 或 B 的专属后缀不会互相流入。参见 [OpenAI Prompt Caching guide](https://developers.openai.com/api/docs/guides/prompt-caching)。

并发验证的架构目的，是确认同一 `prompt_cache_key` 下的不同 Execution Thread 能各自保持精确引用式历史，同时共同根前缀可复用，且同级专属后缀不会交叉。合格结果只说明记录的 Engine、模型、传输、缓存 key、历史模式和保留窗口内至少三条分叉前缀可同时寻址；它不证明后端 KV-cache 的物理组织、最大容量，或“一条 Execution Thread 永久对应一份缓存”。直接 Discovery Gate 只测 App Server 传输协议，不实例化 bb runtime、Host Daemon、Server、Desktop 或 bb 持久化；bb 集成另行验证身份、事件和 UI。

具体八 Turn 场景、固定模型与传输、输入尺寸、并发顺序、脱敏 遥测 字段、`history_base`／sentinel 存储检查、实质缓存阈值和 旧版对照条件由分页历史与前缀缓存验收合约拥有。这里不复制该操作合约；任何 Engine、缓存或谱系改动是否需要执行它，依影响范围和授权决定。
