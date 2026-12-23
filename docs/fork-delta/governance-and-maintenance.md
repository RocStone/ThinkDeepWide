# 开发规则与维护差异

> 本页维护开发工具与运维规则的持续 fork 差异，字段标识供检查脚本读取。产品完整功能见需求总览。

## 关闭 bb-app 与 Desktop 定时发布

- **Capability ID:** `no-scheduled-publish`
- **Behavior:** 开源版 ThinkDeepWide 不会自动发布 bb-app 或 Desktop；保留手动发布入口。
- **Regression:** 上游恢复 cron 时会重新触发非预期的定时发布和邮件；目标是没有 schedule，同时保留 workflow_dispatch。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** GitHub Actions 发布工作流、发布策略。
- **Upstream disposition:** 若上游只改变发布实现，重接手动入口；只有项目维护者决定定时发布时才允许恢复 schedule。

- **Owning files:** `.github/workflows/publish-bb-app.yml`
- **Upstream boundary:** 只改变发布工作流触发方式，保留手动 `workflow_dispatch`。
- **Reason:** 本仓库不自动向 npm 或公开 Nightly 定时发布，保留手动发布入口以避免非预期的失败通知。
- **Upgrade check:** 上游工作流合并后核对 `on.schedule` 仍不存在，`Publish bb-app` 按项目策略关闭，默认分支不产生定时发布。

## 产品 Desktop 更新边界

- **Capability ID:** `private-desktop-update-policy`
- **Behavior:** Main通过自有签名channel/manifest发现和下载更新，不运行旧GitHub/未验签JSON后备检查；不依赖固定安装包文件名。启动检查、每小时检查和激活后 15 分钟节流保留，已下载身份由主进程签名下载服务拥有，并继续追新，失败保留旧pending，撤回取消对应pending。Dev/外部开发页面和 Nightly 不接正式更新，旧环境调试开关不绕过。左下角图标只在完整包验签落盘后显示，进入更新设置；重启安装需要确认，取消不停止后台，多窗口共用一项确认，普通退出不自动安装。pending持久化并在恢复时重验签名与本地字节；匹配真实发行版本且原生IPC/服务就绪后提升单份基线，设置允许清理基线但不删除pending。失败保留旧安装，可重试或打开官网手动下载。DMG 首次安装、ZIP 自动更新；DMG 说明完整英文在前、完整中文在后，未公证构建显示致歉与 Apple 手动放行流程，公证构建隐藏这些过渡文字。
- **Regression:** 上游更新源覆盖产品、Dev 被正式包替换、两份检查结果发生版本竞争、下载中误报就绪、普通退出静默安装、取消仍关闭后台、缺包或签名失败丢失可用版本、更新文件名改动后失效、双语交错或文案溢出。
- **Automated checks:** `apps/desktop/test/desktop-auto-update.test.ts`、`apps/desktop/test/desktop-update-check.test.ts`、`apps/desktop/test/desktop-update-provider.test.ts`、`apps/desktop/test/desktop-update-info.test.ts`、`apps/desktop/test/desktop-update-install.test.ts`、`apps/desktop/test/electron-builder-config.test.ts`；`apps/app/src/components/sidebar/SidebarUpdatesBadge.test.tsx`；`apps/app/src/components/settings/UpdatesSettingsSection.test.tsx`。DMG 生成器同时检查文字不溢出；真实跨版本和 Gatekeeper 验收待首次 Release。
- **Dependencies:** Desktop 发布身份、版本检查服务、electron-updater、冻结自有分发清单及回环受控feed、macOS 签名身份与 DMG 构建。
- **Upstream disposition:** 沿用上游更新组件，产品独立发布源由本分支维护；版本发现和签名验证不能回退到官方 bb 或旧私有仓库。
- **Owning files:** `apps/desktop/src/{main,desktop-update-provider,desktop-auto-update,desktop-update-install,desktop-distribution-runtime,desktop-update-ipc,desktop-update-cache,update-cache-lifecycle,signed-desktop-updates,verified-desktop-installer,verified-update-feed}.ts`; `apps/desktop/scripts/desktop-release-channel.{mjs,d.mts}`; `apps/desktop/scripts/generate-dmg-background.swift`; `apps/desktop/assets/install-guide.json`; `apps/desktop/electron-builder.config.json`; `apps/desktop/test/{desktop-auto-update,desktop-update-check,desktop-update-provider,desktop-update-info,desktop-update-install,electron-builder-config,update-cache-lifecycle,signed-desktop-updates,verified-desktop-installer,verified-update-feed}.test.ts`; `apps/app/src/components/sidebar/SidebarUpdatesBadge{,.test}.tsx`; `apps/desktop/test/preload-browser-api.test.ts`; `packages/desktop-contract/test/info.test.ts`
- **Upstream boundary:** 主进程控制检查、确认和安装；renderer 只消费状态和发起请求。新增固定清理缓存 IPC，不接收 renderer 路径；Server/Host 和 Provider 行为不在此能力修改。
- **Reason:** 用户已批准建设自有公开更新通道。现有 Apple Development 签名允许继续开发，不等于已有 Developer ID/公证或真实升级证据；详细发布与签名迁移规则见桌面发布与安装引导。
- **Upgrade check:** 核对构建内置信任根、固定下载origin及真实清单身份、正式与 Dev 隔离、取消/多窗口安装/下载失败、本地有界检查及实际 DMG 排版。首次 Release 后补两版升级、会话保留、正式/Dev 共用后台版本和 Gatekeeper；Developer ID 到位后另验签名迁移。不用 fake 或本机签名通过代替公开升级成功。

## 正式JavaScript产物压缩与源码映射边界

- **Capability ID:** `private-release-javascript-profile`
- **Behavior:** 正式构建默认普通压缩、局部名称缩短、无source map并保留法律声明；明确development profile允许本地调试，Turbo按profile分缓存，Desktop正式打包拒绝混入开发标记。内置插件Server/Host以release选项生成无map产物，Host摘要对应最终字节；插件三参数开发API继续返回map。上游bb许可全文单独随包保留，不把私有新增代码改为开源许可。
- **Regression:** 开发缓存混入正式包、递归map漏入npm包、清理版权、属性重命名破坏IPC/插件RPC、动态导入或AppImage函数序列化在压缩后失效、host digest与实际JS不符。
- **Dependencies:** esbuild、Vite/Oxc、Turbo缓存、electron-builder及内置插件构建器；实现约束见正式构建与检查。
- **Upstream disposition:** 保留上游打包器与运行时入口，持续核对产品release选项及版权保留，不能被默认调试产物覆盖。
- **Automated checks:** `packages/scripts/test/javascript-build-profile.test.mjs`；`packages/plugin-build/src/build-plugin-app.test.ts`、`packages/plugin-build/src/build-plugin-server.test.ts`、`packages/plugin-build/src/build-plugin-host.test.ts`；实际包审计与平台运行证据以工作包为准。
- **Owning files:** `scripts/javascript-build-profile.{mjs,d.mts}`; `scripts/build-utils.mjs`; `packages/scripts/test/javascript-build-profile.test.mjs`; `apps/desktop/scripts/{build,run-electron-builder,audit-release-javascript}.mjs`; `apps/desktop/test/release-javascript-audit.test.ts`; `apps/desktop/package.json`; `apps/app/vite.config.ts`; `apps/app/src/vite-font-preload.test.ts`; `apps/host-daemon/scripts/build-bundles.mjs`; `apps/server/scripts/copy-builtin-plugins.ts`; `packages/bb-app/{package.json,scripts/build.mjs}`; `packages/plugin-build/src/build-plugin-app.ts`; `packages/plugin-build/src/build-plugin-app.test.ts`; `packages/plugin-build/src/build-plugin-server.ts`; `packages/plugin-build/src/build-plugin-server.test.ts`; `packages/plugin-build/src/build-plugin-host.ts`; `packages/plugin-build/src/build-plugin-host.test.ts`; `packages/plugin-sdk/scripts/build-runtime.mjs`; `turbo.json`
- **Upgrade check:** 上游构建器/缓存/打包器变化后验证真实asar与解包目录、DMG/ZIP/npm tarball中的map、私有源码、凭据和法律声明。压缩后检查导出、插件Host摘要、启动、原生模块、签名及更新元数据；不能只检查配置。
- **Upstream boundary:** 只改变构建选项、产物标记与打包前核查，不改IPC、JSON/Plugin API、Host wire或提供方执行语义。
- **Reason:** 用户要求轻量源码保护，同时优先运行稳定性，不做重型混淆。

## ThinkDeepWide 品牌与运行目录

