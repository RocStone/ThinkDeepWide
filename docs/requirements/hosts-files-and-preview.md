# Host、文件与 Preview 要求

> 本文件是权威的二级需求文档。总览将相关工作路由至此；不在总览重复，不会降低其产品约束力。

原型形成的本地/远程导航、文件浏览、Preview 和恢复行为直接约束生产 bb 界面。

## 本地与远程工作

- 项目文件夹选择使用 App 内对话框，沿用现有主题、目录列表、路径面包屑和按钮样式，跟随主窗口所在的 Space。新建项目、更改项目路径、添加来源均不调用 macOS 原生文件夹窗口；本地与 SSH 主机使用同一浏览界面，目录查询和提交始终绑定所选 Host。支持逐层浏览、返回上一级、直接输入路径、确认和取消；取消不创建项目或改变现有路径，加载或操作失败留在窗口中提示。实际正式打包界面与取消/选路验证见项目选择器验收。

- 导航同时显示本地和远程 Thread/任务，按 bb Host 与 Environment 分组并清楚标记。
- 每个 Workspace、任务、Tree 和运行路由都包含稳定 Host identity。不同 Host 上相同路径或本地 ID 保持隔离；选择任务后，消息、Tree 数据、文件、Git、终端操作、审批、问题和事件都经该任务的 Host，而不是全局本地/远程模式开关。
- 本地和远程 Thread/Session 导航使用同一增量加载合约：启动时不取回完整 Thread 集合，用户到达或打开时加载更多记录；实时更新合并到已显示记录，不强制完全刷新。
- 打开 TreeView 只加载绘制 Node 卡片所需的 identity、产品谱系、状态、摘要、人工标签/备注指示器和 token 投影，不能为绘树预加载所有未选 Node 的对话。选择 Node 时使用 bb 现有按游标的时间线路径和自适应正式回复显示成本预算；用户接近顶部时自动加载更旧片段，普通流程没有固定条数历史按钮。
- 增量查询 identity 在定义所有权处包含 Host、Project/Environment、Tree、Thread。较早本地/远程选择的回复被取消或由代数/identity 检查拒绝，不能替换新选数据。
- 加载、无选中 Thread、尚未加载、已断开、已过期、已截断、失败是不同状态。可见顶层 Thread 选中后不得显示为空的“未认领”，而是幂等确保其根；刷新时可保留已加载内容，但适用时标为过期，不能冒充新 Host/Thread 内容。
- 用户明确确认后可直接删除任务，不要求先归档。删除界面明确 Host/任务；失败保留导航行并说明原因，成功移除持久产品记录和可见行，重新协调后不得复活。
- 有意协作的多个 Tree Node 使用一个非受管 Environment 和共享工作目录；产品不得按 Tree Node 创建工作树。
- Linux SSH Host 运行持久无界面的 bb Host Daemon 与修改版 Engine 组件。关闭 Mac app、Wi‑Fi 断开或结束 SSH 均不得终止活跃远程工作。
- 一个已登记远程 Host 使用一条 Server↔Host 传输，可承载于单条 SSH 反向隧道。Host Daemon 是路由器：每个命令带 Host、Thread、Provider identity，Codex/Grok 在该 Host 上是独立 Provider 进程。除非现场 Gate 证明共享 Host 传输损坏或混淆 Grok/Codex 帧，不得按 Provider 打开第二 SSH socket；Gate 失败时只为失败边界增加 Host 侧路由或额外隧道。
- 保存的 SSH 连接跨读取和重启保留显式 Host identity。新增别名不得重命名无关 Host；并发编辑保留每项已确认变动；启动等待期间禁用或删除连接必须阻止迟到的非受管进程。
- SSH 远程计算机是一台 Machine，产品名为用户添加的 SSH 配置别名（如 `Linux SSH Host`）；远程内核主机名不是第二台机器，也不作为系统名。Settings → Machines 是唯一列表。添加别名会打开隧道、启动或加入远程 Host daemon，Machine 保持该别名；移除 Machine 停止隧道、取消登记 Host、删除该 Host 上 bb 项目记录，但保留远程磁盘文件。Composer Environment 与项目标签使用同一别名。
- 添加或启用 SSH 不得卡住窗口。对话框在隧道和引擎安装开始后立即关闭，本机可继续用。Machines 列表、机器详情和 Composer 选择器对尚未上线的 SSH 机器显示转圈和阶段文案：正在打开 SSH、检查引擎、把 Codex 或 Grok 装到那台电脑、启动远程服务。第一次把引擎装到 Linux 可能要几分钟。装完前这台机器不可选来跑任务。失败停止转圈，显示无法连接，并保留 Restart。

