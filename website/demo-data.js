// Adapted from the user-approved Remotion session snapshots.
// Labels and summaries are shortened for the interactive website; prompts and token counts are preserved.
export const nodes = [
  {
    id: "root",
    parent: null,
    cached: 45056,
    uncached: 4734,
    helper: 1603,
    zh: {
      title: "了解 Looped Transformer",
      prompt: "听说 gpt 6 astra 用了 loop transformer 技术，是真的吗？介绍一下",
      summary: "循环结构、推理深度和实验结果，带出了三个值得追问的问题。",
    },
    en: {
      title: "Understand looped Transformers",
      prompt:
        "I heard GPT-6 Astra uses loop Transformer technology. Is that true? Please introduce it.",
      summary:
        "One answer leads to three follow-ups: structure, depth, and experimental results.",
    },
  },
  {
    id: "a",
    parent: "root",
    cached: 59904,
    uncached: 9403,
    helper: 1603,
    zh: {
      title: "模型结构",
      prompt:
        "looped transformer paper 里用的是什么模型？模块 R 是谁？是整个模型一直 loop 吗？",
      summary: "区分两篇论文的模型结构，解释模块 R 包含哪些层。",
    },
    en: {
      title: "Model structure",
      prompt:
        "What model does the Looped Transformer paper use? What is module R? Does the whole model keep looping?",
      summary:
        "Separate the two papers and identify which layers form module R.",
    },
  },
  {
    id: "b",
    parent: "root",
    cached: 54144,
    uncached: 8323,
    helper: 2122,
    zh: {
      title: "循环次数",
      prompt:
        "loop transformer 训练的时候假设 loop 最多x 次，推理的时候假设 loop 了 Y 次，Y>X，这不会 OOD 吗？为什么还能有效？",
      summary: "讨论训练最多循环 X 次，推理执行 Y > X 次时的分布外泛化。",
    },
    en: {
      title: "Loop counts",
      prompt:
        "Suppose a loop Transformer is trained with at most X loops but inferred with Y loops, where Y > X. Would that not be OOD? Why could it still work?",
      summary:
        "Examine out-of-distribution behavior when inference goes beyond the trained loop count.",
    },
  },
  {
    id: "c",
    parent: "root",
    cached: 58368,
    uncached: 4549,
    helper: 1086,
    zh: {
      title: "实验结果",
      prompt:
        "loop transformer paper 里的实验结果如何？展示一个最重要的实验，给出 table，看看提升性能如何",
      summary: "从论文 Table 3 中提取关键实验，对比循环模型与普通模型。",
    },
    en: {
      title: "Experiment results",
      prompt:
        "How do the experiments in the loop Transformer paper perform? Show the most important experiment in a table and assess the improvement.",
      summary:
        "Compare looped and ordinary models using the key experiment in Table 3.",
    },
  },
  {
    id: "a2",
    parent: "a",
    cached: 69120,
    uncached: 1451,
    helper: 939,
    zh: {
      title: "哪些层在循环？",
      prompt:
        "所以 open the power of looped transformer 的一种做法是，把里面的所有 decoder 层整个 loop 6 次？而 huginn 的做法是，头两层和末尾 2 层不 loop ，中间 4 层 loop 32 次？",
      summary: "解释 Looped Transformer 与 Huginn 各自循环哪些层。",
    },
    en: {
      title: "Which layers loop?",
      prompt:
        "So one setup in On the Power of Looped Transformers loops all decoder layers six times, while Huginn runs the first two and last two layers once and loops the middle four layers 32 times?",
      summary:
        "Distinguish the layers that loop in Looped Transformer and Huginn.",
    },
  },
  {
    id: "b2",
    parent: "b",
    cached: 90496,
    uncached: 392,
    helper: 1531,
    zh: {
      title: "超过训练次数会怎样？",
      prompt:
        "论文有无ablation study，展示如果Y>X 之后，是不是性能会大幅度下降？",
      summary: "核对超过训练循环次数后，性能是否退化的消融证据。",
    },
    en: {
      title: "Beyond training depth",
      prompt:
        "Does the paper contain an ablation study showing whether performance drops sharply after Y > X?",
      summary:
        "Check ablations for performance degradation beyond the trained loop count.",
    },
  },
  {
    id: "c2",
    parent: "c",
    cached: 63488,
    uncached: 8937,
    helper: 1403,
    zh: {
      title: "把全部配置放在一起",
      prompt:
        "另一个节点说，论文有很多做法，不只是 12 层*2loop，还有4 层*6loop 等等各种做法，你把所有的结果都放在一个 table 上，方便我对比",
      summary: "把 Table 3 中全部 10 种配置和 6 项指标放在同一张表里。",
    },
    en: {
      title: "Compare configurations",
      prompt:
        "Another node says the paper has many configurations, not only 12 layers × 2 loops but also 4 layers × 6 loops. Put all results in one table so I can compare them.",
      summary:
        "Put all ten configurations and six metrics from Table 3 in one comparison.",
    },
  },
  {
    id: "notes",
    parent: "c2",
    cached: 119936,
    uncached: 5305,
    helper: 931,
    zh: {
      title: "复习文档",
      prompt:
        "现在我了解清楚了，你看一下我在各个节点的讨论，整理成文档，方便我日后复习",
      summary: "读取 7 个讨论节点，按结构、实验和 OOD 整理成复习文档。",
    },
    en: {
      title: "Study notes",
      prompt:
        "I understand it now. Review the discussions across my nodes and organize them into a document so I can study them again later.",
      summary:
        "Read seven discussion nodes and organize structure, experiments, and OOD into study notes.",
    },
  },
];