- **Capability ID:** `private-product-brand-and-runtime-identity`
- **Behavior:** 图标使用用户提供的 `apps/desktop/assets/thinkdeepwide/` 资产；Desktop、开发启动器、应用内标志及网页各尺寸资源统一为用户重新选定的旧版白底彩色对话树图标；资产文件名保留 ThinkDeepWide。稳定 Desktop、Web 空白页和源码启动入口使用 ThinkDeepWide 品牌；nightly／开发 Desktop 使用独立的 `ThinkDeepWide Nightly`／`ThinkDeepWide Dev` 名称、数据目录和端口。生产默认目录为 `~/.thinkdeepwide`；源码开发默认复用该目录，需要 checkout 隔离时使用 `~/.thinkdeepwide-dev/<instance>`，nightly 使用 `~/.thinkdeepwide-nightly`。旧产品目录仅作为兼容发现或迁移来源保留。受管 worktree 分支前缀默认 `thinkdeepwide/`，已存的上游默认 `bb/` 读出时按兼容规则改成 `thinkdeepwide/`。reset、Host 环境、窗口标题、欢迎页、应用包和 macOS 启动器沿用同一产品边界。
- **Regression:** 用户可见设置、连接提示、插件说明和错误文案不得重新使用上游产品名称指代本产品；产品 CLI 命令按 `product-cli-tdw-command` 使用 `tdw`；内部包名、协议字段及明确的上游发布者名称保持原意。上游 `bb` 名称、旧默认目录、源码隔离目录或稳定与 nightly 的端口被重新带入时，会造成应用识别冲突、数据目录混用或 reset 误删；目标是私有身份和运行目录保持隔离。
- **Automated checks:** `apps/app/src/bundled-dynamic-import.test.ts` 用实际生产分包配置编译初始模块与延迟加载模块，并在独立进程确认命名组件可调用。`apps/desktop/test/electron-builder-config.test.ts`、`packages/bb-app/test/index.test.ts`、`packages/config/test/config.test.ts`、`packages/scripts/test/reset-bb-data.test.ts`、`packages/scripts/test/run-dev.test.ts`、`packages/scripts/test/bb-dev-app.test.mjs`、`packages/scripts/test/run-host-daemon.test.ts`、`packages/domain/test/app-settings.test.ts`、`packages/db/test/data/app-settings.test.ts`。这些检查覆盖配置、帮助文本、源码数据根迁移、路径投影和受管分支前缀，不代替另一台 Mac 或 Windows 的安装验收。
- **Owning files:** `packages/scripts/test/request-dev-restart.test.ts`
- **Dependencies:** Desktop release identity、`@bb/config` runtime defaults、bb-app launcher、reset command、macOS launcher。
- **Upstream disposition:** 上游若调整应用身份或默认目录，保留私有 stable/nightly 隔离和旧目录迁移入口；只有产品明确取消私有品牌时才移除此差异。

- **Owning files:** `packages/domain/src/app-settings.ts`; `packages/domain/test/app-settings.test.ts`; `packages/db/src/data/app-settings.ts`; `packages/db/test/data/app-settings.test.ts`; `packages/templates/src/templates/bb-guide-customization.md`; `apps/app/index.html`; `apps/app/src/views/RootComposeEmptyWelcome.tsx`; `apps/desktop/assets/thinkdeepwide/**`; `apps/app/public/*.png`; `apps/app/scripts/generate-pwa-icons.mjs`; `plugins/theme-preview/{app.tsx,app.test.tsx,fixture-anatomy.ts}`; `apps/desktop/electron-builder.config.json`; `apps/desktop/scripts/{desktop-release-channel.d.mts,desktop-release-channel.mjs,named-electron-app.mjs}`; `apps/desktop/src/{app-paths,desktop-app-identity,desktop-update-provider,desktop-window-factory,local-view,main}.ts`; `apps/desktop/test/electron-builder-config.test.ts`; `apps/desktop/test/app-paths.test.ts`; `packages/bb-app/src/launcher.ts`; `packages/bb-app/test/index.test.ts`; `packages/config/{package.json,src/runtime.ts,test/config.test.ts}`; `packages/scripts/src/commands/{reset-bb-data,run-dev}.ts`; `packages/scripts/src/lib/legacy-dev-data-migration.ts`; `packages/scripts/test/{reset-bb-data.test.ts,run-dev.test.ts,run-host-daemon.test.ts,dev-instance-expectations.ts,bb-dev-app.test.mjs}`; `scripts/bb-dev-app`; `scripts/macos-thinkdeepwide-app/{Info.plist,install.sh,launch.sh}`; `docs/reference/{platform-support,configuration}.md`
- **Upstream boundary:** 产品名称、Desktop 包身份、默认数据目录、开发／reset 入口和本机 launcher；不改变 Server↔Host 或 Provider 协议。
- **Reason:** 私有构建不能与官方 `bb` 或同机 nightly 共用默认身份和生产目录。稳定包、nightly 和开发包分别使用 ThinkDeepWide、ThinkDeepWide Nightly 和 ThinkDeepWide Dev 的运行边界；生产和源码默认目录为 `~/.thinkdeepwide`，隔离开发和 nightly 使用独立的新目录。旧产品目录和旧 launcher 名称仅用于安全发现、读取或迁移，不覆盖旧数据。生产数据迁移单独由 `private-production-data-migration` 负责。
- **Upgrade check:** 核对 stable/nightly 的包名、窗口和欢迎页文本、数据目录、端口、reset 目标及 macOS launcher 清理规则；源码启动器与 `pnpm dev` 使用新 ThinkDeepWide 目录，兼容旧目录但不覆盖旧数据。当前本地检查和单机打包不能证明另一台 Mac 首次安装或原生 Windows 打包可用。

- **Owning files:** `apps/app/index.html`; `apps/app/src/components/AppErrorBoundary.test.tsx`; `apps/app/src/components/AppErrorBoundary.tsx`; `apps/app/src/components/dialogs/AddMachineDialog.tsx`; `apps/app/src/components/plugin/ExperimentalFileLinkMenu.tsx`; `apps/app/src/components/plugin/browse-hero/BrowseHeroCarousel.tsx`; `apps/app/src/components/plugin/browse-hero/browse-hero-archetypes.ts`; `apps/app/src/components/plugin/management/AddPluginDialog.tsx`; `apps/app/src/components/plugin/management/InstalledPluginsTab.tsx`; `apps/app/src/components/plugin/management/PluginUpdatesCard.test.tsx`; `apps/app/src/components/plugin/management/PluginUpdatesCard.tsx`; `apps/app/src/components/plugin/management/UpdatePluginDialog.test.tsx`; `apps/app/src/components/plugin/management/UpdatePluginDialog.tsx`; `apps/app/src/components/plugin/management/plugin-status.test.ts`; `apps/app/src/components/plugin/management/plugin-status.ts`; `apps/app/src/components/plugin/management/plugin-ui.tsx`; `apps/app/src/components/plugin/plugins-collection-copy.ts`; `apps/app/src/components/provider-cli/provider-cli-install.tsx`; `apps/app/src/components/secondary-panel/BrowserTabContent.tsx`; `apps/app/src/components/settings/CodeRendererSettings.tsx`; `apps/app/src/components/settings/KeyboardSettingsSection.tsx`; `apps/app/src/components/settings/MachinesSettingsSection.test.tsx`; `apps/app/src/components/settings/MachinesSettingsSection.tsx`; `apps/app/src/components/settings/MarketplacesSettingsSection.tsx`; `apps/app/src/components/settings/SidebarNavigationSetting.tsx`; `apps/app/src/components/settings/SidebarThreadListSetting.tsx`; `apps/app/src/components/settings/UpdatesSettingsSection.test.tsx`; `apps/app/src/components/settings/UpdatesSettingsSection.tsx`; `apps/app/src/components/sidebar/PluginThreadList.tsx`; `apps/app/src/components/sidebar/SidebarNavigationRegion.tsx`; `apps/app/src/components/sidebar/SidebarUpdatesBadge.tsx`; `apps/app/src/components/thread/timeline/ConversationMessageContent.tsx`; `apps/app/src/components/thread/timeline/GeneratedConversationMessage.tsx`; `apps/app/src/components/tools/ExtensionsDetailStates.stories.tsx`; `apps/app/src/components/tools/PluginDetail.tsx`; `apps/app/src/components/tools/SkillsBrowse.tsx`; `apps/app/src/components/tools/SkillsCollection.tsx`; `apps/app/src/components/tools/SkillsLibrary.tsx`; `apps/app/src/components/tools/skill-taxonomy.ts`; `apps/app/src/components/ui/thinkdeepwide-logo.tsx`; `apps/app/src/components/ui/thinkdeepwide-logo.tsx`; `apps/app/src/lib/app-command-metadata.ts`; `apps/app/src/lib/app-i18n.ts`; `apps/app/src/views/MachineSettingsView.test.tsx`; `apps/app/src/views/MachineSettingsView.tsx`; `apps/app/src/views/SettingsView.general.test.tsx`; `apps/app/src/views/SettingsView.tsx`; `apps/app/src/views/ToolsView.plugin-detail.test.tsx`; `apps/app/src/views/ToolsView.tsx`; `apps/desktop/src/existing-server-dialog.ts`; `apps/desktop/src/server-url-dialog.ts`; `apps/desktop/test/existing-server-dialog.test.ts`; `apps/desktop/test/server-url-dialog.test.ts`; `apps/server/src/services/plugins/app-bundle.ts`; `apps/server/src/services/plugins/update-resolver.ts`; `plugins/automations/overview-view.tsx`; `plugins/chat-tree/package.json`; `plugins/concurrency-limit/package.json`; `plugins/connect/app.tsx`; `plugins/connect/package.json`; `plugins/custom-instructions/package.json`; `plugins/github/app.tsx`; `plugins/github/package.json`; `plugins/keep-awake/app.tsx`; `plugins/keep-awake/package.json`; `plugins/monaco-editor/package.json`; `plugins/plugin-api-docs/package.json`; `plugins/plugin-api-tester/package.json`; `plugins/provider-acp/package.json`; `plugins/provider-claude-code/package.json`; `plugins/provider-codex/package.json`; `plugins/provider-pi/package.json`; `plugins/provider-usage/package.json`; `plugins/push-notifications/app.tsx`; `plugins/tasks/package.json`; `plugins/tasks/views/manage/new-project-dialog.tsx`; `plugins/tasks/views/manage/bb-project-link.tsx`; `plugins/theme-preview/app.tsx`; `plugins/theme-preview/package.json`。

