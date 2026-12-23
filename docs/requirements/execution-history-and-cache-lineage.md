# 执行历史与缓存谱系要求

> 本文件是权威的二级需求文档。总览将相关工作路由至此；不在总览重复，不会降低其产品约束力。

## 执行历史存储与缓存谱系

最终产品使用一条逻辑历史，不反复复制祖先内容。bb 在 SQLite 中持久保存产品拥有的准确 Tree Node、accepted-send、Turn、父级和事件边界；Codex 继续拥有 Provider rollout、压缩状态、请求构造、审批、工具和恢复。因此多个连续 Tree Node 可以位于同一 Provider rollout 片段中，产品不要求每个 Tree Node 都有一个原始 Provider 文件。

- 目标形态是**引用式 Provider 历史**：每个持久 Execution Thread 只拥有自己的本地 rollout 后缀，并引用精确保留的祖先截断。当前 Codex 的分页 `history_base` 路径是首个实现候选；若 P0 Gate 推翻它，修改版 Engine 只补充最小的引用、投影或恢复行为。把完整祖先前缀复制到每个子线程的旧分叉历史只作对照，不是最终存储合约。
- 唯一对话字节数、物理 rollout 片段数、活跃 Execution Thread 数和叶 Tree Node 数是四个独立测量。仍被任何后代、恢复记录、导出或保留策略引用的内部 rollout 片段不得删除；隐藏或闲置父 Execution Thread 不表示它把历史独占转给子线程。
- 从 Node 发送时，模型上下文投影从最近有效的压缩或替代历史检查点到准确选定的谱系构造。每个模型可见项目只出现一次，排除后来的来源后缀和兄弟内容，可在内存组装；产品不得只为一次请求创建或持久保存临时完整 rollout。新预填未包含的历史项目，在明确保留策略删除前仍可用于时间线、Tree 导航、导出、诊断和恢复。
- 对修改版 Grok ACP 方言，携带 `_meta.promptIndex` 的 `user_message_chunk` 更新建立完成 Turn 的 Provider 检查点 `grok-prompt-index:<非负整数>`。从该检查点分叉时，该整数作为 `targetPromptIndex` 传给厂商会话分叉请求，使 Engine 重建所请求的历史提示边界，而不是暗中从末端分叉。未明确支持检查点的通用 ACP 方言仍须拒绝携带检查点的分叉请求。
- 并发分支始终拥有不同 Execution Thread 和 rollout identity。符合条件的分支继承 Engine 返回的根 Backend/Cache Session，当前修改版 Engine 将其作为默认 `prompt_cache_key`；Logical Tree ID 不得替代此身份。共用键能改善缓存路由，却不会让不同后缀等价；缓存命中仍须是精确可复用前缀。
- P0 发现 Gate 直接驱动清单固定的修改版 Codex App Server 与 Provider，不依赖 bb 运行时、Host 协议、bb 持久化或 bb 正规化遥测。它预热一个确定根前缀，分叉两个子线程，同时启动二者的第一 Turn，在分叉后继续父线程，然后依次探测子线程 A、子线程 B 和继续后的父线程。仅当两个子线程均实质复用精确共同父前缀、三条分叉前缀在交错后仍分别可缓存命中、父线程继续内容从不泄漏到任一子线程、兄弟 sentinel 从不交叉，且子线程 rollout 不复制祖先内容时才通过。后续 bb Integration Gate 另行证明协议传播、事件归属、正规化遥测、恢复和 Desktop 行为。
- 通过的三谱系探测只建立一个键下至少三个可同时寻址分叉 Prefix Cache 状态的下界；不得描述为后端 KV-cache 对象的精确数量，也不证明 OpenAI 永久为每个 Execution Thread 保有一份缓存。无界分支数量扫描不属于此 Gate。只有引用式结果含糊或失败、且需要区分 Provider 缓存行为和谱系重建时，才运行最小 Legacy 对照。
- 现场 Gate 固定为中等规模：八个短输出 Turn、无工具、约 6K–8K token 的确定根种子，以及约 3K–4K token 的确定 A/B/继续父线程种子。每次发送种子前，测试工具记录精确 UTF-8 字节和标注的保守 token 估计；该 Engine 在请求前不暴露模型精确 tokenizer，因此在发送 A2/B2/P2 前，以 R0/A1/B1/P1 的权威 Provider 输入用量固化相应实质差异阈值。任何 `cached_tokens > 0` 都不足以通过，因为共享 Codex 指令和请求属性本就可能被缓存。
- 每次现场运行使用专用本地或 Linux SSH Host 测试工作区根下的唯一 Workspace，记录 Engine、模型、传输方式、历史模式身份、请求前缀指纹、缓存键、写入/命中/未命中遥测、TTFT、截断、sentinel 和 rollout 大小。保证清理永久删除准确 Codex 和 Claude Provider Session 及场景文件；完成时必须没有活跃或归档 Codex 数据库行、rollout 文件、writer lock、shell snapshot、准确 Claude 项目会话目录，以及 bb 持久化参与时的匹配 bb 记录。清理失败即 Gate 失败。任何 Gate 都不得让 Provider Thread 指向源代码 checkout。

2026-09-09 的只读现场核对使用 `gpt-5.3-codex-spark`、`responses_websocket` 和 paginated history，七次 Provider 用量与 Codex JSONL、bb 事件、Plugin RPC 的统计一致。按父子关系进一步比对，两个分支首轮分别命中 18,176 和 18,304 token，接近祖先那轮的 18,307 输入 token；问题并非祖先缓存完全无法复用，而是新增历史在后续请求中的命中不稳定。原始证据见 `real-session-cache-audit-2026-09-09.json`。

2026-09-10 按用户授权，在同一清单引擎、low 推理、无工具的相同八轮场景中分别测试 Spark 和 Luna。两者均通过祖先引用与历史隔离检查；Spark 两个分支续轮相对根缓存基线仅增加 128 token，低于预定 2,688 阈值，Luna 则均增加 4,096 并通过全部检查。分支续轮距上一轮完成约一分钟。该对照证明本次 Luna 场景实现了分支后缀缓存复用，Spark 在该场景未满足目标；它尚未区分模型后端、请求格式和缓存保留策略的因果贡献，不能把较短缓存有效期写成已确认原因。两组均永久清理全零；证据见 `spark-luna-cache-comparison-2026-09-10.json`。这些诊断不替代固定 Sol 兼容性合约。