## 产品提供方、额度与引擎更新

Grok 的模型与推理档位选择必须在原生引擎实际生效；新会话、恢复会话和自然分支均采用当前选择，不能因为启动参数位置或历史会话状态而静默使用其他档位。

产品主路径的 Agent 只有 Codex 魔改版和 Grok 魔改版。Claude Code、Pi、Cursor 及其他可选 CLI 不是这条主路径。

Settings 第一棵树里，更新、使用额度、模型提供方只列出这两个魔改版。Claude Code、Pi、Cursor 的名单、可选 CLI、额度或登录提示、插件设置页进第二棵「目前尚未支持的bb功能」。命令面板只列第一棵。Composer 主路径同样只突出这两个；其余提供方不得与它们并列成默认可选集合。ACP 插件若同时声明 Grok 与 Cursor/Pi，第一棵以独立的 Grok provider 页面仅展示 Grok 主机与账号设置；通用 Custom agents 配置留在第二棵 ACP providers 页面。侧栏、设置搜索及命令面板保持同一投影，旧 provider-acp 路径默认进入 Grok 页，`?bb=1` 进入通用 ACP 页。底层插件和 Provider ID 保持不变，Grok 页不显示会禁用整个 ACP 的插件开关。

使用额度第一棵必须同时显示 Codex 魔改版和 Grok 魔改版的订阅用量：套餐或账号、已用比例、重置时间。Grok 额度现在没有，要补上，格式对齐 Codex。第二棵可保留 Claude Code、Cursor 等原额度。

主界面左下角更新标记只表示 ThinkDeepWide 产品更新。有可安装的应用更新才出现；没有就不出现。不得为 Claude Code、Pi、Cursor 或其他可选 CLI 在此放图标。那些更新若仍存在，只出现在第二棵树的更新页。

Codex 魔改版和 Grok 魔改版与 ThinkDeepWide 应用是同一份 pin，用户不能单独手升。更新页第一棵不为这两项提供下载或更新按钮；版本只作为随应用的身份，或并进「ThinkDeepWide 应用」一行。用户日常只更新 ThinkDeepWide。正式包把对应 Darwin 引擎放在应用内；本机换应用就换引擎。

远程 Host 数据目录的新产品根是 `~/.thinkdeepwide-machines/`，新连接使用该根。已有同一 Host 实例可从 `~/.thinkdeepwide-machines/` 或旧 `~/.bb-machines/` 原位读取；运行中的根目录不搬移。引擎、SSH 机器目录、port 登记、provider-env 都在当前产品根下。代码、安装脚本和文档同步改，不把旧目录当成新的用户路径。

Linux 引擎由我们预编译，用户不编译、不打开 GitHub 选版本。二进制不进 git。源码仍是同一对私有 Engine 仓，不按操作系统拆仓：`RocStone/thinkdeepwide-engine-codex` 与 `RocStone/thinkdeepwide-engine-grok`。`linux-x64` 在够旧的 glibc 上编，当前验证机是 RHEL 8.10 x86_64 glibc 2.28；一份这样的 x86_64 产物覆盖多数 x86_64 服务器，不按发行版各编一份，也不能跑在 ARM 或 musl/Alpine 上。发给用户的 Linux 产物用 release 并剥离符号，不用 debug。

Mac 安装包只含应用和 Darwin 引擎，不含 Linux Host。Mac 磁盘也不保存 Linux 二进制。SSH 安装走自有 HTTPS 完整 Host 包，含 Host、Node、原生依赖和产品引擎；本批只承诺 Linux x64。源码仍在私有 Engine 仓；公开下载 origin 为 `github.com/RocStone/ThinkDeepWide/releases`。GitHub 备用归档延期，不是正常安装路径。

用户第一次连接 Linux SSH，或应用更新后下一次连上时，Desktop 先校验自有 channel/manifest，再把已绑定摘要的完整 Host 包传到远端，由静态 bootstrap 验签解包。不把 GitHub token 送到 Linux，不要求远端 npm/curl/Python/tar，也不要求 Mac 安装 `gh`。哈希一致则跳过；失败保留当前版本。Darwin 本机引擎继续随 Mac 应用包提供。

正在跑的进程继续用旧文件；空闲后再切换新安装。

本批平台是 `darwin-arm64`、`darwin-x64`、`linux-x64`。`linux-arm64` 安装器仍可识别该档，但不发布产物，本批不做。Darwin 本机引擎继续打进 `.app`；换应用就换本机引擎。

## 防止空闲睡眠

