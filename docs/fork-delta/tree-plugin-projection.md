# Tree plugin and projection fork inventory

> This is an authoritative second-level document. The index routes readers here; moving text out of the index does not reduce its product authority.

## Prototype-aligned Node and response affordances

- **Capability ID:** `prototype-node-response-affordances`
- **Behavior:** Tree Node 卡片、标签编辑、摘要、Rewind 和响应操作保持原型规定的语义、可访问性与多语言表现。卡片悬停使用不透明强调底色并增强边框和阴影，不透出画布或改变节点尺寸。已读终态 Node 只保留状态点，不显示通用「已完成」文字，包括选择切换期间。摘要编辑框显示覆盖或生成值；恢复立即显示生成值，保存只清除覆盖；生成值异步更新不能覆盖用户草稿。正式回复划选后，系统复制快捷键写入该选区的可见文本。 Human note 图标与左上状态点、右上用时共用16px顶行；仅人工标签占用标签行，备注有无不压缩摘要。ArrowUp/ArrowDown 聚焦目标卡片内部可聚焦的 treeitem；双击只选择一次，Space 选择与 Enter/F2 编辑保持各自语义。
- **Regression:** Node disclosure、action 或摘要退化为旧的视觉/语义表现；目标是原型层级、可访问性与完整/选中文本操作分离。划选后 Cmd+C / Ctrl+C 不能把选中文字写入剪贴板。
- **Automated checks:** `apps/server/test/services/plugin-helper-jobs.test.ts`、`apps/app/src/components/thread/timeline/ThreadTimelineRows.active-thinking.test.tsx`、`apps/app/src/components/thread/timeline/ThreadTimelineSurface.test.tsx`、`apps/app/src/components/thread/timeline/SelectableMessageProse.events.test.tsx`。`plugins/chat-tree/src/TreeView.test.tsx` 验证方向键的实际焦点与双击单次选择。`plugins/chat-tree/src/TreeNodeMetadataEditor.test.tsx` 验证摘要初始展示、覆盖、恢复及异步草稿保持；`apps/desktop/scripts/smoke-metadata-footer-ui.mjs` 验证保存、刷新和恢复的实际界面。其余行为按 **Upgrade check** 验证。
- **Dependencies:** chat-tree plugin、App Timeline action surface、Server helper/i18n。
- **Upstream disposition:** 上游 UI 重构时按这些交互结果重实现；不得以 rubric 文本或通用 action 替换。

- **Owning files:** `apps/server/test/services/plugin-helper-jobs.test.ts`; `plugins/chat-tree/src/{TreeNodeCard,TreeNodeMetadataEditor,i18n,tree-diagnostics}.ts*`; `plugins/chat-tree/app.tsx`; `packages/plugin-sdk/src/{app-contract,ai-services,internal/composer-customization-validation}.ts`; `apps/app/src/lib/plugin-app-definition.ts`; `apps/desktop/scripts/smoke-conversation-ui.mjs`; `apps/app/src/lib/provider-icon.ts`; `apps/app/src/lib/provider-icon.test.tsx`; `apps/app/src/components/thread/timeline/{MessageActionBar,ThreadTimelineRows,ThreadTimelineSurface,ThreadTimelinePanelContent,SelectableMessageProse,SelectableMessageProse.events.test}.tsx`; `apps/app/src/components/thread/timeline/useThreadTimelineController.ts`; `packages/server-contract/src/api/threads.ts`; `packages/thread-view/src/build-thread-timeline.ts`; `apps/server/src/services/threads/timeline.ts`; `apps/server/src/services/ai/{inference,plugin-helper-jobs,helper-models}.ts`; `packages/config/src/defaults.ts`; `plugins/provider-codex/src/ai/chatgpt-client.ts`; focused component, registration, helper-inference, and AI-service tests
- **Upstream boundary:** The chat-tree plugin owns Node disclosure, focus, subtree presentation, and the declared surface of its response actions. The shared App Timeline validates action registrations, filters actions before eligibility lookup, and owns triggering and tooltip coordination. The Server helper owns the grounded structured-summary prompt and persists provider-reported helper `usage` from `inferenceCompleteWithUsage`. The Codex plugin copies usage from a completed Responses payload. No Host protocol or product lineage contract changes.
- **Reason:** Preserve the accepted prototype's visual and semantic hierarchy with real product data: a fixed-width two-section neutral Node disclosure, a bottom-center connector-junction subtree control, rounded focus treatment without an inner rectangular ring, one Human labels editor with compact candidate-only suggestion chips, direct action-object outcome headlines instead of rubric narration, deterministic fallback from already-persisted rubric narration without rewriting user overrides, a Codex logo fallback for cached ProviderInfo missing its declared asset (retired when cached plugin icon metadata can guarantee the same availability), a concise Rewind control with its own icon and immediately updating adjacent tooltips, the active Turn's Thinking marker before its first Working/tool row using the Server's lifecycle-derived `activeTurnId` even before visible rows arrive or while turn details load, and a strict separation between complete-response operations and highlighted-text operations.
- **Upgrade check:** In both locales and at multiple canvas zoom levels, verify the disclosure remains readable and above every card, shows an explicit empty human-note section, and does not double-scale or change card bounds. ArrowUp/ArrowDown must move actual DOM focus to the inner treeitem, double-click must select once, and keyboard focus must follow the rounded card, the subtree control must expose the correct `aria-expanded` state without selecting the Node, the metadata editor must show generated text without persisting an override, restore it immediately and clear the saved override, preserve human drafts across asynchronous enrichment, expose only one Human labels field and keep candidate acceptance keyboard-reachable/retryable, final summaries must be grounded natural outcomes, and the complete-response action row must show localized Copy/Rewind icons and exact short labels while disabled reasons remain accessible separately. Selecting text must never render or query Fork/Rewind.

The final-summary helper reads only formal-response text for the current Thread and Turn through the accepted completion boundary. Its SQL uses the existing Thread/Turn/type index, so older Turns and tool payloads are not scanned or materialized before the 8,000-character limit. The SQLite regression checks the executed query and query plan as well as ordering, Unicode truncation, and exclusion of unrelated events.

## Plugin Conversation tree remains selectable beside 0.41 Info

- **Capability ID:** `plugin-conversation-tree-selectable`
- **Behavior:** 选择 Conversation tree 时画布可见，同时 Info 仍作为 Thread-owned fallback；选择 Info/Diff 会关闭插件选择。新建空顶层会话的首条直接用户消息持久接收后，仅当前聚焦会话自动打开树一次；重复、迟到、历史回填、删除/回退与重启不补开。
- **Regression:** Info 已持久选中时 plugin isActive 使 Conversation tree 永远不可见；目标是两者可独立切换。
- **Automated checks:** `plugins/chat-tree/src/server.test.ts`、`plugins/chat-tree/app.test.tsx`、`apps/app/src/lib/{thread-panel-auto-open,use-thread-panel-auto-open,plugin-thread-secondary-panel,plugin-app-definition}.test.ts*`。
- **Dependencies:** Thread secondary panel、ThreadDetailView、plugin selection。
- **Upstream disposition:** 上游改变右面板状态机时保持 Info fallback 和互斥选择。

- **Owning files:** `apps/app/src/lib/plugin-thread-secondary-panel.ts`; `apps/app/src/lib/{thread-tabs-sync,thread-tabs-sync.test}.ts`; `apps/app/src/views/thread-detail/ThreadDetailView.tsx`; `apps/app/src/lib/{thread-panel-auto-open,use-thread-panel-auto-open}.ts`; `plugins/chat-tree/src/{server,first-accepted}.ts`; `packages/plugin-sdk/src/{app-contract,internal/plugin-app-collector}.ts`; focused App tests
- **Upstream boundary:** Official 0.41 keeps an active Info or Diff tab whenever the right panel is open. The chat-tree plugin still registers a `defaultOpen` Thread secondary panel. 插件固定面板增加可选 `experimental_autoOpenSignal`；首次接收资格和已处理记录由插件 SQLite 所有，App 只处理一次性导航意图，不新增 Host 或云协议。
- **Reason:** If plugin `isActive` also requires the persisted Info tab to be null, Conversation tree never becomes the visible pane. Selecting the plugin panel must show the canvas while Info remains the Thread-owned fallback; selecting Info or Diff must close the plugin selection.
- **Upgrade check:** Unit tests require a `defaultOpen` plugin panel to be selected until `close()`, and `pluginThreadSecondaryPanelIsSelected` to stay false when selection is closed even if a default panel exists. On a real Thread, open the right panel and confirm Conversation tree paints `[data-tree-canvas-viewport]` without putting `xai-grok-pager` on PATH. 重查右面板状态机时，同时验证首次消息会打开已关闭面板，用户关掉后不再打开；切走后收到首次事件、返回、历史回填、重复接受及根 Rewind 后再发均不补开。

## Hidden transition accessibility

