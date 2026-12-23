# Looped Transformer Study Notes

Prepared on September 12, 2026, from all seven completed discussion nodes in this ThinkDeepWide session and checked against the cited papers. This is a learning note, not a ThinkDeepWide product specification.

## 1. Keep these five points first

1. **The network module loops; weights are reused while internal state changes.** A four-layer module run six times performs the computation of 24 layers while keeping only four independent layer weights.
2. **Parameter count, compute, and generated-token count are separate dimensions.** Looping can add internal computation per token without also increasing parameters or written reasoning length.
3. **The two main papers must not be conflated.** _On the Power of Looped Transformers_ compares layer counts and loop configurations; Huginn uses a P–R–C structure whose first and last parts do not loop.
4. **Table 3 shows a reasoning-weighted benefit, not that more loops are always better.** 12×2 is highest on math, 4×6 is highest on basic reasoning, and ordinary 24 layers do better on QA and perplexity.
5. **Being able to run more passes does not mean more passes must be more accurate.** Running beyond a hard training forward limit is depth extrapolation; it may improve, saturate, or corrupt an answer that was already correct.

## 2. What actually loops?

### 2.1 Weights and state

Write one recurrent update in simplified form:

\`\`\`text
h(t+1) = Fθ(h(t), z)
answer distribution = G(h(T))
\`\`\`

\`θ\` is shared parameters, \`h(t)\` is the evolving state, and \`z\` is the input representation. Whether \`z\` is explicitly injected on every pass depends on the architecture.

When a looped block is written \`[A B C D]\`, A, B, C, and D each have different weights. Across passes, A reuses A's weights, B reuses B's, and so on. This is neither four layers all sharing one weight set nor six identical computations over an unchanged input.

### 2.2 The structures in the two papers

| Item | _On the Power of Looped Transformers_ | Huginn / _A Recurrent Depth Approach_ |
|---|---|---|
| Typical configuration discussed here | Four-layer backbone run six times | First two layers once, middle four layers 32 times, last two layers once |
| Independent Transformer layers | 4 | 2 + 4 + 2 = 8 |
| Effective compute depth | 4 × 6 = 24 | 2 + 4 × 32 + 2 = 132 |
| Outside the loop | Embedding and output head | Prelude P and Coda C, for input and output processing |
| Extra variants or details | Also includes Middle Loop | Each R pass receives fixed input representation e and previous state s |

The structures come from [the main paper §2–3](https://arxiv.org/html/2502.17416v1#S2) and [Huginn §3–4](https://arxiv.org/html/2502.05171v2#S3).

\`\`\`text
Four layers × six passes:
Embedding → [A B C D] × 6 → output head

Huginn, r=32:
Embedding → P₁ P₂ → [A B C D] × 32 → C₁ C₂ → output head
                └── e is supplied to R on every pass ──┘
\`\`\`

Huginn's R also contains an adapter that fuses \`e\` with state and a normalization step. \`e=P(x)\` is computed once and reused throughout the internal loop. Its public model has roughly 3.5B parameters and is trained on roughly 800B tokens. [Huginn source](https://arxiv.org/html/2502.05171v2#S3)

### 2.3 Internal loops, textual chain of thought, and agent loops

| Type of loop | What each step does | Intermediate result |
|---|---|---|
| Internal model depth loop | Executes the shared module once more | Continuous vector state |
| Text chain of thought | Autoregressively generates another reasoning token | Text tokens, which may not be shown to the user |
| Agent work loop | Calls a model or tool, observes results, then continues | Messages, tool results, files, and so on |

One internal pass is not one sentence and need not correspond to a readable logical step. Internal looping and textual chain of thought can be combined. Ordinary autoregressive generation is still token by token: each token prediction may itself execute many R passes, and a KV cache can reuse historical computation. Regenerating an entire answer is not one R pass.

## 3. Main experiment: every Table 3 configuration

The main paper pretrains each configuration on 250B Pile tokens. Its main text calls the 24-layer baseline 1B, while Appendix A.2 calls it 1.5B. Because the source is inconsistent, this note preserves the original relative parameter/FLOPs scales instead of converting each row into a precise B count.

Except for perplexity, all values are percentages. ↑ is better and ↓ is better. Sources: [Table 3](https://arxiv.org/html/2502.17416v1#S3.T3) and [Appendix A.2](https://arxiv.org/html/2502.17416v1#A1.SS2).

| Model configuration | Parameter scale | FLOPs scale | Perplexity ↓ | Closed-book QA ↑ | Open-book QA ↑ | Math word problems ↑ | Mean over 15 tasks ↑ | Basic reasoning ↑ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Ordinary 24 layers: full baseline | 24× | 24× | **7.40** | **11.2** | **33.9** | 29.3 | 26.0 | 47.5 |
| Ordinary 12 layers | 12× | 12× | 8.16 | 8.2 | 26.9 | 26.7 | 21.8 | 35.7 |
| 12 layers × 2 loops | 12× | 24× | 7.90 | 9.3 | 30.8 | **34.3** | **26.5** | 51.2 |
| Middle Loop: first 4 + middle 4×4 + final 4 | 12× | 24× | 7.81 | 11.0 | 32.3 | 28.3 | 25.0 | 56.5 |
| Ordinary 8 layers | 8× | 8× | 8.75 | 6.3 | 22.7 | 17.1 | 16.1 | 33.0 |
| 8 layers × 3 loops | 8× | 24× | 8.19 | 8.5 | 30.8 | 28.4 | 23.9 | 55.3 |
| Ordinary 6 layers | 6× | 6× | 9.25 | 4.0 | 19.3 | 17.7 | 14.6 | 24.1 |
| 6 layers × 4 loops | 6× | 24× | 8.42 | 8.2 | 28.7 | 29.8 | 23.7 | 56.1 |
| Ordinary 4 layers | 4× | 4× | 10.12 | 1.8 | 13.8 | 9.7 | 9.0 | 19.4 |
| 4 layers × 6 loops | 4× | 24× | 8.79 | 6.7 | 26.2 | 24.8 | 20.4 | **56.9** |

The “mean over 15 tasks” covers four closed-book QA tasks, five open-book QA tasks, and six math tasks. It **does not include the additional four basic-reasoning tasks**. Basic reasoning includes small tasks such as chains of variable assignment; it should not be read as comprehensive complex reasoning ability.

### 3.1 How to read the gains

The following are percentage-point differences computed from displayed source-table values, not additional experiments from the paper:

| Recurrent configuration | Math vs. same-parameter ordinary model | Basic reasoning vs. same-parameter ordinary model | Math vs. ordinary 24 layers | Basic reasoning vs. ordinary 24 layers |
|---|---:|---:|---:|---:|
| 12×2 | +7.6 | +15.5 | +5.0 | +3.7 |
| Middle Loop | +1.6 | +20.8 | −1.0 | +9.0 |
| 8×3 | +11.3 | +22.3 | −0.9 | +7.8 |
| 6×4 | +12.1 | +32.0 | +0.5 | +8.6 |
| 4×6 | +15.1 | +37.5 | −4.5 | +9.4 |

For example, 12×2 raises math from 26.7 to 34.3:

\`\`\`text
absolute gain = 34.3 − 26.7 = 7.6 percentage points
relative gain = (34.3 − 26.7) / 26.7 ≈ 28.5%
\`\`\`

The source table also has a derived \`% Gap\` row: how much a recurrent model closes the gap from a shallow baseline to the 24-layer baseline. For accuracy:

\`\`\`text
Gap = (recurrent score − shallow score at the same parameter scale)
      / (24-layer score − shallow score at the same parameter scale) × 100%
\`\`\`

It is not relative accuracy gain. The paper may calculate it from unrounded values, so recomputing from one-decimal displayed scores may not exactly match.

### 3.2 What this table can and cannot show

- **Equal-parameter comparison:** additional compute produces gains, but not free gains; 4×6 uses six times the FLOPs of ordinary four layers.
- **Equal-FLOPs comparison:** some reasoning metrics exceed the full baseline, but QA and language-modeling performance are not universally better.
- **Across configurations:** moving from 12×2 to 4×6 changes independent layer count, parameter count, and loop count together; it is not a single-variable loop-count ablation.
- **It does not establish depth extrapolation for a fixed model:** configurations are trained separately. It does not prove that a trained 12×2 model would improve if temporarily run six times.
- **FLOPs are not latency:** cache behavior, memory access, and hardware implementation also affect real speed.

This is the complete Table 3 model-configuration summary, not every experiment in the paper. Synthetic tasks, loop-count scaling curves, regularization, and per-task detail appear in other tables and figures with different protocols.

## 4. If inference loop count Y exceeds training loop count X, is it OOD?

**If X is a hard upper limit on forward loops during training, then Y>X is out-of-distribution generalization in recurrent depth.** Shared weights let the model continue executing; they do not guarantee correctness.

First establish what X means:

| Meaning of X | Does Y>X necessarily exceed the training forward range? |
|---|---|
| Mean loop count | Not necessarily; training may often or occasionally run above the mean |
| Number of backpropagated final loops | Not necessarily; the forward computation may already run more loops |
| Hard forward-loop maximum | Yes: clear depth extrapolation |

Huginn samples forward loop counts from a long-tailed distribution, uses roughly 32 as an average setting, and backpropagates through only the final eight loops. Therefore “eight backpropagated loops, 32 or 64 inference loops” is not evidence that training saw at most eight forward loops. A long-tailed distribution also does not imply finite training covers arbitrarily high loop counts. [Huginn §3.3–4.1](https://arxiv.org/html/2502.05171v2#S3.SS3)

### 4.1 Why can depth extrapolation sometimes still work?

This is a mathematical explanation from the discussion, not experimental proof of an individual model's internal mechanism.

An iterative solver can reuse the same rule at different step counts. If a model learns a repeatable update, not seeing “pass 100” does not mean it cannot execute that pass. The issue is whether later states remain in a region where that update rule is reliable.

Ideally, a correct-solution fixed point h* exists and later states satisfy:

\`\`\`text
F(h*, z) = h*
||F(h, z) − h*|| ≤ ρ ||h − h*||, where 0 < ρ < 1
\`\`\`

Then:

\`\`\`text
||h(Y) − h*|| ≤ ρ^(Y−X) ||h(X) − h*||
\`\`\`

This is a sufficient condition for additional execution to approach a solution. It requires a correct fixed point, a contraction property in the later region, and a useful output decoder; real Transformers have no general guarantee of these properties.

Getting closer to an internal fixed point also does not make accuracy monotonically improve. A model can converge to a wrong state, enter a periodic trajectory, or implicitly encode loop count in its state. **Weight sharing is not proof of a general algorithm, and convergence is not proof of correctness.**

## 5. Can extra looping degrade sharply? Ablation evidence

| Study | Setup and evidence location | Supported conclusion | Scope |
|---|---|---|---|
| _Stabilizing Extrapolation in Looped Transformers via Learned Stochastic Stopping_ (2026 preprint) | Shared three-layer module; main experiment caps training at 20; Figure 4 sweeps inference loops | Fixed-count training can have a narrow high-accuracy interval; randomized counts reduce prediction flips and improve stability | Small synthetic task; also studies input-length extrapolation |
| _End-to-end Algorithm Synthesis…Without Overthinking_ (NeurIPS 2022) | Trains for at most 30 loops; Figure 5 chess-puzzle controls degrade around 70; Figure 6 shows degradation on prefix sums and mazes | Further iteration can corrupt an answer that was already correct; input recall and progressive loss help a specific setting | Convolutional residual recurrent networks, not Transformers |

Sources: [2026 paper §4.2 / Figure 4](https://arxiv.org/html/2606.29983#S4.SS2), [2022 paper §4–5](https://arxiv.org/html/2202.05826#S5). The table deliberately does not turn visual curve trends into unsupported exact accuracy values.

The main controls in the 2022 study are base DT, progressive-loss only, input-Recall only, and both together. Recall supplies the original input on every pass; progressive training continues learning from intermediate states so the update is less tied to one fixed endpoint. In chess puzzles, the combination preserves accuracy while other DT controls degrade around 70 passes. [2022 paper §3–5](https://arxiv.org/html/2202.05826#S3)

### 5.1 The easy-to-misread oracle metric

Many summary scores in the 2026 paper use **oracle-over-iterations**: for each sample, the evaluator uses the answer to check whether any tested loop count was correct. That differs from the result selected by a deployed stopping policy.

\`\`\`text
One problem: wrong at pass 20 → correct at pass 30 → wrong again at pass 60
oracle-over-iterations: counts it as correct
fixed stop at pass 60: counts it as wrong
\`\`\`

So a high oracle score does not prove that over-looping never degrades or that the model knows when to stop. Check per-pass accuracy, prediction-flip rate between adjacent passes, and actual stopping-policy accuracy together. [2026 paper §3.3 and Appendix C.3](https://arxiv.org/html/2606.29983#S3.SS3)

Also separate **input-length OOD** from **recurrent-depth OOD**. If evaluation increases both input length and loop count, its decline cannot be wholly attributed to Y>X. To test one model, hold checkpoint and test set fixed, sweep Y, and group any input-length change separately.

## 6. How should the GPT-6 Astra rumor be recorded?

The OpenAI release material and system card checked in this discussion do not explicitly confirm that Astra uses a looped Transformer. Statements about less written reasoning or changed monitorability do not let us infer a shared-layer recurrent architecture.

Keep two conclusions distinct in later review: **the public looped-model techniques and experiments have evidence; the specific architectural attribution to Astra was not confirmed by official material found in this discussion.** This conclusion is dated and should be updated if an official architecture disclosure appears. [OpenAI release](https://openai.com/index/gpt-6-astra/), [Astra system card](https://deploymentsafety.openai.com/gpt-6-astra)

## 7. Self-test: can you answer without rereading?

1. **How many independent layer-weight sets and computation layers does 4×6 have?** Four independent layer-weight sets and 24 layers of computation; the corresponding layers are shared across six passes.
2. **What are Huginn's 132 layers?** Effective depth for r=32, not 132 independent layers.
3. **Does backpropagating only the final eight loops prove that forward computation runs at most eight loops?** No.
4. **Is moving from 26.7 to 34.3 on 12×2 a 7.6% gain?** It is a 7.6-percentage-point gain and about a 28.5% relative gain.
5. **Does 4×6 being highest on basic reasoning make it best overall?** No; it is not best on QA, math, or overall mean.
6. **Does Table 3 show that one fixed model becomes better the more it loops?** No; configurations are trained separately and their parameter counts also differ.
7. **Does Y>X immediately guarantee collapse?** No; it may improve, saturate, or degrade, so the per-pass curve is required.
8. **Does a model being correct on one pass make its stopping policy reliable?** No; oracle and actual selected-pass accuracy differ.

## 8. Discussion coverage and traceability

This note merges the following completed nodes by topic rather than copying the conversation in order:

| Discussion topic | Node ID | Location in this note |
|---|---|---|
| Astra rumor and technical introduction | 481bb549-4cf3-40d4-844c-226aa8cda0b3 | §1, §2, §6 |
| What R is and which layers loop | 0a1af874-795d-4181-be79-fe0a717a96a3 | §2 |
| Confirmation of 4×6 and Huginn 2+4×32+2 | 02b0278c-9eb5-458b-aaa6-8623ade641f2 | §2 |
| OOD principle for Y>X | 3373f3ff-cba3-457e-8bc2-80018bb0bd99 | §4 |
| Ablation evidence for over-looping | 93aa4f4f-b2af-4553-8b29-b213b8a3fbe5 | §5 |
| Core experiment and gains | e537e88e-c901-41cc-9676-ba63c76fbb1e | §3 |
| Every Table 3 configuration | 3adbe210-3012-4123-955f-c46bd7b366fe | §3 |

Original discussion-tree ID: \`3d0b888a-92ff-46d9-9cb7-21803da7e03b\`. The paper links close to the claims are the research evidence; node IDs exist to recover the questions and explanations in this session.
