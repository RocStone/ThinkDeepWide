# Node Memory 架构

> 本页是权威二级文档。入口页把读者引到这里；把文字移出入口页不降低本页的产品权威性。

## 跨节点上下文与 Node Memory

Node Memory 解决产品上下文不连续的问题，不改变 Provider 历史。人能记住同级路径的结论，而 Codex Execution Thread 天然只含分叉点继承的前缀和本 Thread 产生的后缀。显式 Node 引用和自动 Node Memory 读取只为一个 Turn 提供有上限的补充上下文；它们不新增父节点、不复制 Node、不合并 Execution Thread、不修改 rollout，也不创建缓存身份。

```mermaid
flowchart LR
  C["Composer @ Node 引用"] --> S["bb Server 请求组装器"]
  DB["plugin/SQLite 的规范 Node 数据"] --> D["生成的 Markdown Node Memory Directory"]
  DB --> F["可选、可重建的 SQLite FTS 索引"]
  D --> S
  F --> T["有边界的 Node Memory 工具"]
  T --> A["Codex Agent"]
  S --> A
  A -->|"读取 Detail 或 Response 范围"| T
  T --> R["Context Reference 与 Read State"]
  R --> UI["会话披露与 TreeView 叠层"]
```

bb Server 是现有的 TypeScript／Node.js SQLite 服务，不是智能 Python 检索服务。插件持久化是 Node ID、`parentNodeId`、生成及用户自有摘要、笔记、标签、已完成正式答复、可编辑修订、Node Memory Detail 和 Context Reference 的唯一权威源。一个事务同时更新 Node 字段与派生搜索行；FTS 只是可重建的加速索引，不能成为第二份真相。

Node Memory Directory 在模型边界生成有上限的 Markdown。它提供类似简明索引文件的渐进披露，却不为每个 Node 创建物理文件，也不以文件同步作为一致性协议。Directory 只含紧凑 Index 条目，不含完整用户提示、正式答复、Working output、工具结果或隐藏推理；即使条目因预算未放入 Directory，仍可查询。

现有答复后元数据生成流程 从一份有上限的已接受提示和正式答复表示中产生 最终生成摘要、可选较长 生成详情 和 建议标签。Node Memory 复用该较长 detail 作为基础 Detail，不再额外扫描模型。Detail 是稀疏自然语言：只记录确实存在的结果、重要限制和支撑细节，不强迫研究实体或固定事实／证据 schema；同一 辅助推理操作 ID 和记账范围 适用于这些输出。

Agent 的检索边界明确且有上限：

1. Index 搜索接收 Logical Tree ID 与 Agent 提供的词，返回 Node ID、命中 Index 文本、确定性匹配元数据和 cursor。
2. Detail 读取接收精确 Node ID，返回有上限的 Node Memory Detail。
3. Response 搜索接收精确 Node ID 与词，返回稳定的正式答复 block ID 及有上限的邻近 block。
4. Response 读取接收 Node ID 加 block ID 或 cursor，可分页到完整正式答复。
5. Working output 或工具证据必须走单独的显式操作，不能混入正式 Node Response。

首个实现可在 Directory 完整容纳时扫描它并按 Node ID 读取，不需要 FTS。Directory 预算开始遗漏合格 Node 后，SQLite FTS5 或等价词法索引可对 Index 文本和正式答复 block 做定向检索。Agent 永远不接触原始 SQL。词法结果必须标为词法结果；语义排序、embedding 和 GraphRAG 需要单独、可测量的理由。产品已有精确父子和 Context Reference 图边，不能再猜测实体图来重复发现它们。

显式 `@` 建议只查询有上限元数据，不加载候选 Timeline。已接受发送以和 pending-send 状态相同的 operation ID 保存源 Node ID。Server 验证 Logical Tree 与 Host 所有权，沿 `parentNodeId` 遍历源与目标，去掉目标 root-to-node path 以及重复引用前缀后才组装额外上下文。bb Thread 或 Execution Thread ID 不能代替这次产品谱系遍历：从历史 Node fork 后，新 Execution Thread 继承祖先会话，却只拥有自己的新后缀。

启用跨节点自动检索时，每个 Turn 都附带 Node Memory Directory；Provider 压缩上下文或恢复后会重新生成。关闭该设置后不再自动注入目录或开放自动检索，已保存的节点元数据和显式引用继续保留。请求还携带有上限的 Node Memory Read State，说明当前有效 Provider 上下文中已知存在的精确层级与不可变 response 范围；工具调用后的继续执行请求 把返回范围追加进去。它只是建议：在同一内容可证明仍存在时可避免完全相同的读取，但工具层不得仅因源 Node 曾出现过就拒绝更深或重复读取。

上下文压缩、分支、回退、App Server 恢复，或任何会丢弃已提供 detail 的边界，都会使未经证明的 Read State 失效。下一请求重新注入 Directory，并把无法证明仍在上下文中的历史读取标为不确定。Context Reference 只证明过去请求或提供过内容，不证明当前模型上下文仍有内容，也不证明模型在认知上依赖它；因此它不能充当永久去重账本。

Context Reference 保存源 Node、目标 Turn／Node、显式或自动来源、requested／supplied 状态、最高披露级别、不可变 response-block ID 或可编辑元数据修订号、operation ID 与时间戳。输入框 显式引用可在 Agent 读取 detail 前处于 requested。自动引用只有在提供有上限 Detail、Response 范围或另行请求的证据结果时才实体化；仅看见 Directory 或宽泛 Index 搜索不创建记录。重复事件幂等更新同一关系。

App 在两个协作界面投影这些记录。输入框 和已完成答复显示可聚焦的源 标签 及实际提供过的最高披露级别；TreeView 绘制非谱系引用叠层，显式与自动边保持与父子连接线可区分。默认只强调当前选中／聚焦 Node 并聚合重复源；全引用模式或无障碍列表展示其他图边而不遮住卡片。选择边后展示两端、来源、requested／supplied 状态和披露级别，不能改变自动 Tree 布局或 Node 父级。

Node Memory 工具调用仍是普通 Codex 函数调用：每个返回值都会成为后续模型采样步骤的输入，即使 WebSocket continuation 与 prompt cache 复用前缀，仍消耗上下文和 token 计量。搜索／结果大小、分页范围和检索步数必须有硬上限、取消和可观察的失败状态。用于暴露这些工具的任何新 Host 命令或 session payload 都会改变 Host Daemon 传输协议，须遵守 `AGENTS.md` 的协议版本规则；Provider 工具或上下文压缩集成在信任其 Read State 前必须通过 Compatibility Gate。

只有已接受的交互不能通过 plugin SDK 实现时才修改 bb core。任何新的公开 plugin API 都保持 experimental，并遵守 `AGENTS.md` 的上游审计规则。