- **Owning files:** `packages/client-core/src/prompt/create-resource-prompts.ts`; `packages/client-core/test/prompt-draft.test.ts`; `packages/shared-ui/src/components/ui/resource-edit-prompt.ts`; `packages/provider-bridge-acp/src/session-params.ts`; `packages/provider-bridge-acp/src/session-params.test.ts`; `packages/provider-bridge-acp/src/bridge/bridge.test.ts`; `apps/app/src/lib/{skills-registry,resource-edit-prompt}.test.ts`; `apps/app/src/lib/skills-registry.ts`; `apps/cli/src/plugin-cli-proxy.ts`; `apps/desktop/src/{remote-server-load,connect-machine-enrollment}.ts`; `apps/desktop/test/{remote-server-load,connect-machine-enrollment,desktop-browser-view-manager}.test.ts`; `apps/desktop/src/desktop-browser-view.ts`。

- **Behavior:** 内置插件来源显示 Included in ThinkDeepWide，与作者分开；ThinkDeepWide 自有及深度维护的插件署名 ThinkDeepWide，主要来自上游的插件保留 BB/get-bb，内部 bb-official ID 与许可证不改。同作者列表依据真实作者数据生成。对话树 Overview 仅提供用户使用说明，按 en/zh-Hans 展示；内置插件不默认展示本机安装路径。
- **Owning files:** `apps/server/scripts/generate-bb-official-marketplace.ts`; `apps/server/src/services/plugin-catalog/{marketplace-manifest,marketplace-publishers}.ts`; `apps/server/test/services/plugin-catalog/{bb-official-generator,marketplace-publishers}.test.ts`; `apps/app/src/components/plugin/management/PluginMarketplaceListing.tsx`; `apps/app/src/lib/plugin-marketplace-localization.ts`; `apps/app/src/lib/plugin-marketplace-localization.test.ts`; `plugins/chat-tree/PLUGIN_OVERVIEW.md`。
- **Automated checks:** `apps/app/src/lib/plugin-marketplace-localization.test.ts`; `apps/app/src/views/ToolsView.plugin-detail.test.tsx`; `apps/server/test/services/plugin-catalog/bb-official-generator.test.ts`; `apps/server/test/services/plugin-catalog/marketplace-publishers.test.ts`，并核对生成目录中的作者、来源与同作者分组。

## Settings 产品树与尚未支持的 bb 功能树

