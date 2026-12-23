# Conversation Tree 术语

本页定义用于保存、分叉、导航与交接 Codex 会话的产品对象，避免把产品历史、Provider 执行和缓存身份混为一谈。

## 核心对象

**Logical Tree**：一个可见根 Task 拥有的完整相关会话，包含所有连续与分叉会话点。避免称为 Tree Session 或 Backend Session。

**Tree Node**：一条已接受直接用户提示及其会话点。除根外每个 Node 有一个父节点；多个连续 Node 可属于一个 Execution branch。不要把它称为 bb Thread、Provider Thread 或工作步骤。

**Turn**：一条已接受用户请求在一个 Execution Thread 上完成的完整执行尝试，包含多个模型采样步骤、Working output、工具及结果、审批和用户问题，终态只能是 completed、failed、cancelled 或 timed out。成功 Turn 通常有一条完整正式 Agent 答复。一条已接受直接用户 Turn 创建一个 Tree Node；其中的额外模型请求和工具调用后的继续执行 不创建新 Node。中文 UI 可称“轮”或“轮次”，但 `Turn` 是与 bb、Codex 共享的英文协议／领域术语；`Round` 不表示第二种对象。

**模型采样步骤**：Turn 内一次向模型的推理请求。工具使用可使 Agent 在多个采样步骤与工具执行之间交替；它不是 Turn、Tree Node 或 Round。

**Working output**：Turn 内的进度说明、工具活动、审批、问题、文件改动与其他非最终工作；它本身不创建 Tree Node。

**Execution branch**：从分叉点开始、可独立追加和恢复的执行路线。它继承根至分叉点的 Provider 上下文，只拥有新后缀；从历史或不兼容的 忙碌节点 继续会创建另一条执行分支。

**root-to-node path**：从选中 Tree Node 沿 `parentNodeId` 回到根、再按根到叶排序的产品路径，包含选中 Node。它可含原属另一 Execution branch 的继承前缀。

**Root Task**：左侧导航中拥有 Logical Tree 的唯一可见 Task；隐藏执行分支不会成为额外根 Task。

**bb Thread**：一个 Execution branch 的 bb 持久事件流，可含多个连续 Tree Node。

**Execution Thread**：Provider 拥有、实际执行一个 Execution branch 的可恢复 thread。当前 Codex 设计通常一一对应，但 branch 是 bb 的产品／运行时角色，Thread 是 Provider RPC 身份；它们都不同于产品 Tree、Node 和缓存身份。

**Provider rollout segment**：一个 Execution Thread 追加的 Provider 本地持久历史。它可含多个连续 Turn；即使不再是活跃叶，内部片段 仍可能被后代 Execution Thread 引用。

**reference-backed history**：fork 只保存本地后缀，并用精确指针和截断点引用保留的祖先 rollout segment。当前经检查的 Codex 实现为 paginated `history_base` 谱系；它共享引用，不复制每个后代的继承内容。

**Model context projection**：一个采样步骤由适用 上下文压缩／替代历史检查点 与被引用 rollout segment 重建出的、有序模型可见输入。它通常比完整持久产品历史小，可在内存组装；不是临时完整 rollout 文件。

## 跨节点记忆与元数据

**显式 Node 引用**：输入框 中用户选定的同一 Logical Tree `@` Node，要求下一 Turn 查阅该 Node，不改变父子关系、不移动 Node、不合并执行历史。

**Node Memory**：让 Agent 发现并渐进读取当前 root-to-node path 外 Node 的 Logical-Tree 作用域能力；它不同于 Codex Memory、ChatGPT Memory、模型上下文和提示缓存。

**Node Memory Index／Directory／Detail／Read State**：Index 是由持久摘要与用户元数据构成的紧凑、可寻址发现条目；Directory 是单个 Turn 提供给模型的有上限 Markdown Index 投影，不要求规范数据物理存为 Markdown；Detail 是介于 Index 和完整正式答复之间的有上限扩展；Read State 是模型可见的、当前 Provider 上下文 已知含有的层级或答复范围提示，只建议避免冗余读取，不能禁止深读或重读。

**Context Reference**：记录 Node 内容被显式请求或自动提供给另一 Turn 的持久关系，含来源、目标、披露层级和内容身份。它支持可见来源信息 与 TreeView 引用边，不证明模型内部依赖该内容，也不是 树的父子关系 或缓存身份。

**Quick generated summary／Final generated summary／Effective node summary**：启用自动 AI 整理时，Quick summary 在主 Turn 运行中仅按已接受提示生成，保留作来源记录和替代内容；答复后的辅助推理 按实际正式答复生成 Final summary 和建议标签；卡片按用户摘要覆盖值、Final、Quick、提示节选、稳定身份的顺序显示 Effective summary。清空用户摘要覆盖值 只恢复生成值，不删除或重生成它们。

**Human label／Suggested label／Human note**：Human label 是用户自有的短类别；Suggested label 只有用户接受才成为 Human label；Human note 是持久用户结论或注释，可在 指针悬停 和键盘焦点时获得，三者都不是摘要或 Working output。

**Enrichment usage**：quick-summary 与答复后 summary／label 推理消耗的 token。卡片以“AI helper／AI 整理”聚合显示，详情保留每个 辅助推理记录；它与主 Turn 的缓存命中和未命中遥测 分开记账。

## 导出与历史操作

**Native conversation export**：从选定 root-to-node path 的用户提示和正式助手答复创建一条新的 Codex 或 Grok 原生会话，工作目录取 App 已选本地目录。导出会使用该机器原生 Provider 的认证和原生持久化根目录，由 Engine 注册新会话；不会继承源 Execution Thread／Backend Session／缓存路线、隐藏工具输出或审批状态。插件还会生成可阅读的 Markdown 路径／树导出。它不是恢复源会话，也不转移运行状态。

**Rewind**：在同一 Logical Tree 选择较早 Node 并恢复该节点的展示与 输入框 状态。它不回滚 工作目录文件、不删除后续 Node，也不倒退 Provider 状态。

**Fork**：以精确 root-to-node prefix 新建可见顶层 bb Thread 和 Logical Tree，复制 前缀节点 为带来源记录 的新产品 ID，并在稳定 Turn 边界 fork Provider Execution Thread。它不会复制同级或后代；与同一 Tree 内从历史节点发送产生的隐藏执行分支不同。