- **Capability ID:** `hidden-transition-accessibility`
- **Behavior:** 视觉上折叠的内容不出现在无障碍树中，同时保留既有挂载过渡。
- **Regression:** 折叠内容仍被屏幕阅读器读取；目标是视觉隐藏时移出 accessibility tree。
- **Automated checks:** `apps/app/src/components/ui/height-transition.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Tree transition CSS、Radix/React mounted state。
- **Upstream disposition:** 上游替换 transition 时保留 mounted 动画和 aria 隐藏的组合。

- **Owning files:** `apps/app/src/components/ui/{height-transition,height-transition.test}.tsx`
- **Upstream boundary:** Shared App presentation component; no plugin, Server, Host, or provider contract change
- **Reason:** Keep visually collapsed content out of the accessibility tree while preserving the existing mounted transition behavior
- **Upgrade check:** The component test verifies `aria-hidden=true` while collapsed and `false` while visible. Recheck callers that need mounted state and verify the idle Desktop does not expose hidden working status to assistive technology

## Product locale exposed to plugin UI

- **Capability ID:** `product-locale-plugin-ui`
- **Behavior:** 设置、命令元数据和 Tree 插件使用同一产品语言；用户内容、代码与日志不被翻译。插件声明的显示名为英语 Modified Codex / Modified Grok，简体中文界面译为 Codex 魔改版 / Grok 魔改版。Settings chrome 走目录翻译；Keep Awake、MCP、Claude Code 等专名保持英文。英语 key 不得含 CJK。
- **Regression:** 插件各自读取浏览器语言导致 Settings/命令/Tree 文案不一致；目标是统一产品 locale。英语界面出现汉字，或中文 Settings 机器/更新/插件页整页英文。
- **Automated checks:** `apps/app/src/lib/app-i18n.test.ts`、`apps/app/src/lib/plugin-localization.test.ts`、`apps/app/src/views/MachineSettingsView.test.tsx`、`apps/app/src/components/plugin/PluginSettings.test.tsx`。
- **Dependencies:** App catalog、chat-tree catalog、Settings language preference。
- **Upstream disposition:** 上游 i18n 改动时保留 system 的受支持中文标签和未翻译用户内容边界。

- **Owning files:** `packages/domain/src/app-settings.ts`; `packages/db/src/{schema,data/app-settings}.ts`; `apps/app/src/lib/{app-i18n,app-i18n.test,app-locale,app-command-metadata,plugin-localization,plugin-localization.test,host-update-status}.ts`; `apps/app/src/components/settings/**`; `apps/app/src/components/plugin/PluginSettings.tsx`; `apps/app/src/views/MachineSettingsView.tsx`; `packages/plugin-sdk/src/{app,app-contract,testing/app}.tsx`; `plugins/chat-tree/src/i18n.ts`; `plugins/provider-codex/server.ts`; `plugins/provider-acp/src/{known-agents,declaration}.ts`; `docs/reference/plugin-api-audit.md`; `docs/requirements/i18n-accessibility-visual-recovery.md`
- **Upstream boundary:** The App owns the persisted preference and its effective-language resolver. Plugins receive only a read-only concrete locale through `experimental_useAppLocale()`. Server-registered settings and Mention providers may attach validated `experimental_*ByLocale` maps; the host selects their visible copy without moving form or Composer ownership into the plugin.
- **Reason:** Settings, keyboard-command metadata, TreeView, response actions, temporary Tree panels, declarative Tree settings, and the Tree Node Mention section must use one product language preference instead of independently reading `navigator.languages` or inventing feature-local language settings. The App catalog owns host-rendered Settings copy and command-ID-based keyboard labels; the Tree catalog owns plugin workflow copy. Provider/model output, code, file names, logs, and user-authored labels remain untranslated. English keeps Rewind while Simplified Chinese uses 回退. `system` follows only supported Simplified-Chinese browser tags; all other tags resolve to English.
- **Upgrade check:** Change Settings → General among Follow system, English, and Simplified Chinese; verify a config-changed refresh updates every reachable Settings section, mounted Tree UI, host-rendered plugin settings, keyboard-command metadata, response actions, and Mention sections, survives a Desktop/Server restart, and `tdw settings general language <system|en|zh-Hans>` produces the same persisted setting. Run catalog completeness and key-page tests, then capture both locales in the real Desktop with keyboard/focus operation. Re-audit `experimental_useAppLocale`, both Plugin Setting localized-copy fields, the Mention-provider localized label, their Server validators, and all Plugin SDK test fakes before stabilization.

## Stable historical Turn-summary detail recovery

- **Capability ID:** `historical-turn-summary-recovery`
- **Behavior:** 历史摘要在投影范围升级后仍可恢复完整正确内容；无法协调时返回可重试冲突。
- **Regression:** 旧摘要范围无法对应新投影范围时抛内部错误或混入 sibling Turn；目标是完整恢复或结构化 retryable conflict。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** Thread summary projection、provider Turn、event ranges。
- **Upstream disposition:** 上游改变 range 字段时重做 reconciliation；不能以当前 Thread 全量文本替代历史 cutoff。

- **Owning files:** `packages/db/src/data/events.ts`; `packages/thread-view/src/build-thread-timeline.ts`; `apps/server/src/services/threads/timeline.ts`; focused Server and Thread View tests
- **Upstream boundary:** The shared Timeline still derives compact Working-output summary ranges from stored events. The detail route first honors the current exact range. Only when that identity no longer matches does the Server query the complete stable provider Turn and its accepted client request, then reconcile overlapping current summary segments from the same `turnId`. No Tree policy, provider runtime, Host wire, or public route field changes.
- **Reason:** An expanded historical summary can survive a Desktop restart while a projection upgrade changes its derived `sourceSeqStart/sourceSeqEnd`. The provider Turn remains stable; treating the old range as an internal Server error breaks otherwise valid immutable history. Recovery must preserve full untruncated Working output without importing interleaved or delegated sibling Turns. A range that cannot be reconciled returns a structured retryable conflict instead of an unhandled error.
- **Upgrade check:** Cold-start a long multi-Turn Thread with persisted expanded summaries from an older projection. Verify old and current ranges both load, multiple current segments from the requested Turn retain source order, interleaved sibling Turn content is absent, ordinary cursor pagination and scroll anchors remain unchanged, and a truly stale range produces the explicit recoverable state. Re-run full Thread View tests, focused public Thread data tests, and real Desktop expansion after restart.

## Historical conversation snapshots and cancellable pagination

- **Capability ID:** `historical-conversation-snapshots-pagination`
- **Behavior:** 读取历史节点时，消息、Goal、todo、上下文和后台状态都固定在同一截止点；分页可取消。节点选择预读复用按Thread/cutoff隔离的快照及包含environment/host的完整bootstrap查询；fresh缓存不再发相同读取或延长更新时间，stale/invalidated重新读取，并发选择共享请求但各自取消提交。删除Thread同时清理bootstrap和全部cutoff快照。树内切换保持根任务的面板布局身份，消息、审批与草稿仍使用各自执行/节点身份。
- **Regression:** 旧祖先或其 cutoff 时的状态被当前页面/状态替代；目标是初始和分页读取都固定同一 snapshot cutoff。
- **Automated checks:** `apps/app/src/lib/plugin-sdk-hooks.test.ts`; `apps/app/src/hooks/queries/thread-queries.test.tsx`; `apps/app/src/hooks/cache-owners/mutation-cache-effects.test.ts`; `apps/app/src/views/thread-detail/useHistoricalBranchSend.test.tsx`; `apps/app/src/views/thread-detail/ThreadDetailSecondaryContent.test.tsx`; `apps/app/src/views/thread-detail/ThreadDetailView.conversation-selection.test.tsx`。实际包切换和性能仍按 **Upgrade check** 补验。
- **Dependencies:** conversation query、pagination cursor、Goal/todo/context projection。
- **Upstream disposition:** 上游分页重构时保留 snapshot 与 page boundary 分离、AbortSignal 取消。

- **Owning files:** `apps/app/src/components/thread/timeline/useThreadTimelineController.ts`; `apps/app/src/views/thread-detail/projectTimelineRowsForConversationSelection.ts`; `apps/app/src/lib/plugin-sdk-hooks.ts`; `apps/app/src/hooks/queries/{query-keys,thread-queries}.ts`; `apps/app/src/hooks/cache-owners/{thread-detail-cache-owner,cache-invalidation-groups}.ts`; `apps/server/src/services/threads/{timeline,timeline-cache}.ts`; `apps/server/src/routes/threads/data.ts`; `packages/db/src/data/events.ts`; `packages/server-contract/src/api/threads.ts`; `packages/sdk/src/areas/threads.ts`; `apps/cli/src/commands/thread/show.ts`; corresponding App, Server, DB, SDK and CLI tests.
- **Upstream boundary:** The existing experimental conversation-selection API supplies ancestor segments. The public Timeline query now accepts an inclusive `throughSequence`, mutually exclusive with live `afterSequence` delta reads. Server and DB own historical event/state selection; the App owns atomic selection, isolated cache entries and cancelled pagination. No Host wire or new plugin member is introduced.
- **Reason:** Filtering only the currently loaded root page loses old ancestors and hidden-branch messages. Reading an old prefix also requires choosing goal, todo, context-window and background-task state before its cutoff, rather than choosing current state and filtering afterward. Every initial read and older page retains that cutoff. Pagination's smaller page boundary remains distinct from the snapshot boundary, preserving existing whole-item and task-state behavior.
- **Upgrade check:** Seed more than one latest window, select an old ancestor and a hidden branch, page across segment boundaries, then return to the live tip. Require no later messages or future state, no duplicated shared prefix, continued live invalidation, and exactly one cached initial read per segment. Switch twice during a pending older read; the previous signal must abort and its completion must not reset the current loading or scroll state. CLI `thread log --through-seq <seq> --all` must keep the same cutoff on every request. Keep snapshot keys separate from the live delta ring.

## Logical Tree persistence and compact Node projection

- **Capability ID:** `logical-tree-persistence-projection`
- **Behavior:** 每个已接受直接用户 Turn 都有耐久 Node 与精确身份、时间和状态；Tree 与实际执行 Thread 的关系正确投影。
- **Regression:** 接受 Turn 被重写/停止后 Node 身份、状态或选择错配，或把 Tree ID 当 Engine session；目标是每个直接 Turn 的耐久 Node 与正确投影。
- **Automated checks:** `plugins/chat-tree/src/TreeView.test.tsx`、`apps/app/src/views/thread-detail/ThreadDetailHeader.test.tsx`、`apps/app/src/components/plugin/PluginThreadSecondaryPanel.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** chat-tree persistence、Server Thread events、App/provider selection relay。
- **Upstream disposition:** 上游重构 Thread/Turn 生命周期时按 Node 不变量重实现；不得退回一 Node 一执行 Thread 假设。

- **Owning files:** `plugins/chat-tree/**`; `plugins/bb-official.json`; `packages/db/src/data/events.ts`; `packages/db/src/{migrate,schema,ids,index}.ts`; `packages/db/src/data/**`; `packages/db/test/**`; `packages/db/drizzle/{0087_damp_speed_demon,0088_worthless_the_leader,0089_broad_invaders,0090_skinny_secret_warriors,0091_aspiring_firestar,0092_lush_victor_mancha,0093_complex_thunderbolts,0094_fancy_martin_li,0095_petite_mindworm,0113_moaning_mister_sinister}.sql`; `packages/db/drizzle/meta/{0113_snapshot.json,_journal.json}`; `packages/server-contract/src/api/threads.ts`; `packages/sdk/src/areas/threads.ts`; `packages/plugin-sdk/src/{app-contract,backend-contract,testing/fake-plugin-host}.ts`; `apps/app/src/components/plugin/**`; `apps/app/src/views/RootComposeView.tsx`; `apps/app/src/views/thread-detail/**`; `apps/server/src/{internal/events,routes/threads/data}.ts`; `apps/server/src/services/{plugins/{plugin-api,plugin-runtime,plugin-service,plugin-service-internal,plugin-thread-events,plugin-agent-contributions,builtin-registry},threads/{thread-projections,thread-fork,thread-create-helpers,thread-create-request,thread-commands,thread-runtime-config,thread-runtime-display}}.ts`; `apps/server/test/services/plugins/**`; `packages/host-daemon-contract/src/{commands,session}.ts`
- **Upstream boundary:** Fork-owned plugin data and right-panel presentation use the generic plugin RPC/CLI boundary. A compact accepted-Turn route returns only accepted/request/provider identities plus exact accepted and terminal timestamps, terminal sequence, and status for incremental history backfill and restart recovery; it never returns prompt or response content. The normal bounded Thread projection also returns the one open provider Turn identity and accepted timestamp, so a Thread-level runtime can be attributed only to its matching persisted Node. The experimental `experimental_thread.turnAccepted` event delivers the accepted identity after durable insertion, and `experimental_thread.turnCompleted` delivers the inserted terminal event's timestamp. The event replay contract changes Host protocol 78 to 79: `acceptedEvents` now means rows newly persisted by this request, so an idempotent daemon replay returns an empty accepted list and cannot notify plugins twice. 去重键包含 Thread、Turn 与 client request identity；同一 Turn 的不同已接受 steer 不能被误删。 The later timestamp projection and plugin event do not change the Host wire.
- **Reason:** Store one product Node per accepted direct user Turn with stable `nodeId`, `parentNodeId`, owning bb Thread, accepted request/Turn, provider Execution Thread, event sequence, first durable accepted/terminal timestamps, terminal status, completion-read state, and metadata. A history rewrite that removes an accepted Turn, including stop-then-edit, prunes that Node and regenerates the replacement at the same parent. User-stopped interrupted Nodes display as Stopped; failed Nodes remain Needs attention. Empty visible Tasks own a Logical Tree container but no synthetic Node. Sequential Turns may share one execution Thread. Runtime, pending interaction, disconnect, and elapsed indicators match the transient open-Turn identity, while completed-unread and terminal error remain product fields of the matching Node; the plugin never applies a Thread-level indicator to sibling Nodes. Running cards derive elapsed time from the persisted accepted boundary; terminal cards freeze the total at the first persisted terminal boundary and expose the exact completion time only as delayed localized detail. Missing boundaries remain unavailable instead of falling back to renderer time. Selecting a completed Node writes only its matching completed sequence as read. Selecting a historical Node projects its ancestor prefix and adds the experimental `experimental_branchOnSend` intent; the App relays one text input to the named plugin RPC, which creates a hidden execution branch before accepting its child Node. Until that branch accepts its first input, the Tree projects the operation as a temporary card under its parent; the durable child Node replaces that card after acceptance, while a failed operation remains retryable. The App never infers Tree policy or silently drops attachments. Explicitly addressed hidden-branch IDs remain eligible for compact Server projection while ordinary Thread lists remain visible-only. The App-owned selected product Node and active conversation Thread return to the fixed panel through `experimental_selectedConversationNodeId` and `experimental_activeConversationThreadId`, so a route replacement, panel remount, or hidden branch's first accepted Turn cannot leave the center conversation and Tree card marker out of sync. The plugin never treats Logical Tree ID as an Engine Backend/Cache Session and never reads Prompt or Response text to draw the Tree. A transient response-action panel uses `navigate.experimental_openThreadSecondaryPanel({ id })` to restore its own registered fixed Tree panel after an identity-keyed Rewind selection succeeds, then closes only its own action tab; it leaves the action panel open and reports failure if the registered panel cannot be restored.
- **Telemetry extension:** The bounded `threads/turn-projections` endpoint reads final usage by the persisted `(bb Thread ID, provider Turn ID)` pair. It prevents later linear Nodes on the same Thread from inheriting an earlier or cumulative total. The normal projection also exposes an already-persisted Engine Backend/Cache Session only as `established` or `not-established`; Prompt Cache Group/Key remain explicitly unavailable until a redacted Engine field exists. Diagnostics are hidden by default, including while settings load; an explicit settings choice can reveal them. Normal cache-rate chips and persisted telemetry remain available. The plugin shows Logical Tree ID, product Node ID, accepted Turn/send, Execution Thread, bb Thread, and Backend Session as separate diagnostics. The two-scope Turn/Session cache comparison is one compact horizontal line of percent chips below the composer, through the experimental selected-node composer view and below-composer banner placement, without starting a Provider. One chip is enough when the two rates match; Session keeps summing completed ancestor Turns while a child is generating. The Tree workbench header does not repeat that comparison. Helper `usage` is persisted from `inferenceCompleteWithUsage` and shown on the Node as “AI 整理”; historical runs that never stored usage stay unavailable rather than a fake zero.
- **Upgrade check:** Focused tests prove zero Nodes for an empty Task, two stable Nodes for two accepted Turns on one execution Thread, 101-Node compact pagination, direct-user eligibility, duplicate realtime/backfill idempotency, metadata isolation by Node ID, explicit hidden-branch compact projection without sidebar exposure, a temporary parent card before acceptance followed by durable child-Node replacement, hidden-branch materialization only after acceptance, retry-safe branch creation, historical-send intent projection, relay input validation, App-owned fixed-panel selection restore and branch-first-turn promotion, shared session-title projection without a separate Tree Rename UI, and root deletion. DB, Server contract, SDK, and plugin event tests cover compact projection, malformed-row continuation, event identity, handler isolation, first-terminal timestamp idempotency, offline completion recovery, and frozen duration across restart; Host protocol tests remain at 79 for this event-ingestion boundary. Per-Turn telemetry tests require two linear Nodes on one bb Thread to retain distinct values, and identity tests require a persisted Backend Session never becomes a Prompt Cache Key. Re-audit `experimental_thread.turnCompleted`, `experimental_branchOnSend`, `experimental_selectedConversationNodeId`, `experimental_activeConversationThreadId`, `experimental_selectedConversationNodeId` on the composer view, `navigate.experimental_openThreadSecondaryPanel` registration ownership and its failure path, below-composer placement, and `experimental_closePanel` unmount/focus semantics; regenerate plugin declarations when updating the Plugin API, and exercise App relay retry/reload plus all Composer input kinds before stabilization. On upstream update re-audit event ingestion idempotency, Plugin API generation, accepted-Turn pagination, per-Turn telemetry, native timeline selection, and Server/Host protocol enrollment.

## Node deletion and sealed execution branches

- **Capability ID:** `node-deletion-sealed-branches`
- **Behavior:** 确认后删除 Node 及产品后缀，保留跨树/分支仍引用的执行历史，并可靠清理独立分支。Rewind 共用删除流程并无损恢复原始 prompt；根节点回退保留任务，通过新上下文边界阻止旧 Turn 回填。
- **Regression:** 删除中间 Node 后已删除 Turn 重新出现，或共享祖先被永久删除；目标是 sealed cutoff、suffix 删除和受保护 cleanup。
- **Automated checks:** `plugins/chat-tree/src/server.test.ts`、`plugins/chat-tree/src/TreeView.test.tsx`、`apps/server/test/threads/thread-deletion-cleanup.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** chat-tree deletion/hidden fork、Server deletion lifecycle、execution Thread。
- **Upstream disposition:** 上游删除机制变化时保留引用祖先与独立分支的不同处置。

- **Owning files:** `plugins/chat-tree/src/{server,rpc,i18n}.ts`, `plugins/chat-tree/src/{TreeView,TreeNodeCard}.tsx`; `apps/server/src/routes/threads/base.ts`; `plugins/chat-tree/src/{RewindResponsePanel.tsx,RewindResponsePanel.test.tsx}`; `apps/server/src/services/ai/{plugin-helper-jobs,inference}.ts`; `apps/server/src/services/plugins/{plugin-api,plugin-runtime,plugin-service-internal}.ts`; `apps/server/src/server.ts`; `packages/plugin-sdk/src/{app-contract,backend-contract,testing/app,testing/fake-plugin-host}.ts`; focused tests: `plugins/chat-tree/src/{server.test.ts,TreeView.test.tsx}` and `apps/server/test/{threads/thread-deletion-cleanup.test.ts,services/plugin-helper-jobs.test.ts,ai/inference.test.ts}`.
- **Upstream boundary:** Tree lineage, sealing, serialized exports/deletes/forks, and durable delete/rewind records remain plugin-owned. Physical Thread deletion and root clearContext use existing Server lifecycle routes. The optional experimental helper-job cancellation API targets Node IDs within its owning plugin, aborts pending work, and preserves completed results; no Host protocol change. App experimental draft preservation/selection APIs carry the operation identity, prompt and removed mention IDs while retaining local drafts.
- **Reason:** Several sequential product Nodes can share an execution Thread. Removing a middle Node must remove its suffix without invalidating an earlier sibling branch that still reads the retained prefix. The plugin persists the exact completed-event cutoff as a branch seal and rejects later accepted-Turn backfill, so deleted Turns cannot reappear after reload. A later send from that retained Node uses the existing exact-cutoff hidden fork path. When a deleted closure begins an independent execution branch, the plugin lists every affected branch Thread, stores a durable cleanup operation, and invokes the Server's protected deletion lifecycle; a failed acknowledgement remains visible and retryable.
- **Upgrade check:** Run `server.test.ts` and `TreeView.test.tsx` through the `bb-plugin-chat-tree` Turbo filter, and `thread-deletion-cleanup.test.ts` through `@bb/server`. Verify A-B-D sharing one Thread with sibling C from A: deleting B leaves A/C, seals the shared source at A, and neither reload nor later continuation exposes B/D. Verify deleting C submits every ordinary fork descendant child-first before C, permanently deletes their provider rollouts through the Server lifecycle, and preserves root/siblings. Simulate a lost delete response and retry the same confirmed request; it must converge without recreating the branch. Check confirmation scope, English/Simplified-Chinese labels, keyboard focus, retained-parent selection, and no direct plugin rollout-file deletion. Provider history rewrites must remove invalid descendant Nodes and their execution-branch source records together. Cold recovery must reconcile an explicitly accessed branch and its root; background branch pagination keeps its existing request limit. Late accepted events and reloads must not recreate a removed branch. Re-audit any upstream change to Thread tombstones, hidden-fork ownership, accepted-Turn pagination, or plugin RPC lifecycle.

## Explicit cross-Node Context References

- **Capability ID:** `explicit-cross-node-context-references`
- **Behavior:** @ Node 引用只消费匹配发送操作的耐久元数据，精确移除重复继承前缀，不合并执行 Thread。
- **Regression:** 并发发送或 fork 消费别人的 pending 引用，或重复继承父前缀；目标是按操作 ID 精确消费并去重。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** chat-tree mention records、send operation、hidden execution fork。
- **Upstream disposition:** 上游输入/mention 接口变更时保留 operation-bound 语义，不合并执行 Thread。

- **Owning files:** `plugins/chat-tree/src/{server,rpc}.ts`; `packages/plugin-sdk/src/{backend-contract,testing/fake-plugin-host}.ts`; `apps/server/src/services/{plugins/{plugin-api,plugin-service,plugin-mentions},threads/{thread-send,queued-messages}}.ts`; `apps/app/src/views/thread-detail/threadHistoricalBranchSend.ts`; generated plugin declarations and focused SDK/Server/App/plugin tests.
- **Upstream boundary:** `PluginMentionProviderRegistration.experimental_resolveMany` is a generic, bounded, same-provider grouped mention resolver. Core Server still creates the accepted input and owns its request ID; the Tree plugin owns its metadata-only context assembly and product Context Reference records.
- **Reason:** Explicit `@` Node references must use the selected Node's durable metadata while removing the target Node's inherited `parentNodeId` prefix and shared source prefixes exactly once. Pending records keyed by the send operation become requested Context References only after the matching accepted Turn produces its consuming Node. Direct input matches its exact request ID; a pending fork is consumable only after its own operation records the created child Thread, and only by that child. A concurrent parent input or another fork must not consume it. A historical send carries its native text mention records through the App relay; the plugin resolves its own Node records before creating its existing hidden execution fork. This does not merge execution Threads, mutate rollouts, or treat product Nodes as provider history.

## Node Memory Directory and bounded native tools

- **Capability ID:** `node-memory-directory-bounded-tools`
- **Behavior:** 默认开启的 Cross-node lookup 控制每个 Node 的 Memory 目录和 native tools；启用时它们受限、可定位且不泄露非目标节点内容，关闭时不注入目录或配置工具。Directory 与工具说明必须点名四个 native 工具，并写明查看其他 Node 只用它们。索引或回复搜索的空 `terms` 返回零条匹配，不把这次调用标成失败工具。
- **Regression:** 首轮 Agent 配置发生在 accepted 事件之前，不能因尚无 branch 漏注册四个工具；预注册也不能放宽实际读取的同树与已接受 Node 检查。节点 Memory 与工具始终受当前 Node 边界约束。空搜索词不得变成用户可见的 Invalid arguments 失败。说明不得弱到模型改去读 AGENTS.md 或 ThinkDeepWide CLI。
- **Automated checks:** `plugins/chat-tree/src/server.test.ts`、`plugins/chat-tree/src/node-memory.test.ts`、`apps/server/test/services/plugins/plugin-agent-tools.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** chat-tree memory store、native tool allowlist、Node identity。
- **Upstream disposition:** 上游工具接口变化时保留路径/能力限制；不能由更宽泛的 Workspace 访问接替。

- **Owning files:** `plugins/chat-tree/src/{server,node-memory}.ts`; `plugins/chat-tree/src/{server,node-memory}.test.ts`; `packages/plugin-sdk/src/backend-contract.ts`; `apps/server/src/internal/tool-calls.ts`; `apps/server/test/{services/plugins/plugin-agent-tools,internal/internal-events-tool-calls}.test.ts`
- **Upstream boundary:** `PluginAgentToolContext.experimental_turnId` and
  `experimental_toolCallId` preserve two identities the Host already delivers
  to Server when it invokes a native plugin tool. The Tree plugin uses them to
  attribute automatic Context References to the exact consuming Turn.
- **Reason:** The plugin persists its own canonical formal-response document
  and block projection, then injects only a bounded metadata Directory while Cross-node lookup is
  enabled. Disabling the default-on setting withholds the directory and the four tools from subsequent
  Agent configuration; their registered execute paths still reject before a read, while stored Nodes
  and references remain unchanged. When
  that Directory omits Nodes, its index-search tool uses the plugin-owned FTS
  index; the other tools read a Node Detail, search one formal response, or
  page that response. Only Detail/response reads create
  automatic Context References; index search never does. Working output, tool
  output, reasoning, rollouts, prompt text, and provider-session data remain
  outside the projection. Read state is advisory: each command-config
  resolution marks prior reads uncertain instead of claiming that a later
  provider recovery preserved them.
- **Upgrade check:** With Cross-node lookup enabled and disabled, verify configuration, directory injection,
  and all four registered tool paths follow the setting; disabling must preserve stored Nodes and
  Context References. Send repeated and overlapping Node mentions from a direct Composer and from a historical branch. Verify one bounded agent-only context, source/target logical-Tree validation, no duplicate inherited prefix, a failed/deleted source blocking dispatch while preserving the draft, and idempotent requested references after accepted input/reload. Re-audit grouped resolver timeout/error behavior, request-ID propagation through queued sends, App relay mention preservation, and generated Plugin SDK declarations before upstream stabilization.

## Conversation Markdown export and local destination selection

- **Capability ID:** `conversation-markdown-export-local-destination`
- **Behavior:** ThinkDeepWide can copy a selected root-to-Node path as Markdown or write that same path to a picked local directory through the export submenu, or render the whole Tree as de-duplicated branch Markdown files plus an index. A completed Codex or modified-Grok Node can also export its root-to-node native conversation into a selected local-Host workspace. The experimental local-folder-picker SDK hook returns a directory on the App's local Host, never a remote Thread's Host.
- **Regression:** An export includes sibling/later/Working/tool content, duplicates common ancestors across branch files, writes outside the chosen Host directory, attributes a local export destination to a remote Thread, leaves a Codex export without verified native project membership, or lets an incomplete/non-Codex/non-Grok Node request a native session.
- **Automated checks:** `plugins/chat-tree/src/conversation-export.test.ts`; `plugins/chat-tree/src/server.test.ts`; `plugins/chat-tree/src/TreeView.test.tsx`; `apps/app/src/lib/plugin-local-folder-picker.test.tsx`; `plugins/chat-tree/src/native-codex-export.test.ts`; `plugins/chat-tree/src/native-grok-export.test.ts`. Native Server/Host registration and Desktop selection remain in **Upgrade check**.
- **Dependencies:** chat-tree RPC/CLI, Timeline summary details, native Codex/Grok session export, Host file SDK, Plugin SDK App runtime, local Host daemon capability.
- **Upstream disposition:** Keep export assembly in the plugin and Host-local file mutation in the existing SDK; upstream Timeline, native-engine, or SDK changes must preserve exact cutoff and selected-Host boundaries.

- **Owning files:** `scripts/native-export-cli-recheck.mjs`; `scripts/native-grok-export-recheck.mjs`; `plugins/chat-tree/src/{conversation-export,conversation-export.test,server,server.test,rpc,native-export-contract,native-export-host,native-export-host.test,native-codex-export,native-codex-export.test,native-grok-export,native-grok-export.test}.ts`; `plugins/chat-tree/package.json`; `apps/host-daemon/src/{plugin-host-manager,plugin-host-manager.test}.ts`; `apps/app/src/lib/plugin-local-folder-picker.ts`; `apps/app/src/lib/plugin-local-folder-picker.test.tsx`; `packages/plugin-sdk/src/{app,app-contract,testing/app}.tsx`; `packages/plugin-api-map/src/{surfaces.ts,wireframes.tsx}`; `packages/plugin-api-map/test/{surfaces,agent-reference}.test.ts`; `docs/reference/plugin-api-audit.md`.
- **Upstream boundary:** The plugin reads Timeline and turn-summary details through the existing SDK, filters to the accepted prompt and matching formal response, and calls existing Host file APIs. `experimental_useLocalFolderPicker()` is an App-owned capability that reports the machine displaying the App; it returns `{ hostId, path }` or `null` and does not write files itself. Native export receives that exact Host ID and uses the returned directory as the native session workspace; its `directoryPath` result is the selected project directory, while the session is registered in the destination native home. The dismissible success dialog reports that project and the corresponding native client, without a rollout path or session ID. No provider history, Host protocol, or remote-workspace identity is inferred from the selected directory.
- **Reason:** A historical path must be reproducible from its exact retained timeline source without treating a whole Thread as the selected conversation. The tree form must keep shared ancestors once, represent each fork as a new branch file, and supply an index that lets a reader follow parent branches. File export allocates one new child directory and removes that directory only after a partial write failure. The public picker boundary prevents a remote Task from redirecting a user's local export path. The UI exposes native export only for completed Codex/Grok Nodes, preserves editor drafts, and clears its busy state after failure. The six plugin files with provider-format selection are explicit count-bound G1 exceptions owned by this capability; moving native import into a provider capability API retires those exceptions. Codex uses the modified App Server `thread/import` to persist visible completed turns through ThreadStore. It resolves an exact native project root with paginated `project/list`, creates missing project metadata with a directory-derived idempotency key, assigns the imported thread through `thread/metadata/update`, and verifies both read-back membership and a state-database-only project list. Failure deletes only the imported session; project metadata may be shared by concurrent exports and is retained. Grok uses its existing `session/import` transcript interface; runtime-generated system prompts and materialized chat caches are not copied into the imported transcript. Native export creates no portable child directory. The Host worker receives trusted Engine executable paths, while session/SQLite roots are explicitly the destination native home; the native Server/Host flow passed main integration and real Desktop folder selection on 2026-09-08. Fresh native processes read the exported Codex and Grok formal messages, and exact native sessions were permanently deleted afterward.
- **Upgrade check:** Run the focused plugin export and App hook tests. In Desktop, select a local directory while viewing a remote Thread, cancel once, then export a historical path, a forked Tree, and a completed Codex/Grok native conversation. Confirm the returned destination uses the local Host, cancellation writes nothing, the path contains only root-to-target formal turns, every Tree Node occurs once across branch files, the index links each fork correctly, a forced write failure removes only the new export directory, and native export registers a session in the native home, uses the selected project as cwd, creates no portable child directory, and displays a dismissible project destination dialog. Verify actual Codex Desktop discovery separately from CLI, including its independent catalog and explicit projectless exclusions. Confirm repeated exports reuse the native project, later project pages are considered, mismatched or absent membership fails, and cleanup preserves existing projects. The 2026-09-17 official project query and two-turn readback passed; the user also confirmed finding and opening that export in Codex Desktop. Official CLI 0.154.0 TUI resume rendered both turns and reached Ready after explicit CR confirmation of trust prompts; see the TUI evidence. The 2026-09-17 authenticated Grok standard session/load passed in both the packaged Engine and official CLI, with two exported turns replayed and precise session cleanup; see the recheck. The 2026-09-08 Desktop check passed folder cancellation, tree Markdown export, root-to-selected-node clipboard content with sibling exclusion, and both native export/readback paths; retain those boundary assertions after upgrades.

## Per-pane conversation-selection pending protection

- **Capability ID:** `per-pane-conversation-selection-pending`
- **Behavior:** A plugin-driven historical conversation switch marks only its owning pane pending until every selected Thread prefix is readable, then commits atomically or preserves the prior conversation.
- **Regression:** A pending switch disables another pane, a failed prefix clears the currently visible conversation, or an obsolete request resets the newer pane's pending state.
- **Automated checks:** `apps/app/src/lib/plugin-sdk-hooks.test.ts`.
- **Dependencies:** plugin navigation hook, pane context, Timeline snapshots, Thread detail cache owner.
- **Upstream disposition:** Preserve pane-scoped tokens and generation/abort ownership if upstream changes plugin navigation or Timeline cache APIs.

- **Owning files:** `apps/app/src/lib/{plugin-sdk-hooks,plugin-sdk-hooks.test}.ts`; `apps/app/src/views/thread-detail/useHistoricalBranchSend.ts`; `apps/app/src/views/thread-detail/ThreadDetailPromptArea.tsx`; focused App tests.
- **Upstream boundary:** The existing experimental conversation-selection API supplies segment identities; the App owns preloading, per-pane pending tokens, cancellation, cache insertion, and route commit. The plugin receives no pending-state mutation API.
- **Reason:** A historical switch reads multiple ancestor prefixes asynchronously. Its pending state belongs to the pane that requested it, rather than to a global Thread or plugin flag, so another pane remains interactive. Completion commits only after every required prefix is present; cancellation, failure, or a superseding generation removes the owning token without replacing the prior native conversation.
- **Upgrade check:** Start a delayed switch in one split pane, verify only that pane is pending, then resolve, reject, and supersede it. Confirm the other pane stays enabled, the old conversation survives failure, and no late completion clears the current pane's pending state. Re-run after Timeline cache or split-pane navigation changes.

## Tree canvas viewport and controls baseline

- **Capability ID:** `tree-canvas-viewport-controls`
- **Behavior:** Tree 画布填充工作区，默认适配实际布局；用户的平移、缩放、适配和重置选择可预测地保留。切换已渲染 Node 时画布世界节点保持挂载，主对话切换不得整棵卸载 TreeView。新建或选中 Node 时默认Keep current view；用户显式开启Follow selected node后把该卡片移到画布中心并保持当前缩放，选择跨重启保存，既有已保存偏好不迁移。工具栏可独立隐藏 Context Reference overlay 连线，谱系边保持。可见性按项目与 Logical Tree 在当前客户端保存，节点切换、面板重挂载、刷新和回放引用数量更新均不能绕过隐藏选择，只有显式打开才恢复。
- **Regression:** 自动 fit 覆盖用户视口，或 tooltip 重叠/失焦；切节点整棵卸载闪白；关闭引用列表才关掉连线；关闭跟随后新建子节点仍把画布拽走。目标是默认一次适配、后续用户偏好优先，引用线开关与引用列表独立，跟随开关与 Fit/Reset 独立。
- **Automated checks:** `plugins/chat-tree/src/TreeCanvas.test.tsx`、`plugins/chat-tree/src/TreeView.test.tsx`、`apps/app/src/components/plugin/PluginThreadSecondaryPanel.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Tree canvas layout、viewport persistence、toolbar tooltip。
- **Upstream disposition:** 上游画布库变更时保留 100% 上限、reset 起点和单 tooltip 语义。

- **Owning files:** `apps/app/src/components/{secondary-panel/ThreadSecondaryPanel,plugin/PluginThreadSecondaryPanel}.tsx`; `plugins/chat-tree/src/{TreeView,TreeCanvas,reference-line-storage,rpc,server,i18n}.ts*`; `packages/shared-ui/src/components/ui/tooltip.tsx`; focused App/plugin canvas tests.
- **Upstream boundary:** The existing `threadSecondaryPanel` slot remains the only host boundary. Its active content wrapper is a flex column so a plugin panel can receive the full available height without a new Plugin API option. Shared Tooltip exposes one optional animation switch whose default preserves upstream behavior; only the Tree Canvas toolbar uses the immediate mode.
- **Reason:** Conversation Tree is a spatial workbench, not a fixed-height card. The plugin canvas fills the available normal or focus-panel area. With no valid user viewport preference, its first complete measured layout fits to the actual canvas; this default is not written as user preference. Pan, zoom, explicit fit, and reset then persist as the user's viewport and win over later automatic fitting. When follow-selected-node is on and selection changes to a measured Node, the canvas keeps the current zoom and centers that card in the viewport; it does not reset the user's pan/zoom choice. Turning follow off keeps that selection and conversation switch without panning. Fit-to-content never enlarges a small Tree beyond 100%; reset restores 100% at the initial pan origin. Every toolbar control, including header refresh, has one localized product tooltip on hover and keyboard focus, and moving between adjacent controls replaces it immediately rather than overlapping enter/exit animations.
- **Upgrade check:** Open a fresh Tree in normal and focused panels, including a narrow drawer and a 15-node Chinese fixture. Confirm no lower blank region, visible fitted cards/connectors, and no persisted viewport after the automatic fit. Select a newly added sibling and require its measured card to be centered while the saved zoom remains unchanged. Pan/zoom/fit, reopen, and restart; confirm the exact saved viewport returns and is not reset by a layout refresh. Hover and keyboard-focus every toolbar control in English and Chinese, then move quickly between adjacent controls; require exactly one current tooltip, no native `title`, and fit zoom no greater than 100% while reset returns to the 100% origin.

## Tree focus shortcut and Escape ownership

- **Capability ID:** `tree-focus-shortcut-escape`
- **Behavior:** Tree 可通过持久快捷方式进入焦点模式；Escape 按编辑器、覆盖层和画布的明确优先级恢复界面。
- **Regression:** Escape 在编辑器关闭动画期间直接退出面板，或焦点模式无法恢复；目标是确定的 editor/overlay/canvas 优先级。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** Tree focus state、keyboard shortcut、Radix editor transition。
- **Upstream disposition:** 上游快捷键或 panel transition 改动时保留 Escape 所有权顺序。

- **Owning files:** `plugins/chat-tree/src/{TreeCanvas,TreeNodeMetadataEditor}.tsx`; `apps/app/src/components/{settings/KeyboardSettingsSection,tools/PluginDetail,secondary-panel/ThreadSecondaryPanel}.tsx`; `apps/app/src/views/thread-detail/{ThreadDetailView,ThreadDetailSecondaryContent,SplitWorkspaceSecondaryPanelHost,PaneContext}.tsx`; focused plugin and App tests.
- **Upstream boundary:** The plugin keeps one canonical `treeFocusShortcut` setting through the existing plugin-settings route. The App projects that same field into Settings → Keyboard and the active plugin detail; it does not create a second shortcut value.
- **Reason:** The full-panel Tree workbench needs a discoverable persisted shortcut and a deterministic restore action. An open Node editor owns the first Escape. The canvas records that ownership before Radix changes the editor to its closing animation state, so the next Escape restores the normal workbench even while the closing DOM still owns focus. With no open editor or other overlay ownership, Escape restores from a Node, toolbar button, or zoom input on the first key press. Tree focus entry and exit also bypass the shared panel transition for one painted layout, avoiding a redundant slide/zoom while preserving ordinary panel animations.
- **Upgrade check:** Edit the Tree focus shortcut through Settings, reload, and verify the configured chord enters and exits while the Tree canvas is active. Sample the Tree rectangle from the first frame after both changes: every sample must equal the final focus or restored rectangle, while ordinary panel open/close still retains its transition classes. In focus view, test one Escape from a Node, toolbar control, and zoom input. Open a clean and dirty Node editor; verify editor close/confirmation owns the first Escape and the next restores the workbench. Repeat in English and Simplified Chinese and re-audit generic plugin-setting projection before changing the active Tools or Keyboard settings routes.

## Composer stack measurement stability

- **Capability ID:** `composer-stack-measurement-stability`
- **Behavior:** Composer 高度测量避免因 ReactNode 重建造成循环 layout commit。
- **Regression:** ReactNode 重建触发同步测量循环，最终卸载 App root；目标是 pre-paint 一次测量和 ResizeObserver 更新。
- **Automated checks:** `apps/app/src/components/promptbox/FollowUpPromptBox.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Composer stack、ResizeObserver、React layout state。
- **Upstream disposition:** 上游 Composer layout 变更时保留无同步重测循环。

- **Owning files:** `apps/app/src/components/promptbox/{FollowUpPromptBox,FollowUpPromptBox.test}.tsx`
- **Upstream boundary:** This is an App presentation fix. Plugin banners and queued-message stack content stay on their existing Composer slots and contracts.
- **Reason:** Elastic Composer height uses one pre-paint stack measurement and later `ResizeObserver` notifications. Re-measuring synchronously whenever a caller recreates the stack ReactNode can feed the resulting textarea-height state into another layout commit until React unmounts the App root.
- **Upgrade check:** Recreate stack ReactNodes repeatedly while keeping their rendered height stable, then expand a plugin banner through `ResizeObserver`. The first case must not trigger repeated synchronous measurements; the second must still update the elastic minimum height. In the launcher-managed Desktop, verify the App root remains mounted and no `Maximum update depth` error names `FollowUpPromptBoxWithComposer`.

## Empty main Composer compact presentation

- **Capability ID:** `empty-main-composer-compact-presentation`
- **Behavior:** 桌面主 Composer 空闲时显示紧凑单行。只点击聚焦不展开；开始输入、已有草稿/附件后再聚焦、或语音进行中才展开。点到 Composer 外收回，展开和收回有高度动画。展开后的底部信息栏永不换行：按实际宽度依次隐藏机器、路径、其余非百分比项，最后隐藏整行；扩宽和内容更新时恢复可容纳的最高完整程度。
- **Regression:** 空主 Composer 点一下就占大高度，或点外面收不回去、没有动画；副 Composer 被误压缩。展开后的底栏在窄窗口换行、隐藏顺序错误、整行隐藏后仍占空间，或扩宽后无法恢复。目标是仅主桌面 Composer 按输入/草稿/附件/语音派生展开，失焦收回，并按实际可用宽度保持底栏单行及可逆显示。
- **Automated checks:** `apps/app/src/components/promptbox/FollowUpPromptBox.test.tsx`; `apps/app/src/components/promptbox/PromptBoxInternal.test.tsx`; `apps/app/src/components/promptbox/FollowUpComposerFooter.test.tsx`（五阶段显示、反向恢复、空行收起与异步内容更新）；`apps/desktop/scripts/smoke-metadata-footer-ui.mjs`（真实桌面中的 100 个宽度样本、五阶段及反向恢复）；`apps/desktop/scripts/smoke-conversation-ui.mjs`（1440px 与 1280px 窗口中的实际底部控件命中和缓存悬停）。
- **Dependencies:** PromptBox identity、Desktop layout、interaction state。
- **Upstream disposition:** 上游 Composer 改动时保留派生状态而非持久化开关。

- **Owning files:** `apps/app/src/components/promptbox/{FollowUpPromptBox,FollowUpComposerFooter,ThreadEnvironmentSummary,PromptBoxInternal}.tsx`; `apps/app/src/app.css`; focused tests beside these components; `apps/desktop/scripts/{smoke-conversation-ui,smoke-metadata-footer-ui}.mjs`
- **Upstream boundary:** This is an App-only presentation and focus-policy change. It reuses the existing PromptBox compact rendering and height animation; draft, attachment, submit, plugin customization, Server, Host, and provider contracts do not change.
- **Reason:** An empty Desktop main Thread Composer should reserve one row until the user types. Its compact state is derived from primary-Composer identity, interaction expansion, trimmed text, attachment count, and voice; it is not stored. Pointer focus on an empty box does not expand it. The first non-empty draft or attachment while focused expands it, and leaving the Composer restores the compact row even if draft text remains. Focusing a compact box that already has text or attachments expands it again. Passive autofocus is suppressed only while that desktop state is compact. The expanded footer measures its live content and hides machine, project/path, other non-percentage controls, then the whole row as space decreases. Increasing width restores those groups in reverse order; visible controls retain their interactions. The footer never wraps. New-Thread, side-chat, and queued-message behavior remains unchanged. Mobile still expands on focus.
- **Upgrade check:** Open an idle Desktop Thread and verify the empty main Composer starts as one compact row. Click it without typing: it stays one row. Type, and it expands with a height animation; click outside, and it collapses with the same animation. Re-focus a compact box that still has draft text and it expands again. Re-run focused FollowUpPromptBox and PromptBoxInternal tests, App typecheck, and inspect the real Desktop through all five footer visibility stages and back, including asynchronous content updates and hidden-row height. Re-audit upstream changes to PromptBox compact rendering, passive autofocus, focus commands, mobile keyboard coordination, and footer controls before retaining this delta.

## Selected-node timeline prefix clip

- **Capability ID:** `selected-node-timeline-prefix-clip`
- **Behavior:** 选择 Tree Node 后 Timeline 只显示该节点祖先前缀，不显示后续子分支或兄弟消息。
- **Regression:** 选中祖先仍显示后续 child/sibling 消息；目标是按 throughSequence 截取已加载 Timeline。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** chat-tree select RPC、App Timeline rows、Thread conversation state。
- **Upstream disposition:** 上游 Timeline 数据模型变更时保留 live tip 与已完成 sequence 的边界。

- **Owning files:** `apps/app/src/views/thread-detail/{projectTimelineRowsForConversationSelection,ThreadDetailView}.ts`; `apps/app/src/components/thread/timeline/useThreadTimelineController.ts`; `apps/app/src/lib/plugin-sdk-hooks.ts`; `packages/plugin-sdk/src/app-contract.ts`
- **Upstream boundary:** App timeline projection of a plugin conversation selection. No Host protocol change. Hidden-branch stitching across Threads is out of this clip.
- **Reason:** Selecting a Tree Node must show only that node's ancestor prefix. The plugin sends `experimental_selectThreadConversation` with per-segment `throughSequence`. The App clips already-loaded rows so a selected ancestor does not keep later child or sibling messages. A live tip omits a completed sequence while its Turn is still running.
- **Upgrade check:** Controller and projection tests clip to `throughSequence` and keep a running tip visible. After an upstream timeline-controller change, selecting an ancestor must not show later messages on the same Thread.

## Codex-style response annotation

- **Capability ID:** `codex-style-response-annotation`
- **Behavior:** 正式回复引用以紧凑 Codex 标记显示，并在发送时以规定格式附加到用户提示前。
- **Regression:** 引用回复显示成展开 quote 或发送格式错误；目标是紧凑 marker 与发送前 annotation block。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** Composer annotation state、markdown rendering、send formatter。
- **Upstream disposition:** 上游 Composer 重构时保留 chips 为唯一 Composer 表现。

- **Owning files:** `apps/app/src/lib/{response-annotations,plugin-message-actions,plugin-slots,plugin-sdk-app-impl,plugin-sdk-hooks,fixed-panel-tabs,fixed-panel-tabs-state,thread-secondary-panel,relative-time}.ts`; `apps/app/src/components/thread/**`; `apps/app/src/components/promptbox/**`; `apps/app/src/hooks/**`; `apps/app/src/lib/command-palette/palette-settings-actions.ts`
- **Upstream boundary:** App Timeline and Composer presentation. Send still prepends formatted text into the existing prompt input. No Server, Host, or provider contract change.
- **Reason:** Annotating a formal response uses compact Codex-style markers on the quoted span, not an expanded quote block in the Composer. Composer chips are the only Composer representation. Sending prepends the annotation block and a blank line before the user prompt.
- **Upgrade check:** Annotation unit tests cover marker ranges, chip rendering, and the blank line before the prompt. Component tests require comment edits to preserve every message's existing highlight nodes, keyboard focus, and pending selection while immediately updating the shared comment state. Highlight effects depend only on quote ranges and badge numbers; additions/removals renumber the affected markers. After an upstream selection-menu or PromptBox change, keep span markers and do not paste a quote block into the editor.

## Manual Composer height

- **Capability ID:** `manual-composer-height`
- **Behavior:** 用户可从顶部调整 Composer 高度，选择持续到再次调整、恢复紧凑行或提交。
- **Regression:** 拖拽高度不保持，或提交后不恢复 autosize；目标是展开主 Composer 顶边调整的明确生命周期。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** PromptBoxInternal、Composer layout、autosize。
- **Upstream disposition:** 上游高度系统变化时保留顶边范围和 submit reset。

- **Owning files:** `apps/app/src/components/promptbox/PromptBoxInternal.tsx`
- **Upstream boundary:** App-only resize of the already-expanded Desktop main Composer. Compact-row policy stays on the empty-Composer capability.
- **Reason:** The complete layout can be resized from the top edge. The chosen height stays until the user resizes again or the compact row returns. Submit restores autosize.
- **Upgrade check:** PromptBoxInternal tests freeze height after a drag and restore autosize on submit. After an upstream PromptBox height change, keep the top-edge drag on the expanded main Composer only.

## Conversation message font size

- **Capability ID:** `conversation-message-font-size`
- **Behavior:** 设置中的消息字号只影响对话文本并本地保存，不改变窗口、Tree 卡片或 Composer chrome。默认 `1rem`、行高 `1.7`，对齐 Codex Desktop 对话正文字号与行距。
- **Regression:** 调整设置会缩放 chrome/Tree/Composer，或选择不保存；目标是仅消息 CSS token 和本地偏好。
- **Automated checks:** `apps/app/src/components/settings/MessageFontSizeSetting.test.tsx`、`apps/app/src/components/ui/theme.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** message-font-size token、Settings control/theme、ConversationMessageContent。
- **Upstream disposition:** 上游 theme 改动时保留 CSS scope；不能以整体 zoom 接替。

- **Owning files:** `apps/app/src/lib/message-font-size.ts`; `apps/app/src/components/settings/MessageFontSizeSetting.tsx`; `apps/app/src/hooks/useAppTheme.ts`; `apps/app/src/components/ui/theme.css`; `apps/app/src/components/thread/timeline/ConversationMessageContent.tsx`; `apps/app/src/views/SettingsView.tsx`
- **Upstream boundary:** App theme token and a Settings control. No Server or Host change.
- **Reason:** Settings exposes a conversation message font size that changes only conversation text through `--bb-message-font-size`. The default is Codex-sized `1rem` with line-height `1.7`. Window chrome, Tree cards, and Composer chrome keep their existing sizes. The choice persists locally.
- **Upgrade check:** Run `apps/app/src/components/settings/MessageFontSizeSetting.test.tsx` and `apps/app/src/components/ui/theme.test.ts` through the `@bb/app` Turbo filter. If the message CSS scope changes, also run `ConversationMessageContent.test.tsx` and keep both user and assistant message columns within that scope. After an upstream Settings or theme change, keep the control and do not scale chrome.

## Appearance font stack

- **Capability ID:** `appearance-font-stack`
- **Behavior:** Settings → Appearance 提供界面字体、等宽字体和中文回退。默认界面是系统栈加单一 CJK 回退，不用 Inter；等宽默认 JetBrains Mono；macOS 中文回退是 PingFang SC。CJK 码位通过 `unicode-range` 的本机字体 `bb-cjk` 放在 `-apple-system` / `BlinkMacSystemFont` 前面，西文仍走系统栈。选择写入 `--font-sans` 和 `--font-mono`，本机保存，对话、代码、编辑器和终端共用。
- **Regression:** 默认西文再走 Inter，或中文落到 `-apple-system` / `BlinkMacSystemFont` 的系统 CJK 字形；目标是显式主字体加单一 CJK 回退。
- **Automated checks:** `apps/app/src/lib/app-fonts.test.ts`、`apps/app/src/components/settings/FontSettings.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** theme CSS tokens、Settings Appearance、terminal `--font-mono`。
- **Upstream disposition:** 上游 theme 改动时保留显式 CJK 回退和设置控件；不能把默认改回 Inter。

- **Owning files:** `apps/app/src/lib/app-fonts.ts`; `apps/app/src/components/settings/FontSettings.tsx`; `apps/app/src/hooks/useAppTheme.ts`; `apps/app/src/components/ui/theme.css`; `apps/app/src/components/ui/settings-section.tsx`; `apps/app/src/views/SettingsView.tsx`; `apps/app/src/components/thread/terminal/ThreadTerminalView.tsx`
- **Upstream boundary:** App theme tokens and a Settings control. No Server or Host change.
- **Reason:** Otty/Ghostty-style primary plus CJK fallback, without Inter as the Latin UI face.
- **Upgrade check:** Run `apps/app/src/lib/app-fonts.test.ts` and `apps/app/src/components/settings/FontSettings.test.tsx` through the `@bb/app` Turbo filter. After an upstream theme or Settings change, keep the three Appearance controls and the PingFang SC fallback in both stacks.

## Settings search

- **Capability ID:** `settings-search`
- **Behavior:** Settings 侧栏搜索用结果列表替换导航。点击跳到对应设置并高亮该行。查询在主动清除前一直保留，包括离开再进入 Settings。中英关键词都能命中产品树、插件页和第二棵未纳入树。
- **Regression:** 搜索只跳到整页、点完结果列表消失，或中文搜不到英文标题；目标是常驻结果列表和行级跳转。
- **Automated checks:** `apps/app/src/components/settings/settings-search-catalog.test.ts`、`apps/app/src/components/settings/SettingsSidebar.test.tsx`、`apps/app/src/components/settings/use-settings-search-highlight.test.tsx`。
- **Dependencies:** settings sidebar、settings catalog、hash highlight。
- **Upstream disposition:** 上游 Settings 导航改动时保留搜索框、常驻结果和行级 hash。

- **Owning files:** `apps/app/src/components/settings/settings-search-catalog.ts`; `apps/app/src/components/settings/SettingsSearchPanel.tsx`; `apps/app/src/components/settings/SettingsSidebar.tsx`; `apps/app/src/components/settings/use-settings-search-highlight.ts`; `apps/app/src/views/SettingsView.tsx`; `apps/app/src/components/ui/theme.css`; `apps/app/src/lib/app-i18n.ts`
- **Upstream boundary:** App Settings chrome only. No Server or Host change.
- **Reason:** Settings pages outgrew sidebar browsing; search must keep the result list until the user clears it.
- **Upgrade check:** Run the three settings-search tests through the `@bb/app` Turbo filter. After an upstream Settings sidebar change, keep the search field above the trees and do not dismiss results on navigation.

## Settings open shortcut toggle

- **Capability ID:** `settings-open-shortcut-toggle`
- **Behavior:** `Cmd+,` / `Ctrl+,` 在应用启动时即可打开 Settings，不必等 Server 快捷键配置返回。已在 Settings 时再按同一快捷键关闭并回到进入前的界面。Settings 标题和正文一起覆盖后台工作区，两个层在同一有界网格内，后台保留原标题和布局尺寸；不卸载 Thread / TreeView，也不在隐藏期间改变工作区几何。退出时同时恢复原页面地址与路由 state，保持所选 Node、隐藏执行分支和对应草稿；快捷键、Escape 和侧栏返回一致。已读终态 Node 即使处于切换中也不显示通用「已完成」文字。
- **Regression:** 第一次按无效、必须等配置加载，打开后无法用同一快捷键关掉，或关闭 Settings 时整页重挂载 TreeView、灰色状态点旁闪「已完成」。
- **Automated checks:** `apps/app/src/components/commands/AppCommandProvider.test.tsx`、`apps/app/src/components/layout/AppLayout.test.tsx`、`apps/app/src/components/layout/keep-alive-route-layers.test.tsx`、`apps/app/src/lib/route-paths.test.ts`、`plugins/chat-tree/src/TreeNodeCard.test.tsx`、`apps/app/src/hooks/useAppSettingsRouteMemory.test.tsx`、`apps/app/src/components/settings/SettingsSidebar.test.tsx`。`scripts/ui-perf/check-settings-overlay.cjs` 在独立 Electron QA profile 中派发两次设置快捷键并逐帧核对后台尺寸，见复现与修复证据。
- **Dependencies:** AppCommandProvider bootstrap keybindings、AppLayout `settings.open`、App keep-alive route layers、返回导航的路由状态记忆。
- **Upstream disposition:** 上游快捷键表或 Settings 路由改动时保留启动即用的默认绑定、Settings 开关，以及对话层保持挂载。

- **Owning files:** `packages/domain/src/default-app-keybindings.ts`; `apps/app/src/App.tsx`; `apps/app/src/components/commands/AppCommandProvider.tsx`; `apps/app/src/components/layout/{AppLayout,keep-alive-route-layers,keep-alive-route-layers.test}.tsx`; `apps/app/src/hooks/useAppSettingsRouteMemory.ts`; `apps/app/src/lib/{route-paths,route-paths.test}.ts`; `apps/server/src/services/system/app-keybindings.ts`; `plugins/chat-tree/src/{TreeNodeCard,TreeNodeCard.test}.tsx`
- **Upstream boundary:** App command dispatch, default keybinding table, and Settings overlay routing. No Server protocol change.
- **Reason:** Settings is a global chrome command. The handler and default `Mod+,` binding must exist before the system config query returns. The same shortcut is the standard toggle. Settings is an overlay on the remembered workspace location, so TreeView does not remount and idle cards cannot flash a generic completed label.
- **Upgrade check:** Run the App command, layout, keep-alive, route-path and TreeNodeCard tests through the `@bb/app` and `bb-plugin-chat-tree` Turbo filters. Opening Settings from a Thread with `Mod+,` then pressing it again must restore that Thread without remounting TreeView. A render without `system.config` keybindings must still dispatch `settings.open`. A read completed card must keep the status glyph and omit the completed text while switching.

- **Owning files:** `apps/app/src/components/layout/BackToAppCommandHandler.tsx`; `apps/app/src/components/layout/AppLayoutSidebar.tsx`; `apps/app/src/components/settings/SettingsSidebar.tsx`; `apps/app/src/components/sidebar/SectionSidebar.tsx`; `apps/app/src/components/tools/ToolsSidebar.tsx`; `apps/app/src/hooks/useAppSettingsRouteMemory.test.tsx`; `scripts/ui-perf/check-settings-tree-integration.mjs`

## Natural branching without explicit Fork

- **Capability ID:** `natural-branching-without-fork-ui`
- **Behavior:** 主对话正式回复不显示 Fork，节点菜单不显示“创建分支”；从历史 Node 直接发送仍由原有持久化分支流程处理；祖先 Thread 的后续 Turn 正在运行时，准备阶段绑定所选历史来源、截断、操作身份和提示，发送创建独立隐藏分支，保留正在运行的 Turn。仅原有发送结果不确定时显示恢复发送对话框，不接受新分支输入。
- **Regression:** 删除插件 Fork 注册后露出主时间线的原生 Fork；删掉底层分支能力；重载后无法恢复不确定的历史发送。
- **Automated checks:** `plugins/chat-tree/src/TreeNodeCard.test.tsx`、`plugins/chat-tree/src/TreeView.test.tsx`、`apps/app/src/views/thread-detail/useHistoricalBranchSend.test.tsx`、`apps/app/src/views/thread-detail/ThreadDetailPromptArea.test.tsx`。
- **Dependencies:** ThreadTimeline action wiring、plugin response action registration、historical branch send/recovery、Native send admission 与 Server 内部 SDK fork 接线。
- **Upstream disposition:** 保留原生底层 fork API，用于自然树内分支；不要恢复已移除的产品入口。
- **Owning files:** `plugins/chat-tree/app.tsx`; `plugins/chat-tree/src/{TreeNodeCard.tsx,TreeNodeCard.test.tsx,TreeView.test.tsx,i18n.ts}`; `apps/app/src/views/thread-detail/{ThreadDetailView.tsx,threadHistoricalBranchSend.ts,threadHistoricalBranchSend.test.ts}`; `apps/server/src/services/threads/historical-fork-admission.ts`; `apps/server/test/historical-fork-while-running.test.ts`
- **Upstream boundary:** Product UI registration, main Timeline callbacks and Server-owned historical-fork admission. The plugin SDK fork wrapper calls the existing Server fork service within the admitted async scope and assembles the same full Thread response as HTTP. No public SDK member or Server/Host wire change.
- **Reason:** Tree navigation and direct historical send already provide branching. A second action that creates an unrelated top-level tree makes the user choose between overlapping workflows.
- **Upgrade check:** Complete response shows Copy/Rewind only; text selection has neither Fork nor Rewind; node menu has no Create branch; historical sends branch without changing the visible task and retries keep the same operation identity. Preserve recovery of uncertain sends after reload. Run `historical-fork-while-running.test.ts` and the historical relay/plugin tests; reject changed prompt, operation, plugin, visibility or cutoff before creating a child, reject a source that differs from the selected Node, and preserve the original running Thread.

## Dev-only token diagnostics and export menus

- **Capability ID:** `dev-diagnostics-and-export-menus`
- **Behavior:** Token 诊断菜单、Composer 诊断区和对应设置仅在 `BB_DEV_APP_PORT` 的开发运行中提供。正式版保留正常缓存/token展示。复制/导出名称采用简短中英文本，原生导出按可见根任务 Provider 二选一，服务端使用同一来源。
- **Regression:** 正式版因旧的 hideDiagnostics=false 设置显示诊断；根为 Grok 的树却按当前 Node 投影导出到 Codex；导出菜单含手写省略号或混用名称。
- **Automated checks:** `plugins/chat-tree/src/TreeView.test.tsx`、`plugins/chat-tree/src/SelectedNodeUsageBanner.test.tsx`、`plugins/chat-tree/src/server.test.ts`、`plugins/chat-tree/src/i18n.test.ts`。
- **Dependencies:** private listNodes RPC、root Thread provider、dev launcher environment、localized context menu。
- **Upstream disposition:** 保留产品菜单策略和开发环境能力判断，不以用户设置替代开发版门限。
- **Owning files:** `plugins/chat-tree/src/{rpc.ts,server.ts,server.test.ts,TreeView.tsx,TreeView.test.tsx,TreeNodeCard.tsx,SelectedNodeUsageBanner.tsx,SelectedNodeUsageBanner.test.tsx,i18n.ts,i18n.test.ts}`
- **Upstream boundary:** Plugin-owned RPC metadata and UI; no public SDK, Server/Host protocol or native storage change.
- **Reason:** User-facing diagnostics are development tools. A Logical Tree has one native export target, even when a selected Node projection is unavailable or different.
- **Upgrade check:** Production/dev in both languages; old diagnostics preference cannot enable production entry; ordinary metrics unchanged; Codex and Grok trees show one matching action; cancelled picker and failed export preserve menu availability and drafts.

## Independent Node drafts

- **Capability ID:** `independent-node-drafts`
- **Behavior:** 默认按可见根任务与所选 Node 保存文字、批注和附件。通用设置可改为同树共享草稿，两种模式各自保留已有内容；Sidebar 将任一节点的未发送内容计入可见任务的草稿状态。插件 Composer 与主输入框、添加引用使用同一存储范围。
- **Regression:** 同执行 Thread 的不同 Node 相互覆盖；切换设置清空旧模式；隐藏分支草稿标在错误任务；迟到回调覆盖新节点。
- **Automated checks:** `apps/app/src/lib/tree-draft-preference.test.tsx`、`apps/app/src/hooks/usePromptDraftStorage.test.tsx`、`apps/app/src/views/thread-detail/ThreadDetailView.conversation-selection.test.tsx`、`apps/app/src/views/thread-detail/ThreadDetailPromptArea.test.tsx`。
- **Dependencies:** App conversation selection、local prompt draft storage、Jotai preference、Settings search。
- **Upstream disposition:** 保持执行 Thread 与产品 Node 的区分；上游 Thread 草稿存储不能直接替代。
- **Owning files:** `apps/app/src/lib/{tree-draft-preference.ts,tree-draft-preference.test.tsx,plugin-sdk-hooks.ts,app-i18n.ts}`; `apps/app/src/hooks/{usePromptDraftStorage.ts,usePromptDraftStorage.test.tsx}`; `apps/app/src/components/settings/{NodeDraftSetting.tsx,settings-search-catalog.ts}`; `apps/app/src/views/SettingsView.tsx`; `apps/app/src/views/thread-detail/{ThreadDetailView.tsx,ThreadDetailView.conversation-selection.test.tsx,ThreadDetailPromptArea.tsx}`
- **Upstream boundary:** Local preference and draft keys remain App-owned. Rewind adds experimental navigation options and draft-operation identity preservation to the Plugin SDK; the Server owns deletion/recovery status, while the App validates the destination timeline before restoring the latest drafts. No Host wire change.
- **Reason:** Multiple Nodes share one execution Thread. Composer state must follow product Node selection without changing the send target or losing attachments.
- **Upgrade check:** A→B→A on one Thread and across hidden execution branches; toggle modes twice; switch trees; refresh; add quoted text through plugin hooks; verify Sidebar draft presence and no implicit send. Rewind integration also preserves source and destination drafts, attachments, whitespace and valid mention offsets; cancelled actions are read-only, failed timeline navigation leaves drafts untouched, and persisted operation markers prevent duplicate insertion after retries/reload. Removing a Node reference strips only matching plugin mention metadata, preserving user text. Sidebar presence listeners reuse the draft from the synchronous change notification, avoiding a second storage read or batch rerender for an edit that keeps presence; cross-window storage events still reload the changed value.

## Conversation resize latency

- **Capability ID:** `conversation-resize-latency`
- **Behavior:** 拖动会减少无关 Timeline layout 与 style invalidation，同时保持表格铺满消息栏、底部恢复和指针交互。分隔线在拖动期间捕获指针，避免跨越内容的 pointerleave 再进入组件库的另一套拖动更新；松手、失去捕获和卸载时清理。
- **Regression:** 拖动导致不必要 layout、表格裁剪、滚动/交互失效；目标是局部 containment 与稳定恢复。
- **Automated checks:** `apps/app/src/components/secondary-panel/usePanelResizeSnap.test.tsx` 验证实时预览、单次保存、捕获丢失和清理；`scripts/ui-perf/record-resize-trace.mjs` 在真实拖动时核对指针捕获；`apps/app/src/components/thread/timeline/ThreadTimelineRows.containment.test.tsx`、`apps/app/src/components/thread/timeline/ThreadTimelineRows.actions.test.tsx`、`apps/app/src/components/thread/timeline/MessageActionBar.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Timeline rows/scroll anchoring、markdown table、secondary panel resize。
- **Upstream disposition:** 上游渲染优化变更时用测量和交互验证决定保留的 containment。

- **Owning files:** `apps/app/src/components/thread/timeline/{timeline-row-containment.ts,ThreadTimelineRows.tsx,ThreadTimelineRows.containment.test.tsx,ThreadTimelineRows.actions.test.tsx,MessageActionBar.tsx,MessageActionBar.test.tsx}`; `apps/app/src/components/ui/{bottom-anchored-scroll-body.tsx,bottom-anchored-scroll-body.settle-tail.test.tsx,bottom-anchored-scroll-body.scroll-preservation.test.tsx,markdown-preview.tsx,markdown-preview.test.tsx,theme.css,theme.test.ts}`; `apps/app/src/components/secondary-panel/{panelTransitionTokens.ts,usePanelResizeSnap.ts,usePanelResizeSnap.test.tsx,SecondaryPanelLayout.tsx,SecondaryPanelLayout.test.tsx}`; `docs/development/ui-performance.md`
- **Upstream boundary:** Existing App rendering, scroll anchoring, Markdown table geometry and panel transitions; no provider, Server, Host, persisted conversation or protocol change.
- **Reason:** Desktop top-level rows can skip offscreen rendering while retaining the paint area needed by full-width tables up to 1100px. Table observers do not force skipped messages back into layout. The table scroll wrapper derives its minimum width directly from its normal-width parent, avoiding a second layout caused by JavaScript copying the content width. Its measured clipping limit remains a non-inheriting property on the actual scroll wrapper. ResizeObserver geometry is reused for bottom restoration. Shared column measurement runs only for compact coarse-pointer action menus. Dragging toggles a grid-local transition override instead of changing an inherited variable across the timeline. The main panel keeps pointer-events auto to avoid inherited style invalidation at drag start; the existing full-window iframe guard owns pointer interception during the drag.
- **Upgrade check:** Run the targeted Timeline, Markdown, scroll, theme and panel tests through Turbo; repeat the 140px splitter round trip with a long conversation and tree visible. Check offscreen table resize/reveal, full table breakout, scroll restoration, selection, search targets, mobile→desktop action availability, and pointer capture/release, capture loss, cancel/unmount cleanup. Keep the 550px desktop paint margin consistent with the 1100px table maximum; preserve the two-frame arming, WebKit scroll-anchoring guard and nested-row exclusion. Reconcile any upstream changes to these boundaries against the measured evidence in `docs/development/ui-performance.md`.

## Conversation TeX parenthesis math

- **Capability ID:** `conversation-tex-parenthesis-math`
- **Behavior:** 正式回复和 Preview 将 Markdown 中配对的 `\(...\)` 渲染为行内 TeX，配对的 `\[...\]` 渲染为块级 TeX。代码和非配对货币保持原样。`\[` 不得被 CommonMark 转义成字面 `[`。数学里的 Markdown 转义 `\*` 渲染为上标星号，不把反斜杠留给 KaTeX。
- **Regression:** Markdown 把配对 `\(...\)` 当普通括号、把配对 `\[...\]` 显示成 `[...]`，把 `h^\*` 显示成红星 `h\*`，或代码/货币被误解析；目标是 Markdown-aware 行内与块级 TeX。
- **Automated checks:** `apps/app/src/components/ui/markdown-katex-loader.test.tsx`、`apps/app/src/components/ui/markdown-math-delimiters.test.ts`、`apps/app/src/components/ui/markdown-preview.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** markdown renderer、KaTeX、Preview。
- **Upstream disposition:** 上游 markdown pipeline 改动时保留代码 fence、code span 和非配对货币边界。

- **Owning files:** `apps/app/src/components/ui/{markdown-tex-paren-math,markdown-math-delimiters,markdown-math-delimiters.test,markdown-katex-loader,markdown-preview}.ts`; `apps/app/package.json`
- **Upstream boundary:** Shared App markdown renderer used by Timeline and Preview. No Host protocol change.
- **Reason:** Formal responses and Preview must treat `\(...\)` as inline TeX. CommonMark otherwise turns `\(` into a literal parenthesis. Recognition stays Markdown-aware: code spans, fences, and unpaired currency remain literal.
- **Upgrade check:** markdown-preview tests render `\(...\)` as inline math and `\[...\]` as display math, and leave code spans literal. After an upstream markdown or KaTeX loader change, keep the micromark token for `\(...\)` and do not rewrite those delimiters into `$$`. Display `\[...\]` may be normalized before remark-math.

## Conversation Codex markdown chrome

- **Capability ID:** `conversation-codex-markdown-chrome`
- **Behavior:** 正式回复和 Preview 的围栏、语言代码块、GFM 表格跟随 Codex 对话卡片。无语言或 `text`/`plaintext`/`txt`/`plain` 围栏是大圆角明文卡片，界面字体原样显示，只有复制，没有「添加到对话」。语言代码块是 `</>` 加 Title Case 语言名、复制和语法高亮，大圆角、宽松内边距，不再全大写 `PYTHON`，也没有折行开关。表格铺满消息栏，列宽等分表格宽度，只有表头与行分隔和上下边距，没有单元格网格。
- **Regression:** 围栏回到全大写语言条、内容宽度表格、单元格网格，或出现「添加到对话」/折行开关；目标是 Codex chrome 且明文围栏不走高亮。
- **Automated checks:** `apps/app/src/components/ui/markdown-preview.test.tsx`、`apps/app/src/components/ui/markdown-code-block.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** markdown renderer、sugar-high、CopyButton。
- **Upstream disposition:** 上游 markdown chrome 改动时保留明文围栏、Title Case 语言名、铺满等分列表格和大圆角代码卡；不得恢复网格单元格、内容宽度列或添加「添加到对话」。

- **Owning files:** `apps/app/src/components/ui/{markdown-preview,markdown-preview.test,markdown-code-block,markdown-code-block.test,markdown-code-highlight,markdown-code-highlight.test}.ts*`; `apps/app/src/components/ui/markdown-code-highlight.css`
- **Upstream boundary:** Shared App markdown renderer used by Timeline and Preview. No Host protocol change. File-editor markdown preview stays on its own renderer.
- **Reason:** Formal replies should match Codex's conversation cards for the three surfaces users compare: untagged fences, highlighted language fences, and GFM tables.
- **Upgrade check:** markdown-preview tests cover untagged/plaintext cards, Python title-case labels, absent 添加到对话, absent wrap toggle, `rounded-2xl` code cards, and full-width `table-fixed` tables with row rules and cell padding. After an upstream markdown chrome change, keep those results and do not reintroduce uppercase language tags, a bordered cell grid, or content-sized columns.

## Plugin CLI group help

- **Capability ID:** `plugin-cli-group-help`
- **Behavior:** `tdw <plugin> --help` 与 `tdw <group> --help` 相同：列出该插件 CLI 子命令并以 exit 0 结束。`tdw chat-tree --help` 是 Conversation Tree 的产品入口。CLI 前缀使用 `tdw`。
- **Regression:** 把 `--help` 当成未知子命令，向 stderr 打印 usage 并以 exit 2 失败。
- **Automated checks:** `apps/cli/src/__tests__/plugin-cli-proxy.test.ts`、`apps/cli/src/__tests__/startup-graph.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** plugin CLI proxy、chat-tree CLI contribution、bb-cli skill。
- **Upstream disposition:** 上游若已对插件根命令实现 `tdw <group> --help`，验证等价后删除重复处理；否则按新 CLI 入口重接。

- **Owning files:** `apps/cli/src/{index,plugin-cli-proxy}.ts`; `apps/cli/src/__tests__/{plugin-cli-proxy,startup-graph}.test.ts`; `packages/templates/src/templates/bb-guide-plugins.md`; `apps/server/src/services/skills/builtin-skills/bb-cli/SKILL.md`
- **Upstream boundary:** Core CLI plugin-command proxy. No Host protocol change. Chat-tree commands remain a plugin contribution.
- **Reason:** Builtin plugin commands are advertised as ordinary top-level groups. Agents follow `tdw <group> --help`; treating `--help` as a plugin subcommand made `tdw chat-tree --help` fail and pushed models toward shell and AGENTS.md.
- **Upgrade check:** `tdw chat-tree --help` and `tdw chat-tree -h` print subcommand usage and exit 0 without calling the plugin. `tdw chat-tree show --help` still prints that command's usage. After an upstream CLI help rewrite, keep plugin roots on the same `tdw <group> --help` form.

## Prompt-time and post-answer Node summaries

- **Capability ID:** `prompt-time-post-answer-node-summaries`
- **Behavior:** 默认开启的 Automatic AI consolidation 让主 Turn 运行时显示不含项目上下文的临时摘要，并在完成后由独立受限 helper 生成最终摘要和候选标签。
- **Regression:** helper 读取项目上下文/重复计费，或候选标签覆盖用户标签；目标是受限 prompt+formal answer helper 和可选接受标签。
- **Automated checks:** `apps/server/test/ai/inference.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Server helper jobs、chat-tree metadata、provider usage/formal response query。
- **Upstream disposition:** 上游 summary 机制变化时保留独立会话、输入边界和 uncertain-call 不重试。

- **Owning files:** `apps/server/src/services/ai/{inference,plugin-helper-jobs,helper-models}.ts`; `packages/config/src/defaults.ts`; `apps/server/test/ai/inference.test.ts`; `plugins/provider-codex/src/ai/chatgpt-client.ts`; `plugins/provider-acp/{server,src/contract,src/host,src/grok-inference,src/grok-helper-client-version}.ts`; `plugins/provider-acp/src/grok-inference.test.ts`; `apps/server/src/services/threads/title-generation.ts`; `plugins/chat-tree/src/{server,rpc,tree-model,TreeNodeCard,TreeView,i18n}.ts`; focused Server, Host, SDK, and plugin tests.
- **Upstream boundary:** The Server resolves the durable direct-user request and owns a unique `nodeId + acceptedSendId + helperKind` inference operation. The Host makes stateless calls within the Thread provider (Codex: GPT-5.6 Luna → GPT-5.5; Grok: Grok-4.6 → Grok-4.5), preferring none reasoning and using low only on an explicit unsupported-none response, and returns provider usage; the plugin persists only its product projection and user override.
- **Reason:** While Automatic AI consolidation remains enabled, a provisional Node summary must be available while the main Turn runs without sending project context, history, tools, attachments, or a visible provider session. After a successful completion, a separate bounded helper reads only that accepted prompt and its matching formal answer to produce the final summary, optional detail, and label candidates. Candidates remain suggestions until individually accepted into user-owned Human labels. Prompt excerpts and helper accounting remain separate from formal Turn cache telemetry; restarts terminalize uncertain helper calls instead of risking a second bill.
- **Upgrade check:** With Automatic AI consolidation enabled, confirm each accepted direct-user input starts at most one quick operation and each successful completed Turn starts at most one final operation; disable it and confirm later events do not start jobs, while existing data and running jobs remain unchanged, including across sequential prompts on one execution Thread. Verify exact usage fields remain unavailable rather than zero when the provider omits them, and cards total quick plus final helper usage while diagnostics keep the runs separate. Recheck duplicate/late completion, answerless/failed Turn, timeout/restart, deletion, Chinese text, user override/restore, individual candidate acceptance/manual label de-duplication, and an isolated real Desktop run with zero residual provider session. Regenerate plugin declarations and increment the Host protocol whenever the helper wire changes.

## Unpublished in-place tree playback (dev-only)

- **Capability ID:** `unpublished-dev-tree-playback`
- **Behavior:** ThinkDeepWide Dev can replay an existing Logical Tree in the real three-column workbench as a directed film clock, not the original session wall. Composer types the next prompt; send makes a Tree Node appear; idle gaps are dropped; generate waits run at 10× while Working counts from 0 to the recorded duration instead of snapping to the final value; the formal assistant streams after that wait at 100 characters per second. Replay speed controls are 1×, 2×, 3×, and 4×. Same-parent siblings overlap so several Nodes can generate at once. Playback collapses the sidebar, keeps the current Node centered, hides under-development warnings, and reveals incoming context-reference dashes one by one after the last Node. The film clock is scoped to that Logical Tree: opening another Thread never inherits the tape, never filters that Thread's Nodes, and never drives its Composer. The replay never sends a new Turn. Packaged ThinkDeepWide does not register the CLI command or show the Tree play control.
- **Regression:** Replay dumps text into a tree caption instead of driving composer and timeline, re-sends, clones a second data dir, includes orphan hidden threads, ships a user-facing playback entry in the official package, or leaves another Thread's Tree filtered or empty after a replay on a previous tree.
- **Automated checks:** `plugins/chat-tree/src/playback.test.ts`、`plugins/chat-tree/src/server.test.ts`、`plugins/chat-tree/src/TreeView.test.tsx`、`apps/app/src/lib/tree-playback-frame.test.ts`。
- **Dependencies:** chat-tree Node persistence、Timeline formal messages、turn usage projections、dev `BB_DEV_APP_PORT` / `BB_CHAT_TREE_PLAYBACK`。
- **Upstream disposition:** Keep replay inside the plugin. Do not add Host protocol, provider send, or official-package UI for this unpublished filming surface.

- **Owning files:** `plugins/chat-tree/src/{playback,playback.test,rpc,server,server.test,tree-model,TreeCanvas,TreeNodeCard,TreeNodeCard.test,TreeView,TreeView.test,i18n,i18n.test}.ts*`; `packages/plugin-sdk/src/{app-contract,testing/app}.ts*`; `apps/app/src/lib/{plugin-sdk-hooks,tree-playback-frame,tree-playback-frame.test,film-mode-bootstrap,film-mode-bootstrap.test}.ts`; `apps/app/src/components/layout/AppLayout.tsx`; `apps/app/src/components/thread/timeline/{useThreadTimelineController,ThreadTimelinePanelContent}.ts*`; `packages/templates/src/templates/bb-guide-plugins.md`; `apps/server/src/services/skills/builtin-skills/bb-cli/SKILL.md`; `docs/reference/plugin-api-audit.md`
- **Upstream boundary:** Playback reads existing `listNodes`, Timeline, and turn-projection SDK calls. It does not fork, send, rewrite history, or change Host protocol. Availability is `BB_DEV_APP_PORT` from the source launcher, or an explicit `BB_CHAT_TREE_PLAYBACK=1` test override; `BB_CHAT_TREE_PLAYBACK=0` forces off.
- **Reason:** Demo filming needs Warcraft-like watch mode on a finished tree: nodes appear when they were accepted, official replies type out, and cache/helper numbers are the stored ones. Official users must not see this surface.
- **Upgrade check:** Run the focused plugin playback tests. On a finished tree, `tdw chat-tree playback --tape` returns only Logical Tree Nodes; `--elapsed 0` hides later Nodes and streams no assistant text yet; `--elapsed` at duration shows every Node with full text. Confirm packaged launches without `BB_DEV_APP_PORT` omit the CLI command and play control. Do not start a provider.

## Readable notification expansion

- **Capability ID:** `readable-notification-expansion`
- **Behavior:** 错误和警告 toast 保留到用户处理；截断通知的 Show more 打开通知中心完整正文。关闭 toast 导致的焦点回落或同次外部交互不能立刻关闭刚展开的面板；用户仍可显式关闭，短暂保护期后外部交互正常关闭。
- **Regression:** Show more 打开即关闭，正文不可读；保护逻辑使通知中心无法关闭；测试之间残留通知、Sonner 状态或时钟模拟。
- **Automated checks:** `apps/app/src/lib/notifications/notifications.test.tsx`。
- **Dependencies:** Notification store、Sonner toast、共享 Popover 外部交互事件。
- **Upstream disposition:** 上游替换 toast 或 Popover 时保留完整正文可读与正常关闭行为。
- **Owning files:** `apps/app/src/components/notifications/NotificationCenter.tsx`; `apps/app/src/components/ui/app-toast.tsx`; `apps/app/src/lib/notifications/notifications.test.tsx`
- **Upstream boundary:** App 通知展示及焦点处理；不改变业务 Activity 或服务端状态。
- **Reason:** toast 消失与通知面板展开属于同一次用户操作，焦点恢复不能撤销用户查看全文的意图。
- **Upgrade check:** 错误/警告持续可见，点击 Show more 后完整正文保持展开，显式关闭立即生效，300ms 后外部点击正常关闭。自动检查采用实际 Sonner/Popover 的 jsdom 渲染；本批未重跑正式 Desktop 画面验收。