- **Capability ID:** `settings-product-and-unsupported-bb-trees`
- **Behavior:** Settings 导航是两棵同结构树。第一棵只含产品纳入的节与插件设置。第二棵默认收起，标题为 Unsupported bb features / 目前尚未支持的bb功能，只含 bb 有而产品未纳入的设置。通用同时出现在两棵树：产品树不含 Computer Use 与 bb CLI 技能，第二棵通用页只含这两项。插件市场与实验功能只在第二棵。产品插件设置为 chat-tree、Codex、Keep Awake，以及复用ACP底层的Grok provider专页（只挂载grok-account，不展示通用schema和整插件开关）；Claude Code provider 与 Cursor/Pi 进第二棵；通用ACP页使用同插件路径的bb=1查询，搜索同时区分两个页面，命令面板只指向Grok专页。第一棵更新、额度、模型提供方只含 Codex 魔改版和 Grok 魔改版；第二棵同一节展示其余可选 CLI。命令面板只列出第一棵。Composer 主路径只突出这两个魔改版。实现、路由和插件代码保留。Grok 额度、左下角只显示 ThinkDeepWide 更新，新 SSH 机器根为 `~/.thinkdeepwide-machines/`；已有 `~/.thinkdeepwide-machines/` 或 `~/.bb-machines/` 实例原位读取，运行中的根目录不搬移；Linux 引擎仍按 pin 随应用替换，见[主机、文件与预览](../requirements/hosts-files-and-preview.md#产品提供方额度与引擎更新)。
- **Regression:** 产品主 Settings 不得再把未纳入项当作已交付能力展示。第二棵收起时不能到达这些项的主导航入口；展开后必须仍能打开原设置页。不得用删除源码代替隐藏。
- **Dependencies:** Settings 导航、应用 i18n、命令面板、插件设置列表。
- **Automated checks:** `apps/app/src/components/settings/settings-surface.test.ts`、`apps/app/src/components/settings/SettingsSidebar.test.tsx`、`apps/app/src/components/settings/UsageLimitsSettingsSection.test.tsx`、`apps/app/src/components/sidebar/SidebarUpdatesBadge.test.tsx`、`apps/app/src/views/SettingsView.general.test.tsx`、`apps/app/src/lib/app-i18n.test.ts`、`apps/app/src/lib/ssh-host-progress.test.ts`、`apps/app/src/views/MachineSettingsView.test.tsx`、`plugins/keep-awake/app.test.tsx`、`plugins/keep-awake/host.test.ts`、`plugins/provider-acp/src/agents.test.ts`、`packages/provider-bridge-acp/src/bridge/grok-maintenance.test.ts`、`apps/server/src/services/install/linux-engines.test.ts`、`apps/server/src/services/install/remote-engine-feed.test.ts`、`apps/server/src/services/ssh-connections/remote-daemon.test.ts`。
- **Owning files:** `apps/app/src/components/settings/{settings-surface.ts,settings-surface.test.ts,settings-sections.ts,settings-nav.tsx,SettingsSidebar.tsx,SettingsSidebar.test.tsx,ProvidersSettingsSection.tsx,UsageLimitsSettingsSection.tsx,UpdatesSettingsSection.tsx}`；`apps/app/src/components/plugin/{PluginSettings,PluginSettingsSections,PluginSettings.test}.tsx`；`apps/app/src/components/settings/settings-search-catalog.ts`; `apps/app/src/components/settings/settings-search-catalog.test.ts`；`apps/app/src/components/sidebar/SidebarUpdatesBadge.tsx`；`apps/app/src/hooks/useThreadCreationOptions.ts`；`apps/app/src/views/{SettingsView.tsx,SettingsView.general.test.tsx}`；`apps/app/src/lib/command-palette/palette-settings-actions.ts`；`apps/app/src/lib/{app-i18n.ts,ssh-host-progress.ts}`；`apps/app/.ladle/story-settings-chrome.tsx`；`plugins/keep-awake/{app.tsx,app.test.tsx,i18n.ts,PLUGIN_OVERVIEW.md}`；`plugins/provider-acp/src/{known-agents.ts,agents.test.ts}`；`packages/provider-bridge-acp/src/{dialect.ts,bridge/grok-maintenance.ts,bridge/provider-maintenance.ts}`；`apps/server/src/services/install/linux-engines.ts`；`apps/server/src/services/ssh-connections/remote-daemon.ts`；`apps/server/src/assets/install-machine.sh`；`apps/desktop/src/packaged-engines.ts`；`apps/server/src/services/install/remote-engine-feed.ts`；`scripts/publish-remote-engines.mjs`；`docs/requirements/i18n-accessibility-visual-recovery.md`；`docs/requirements/computer-use-and-automation.md`；`docs/requirements/codex-controls-and-attention.md`；`docs/requirements/hosts-files-and-preview.md`；`docs/PRODUCT_REQUIREMENTS.md`；`docs/UPSTREAM_SYNC.md`；`engines/README.md`；`docs/agent/{evidence,test-workflow,debug-qa}.md`；`docs/README.md`；`AGENTS.md`。
- **Upstream disposition:** 上游若调整 Settings 导航，保留两棵树的可见性分层；新增上游节默认进入第二棵，产品明确纳入后再移到第一棵。
- **Upstream boundary:** Settings 信息架构与可见性；不改变 Server↔Host 或 Provider 协议，不删除上游设置实现。
- **Reason:** ThinkDeepWide 混入大量 bb 设置会让用户误以为这些能力已交付。删除代码会加重上游同步，并丢掉以后可能纳入的实现。
- **Upgrade check:** 打开 Settings：第一棵有 Keep Awake，没有插件市场、实验功能等未纳入项；展开第二棵后这些项仍在，且通用页能开关 Computer Use。上游若新增 Settings 节，默认进入第二棵，除非产品明确纳入第一棵。

## 首次教程与重开入口

- **Capability ID:** `first-run-tutorial-and-reopen`
- **Behavior:** 2026-09-14 起按用户要求暂时停用，`TUTORIAL_ENABLED=false` 同时关闭正常 Shell 的自动弹窗与左下角入口，保留教程实现、文案、测试及用户 localStorage 状态。恢复开关后沿用原行为：正常主界面首次展示三步教程，左下角保留可见文字入口；跳过、关闭或完成后保留已结束状态，手动重开从第一步开始。教程双语、不发送消息、不改变当前工作与草稿，不要求介绍存储路径。
- **Regression:** 暂停期间，新的或已有客户端存储都不能显示自动教程及手动入口，不通过写入已结束状态伪装停用。恢复后不能只放在空欢迎页；有项目时也能重开。不能在刷新、导航或重启后重复自动出现，不能在启动错误或迁移选择页提前显示。
- **Dependencies:** 应用 Shell、共享 Dialog、Jotai、客户端 localStorage、应用语言配置。
- **Automated checks:** `apps/app/src/components/tutorial/Tutorial.test.tsx`; `apps/app/src/lib/app-i18n.test.ts`；`apps/desktop/scripts/smoke-packaged-startup.mjs` 的 `--tutorial` 场景。
- **Owning files:** `apps/app/src/components/tutorial/Tutorial.tsx`; `apps/app/src/components/tutorial/Tutorial.test.tsx`; `apps/app/src/App.tsx`; `apps/app/src/components/sidebar/AppSidebar.tsx`; `apps/app/src/lib/app-i18n.ts`; `apps/desktop/scripts/smoke-packaged-startup.mjs`。
- **Upstream disposition:** 上游若提供等价教程，以首次展示、退出持久化与重开行为验收后替换。
- **Upgrade check:** 暂停期间核对两处入口共用关闭的开关，并保留原教程组件回归。重新开启后在独立客户端存储中启动正式包，查看首屏与三步内容；跳过并刷新、重启后不自动弹出，再用左下角入口重开；核对无模型请求和草稿保持。

## Desktop 启动可用性与构建目录保护

- **Capability ID:** `private-desktop-runtime-readiness`
- **Behavior:** macOS 正式版与 Dev 按真实数据目录复用一套后台。源码入口先领取 loopback 协调端口，后启动的 Dev 只运行 Vite，保留热更新；源码 Server 同时提供已有的正式前端构建。正式后台独立于 Electron，通过活跃客户端连接持有，最后一个客户端退出后停止。协调协议版本为 1，地址碰撞、协议不符或旧后台占用数据库均明确失败，不删除活跃锁。旧产品目录在日志初始化前识别并原位继续使用。连接已有实例前同时核对后端协议与实际应用页面。健康或配置请求超时表示服务尚未响应，启动器继续等待，不能据此启动第二个服务；确认兼容后才连接。页面必须返回 HTML 应用容器，入口脚本和样式必须返回正确类型的成功响应。冷启动页面或入口资源暂时无响应时，保留加载页并至多探测三次，每次上限 10 秒、间隔 250 ms；网络错误或超时才重试，HTTP 错误、错误类型与资源缺失立即拒绝。日志记录失败阶段和重试次数，最终故障不把超时直接说成文件被删除。读取项目及其已保存的默认配置不依赖 Provider 插件是否完成初始化；Provider 可用性在创建会话时校验。失效实例在连接选择页面显示原因并禁用 Connect，故障说明优先展示，长路径可滚动且操作按钮始终可见，保留经过进程归属核对的停止旧实例入口和退出入口；最终导航前再次检查，避免把 JSON 错误当成主界面。Server 丢失首页文件时返回保留会话数据说明的 HTML 503。打包前检查实际输出目录，运行中的程序或桥接进程仍引用该目录时拒绝清理；用户可以关闭对应应用或指定独立输出目录。本地 macOS 打包从钥匙串发现有效 Apple Development 身份，将指纹与团队保存到 Git 忽略的本地配置；后续优先复用，失效时重新发现同团队证书，无候选时提示 Xcode 获取，多候选要求明确选择；签名后验证 Apple 证书链、团队、证书指纹及应用标识；拒绝仍按构建哈希保存钥匙串访问分区的自签证书及临时签名。完整发布凭据保留独立公证路径。独立Acceptance包只增加精确的bundle ID白名单，仍验证同一证书及团队。发行文件排除源码映射；主文件筛选放在同一file set，避免electron-builder合并映射时把排除项移动到包含项之前而重新带入源码。升级时核对归一化筛选及真实asar内容。
- **Regression:** 手动合并启动分块导致动态导入的组件命名空间丢失，正式页面在恢复侧栏时以 React 306 崩溃；构建应保留动态导入边界。自动发现或临时补签导致更新后的钥匙串访问身份改变。后端健康接口正常不能证明 UI、入口资源和磁盘中的运行文件还可用。构建不应删除仍运行实例依赖的文件；关闭连接端不能误停拥有后台的实例。
- **Automated checks:** `apps/desktop/test/electron-builder-config.test.ts`、`apps/desktop/test/macos-signing.test.ts` 通过独立身份配置验证选定证书及拒绝身份覆盖和临时签名。`apps/desktop/test/server-probe.test.ts`、`apps/server/test/public/public-threads.defaults.test.ts`、`apps/desktop/test/desktop-page-probe.test.ts`、`apps/desktop/test/build-output-safety.test.ts`、`apps/desktop/test/existing-server-dialog.test.ts`、`apps/server/test/app/static-cache.test.ts` 覆盖 HTTP 500/503、JSON 200、错误页面、入口资源类型及缺失、超时、失效连接禁用、进程引用输出与目录覆盖参数。`apps/desktop/scripts/smoke-packaged-startup.mjs <app-bundle> <live-workspace>` 使用真实正式包和隐藏窗口验证冷启动、已有实例连接、刷新、连接端退出不影响后台、运行时页面资源移走后的拒绝连接及重启。 `scripts/desktop-handoff.mjs` checks passed verification records, normal launch parameters, the intended data directory, hidden diagnostics and owned QA/install residues before handoff; its `--restore` option restores the explicitly authorized diagnostic preference.
- **Dependencies:** Desktop runtime ownership、Electron 页面加载、Server 静态文件服务、electron-builder 输出目录、明确的 QA 数据路径。
- **Upstream disposition:** 上游若提供等价的页面可用性检查与活动构建输出保护，可按相同故障场景验收后接替。
- **Owning files:** `apps/app/vite.config.ts`; `apps/app/src/bundled-dynamic-import.test.ts`; `packages/config/src/shared-runtime.ts`; `packages/config/test/shared-runtime.test.ts`; `packages/config/package.json`; `apps/desktop/src/{shared-desktop-runtime,bb-app-bridge,desktop-app-identity}.ts`; `apps/desktop/test/shared-desktop-runtime.test.ts`; `apps/desktop/scripts/run-electron-dev.mjs`; `packages/scripts/src/commands/run-dev.ts`; `scripts/bb-dev-app`; `apps/app/vite.dev.config.ts`; `apps/server/src/start-server.ts`; `apps/desktop/README.md`; `apps/desktop/scripts/verify-macos-signing.cjs`; `apps/desktop/test/macos-signing.test.ts`; `apps/desktop/test/fixtures/macos-signing.json`; `apps/desktop/src/{main,desktop-page-probe,server-probe,existing-server-dialog}.ts`; `apps/desktop/scripts/{run-electron-builder,build-output-safety,smoke-packaged-app,smoke-packaged-startup}.mjs`; `apps/desktop/scripts/build-output-safety.d.mts`; `apps/desktop/test/{server-probe,desktop-page-probe,build-output-safety,existing-server-dialog,preload-build}.test.ts`; `apps/server/src/server.ts`; `apps/server/test/app/static-cache.test.ts`; `apps/server/src/routes/projects.ts`; `apps/server/test/public/public-threads.defaults.test.ts`; `scripts/desktop-handoff.mjs`; `scripts/desktop-handoff.test.mjs`
- **Upstream boundary:** Desktop 启动、打包前置检查及 Server 静态资源错误反馈；不改变 Provider 协议和用户会话内容。
- **Reason:** 2026-09-09 正式包实测暴露：构建目录已清理，旧进程仍返回健康状态，连接后首页为 JSON 500。必须从构建保护、页面可用性和可操作恢复三个位置阻止同一故障链。
- **Upgrade check:** 首次证书签名版选择“始终允许”后，用同一入口升级代码哈希不同的第二版并重启，核对团队身份、凭据读取与实际授权弹窗；未观察到系统授权进程不能替代现场结果。切换证书或发布身份时重新验收。当前脚本检查不代表真实跨版本授权已经通过。以真实打包副本重现失效实例，核对正常连接与拒绝连接、原实例和连接端的独立生命周期及零测试残留；不能用只检查健康接口或预加载桥接的 smoke 代替。

## Fork 开发规则

- **Capability ID:** `fork-development-policy`
- **Behavior:** 每个持续 fork 差异都有责任归属，上游候选必须经过固定基线和回归验证。实现功能的 Agent 同批维护中文文档；项目规则、skills 与空的项目 hook 配置随仓库共享，推送前核对由 Agent 依照工作规则完成。
- **Regression:** 未登记或未验证的 fork 文件会在合并时静默丢失，或让候选以未运行/跳过的测试完成；目标是基线、能力记录和实际测试结果一致。
- **Automated checks:** `packages/scripts/test/fork-delta-coverage.test.mjs`、`packages/scripts/test/fork-sync-state.test.mjs`、`scripts/check-docs.test.mjs`。文档语义由 Agent 审查，不能由这些测试证明。
- **Dependencies:** ForkDelta 覆盖与同步状态脚本、Fork fixes、项目规则。
- **Upstream disposition:** 该条是工作流本身：上游不能“接替”；随脚本接口变化同步调整记录与门禁。

- **Owning files:** `AGENTS.md`, `START_HERE.md`, `.agents/skills/`, `local editor hooks`, `docs/*`, `scripts/{check-fork-delta-coverage,check-fork-fixes,fork-sync-state,fork-capabilities,verify-workflow,check-docs,check-provider-literal-ratchet}.mjs`, `scripts/check-docs.test.mjs`, `scripts/provider-literal-baseline.json`, `packages/scripts/test/{fork-delta-coverage,fork-fixes,fork-sync-state,fork-capabilities,verify-workflow,provider-literal-ratchet}.test.mjs`, `apps/server/test/provider-corpus/row-snapshots.test.ts`, `.github/workflows/ci.yml`。
- **Owning files:** `apps/app/src/components/dialogs/AddMachineDialog.tsx`, `apps/mobile/README.md`, `packages/domain/test/lifecycle-diagram.test.ts`, `packages/plugin-api-map/src/annotation.tsx`, `packages/templates/src/templates/bb-guide-customization.md`, `packages/thread-view/test/timeline-progression.test.ts`, `plugins/provider-acp/README.md`, `scripts/provider-corpus/snapshot-rows.sh`, `scripts/provider-recordings/redact.mjs`, `tests/integration/mobile-e2e/backend.ts` 的差异仅维护移动后的文档路径；同步时保留实际目标路径，不改变模块行为。
- **Upstream boundary:** 只涉及仓库开发与维护规则。
- **Provider literal guard:** 普通改动不能增加 core 中的 Provider ID 判断，也不能仅靠更新计数或 allowlist 通过基线比较。已登记 fork 能力的现存边界使用独立 `baseExceptions`：必须匹配实际计数、带理由与移除条件的 allowlist、真实 Capability ID 和 Fork Delta 证据文件。计数变化或能力证据缺失仍失败；上游将能力迁入 Provider Plugin 后同步删除对应例外。
- **Reason:** 覆盖检查要求每个被扫描的 fork 文件有 `Owning files` 归属；合并前保存固定上游、全部 Git fork 文件和实际通过测试的身份，冲突解决后沿用这份基线。缺文件、未执行测试、退出失败或未审查改动不能通过；候选不自动提交。上游接替修复后仍保留等价回归覆盖。项目不自动加载 issue tracking 手册和记忆，任务与经验按需查询；文档维护、推送前核对和反思经验管理均由 Agent 按工作规则和任务语义完成。
- **Upgrade check:** 合并上游 `AGENTS.md` 时保留本项目规则与 issue tracking 生成标记；新增被扫描的 fork 文件后覆盖检查应通过。上游同步运行规定 Gate、`check-fork-fixes.mjs` 与固定基线的 `--verify-merge`，普通改动只验证受影响边界。私有阶段 Actions 保持关闭。hook 改动核对项目配置保持为空，issue tracking 默认安装模板不得恢复自动注入。

## Docs 原生目录监听恢复

- **Capability ID:** `docs-native-watcher-refresh`
- **Behavior:** Docs vault 的原生 watcher 注册或重试后，注册期间的文件变化仍会触发刷新。
- **Regression:** watcher 注册期间发生变更后不再触发刷新；目标是在注册和重试后补发 vault 刷新。
- **Automated checks:** `plugins/docs/server.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Docs plugin watcher、vault 刷新事件。
- **Upstream disposition:** 上游若已有等价的注册后补偿，删除本修复；若只重构 watcher，按新生命周期重写。

- **Owning files:** `plugins/docs/server.ts`; `plugins/docs/server.test.ts`
- **Upstream boundary:** Docs vault 原生 watcher 注册与失败后重试。
- **Reason:** watcher 注册完成后跨一次事件循环并发布 vault 刷新，关闭注册期间变化遗漏的窗口；这段已有修复此前因插件扫描白名单而未登记。
- **Upgrade check:** `scripts/dev-node pnpm exec turbo run test --filter=bb-plugin-simple-notes -- server.test.ts`，保留原生 watcher 事件与重试后的刷新行为。

## Skill 注册表直接安装

- **Capability ID:** `registry-skill-direct-install`
- **Behavior:** 用户在 **Extensions → Browse skills** 的注册表详情中可直接把技能安装到当前 Server 的 `bb-user` skills；成功后详情和刷新后的 Browse skills 均显示已安装，**My skills** 显示同一副本，并继续提供已有的编辑和删除操作。
- **Regression:** 注册表详情只有 Fork/Edit 而没有安装入口，或安装后缓存、刷新和 My skills 对同一 `bb-user` 副本给出冲突状态；目标是直接安装、已安装标记和列表失效使用同一来源标识。Project-scoped 或 Provider-owned 同名技能不得冒充该 Server 的 `bb-user` 安装。
- **Automated checks:** `apps/app/src/views/SkillsView.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Skills registry install API、Server `bb-user` skill store、Personal Project skills 查询缓存和既有 My skills 编辑/删除流程。
- **Upstream disposition:** 上游提供同等详情安装控制、成功后的列表失效和严格的 `bb-user` 来源识别时可接替；否则按其 UI 数据流重接当前行为。

- **Owning files:** `apps/app/src/components/tools/{SkillsBrowse,SkillsLibrary}.tsx`; `apps/app/src/hooks/queries/skills-queries.ts`; `apps/app/src/views/SkillsView.test.tsx`; `apps/app/src/lib/app-i18n.{ts,test.ts}`
- **Upstream boundary:** 使用既有 registry 和 skills API 写入 Server-owned `bb-user` skill；不创建 Project skill，不修改 Provider 原生 skill root。
- **Reason:** 上游已有 Server 安装能力和注册表浏览，但此前详情只能 Fork 或编辑。本分支补上直接安装、安装中/失败重试与已安装状态，并使查询缓存更新后复用现有 My skills 管理路径。2026-09-08 的真实界面验收完成安装、已安装标记、刷新保留、My skills 可见；删除后 API 列表和 Server 目录均为零残留。
- **Upgrade check:** 以一个可清理的公开注册表技能执行 Browse skills → Install，确认目标是 Server `bb-user`、详情转为已安装、刷新后保持、My skills 可见；通过已有删除操作移除后，重新读取列表并检查目标目录均无残留。运行 `scripts/dev-node pnpm exec turbo run test --filter=@bb/app -- src/views/SkillsView.test.tsx`。

## 被产品功能修改的上游文件

- **Capability ID:** `fork-touched-official-shells`
- **Behavior:** 被能力改动的官方外壳文件持续受清单保护，且不会把独立产品行为藏在此条目中。
- **Regression:** 共享官方外壳的差异不被任何能力条目认领时会漏过同步审查；目标是每个差异有责任条目。
- **Automated checks:** `apps/app/src/lib/app-route-history.test.tsx`、`apps/app/src/components/ui/markdown-math-shared-surfaces.test.tsx`、`apps/app/src/components/ui/markdown-message-directives.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** ForkDelta 覆盖扫描、各能力条目。
- **Upstream disposition:** 不能以该条接替真实产品能力；发现独立行为时迁入其专属条目。

- **Owning files:** `apps/app/src/components/{commands,layout,pickers,project,sidebar}/**`; `apps/app/src/{main.tsx,test/fixtures/thread-timeline-rows.ts,views/{MachineSettingsView.tsx,root-compose-environment-selection.ts}}`; `apps/app/src/views/SettingsView.*.test.tsx`; `apps/app/src/lib/app-route-history.test.tsx`; `apps/app/src/components/ui/{markdown-math-shared-surfaces,markdown-message-directives}.test.tsx`; `apps/cli/src/**`; `apps/host-daemon/src/command-handlers/workspace.ts`; `apps/host-daemon/src/{terminals/terminal-manager.test.ts,watch-manager.test.ts}`; `apps/host-daemon/test/command/{dispatch-helpers,thread-dispatch.test}.ts`; `apps/server/src/internal/tool-calls.ts`; `apps/server/src/routes/threads/index.ts`; `apps/server/src/services/lib/entity-lookup.ts`; `apps/server/src/services/skills/builtin-skills/**`; `apps/server/test/*`; `apps/server/test/{ai,app,environments,files,fixtures,helpers,hosts,internal,permissions,provider-corpus,providers,public,security,services,skills,system,threads}/**`; `apps/demo-server/src/fixtures/world.ts`; `packages/agent-runtime/src/{index.ts,test/runtime-test-harness.ts}`; `packages/bb-app/README.md`; `packages/bb-app/src/public-sdk.ts`; `packages/core-ui/test/**`; `packages/domain/src/{computer-use,index,plugin-cli,plugin-sdk-version,thread,thread-event-scope,thread-events}.ts`; `packages/domain/test/app-settings.test.ts`; `packages/host-watcher/**`; `packages/host-workspace/test/{workspace,provisioning}.test.ts`; `packages/host-daemon-contract/test/contract.test.ts`; `packages/server-contract/test/contract.test.ts`; `packages/plugin-api-map/src/surfaces.ts`; `packages/plugin-registry/r/{context-menu,tooltip}.json`; `packages/plugin-sdk/src/**`; `packages/provider-bridge-protocol/src/**`; `packages/provider-bridge-protocol/recordings/codex/auth-failure/bridge→runtime.current.ndjson`; `packages/shared-ui/src/components/ui/{context-menu,token-value}.tsx`; `packages/templates/src/templates/bb-guide-plugins.md`; `packages/test-helpers/src/domain-fixtures.ts`; `packages/thread-view/src/{event-decode,format-timeline-text,timeline-row-title}.ts`; `packages/thread-view/test/build-thread-timeline.test.ts`; `plugins/provider-acp/src/{agents,configured-agents,native-roots/index}.test.ts`; `plugins/provider-codex/src/{extension-kinds.ts,bridge/fake-codex-app-server.mjs}`; `plugins/{docs,side-chat,github}/app.test.tsx`; `plugins/provider-{claude-code,pi}/src/bridge/bridge.ts`; `plugins/tasks/views/embed/embed.test.tsx`; `plugins/workflows/{README.md,src/app.test.tsx}`
- **Upstream boundary:** 本地化、Settings、CLI 分组、插件 SDK 和 Host 测试涉及的上游公共文件；本条本身不是用户功能。
- **Reason:** 一些文件被具体 ThinkDeepWide 功能修改，但不是该功能的主要责任文件。覆盖检查仍需认领这些差异，避免同步时遗漏；独立用户功能必须有自己的能力条目，不能藏在这里。
- **Upgrade check:** 运行 `node scripts/check-fork-delta-coverage.mjs`。文件与上游完全一致时移除归属；发现独立产品行为时迁入对应能力。
- **历史录制比较：** 比较层仅在旧录制完全没有 `providerSessionId` 时忽略新增加的该字段；已有字段的基线通过独立 ID 编号保留存在性及共享关系。Codex 身份的原始值仍由 bridge 与 adapter 契约测试验证。auth-failure 的 current bridge lane 由既有 rerecord 命令从原始录制重新生成，保留规范化后的告警和会话身份，不修改原始 Provider 输入。

## 过时代码回收区

- **Capability ID:** `obsolete-code-recycle-bin`
- **Behavior:** 同步中淘汰的 fork 文件可恢复；只有用户接受产品并明确要求时才永久删除。
- **Regression:** 同步中直接移除未验收的旧实现会使其退出当前工作树、难以并排审查；回收区按原相对路径保留，Git 历史仍是另一种恢复来源。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** Git 历史、recycle-bin、用户验收状态。
- **Upstream disposition:** 上游删除相同路径也仍保留回收规则；只有用户明确要求清空时才永久删除。

- **Owning files:** `recycle-bin/README.md`; `AGENTS.md`
- **Upstream boundary:** 仓库整理，不改变产品协议、数据库或 Provider 行为。
- **Reason:** 上游同步淘汰的 fork 文件留在工作树中的回收区，便于用户验收前比较与恢复；清空仍需用户明确要求。
- **Upgrade check:** 同步中使用 `git mv` 移入 `recycle-bin/` 并保留原相对路径；只有用户接受应用并要求清空后才删除回收副本。

## 默认关闭匿名遥测

- **Capability ID:** `private-telemetry-default`
- **Behavior:** 未显式设置时不发送匿名遥测；设置页准确显示默认、显式启用或显式关闭的来源。
- **Regression:** 缺少 BB_TELEMETRY 时可能发送匿名遥测或把来源显示错误；目标是默认关闭且三种来源可见。
- **Automated checks:** `packages/config/test/config.test.ts`、`apps/server/test/system/bb-app-managed-config.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** 配置解析、Server system config、Settings。
- **Upstream disposition:** 上游默认关闭并提供相同来源语义时可接替；仅有开关而无来源语义时保留适配。

- **Owning files:** `packages/config/src/{env-vars,server}.ts`; `packages/config/test/config.test.ts`; `apps/server/src/{start-server,types,routes/system,services/system/telemetry}.ts`; `apps/server/test/system/bb-app-managed-config.test.ts`; `packages/server-contract/src/api/system.ts`; `apps/app/src/{lib/system-config-atoms,views/SettingsView}.{ts,tsx}`
- **Upstream boundary:** bb 环境配置与生产遥测服务；不改变模型请求或明确配置的外部集成。
- **Reason:** 只有显式 `BB_TELEMETRY=true` 才启用匿名遥测。Settings 展示实际值来自私有默认、显式启用还是显式关闭，不另建可修改偏好。
- **Upgrade check:** 无变量时配置为 `false`/`disabled_by_default`；显式 true 为 `true`/`explicit_opt_in`，显式 false 为 `explicit_opt_out`。核对 `GET /system/config` 和 Settings 的来源标签，关闭时无 install-id 文件或 capture 请求。


## 已发布迁移版本的兼容

- **Capability ID:** `known-fork-migration-history`
- **Behavior:** 已发布的两个旧迁移哈希能在修复索引后重启；同一时间戳的未知哈希仍被拒绝。
- **Regression:** 已有数据库遇到两个已发布哈希时拒绝启动，或未知哈希被误接受；目标是只兼容这两个历史值。
- **Automated checks:** `packages/db/test/migrate.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** 数据库迁移校验、schema repair、历史数据库。
- **Upstream disposition:** 上游迁移机制变化时保留已发布哈希兼容性；只有已验证的上游兼容表覆盖两值才移除。

- **Owning files:** `packages/db/src/{migrate,migration-history}.ts`; `packages/db/test/migrate.test.ts`
- **Upstream boundary:** 已有迁移历史校验；保留数据库记录与已应用迁移哈希。
- **Reason:** 迁移 `0113_moaning_mister_sinister` 曾在 `da70d08d8`、`33184f278` 发布两版内容。把 fork 索引移入 schema 修复后，文件哈希变化使旧库无法重启；现有兼容表只接受这两个已知哈希，先修复索引，未知哈希仍失败。
- **Upgrade check:** 两种已知历史都运行迁移测试，保留项目数据、重建迁移出的索引、允许重复启动，同一时间戳的未知哈希仍拒绝。2026-09-07 的历史验证通过 49 项迁移测试，原 Desktop 数据库重启后 Thread 保留；新变更按受影响范围重验。

## 私有生产数据迁移

- **Capability ID:** `private-production-data-migration`
- **Behavior:** 稳定打包 Desktop 首次发现旧产品 `~/.thinkdeepwide-legacy` 数据（优先于官方 `~/.bb`）且新 `~/.thinkdeepwide` 不存在时，通过应用内 Electron 页面让用户选择导入旧数据、从空白开始或取消启动；关闭窗口与 Escape 均按取消处理。导入在临时目录中复制持久数据；SQLite 数据库通过只读备份接口包含已提交的 WAL 内容，插件编译工具缓存由应用重新生成。若 Codex 索引全部引用旧目录外的文件、主库会话表为空且没有自有 Codex 会话目录，迁移会跳过这份孤立索引目录，保留全部源文件；存在任一 ThinkDeepWide 会话归属证据时仍拒绝外部索引。提交前再次核对该条件。随后重写 `config.json`／`env.json` 中受管理的存储路径、主库 `host_daemon_sessions.data_dir` 中恰好指向旧目录的行、插件资源及插件快照的内部路径和 Codex SQLite 的内部 `rollout_path`，写入迁移标记后原子替换目标。已有项目、工作区和终端保留原路径，避免破坏 Git worktree 登记；旧目录保留。从空白开始会使用新目录启动，取消则退出应用。
- **Regression:** 迁移正在使用的旧目录、无法恢复的 SQLite sidecar、符号链接、指向外部或相对位置的受管理存储配置、非空目标或中途变化会导致数据丢失、路径泄露或把新进程接回旧状态；目标是阻止不确定迁移并保留可重试的旧数据。
- **Automated checks:** `apps/desktop/test/production-data-migration.test.ts`; `apps/desktop/test/production-data-setup.test.ts` 覆盖主库精确 `host_daemon_sessions.data_dir` 改写、插件及快照内部路径改写、Git 工作区原位保留、Codex rollout 路径改写、无会话归属的外部索引排除及反向拒绝、插件工具链及其他瞬态文件排除、SQLite WAL 内容保留与源文件不变、锁／无效 sidecar／符号链接／目标竞态拒绝、失败后的 staging 清理和权限保留。`apps/desktop/test/production-data-dialog.test.ts` 检查页面与 IPC 边界。`apps/desktop/scripts/smoke-production-data-dialog.mjs <live-workspace>` 在隐藏的真实 Electron 页面自动检查导入、空白、取消、Escape、关闭、失败重试和重复进入，并保存截图；测试保留真实 `HOME`，显式传入源/目标目录，测试专用 mock keychain 防止访问个人钥匙串。生产入口与该测试调用同一 `production-data-setup.ts` 流程。
- **Dependencies:** packaged Desktop startup, `~/.thinkdeepwide` 与旧产品/官方 bb 数据发现策略, bb SQLite schema, Codex session SQLite, atomic filesystem operations。
- **Upstream disposition:** 上游若改变数据目录、数据库字段或启动生命周期，保留“不覆盖、不跟随链接、源目录保留、用户取消不启动”的边界并重写路径审查；不能以普通数据库 migration 接替这次跨目录迁移。

- **Owning files:** `apps/desktop/src/{main,production-data-migration,production-data-setup,production-data-dialog,production-data-dialog-ipc,production-data-dialog-preload}.ts`; `apps/desktop/test/{production-data-migration,production-data-setup,production-data-dialog}.test.ts`; `apps/desktop/scripts/{build,smoke-production-data-dialog}.mjs`; `apps/desktop/scripts/smoke-production-data-dialog.fixture.ts`
- **Upstream boundary:** packaged Desktop 首次启动的本机数据复制与路径重写；不改变 Provider 认证、Engine 协议或用户未选择的旧目录。
- **Reason:** 品牌切换把稳定运行目录从 `~/.bb` 改为 `~/.thinkdeepwide`，但旧会话、设置和 Provider 索引仍需在用户明确选择后迁移，现有工作区位置保持稳定。迁移只重写能够证明属于旧目录的受管理引用，并把 `host_daemon_sessions.data_dir` 与 Codex rollout 路径按同一目标目录更新。此时 Host 和 Provider Plugin 尚未启动，因此 Desktop 必须直接识别旧 `runtime/codex/session-state` 瞬态文件和 `runtime/codex/sqlite` 索引格式；这两处目录字面量以本能力登记受限 `baseExceptions`，不用于选择运行提供方。停止支持旧目录导入，或启动前提供方迁移接口接管旧格式时，同时删除例外，跟踪 `rbbt-r4b`。
- **Upgrade check:** 先用 fixture 覆盖所有拒绝分支，再在隔离的真实旧目录上检查导入、空白、取消、重启恢复和源目录保留；真实旧用户数据、另一台 Mac 和 Windows 尚未验收，不能写成跨机迁移通过。

## Provider 验收会话隔离

- **Capability ID:** `provider-gate-session-isolation`
- **Behavior:** 真实 Gate Session 只使用隔离子目录，并在成功、失败和关闭后清理自身所有状态。
- **Regression:** 真实 Gate 使用源码/用户 Workspace 或清理越界，导致残留或删除他人状态；目标是每个场景独占子目录并精确清理。
- **Automated checks:** `packages/agent-runtime/src/test/provider-session-workspace.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Gate harness、Provider Session 路径、Mac/Linux SSH Host 清理。
- **Upstream disposition:** 上游测试框架仅在同样隔离和残留审计通过后接替；否则按新 harness 重写。

- **Owning files:** `packages/agent-runtime/src/test/{provider-session-workspace,provider-session-workspace.test,runtime-integration-harness}.ts`; `packages/agent-runtime/src/integration.*.test.ts`; `.agents/skills/validate-thinkdeepwide-live/SKILL.md`; `docs/development/debugging-and-qa.md`; `docs/MODIFIED_CODEX_COMPATIBILITY_GATE.md`; `tests/integration/native-roots-golden/`; `tests/integration/real/provider-smoke-harness.ts`
- **Upstream boundary:** 测试与验收程序，不改变生产 Provider、Server、Host、数据库或协议。
- **Reason:** 真实验收不能使用源码或用户工作目录；每个并发场景独占状态，成功、失败或运行时关闭错误后仍精确清理自己的数据。
- **Upgrade check:** 边界测试只接受测试根下的真实唯一子目录，拒绝根本身、源码、外部路径及符号链接逃逸。注入删除和关闭错误后仍尽力清理，测试保持失败并记录残留。Mac/Linux SSH Host 使用共同 helper 或经证明等价的本机实现，完成前验证匹配 bb 记录、Codex 活动/归档行与 rollout、writer lock、shell snapshot、精确 Claude 会话目录和场景目录全零。

## bb-app 生产产物串行构建

- **Capability ID:** `serialized-bb-app-builds`
- **Behavior:** 同名 bb-app 产物构建和 Desktop 启动不会同时修改同一 dist 目录。
- **Regression:** 产物请求和 Desktop 并发写 dist 会产生 ENOTEMPTY 或缺块；目标是同名构建串行并能恢复死锁。
- **Automated checks:** `packages/scripts/test/with-build-lock.test.ts`、`packages/bb-app/test/index.test.ts`、`apps/server/test/app/bb-app-artifact.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** build lock、bb-app launcher、Server artifact 服务。
- **Upstream disposition:** 上游提供相同跨进程互斥和死 owner 恢复时接替；Turbo 图变化时重定锁边界。

- **Owning files:** `scripts/with-build-lock.mjs`; `packages/scripts/test/with-build-lock.test.ts`; `packages/bb-app/src/launcher.ts`; `packages/bb-app/test/index.test.ts`; `apps/server/src/services/install/bb-app-artifact.ts`; `apps/server/test/app/bb-app-artifact.test.ts`
- **Upstream boundary:** bb-app 与 Desktop 的根构建调度；不改变应用协议、数据库或 Provider 行为。
- **Reason:** 避免协议不匹配触发的产物请求与 Desktop 启动同时修改 `apps/app/dist`，导致 `ENOTEMPTY` 或 Vite 分块缺失。
- **Upgrade check:** 进程边界测试证明同名构建串行与失效锁恢复，Server 产物测试使用共享根准备命令。影响此边界时并发触发 `/install/bb-app.tgz` 与 Desktop 启动，验证完整产物和运行结果；上游 Turbo 依赖变化后重新判断锁范围。

## SDK 声明构建并发限制

- **Capability ID:** `bounded-plugin-sdk-declaration-build`
- **Behavior:** Plugin SDK 的独立声明bundle保持完整输出，并将同时运行的TypeScript声明worker限定为最多两个，也不超过入口数量和可用CPU并行度。
- **Regression:** 随CPU数量同时建立过多TypeScript程序引发内存换页或构建停滞；仅为降并发遗漏声明入口、改变导出或取消失败传播。
- **Dependencies:** `rollup-plugin-dts`、Node worker_threads、Plugin SDK声明入口表及Turbo构建依赖。
- **Automated checks:** 当前没有专用自动化回归；以Plugin SDK真实声明构建、全部预期入口产物及消费者类型检查按 **Upgrade check** 验证，不把本条登记当作已运行证据。
- **Upstream disposition:** 上游声明构建若具备等价有界内存并发和完整输出，可接替本限流；仅改变worker实现不能证明资源边界已消失。
- **Owning files:** `packages/plugin-sdk/scripts/build-bundled-dts.mjs`。
- **Upstream boundary:** SDK构建调度，不改变SDK公开类型或运行协议；SDK版本变化仍须核对实际导出与消费者。
- **Reason:** 每个独立bundle建立自己的TypeScript程序，CPU数量不是可承受内存占用的证明；有界worker保持既有任务队列及错误传播。
- **Upgrade check:** 构建全部声明入口并检查消费者类型；确认worker上限为min(入口数、CPU并行度、2)，入口集合和生成内容未因限流变化。上游改变声明生成策略时按资源占用和完整产物判断能否接替，不无条件恢复CPU全并发。

## 源码 Node 运行时与原生 ABI

- **Capability ID:** `source-node-runtime-native-abi`
- **Behavior:** 本机和 Linux SSH Host 源码开发统一使用 Node 26，并让原生模块与该 ABI 匹配。
- **Regression:** 不同 Node ABI 使 Server、Host 或 better-sqlite3 无法启动；目标是开发路径统一 Node 26。
- **Automated checks:** `packages/scripts/test/bb-dev-app.test.mjs`、`packages/scripts/test/ensure-native-modules.test.mjs`、`packages/scripts/test/dev-node.test.mjs`、`packages/scripts/test/run-dev.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** scripts/dev-node、native modules、workspace manifests。
- **Upstream disposition:** 上游升级 Node 时以所有运行面和 ABI 验证替换 26；不能只改 engines 字段。

- **Owning files:** `scripts/bb-dev-app`; `scripts/macos-thinkdeepwide-app/{install.sh,launch.sh,Info.plist}`; `scripts/{ensure-native-modules.mjs,dev-node,live-workspace,precompress-app-dist.mjs,clean-unreferenced-evidence.mjs}`; `docs/agent/evidence.md`; `docs/development/debugging-and-qa.md`; `packages/config/src/runtime.ts`; `packages/scripts/src/commands/{run-dev,reset-bb-data,seed-perf-db}.ts`; `packages/scripts/src/lib/legacy-dev-data-migration.ts`; `packages/scripts/test/{bb-dev-app,ensure-native-modules,dev-node,live-workspace,run-dev,reset-bb-data}.test.*`; `apps/desktop/scripts/{named-electron-app,run-electron-dev}.mjs`; `apps/desktop/src/desktop-app-identity.ts`; `apps/desktop/test/{bb-process.test.ts,named-electron-app.test.mjs}`; `docs/reference/platform-support.md`; `package.json`; `apps/*/package.json`; `packages/*/package.json`; `plugins/*/package.json`; `tests/*/package.json`; `pnpm-lock.yaml`; `apps/web/src/landing/changelog-inline.test.ts`; `apps/connect/src/{document-cache,response-encoding,servers,session}.test.ts`; `plugins/tasks/vitest.setup.ts`; `plugins/theme-preview/{vitest.config,vitest.setup,fixture-anatomy}.ts`; `plugins/push-notifications/client.test.ts`; `packages/plugin-build/src/build-plugin-{host,server}.test.ts`; `tests/qa/test/spawn-logged-process.test.ts`
- **Upstream boundary:** 源码启动器与原生依赖维护；不改变产品协议、数据库、Provider 或打包运行时。
- **Reason:** 本机与 Linux SSH Host 用 `scripts/dev-node` 和 `scripts/bb-dev-app` 运行 Node 26。Spotlight 入口使用 `ensure --desktop` 复用实例，按当前数据目录识别 Desktop 主进程并激活该 PID；热启动不得通过 `open -a` 另起没有入口参数的 Electron。源码 Server 默认 `BB_DATA_DIR=~/.thinkdeepwide`，与正式包共用会话；Electron 用户数据留在 `~/.thinkdeepwide-dev/<instance>/`。`--isolated-data` 才使用 checkout 隔离库；新入口会在目标不存在时发现旧产品数据目录。Node engines、类型版本与依赖锁覆盖所有 workspace；remark/unified 的功能依赖仍由 TeX 能力维护。Connect 的测试在 Node 运行，显式从 `node:url` 导入 `URL`，避免 Worker 全局类型与 Node 26 的可释放迭代器类型冲突。 Tasks、Theme Preview 与 Push Notifications 的 DOM 测试显式绑定 jsdom 存储；Plugin Build 的缺失 SDK 路径断言使用真实路径。
- **Upgrade check:** `scripts/dev-node --print` 报告 Node 26；Server、Host、测试与 Desktop 在该运行时启动，`better-sqlite3` 的 ABI 匹配。启动器变更同时验证覆盖数据目录、并发 ensure、失效锁恢复与有界失败。

## 本地与 Linux SSH Host 会话维护

- **Capability ID:** `local-remote-test-session-hygiene`
- **Behavior:** 维护命令只归档目标机器的非测试 Codex Session，且不替代真实测试清理。
- **Regression:** 归档命令误触认证、递归传输或被用来代替 Gate 清理；目标是仅维护目标机器的非测试 session。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** Codex state DB、App Server archive API、SSH 目标校验。
- **Upstream disposition:** 上游 archive 接口变化时重写调用；该命令永远不替代 Gate 的永久清理。

- **Owning files:** `packages/scripts/src/commands/archive-codex-tmp-bb-sessions.ts` 及其定向测试；`AGENTS.md`；`docs/development/debugging-and-qa.md`。
- **Upstream boundary:** 开发维护命令，使用 Codex state DB 与 App Server 归档接口；不复制认证或改变产品运行协议。
- **Reason:** 保留显式维护工具，只归档目标机器实际 `CODEX_HOME` 中的非测试会话。真实验收使用上文永久清理流程，归档不能替代删除。
- **Upgrade check:** 测试覆盖 CLI/独立 App Server 启动、最高版本 state DB、多种 cwd、SSH 目标、精确命令暂存、参数隔离，以及不递归 SSH 或转移认证。不能用本命令替代真实测试永久清理。

## 有界验证命令

- **Capability ID:** `bounded-verification-command`
- **Behavior:** 同一原子问题经证据归因的失败次数、耗时和日志可跨 session 追踪；全量发现和不同问题不混计，只有该问题超过预算才暂停。
- **Regression:** 同一失败跨 session 被无预算地重复运行或日志掩盖退出状态；目标是持久记录并在预算耗尽停止。
- **Automated checks:** `scripts/verify-run.test.mjs`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** verify-run 状态文件、Node child process、Turbo 测试报告。
- **Upstream disposition:** 上游可提供同等预算记录接口时接替；不得把模型额度或人工进展伪装成脚本证据。

- **Owning files:** `apps/app/.ladle/story-fixtures.ts`; `scripts/verify-run.mjs`; `scripts/verify-run.test.mjs`; `scripts/provider-corpus/README.md`
- **Upstream boundary:** 本地开发验证工具及 UI 演示样例，不改变产品、Provider 协议或模型配置。现行低成本样例统一使用 Luna low；正式 Gate 固定模型不随诊断替换。
- **Reason:** 原子问题跨 session 保留已归因失败次数、失败运行累计耗时、结构化退出状态和私有日志；Agent 阅读日志判断根因，脚本保存归因及其修正历史并执行计数。缺少声明的可执行文件时先报告，不把准备失败当成目标问题失败。
- **Upgrade check:** `scripts/dev-node node --test scripts/verify-run.test.mjs`。验证跨进程预算、前置条件、无 shell 执行、错误日志不覆盖退出状态、续期保留历史。协议入口通过 Turbo 运行现有清单、隔离和无模型协议检查，并核对 Vitest 报告，拒绝全跳过。survey 保存全量发现结果，run 按原子问题执行；失败须经 assess 记录原因和证据，只有 same-problem 累计预算。测试覆盖三个不同故障不误暂停、同一问题三次失败暂停、待归因时拒绝盲目重跑、归因修正保留历史，以及旧版混合记录不自动计数。同一标识禁止混用 survey/run，运行编号与当前范围的尝试数分开输出，未达到阈值或尚有待归因失败时拒绝 renew。成功与空闲不耗预算；脚本不推断根因，也不强杀正在执行的清理流程。

## 界面拖动性能诊断

- **Capability ID:** `ui-drag-performance-diagnostics`
- **Behavior:** 分割条拖动诊断记录可信测量数据，并把测量、呈现帧和因果判断分开。
- **Regression:** 只凭主观拖动感觉得出性能或因果结论；目标是记录可复核的 drag、rAF 和布局证据。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** sidebar probe、浏览器 Performance API、UI 性能基线。
- **Upstream disposition:** 上游改选择器或布局时更新 probe；测量指标本身不能替代真实帧验收。

- **Owning files:** `scripts/ui-perf/`; `apps/desktop/scripts/{smoke-tree-selection-ui,tree-selection-observer}.mjs`; `docs/development/ui-performance.md`
- **Upstream boundary:** 同源开发诊断与证据，不改变产品运行时、Provider 或协议。
- **Reason:** 记录可信分隔条拖动的 rAF 节奏、事件延迟、长任务、DOM 与树计数；测量证据、实际呈现帧与因果归因分别判断。
- **Upgrade check:** 运行 `scripts/dev-node node --test scripts/ui-perf/sidebar-probe.test.js`，核对真实选择器、iframe 执行环境、观察器清理和往返拖动后宽度恢复。右侧分割条按 `docs/development/ui-performance.md` 的已接受生产基线执行 `check-resize-trace.mjs`，超限先复测；官方/fork 比较仍需同条件生产测量。

旧 `roc-logo.tsx` 与 `scripts/macos-chattree-app/` 路径只登记改名后的删除归属，新实现分别为 `thinkdeepwide-logo.tsx` 与 `scripts/macos-thinkdeepwide-app/`。

## 产品侧栏入口与反馈归属

- **Capability ID:** `product-sidebar-feedback-and-supported-actions`
- **Upstream disposition:** 保留产品侧栏可见性和反馈归属；上游新增入口不能默认视为产品已支持。
- **Behavior:** 主侧栏隐藏未纳入产品的 bb Connect Remote access；Report a bug 直接打开 https://github.com/RocStone/ThinkDeepWide/issues/new，由用户决定填写和提交。
- **Regression:** 上游更新重新注册远程侧栏入口，或反馈链接重新指向 get-bb/bb；不得删除保留在未支持 Settings 中的 Connect 实现，也不得影响 SSH Host。
- **Dependencies:** AppSidebar、Connect 插件注册、外部浏览器链接路由。
- **Automated checks:** `apps/app/src/components/plugin/docs-anatomy-manifest.test.tsx` 检查反馈按钮实际打开目标链接；`plugins/connect/app.test.tsx` 保留未支持设置的已有行为覆盖。
- **Owning files:** `apps/app/src/components/sidebar/AppSidebar.tsx`; `apps/app/src/components/plugin/docs-anatomy-manifest.test.tsx`; `plugins/connect/app.tsx`。
- **Upstream boundary:** 仅侧栏展示及外部链接，不改变 Connect Server、SSH、认证或 Plugin API。
- **Reason:** 用户应只看到本产品已支持的入口，问题反馈归本产品仓库。
- **Upgrade check:** 正式版与 Dev 的主侧栏没有 Remote access，Report a bug 打开本产品新建 Issue 页，不自动提交或上传信息；其他侧栏插件动作仍可用。