Settings 产品树包含 Keep Awake，不放在尚未支持的 bb 功能树。用户可打开或关闭，并选择全部主机或指定主机。启用后，选定的 macOS Host 在 ThinkDeepWide 运行期间阻止系统 idle sleep；合上盖子或手动选择睡眠仍会睡眠。Linux 与 Windows Host 不阻止睡眠，并在日志中说明不受支持。关闭开关或 ThinkDeepWide 停止后，断言随之结束。默认关闭。

- Official Codex、持久 BBE 和每个现场 Gate 各自拥有 Provider Session 状态。BBE 的 Session、归档、writer lock、shell snapshot、Session 派生记忆、SQLite 行不得出现在官方 Codex Session 列表；只可与 `CODEX_HOME` 共用认证、配置、Skills、plugins、hooks。
- Official Grok Build、持久 BBE 和每个现场 Gate 各自拥有 Grok 会话文件。BBE 会话目录、搜索索引、提示历史不得出现在官方 Grok 会话列表；仅可与 `GROK_HOME` 共用认证、配置、Skills、plugins、hooks。
- Linux SSH Host 上每个 BBE/Gate SQLite 目录和 Session 状态目录均位于分配给它的本地 `/scratch` XFS 根；任何 Codex WAL 数据库不得使用共享 NFS home。macOS 本地从该 BBE instance 的 `BB_DATA_DIR` 推导两种 BBE 根，除非配置明确的 Host 本地覆盖。
- 重连恢复持久事件、当前状态、审批、问题、终端/工具输出和最终完成，且不重复消息。远程服务保持在已接受 bb Host 传输或 loopback/SSH 边界内，不公开无认证服务。
- 添加远程 Workspace 接受服务端绝对路径，不打开 Mac 文件夹选择器。支持以换行、逗号、分号分隔的多个粘贴路径及 Host 支持时的 `~/...` 展开；取消不写入，验证或 Codex 预检失败指出被拒路径和原因，并保存最近成功远程路径。
- experimental Plugin SDK local-folder-picker hook 属于正在显示 App 的机器，绝不属于远程 Thread 工作区。它只在本地 daemon Host 已连接且报告原生选择器支持时可用；成功返回该 Host ID 和所选绝对目录，取消返回 `null` 且不写文件。插件必须以返回 Host ID/目录作为后续文件操作边界。原生 Desktop 选择和从此选择发起的 ThinkDeepWide 导出在真实 Desktop 验收前不得称为完成。

## 文件与 Preview

- 本地/远程文件在集成 Preview 中打开。Markdown 支持渲染内容和标题大纲；Preview 分隔线有宽松拖动目标、平滑调整大小并持久保存。
- 点击对话中的文件路径打开文件面板、选择文件并启动 Preview；外部编辑器操作仍可独立使用。Markdown 可在渲染/源代码间切换；代码、文字和受支持图像使用合适预览器。
- Preview 可由八条边和角调整大小；边缘目标至少 12 px，角至少 18 px。大小和位置在本地保存，恢复时约束在可见应用窗口内。
- Markdown Outline 使用真实 H1–H6，忽略代码块内类似标题文字，滚动到所选标题。远程 Preview 请求在异步 Workspace/Tree 加载中存活，目标出现时打开，不能在导航后终止。
- Preview 只读取所选 Workspace 策略内的文件，在 Host 文件访问前拒绝路径穿越和跨 Workspace 路径。
- 本地/远程文件系统发现有界且异步：目录浏览器一次请求一层，初始导航不递归扫描 Workspace。缓慢或大型目录不能阻塞 Thread 创建、流式输出或主 Server 事件循环。本地/远程文件树延迟加载目录；NFS 操作有超时、取消、过期回复保护和明确错误，文件发现不得阻塞模型/任务列表、发送、中断或 Host RPC。
- Workspace Explorer 是 Info/Diff 旁固定的 Folder chrome 标签，填充右侧面板并展示可过滤的延迟目录树；New 标签保持搜索/启动器操作，不承载该树。打开文件使用 File Editor 插件；其中 Markdown 有 Preview/Source，Preview 使用 KaTeX 渲染 LaTeX，包括未保存编辑。编辑器可保留自己的侧边树，因为打开文件会替换 Folder chrome 视图。
- File Editor 切换文件标签、面板、任务或页面重载后重新打开同一文件时保留未保存文字。草稿按文件路径和来源 identity（含 Host、项目、Environment、任务）本地存储；只有显式保存写来源文件。本地草稿写入失败时必须说明编辑仅保留在当前窗口。
- 保存捕获提交时文字；保存等待期间的编辑在完成后仍未保存，下次保存使用更新的来源哈希。保存失败或冲突保留草稿。重载仅在确认且读取成功后才丢弃草稿，并保留该读取等待期间作出的编辑。
