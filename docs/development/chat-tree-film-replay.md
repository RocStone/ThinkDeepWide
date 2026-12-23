# 对话树演示视频回放

此入口用于制作指定 session 的演示视频，是本地开发演播能力，不代表真实模型的响应速度。正常回放仍默认串行，演播不会发送真实 prompt 或创建新的 Provider turn。

## 时间与并发

`plugins/chat-tree/src/playback.ts` 的 `buildPlaybackSchedule` / `snapshotPlayback` 接受可选 timing。`allowConcurrentSiblings: true` 允许前一个同级问题发出后继续输入下一个同级问题；直接父节点必须先完成。总时长覆盖最晚结束的回答。

`typeCharsPerSecond` 和 `responseCharsPerSecond` 分别控制输入、回复输出速度。`nodeTimingById` 可按 nodeId 覆盖 `generateWaitMs` 等参数，因此等待压缩和正文输出速度可以独立调整。单位是字符/秒，不是模型 token/秒。回放快照同时保存多个运行节点及各自已输出的内容。

`playbackTape` 按 `sourceSeqStart` 合并主事件和详情事件中的可见对话文本，保留过程消息与最终回复的顺序，避免把检索过程消息拼到最终答案之后。

## 本地逐帧演播

仅在 `127.0.0.1` 页面显式传入 `?film=thinkdeepwide-sample` 时启用。启动模块记录页面标记，隐藏教程并选中对话树；本模式固定展开右面板，避免全新渲染浏览器默认收起面板。关闭预览页面时恢复启动前的本地偏好。页面标记在同一文档的 SPA 导航后继续有效。

当应用嵌入本地演示页时，父页面可向应用发送 `thinkdeepwide-film-frame`，包含 `frame`、真实 `tape`、`PlaybackSnapshot` 和可选 `scroll`、`scrollFocus`、`highlights`、`messageAppearance`。应用使用既有回放状态、编辑框与节点导航接口呈现这一帧，不调用发送消息接口。它等待目标对话、编辑框和已展开的树就绪，再回复 `thinkdeepwide-film-ready`，并附上输入框、光标、树和各节点的实际位置，供合成程序取景。

此模式禁用与视频时间线无关的 CSS 动画、隐藏演播控制和提示 toast，并固定树的取景。运行状态呼吸、光标和镜头由外部视频时间线控制。入口只接受父窗口来自本机的消息，不在普通使用中安装消息监听器。

当前样片使用 session `thr_efc42j4t4s`，从真实初始问题开始，展示首答快速完整输出、关键句阅读、两条完整追问、返回根节点和两个分支并发输出。制作工程位于相邻的 `chattree-demo-video`，素材和取景参数由该工程维护。缓存图中的比率仅描述主问答输入缓存命中率；AI 整理总用量另计，不能推导为相同比例的费用节省。

演播定位扩展：`scrollFocus` 按真实正文的短语定位，支持从上一短语到下一短语的插值滚动；`highlights` 返回各短语跨 Markdown 行内元素的实际矩形；`messageAppearance` 控制当前真实用户消息的浮现。定位不修改正文。发送动画样式在每帧恢复后再设置，正常模式不会接收这些字段。全部时间由外部视频帧驱动。

### 稳定截帧与滚动所有权

`thinkdeepwide-sample` 标记启用时，正文滚动交给 film director；正常界面的自动贴底、ResizeObserver 尾帧恢复、历史锚点恢复和输入框贴底请求不再覆盖演播位置。普通页面保持原有行为。影片样式同时关闭浏览器滚动锚定。

每个输入帧只计算并写入一个最终滚动位置。`ready` 要求问题、当前已输出正文、输入框、节点数量与焦点短语已落实，并在三次连续布局/滚动指纹一致后返回；不会仅靠固定延时宣布就绪。调用者在短语尚未输出时应省略 `scrollFocus`，使用明确的 `scroll`。`layout.working` 返回实际工作状态的位置，找不到时为 `null`，用于准确标注工作计时。

正文校验兼容 Markdown 标题、列表、围栏、链接和表格的 DOM 文本边界，只作用于就绪检查，不改变源会话内容。相邻影片帧的产品输入完全相同时，合成端可保留已稳定的产品界面，只继续绘制自身的镜头、光标和引导动画；计时或正文变化仍需应用新的真实回放状态。

树的取景通过仅film模式生效的CSS变量与高优先级样式持续固定，避免选中节点后延迟auto-fit覆盖导演给出的变换；普通树仍使用原有自动取景。连续帧需检查点击光圈与选中节点在切换前后对齐，不能只检查切换后的静态画面。

### 影片取景与辅助视图

`scrollProgress` 为0–1的全文滚动比例；`scrollFocus.fromBottom` 从真实滚动底部插值回目标短语。`layout.scrollMetrics` 返回实际top/max，用于断言扫读确实到达底部。是否被影片相机裁掉仍须由合成端按最终坐标检查。

仅本地演播隐藏工作区编辑器入口、为侧栏按钮增加留白。原生缩略图在镜头内隐藏，`layout.minimap` 返回从当前产品SVG复制并解析实际填色的图形；合成端将它放入屏幕安全区，按真实节点投影避让，避免被取景裁切。普通界面的缩略图和控件样式不受影响。`layout.sidebar` 提供实际按钮容器边界，供增量留白检查。

### 英文演播素材

语言设置只翻译产品UI，不翻译用户的会话内容。英文演播传入独立翻译的tape，保留所有节点ID、事件标识、时间、缓存数据。仅film模式向App传递 `PluginTreePlaybackFrame.experimental_turnText`，替换已完成回复及用户消息的展示文本；运行中仍按snapshot逐帧流式展示。退出回放后恢复原始录制，不写数据库、不调用模型。`PlaybackNodeInput.summaryText` 可提供翻译后的完成节点摘要，省略则使用原摘要。

本地 `?film=thinkdeepwide-sample&filmTitle=...` 可临时覆盖主对话展示标题；只在明确本地film模式接受，退出恢复，不更改真实任务名称。英语UI审查需区分产品文案与真实用户内容，字体示例也应随语言切换。

Seed 提问可能没有 turnId。翻译投影先按原始 threadId 找到 sourceSeqStart 相同或更后的 turn 容器，再取得英文 prompt；跨分支 projection 中不同 thread 的 source sequence 都可能从 1 开始，不能只按序号匹配。`tree-playback-frame.test.ts` 同时覆盖 root seed 和两个 thread 的同序号 seed。

## 双语竖屏渲染的语言隔离

显式本地演播 URL 可附加 `filmLanguage=zh-Hans` 或 `filmLanguage=en`。只有 `127.0.0.1` 且 `film=thinkdeepwide-sample` 时生效；普通访问、不支持的语言和其他域名继续使用原产品设置。该覆盖只作用于当前页面的语言上下文，不修改服务端 generalSettings，不向用户浏览器写语言偏好。标题仍单独使用 `filmTitle`；会话正文与节点摘要使用对应语言的 tape。相关边界由 `apps/app/src/lib/app-locale.test.ts` 检查。

导出过程中不要修改原生前端源码或重建源站，HMR 会使已经就绪的 iframe 失效。需修改时先停止该轮，修改与检查完再从确定的起点导出，不能继续使用跨 HMR 的混合产物。
