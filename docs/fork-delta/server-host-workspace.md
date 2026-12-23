# Server, Host, and Workspace fork inventory

> This is an authoritative second-level document. The index routes readers here; moving text out of the index does not reduce its product authority.

## Windows 共用开发基础

- **Capability ID:** `windows-shared-foundation`
- **Behavior:** Windows 与 macOS/Linux 共用 App、Server、Host 和 Desktop。Node 开发入口检查项目版本并转发命令；Host 正确识别原生 Windows，终端按所选 Windows shell 传入参数；Engine 发现使用 `.exe`；Desktop 使用 Windows 平台和更新元数据、原生日志读取及 x64 解包构建入口。
- **Regression:** 把 Windows 归为 Linux、向 PowerShell 传入 `-lc`、执行不存在的 Unix 命令、把文件路径解释为 shell 代码，或在 Windows 选择无后缀的其他平台 Engine。
- **Automated checks:** `apps/desktop/test/windows-platform.test.ts`、`apps/desktop/test/electron-builder-config.test.ts`、`apps/desktop/test/log-viewer.test.ts`、`apps/host-daemon/src/host-platform.test.ts`、`apps/host-daemon/src/terminals/terminal-shell.test.ts`、`apps/host-daemon/src/terminals/terminal-manager.test.ts`、`packages/config/test/engine-paths.test.ts`、`packages/scripts/test/dev-node-windows.test.mjs`。
- **Dependencies:** Node 26、现有 cross-spawn、Windows PowerShell 或 ComSpec、Electron 41、electron-builder 26；目标机器安装原生依赖。原生 Windows 验收待完成。
- **Upstream disposition:** 上游提供原生 Windows 支持后，逐项对照共享运行边界和真实平台证据；删除已被完整接替的局部适配。
- **Owning files:** `scripts/dev-node.{mjs,cmd}`; `packages/scripts/test/dev-node-windows.test.mjs`; `packages/host-daemon-contract/src/{local,protocol}.ts`; `packages/host-daemon-contract/test/{local,contract}.test.ts`; `packages/desktop-contract/src/{info,version-feed}.ts`; `packages/config/src/engine-paths.ts`; `packages/config/test/engine-paths.test.ts`; `packages/bb-app/package.json`; `apps/host-daemon/src/{host-platform,host-platform.test}.ts`; `apps/host-daemon/src/terminals/{terminal-manager,terminal-shell,terminal-shell.test}.ts`; `apps/app/src/views/MachineSettingsView.tsx`; `apps/app/src/components/settings/MachinesSettingsSection.tsx`; `apps/desktop/package.json`; `apps/desktop/electron-builder.config.json`; `apps/desktop/scripts/{desktop-release-channel.mjs,desktop-release-channel.d.mts,packaged-app-paths.mjs,packaged-app-paths.d.mts,prepare-native-modules.cjs,run-electron-builder.mjs}`; `apps/desktop/src/{desktop-platform,log-viewer}.ts`; `apps/desktop/test/{windows-platform,electron-builder-config}.test.ts`
- **Upstream boundary:** 当前 `HOST_DAEMON_PROTOCOL_VERSION` 为189。Host 平台枚举含 `win32`；Desktop 平台枚举含 `windows`。数据和业务状态仍由原模块拥有，不复制 Windows 专用 Server 或 Host。
- **Reason:** 平台差异属于进程启动、终端、路径与打包边界。保留 macOS/Linux 入口与已验证行为，先建立可独立检查的 Windows 开发切片。
- **Upgrade check:** 核对 Windows 与 WSL 身份、终端命令与取消、包含中文/空格的路径、日志轮换和退出、原生依赖 ABI、Engine 发现、打包产物启动及更新平台；Windows 实机前不宣告支持。范围与步骤以[平台现状](../reference/platform-support.md#windows-开发基础)为准。

## SSH connections from this Mac

- **Capability ID:** `ssh-connections-from-mac`
- **Behavior:** SSH alias 是稳定的远程 Machine 身份；启用、重连、停用和删除都会正确管理专用 tunnel、Host 和远程数据。启用立即返回，界面用转圈和阶段文案显示远程引擎安装，不卡住本机。
- **Regression:** SSH alias 重绑 Host、丢 reverse tunnel 或与共享 ~/.bb 争锁；目标是 hostId 稳定、专用路径和可控重连。启用 SSH 不得卡住 Settings 或 Composer。
- **Automated checks:** `apps/server/src/services/ssh-connections/service.test.ts`、`apps/app/src/lib/ssh-host-progress.test.ts`、`apps/app/src/components/settings/MachinesSettingsSection.test.tsx`、`apps/app/src/views/MachineSettingsView.test.tsx`。
- **Dependencies:** SSH config、Machine state、Host daemon/reverse tunnel。
- **现场证据:** 2026-09-17 连续界面复验：安装包两处修复、添加/目录/重连/移除记录通过；原生账号发送与远端进程回收边界单独记录。
- **Upstream disposition:** 上游 join-code 不能接替；SSH 连接模型变化时重写 tunnel/Host 生命周期。

- **Owning files:** `apps/server/src/services/ssh-connections/{ssh-config,service,host-binding,remote-daemon,signed-host-launch,signed-host-launch.test,signed-host-scripts,signed-host-scripts.test}.ts`; `apps/server/src/routes/{ssh-connections,hosts}.ts`; `apps/server/src/assets/install-machine.sh`; `packages/server-contract/src/api/ssh-connections.ts`; `packages/sdk/src/areas/ssh-connections.ts`; `apps/cli/src/commands/ssh-connection.ts`; `apps/app/src/components/settings/MachinesSettingsSection.tsx`; `apps/app/src/views/MachineSettingsView.tsx`; `apps/app/src/lib/ssh-host-progress.ts`; `apps/app/src/lib/ssh-host-progress.test.ts`; `apps/app/src/components/pickers/{MachinePicker,EnvironmentPicker}.tsx`; `apps/app/src/components/promptbox/NewThreadPromptBox.tsx`; `packages/templates/src/templates/bb-guide-ssh-connection.md`; `docs/archive/plans/ssh-machine-remote.md`
- **Upstream boundary:** Server-local SSH reverse-tunnel supervisor on the machine running bb Server. Signed bundle startup consumes Host protocol 189 runtime identity; frozen queue envelopes remain unchanged. Connection state lives under `<dataDir>/runtime/ssh-connections/state.json`. Resolved SSH hostnames are not persisted or returned.
- **Reason:** Official bb Machines pair a remote daemon with a join-code installer. Codex Connections SSH instead opens a tunnel from this Mac using `~/.ssh/config` and treats that alias as the remote computer. The product name is the SSH alias. Persisted `hostId` is the stable binding: ordinary reads never rebind it, and adding a new alias never renames an unrelated Host merely because it is the only remote Host. Complete read–modify–write operations are serialized and atomically replace the state file; malformed or unreadable state remains an error. SSH is a Machine connection method, not a second object list. Enabling the alias creates or reuses a Host named after it and returns immediately with `connecting`; the reverse tunnel, engine install, and remote host daemon continue in the background. `statusDetail` carries install stages for the Machines list. An enabled tunnel reconnects after the SSH process exits; a disabled, removed, or shutting-down connection must not. The spawn does not set `ClearAllForwardings=yes`: OpenSSH 9.9 treats that option as clearing command-line `-R` as well, so the reverse tunnel never binds. It also leaves `ExitOnForwardFailure` off so an unrelated `RemoteForward` in `~/.ssh/config` cannot tear down the bb tunnel. Removing the Machine stops the tunnel, unenrolls the Host, and deletes bb project records on that Host. The default signed launcher uses `~/.thinkdeepwide-machines/ssh-<hostId>` and a private loopback port from `42100`; it must not share the official `~/.bb` lock. The following npm/bootstrap details describe the retained legacy installer, not the new default signed path: it installed this Server's `/install/bb-app.tgz` with its own npm prefix. It sources `~/.bb-machines/provider-env` and `<dataDir>/provider-env` so Host-local Engine paths such as `BB_GROK_CLI_PATH` apply without putting those binaries on PATH. New reverse tunnels default to a host-id hash in `42100-42999` instead of `28634`. Repo-layout `/install/bb-app.tgz` is packed from `bb-app#build:host`, not `bb-app#build`. The SSH remote command is one quoted `env … sh -c` string; OpenSSH concatenates argv into the login shell, so an unquoted `${BB_HOST_ID}` is expanded before `env` runs.
- **Upgrade check:** Parser tests skip glob Host entries. Service tests add a config alias, open a fake SSH reverse tunnel without `ClearAllForwardings`, return from enable before engines finish, record `ROC_ENGINE_PROGRESS` stages, start an isolated remote host bootstrap as the alias when the Host is not already connected, skip a second spawn and skip restart while that Host stays connected, keep the tunnel if daemon start fails, keep resolved host names out of saved state, reconnect an enabled tunnel after process exit, and skip reconnect after disable. Host-binding tests preserve an unrelated remote Host when a second alias is added. Service tests preserve saved bindings, concurrent create/update/remove results, recovery after a state error, and cancellation while enrollment or Host connection is pending; late results must not create unowned processes. App tests show a spinner and stage copy on Machines, machine details, and pickers. The host-only dependency manifests in both repo and packaged paths must include `better-sqlite3` for the Host database. Electron packaging may remove dependency README files; these optional docs must not prevent materializing an otherwise complete Host runtime. Artifact tests keep packing the host-only tarball after `build:host`; packaged layout must copy `tdw-chunks` alongside `tdw`, and an extracted launcher must resolve and run its chunks. A stale `bb-chunks` name makes the installed App return HTTP 500 from `/install/bb-app.tgz` even though repo-layout builds succeed. After an upstream Settings or Server route update, keep Add SSH host inside Settings → Machines with no separate SSH list, preserve `tdw ssh-connection` subcommands, keep enable non-blocking, and confirm a real Desktop add/reconnect/remove against alias `Linux SSH Host` with Grok and Codex on that Host. Protocol 181 is this merge's bump: official 0.42 adds `contributedEnv` on thread runtime while this fork keeps `workspace.push`, `workspace.squash_merge`, and GitHub Actions Host RPCs.

## Remote Engine install by platform

- **Capability ID:** `remote-engine-install-by-platform`
- **Behavior:** 默认 SSH 安装走自有签名完整 Host 包，不要求用户克隆源码或登录开发者 GitHub 账号。Mac 安装包只带 Darwin 引擎；首发 SSH 目标为 Linux x64。单独引擎安装仅用于显式自定义启动，不是下载失败后备。GitHub 归档延期，不阻安装。
- **Regression:** 安装错误平台/提交、要求客户持有开发者凭据、把私有仓库当下载源、缺失公开附件却报告可用、下载失败覆盖已有 pin。
- **Automated checks:** `apps/server/src/services/ssh-connections/remote-daemon.test.ts`、`apps/server/src/services/ssh-connections/remote-engine-install.test.ts`、`apps/server/src/services/install/linux-engines.test.ts`、`apps/server/src/services/install/remote-engine-feed.test.ts`。
- **Dependencies:** Server install route、Engine build manifest、SSH bootstrap、固定版本的公开 Release 附件。
- **Upstream disposition:** 上游安装器可接替前必须支持产品实际承诺的平台、匿名分发和固定提交校验。

- **Owning files:** `apps/server/src/services/install/linux-engines.ts`; `apps/server/src/services/install/linux-engines.test.ts`; `apps/server/src/services/install/remote-engine-feed.ts`; `apps/server/src/services/install/remote-engine-feed.test.ts`; `apps/server/src/services/ssh-connections/remote-daemon.ts`; `apps/server/src/services/ssh-connections/remote-daemon.test.ts`; `apps/server/src/services/ssh-connections/remote-engine-install.test.ts`; `apps/server/src/assets/install-machine.sh`; `apps/server/src/server.ts`; `apps/desktop/src/packaged-engines.ts`; `scripts/publish-remote-engines{,.test}.mjs`; `scripts/verify-public-engine-install.mjs`; `engines/README.md`; `docs/development/public-sale-checklist.md`
- **Upstream boundary:** Server HTTP install routes and the SSH bootstrap script. No Host protocol field change.
- **Reason:** Mac distributes only Darwin engines. Linux x64 installs the signed complete Host bundle from `github.com/RocStone/ThinkDeepWide/releases` after channel/manifest verification. The customer path does not read GitHub credentials or invoke gh. Darwin and Linux arm64 do not reuse the Linux x64 host bundle. A local Engine change still requires matching Linux artifacts before live SSH acceptance.
- **Upgrade check:** Preserve signed complete-host install, no Authorization/GH_TOKEN on the customer path, bounded failure, no Mac Linux binary cache, and failed-hash refusal. Existing developer Linux SSH Host success cannot replace a customer installation without developer credentials.

## Default spawn Host for a single-source project

- **Capability ID:** `default-spawn-host-single-source-project`
- **Behavior:** 项目只有一个 source Host 时默认在该 Host 创建任务；多 Host 必须明确选择，零 Host 才使用本机。
- **Regression:** Linux SSH Host-only 项目遗漏 --machine 时意外在本机创建；目标是唯一 source Host 默认、多个显式、零个本机。
- **Automated checks:** `apps/cli/src/__tests__/command-output/thread-spawn.test.ts`、`apps/cli/src/__tests__/spawn-helpers.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Project sources、spawn command、Host selection。
- **Upstream disposition:** 上游更改默认选择时保留此三分规则。

- **Owning files:** `apps/cli/src/commands/thread/spawn.ts`; `apps/cli/src/__tests__/command-output/thread-spawn.test.ts`; `apps/cli/src/__tests__/spawn-helpers.test.ts`; `packages/templates/src/templates/bb-guide-{threads,machines}.md`
- **Upstream boundary:** CLI spawn defaults only. No Host protocol change.
- **Reason:** Omitting `--machine` on a project with exactly one source Host uses that Host. A Linux SSH Host-only project must not silently spawn on the local Mac. Multiple source Hosts require an explicit `--machine`. Zero source Hosts still fall back to the local Host.
- **Upgrade check:** Spawn tests cover unique remote source, multiple sources requiring `--machine`, and no-source local fallback. After an upstream spawn-default change, keep Linux SSH Host-only projects off the local Host.

## NFS-safe Host Daemon protocol self-update

- **Capability ID:** `nfs-safe-host-daemon-self-update`
- **Behavior:** Linux SSH Host 全局 daemon 通过 staging 与原子目录替换更新，保留可回滚旧包，不破坏活动 NFS 包树。
- **Regression:** npm -g 在 NFS 活动包树删除文件导致 daemon 损坏；目标是 staging 验证后原子替换并保留 rollback。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** Linux SSH Host npm prefix、bb-app artifact、service restart/compiler validation。
- **Upstream disposition:** 上游安装方式变化时保持不触碰 live tree 的原子更新。

- **Owning files:** `apps/host-daemon/src/{protocol-self-update,app}.ts`, `packages/bb-app/src/launcher.ts`, and focused Host/bb-app tests
- **Upstream boundary:** Host-local package replacement behind the existing protocol-mismatch recovery path; no Server↔Host command or result changes, so it retains protocol 80
- **Reason:** A globally installed Linux SSH Host daemon cannot let `npm install -g` delete files from its live NFS package tree. The daemon installs the server artifact into a sibling staging directory with a verified C++20-capable compiler, validates its exact `bb-app` identity, renames the live package to a retained rollback directory, and renames the staged package into the stable global path before service restart.
- **Upgrade check:** Process-boundary tests require staged success, retained rollback identity, failed-install old-package preservation, and retry backoff. On Linux SSH Host, reproduce a protocol mismatch from a globally installed service; record the service command, current and rollback package paths, compiler identity, artifact version, and protocol before confirming reconnect. Do not remove rollback directories during the active update process; NFS cleanup is a separate, idle maintenance operation.

## Recovered remote Turn completion

- **Capability ID:** `recovered-remote-turn-completion`
- **Behavior:** 远程 Host 断线后的真实成功只修复同一最新根 Turn 的合成失败，并恢复最终回复和 idle 状态。
- **Regression:** 断线合成失败会关闭 Turn，随后同一 Turn 的真实成功无法恢复；目标是只移除精确断线 triple。
- **Automated checks:** `packages/domain/test/thread-lifecycle.test.ts`、`apps/server/test/internal/background-task-reconciliation.test.ts`、`packages/thread-view/test/timeline-interruption.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Host reconnect、Thread projection、run.recovered。
- **Upstream disposition:** 上游恢复语义变更时保留“同一最新 root Turn”限制；不接受普通失败覆盖。

- **Owning files:** `packages/domain/src/thread-lifecycle.ts`; `packages/domain/test/thread-lifecycle.test.ts`; generated `docs/architecture/lifecycle-diagrams.md`; `apps/server/src/internal/turn-completed-events.ts`; `apps/server/test/internal/background-task-reconciliation.test.ts`; `packages/thread-view/src/{build-event-projection,group-event-projection-turns}.ts`; `packages/thread-view/test/{timeline-interruption.test,timeline-test-harness}.ts`
- **Upstream boundary:** Server-owned Thread lifecycle and shared Desktop/CLI timeline projection; no Server↔Host wire change, database migration, or protocol-version change
- **Reason:** Let a persistent remote Host's durable success supersede only the synthetic disconnect failure for the same latest root Turn through internal `run.recovered`, restoring `idle` without emitting a false active transition. The shared projection removes the exact connection-loss triple before it can close the Turn and discard its replayed final message. Failure or a new root Turn before recovery blocks this removal; events after successful recovery do not change the historical answer.
- **Upgrade check:** Domain tests cover the dedicated `error → idle` recovery transition; Server tests require the exact synthetic triple and reject an older completion after a newer root Turn; Server tests also cover manual stop, later same-Turn failure, archived/deleted Threads, and duplicate completion notifications. Thread-view tests cover recovered final display, incomplete triples, newer-root failure, other-Thread isolation, and preserved recovered history after later normal or failed Turns. Re-run the real Desktop + SSH disconnect Gate and verify Host/App Server PID continuity, idle status, CLI timeline, and Desktop final output during upstream reconciliation

## Incremental unified task and file navigation

- **Capability ID:** `incremental-task-file-navigation`
- **Behavior:** 本机与 Linux SSH Host 任务可增量加载；文件浏览限于选中 Workspace，旧请求不能覆盖新选择。
- **Regression:** 启动加载所有 Thread 或旧 Host/path 响应覆盖新选择；目标是 50 行启动、延续分页和取消旧请求。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** Server thread routes、Host browse RPC、App query cache/AbortSignal。
- **Upstream disposition:** 上游替换 cache 或文件 API 时重新实现同样的分页、根限制和 stale rejection。

- **Owning files:** `apps/server/src/routes/{projects,threads/data}.ts`; `packages/{server-contract,host-daemon-contract,sdk}/`; `apps/host-daemon/src/{command-dispatch,command-handlers/host-files}.ts`; `apps/app/src/hooks/queries/{query-keys,thread-queries,sidebar-thread-pages}.ts`; `apps/app/src/components/{sidebar/ProjectList,secondary-panel/{NewTabPage,WorkspaceFileBrowser},dialogs/RemotePathBrowser}.tsx` and focused tests
- **Upstream boundary:** Bounded Server bootstrap, one-level Host filesystem RPC, SDK, and existing App Sidebar/secondary-panel extension points; Host protocol 76
- **Reason:** Show local and Linux SSH Host tasks together without loading every Thread at startup, and browse only the selected Workspace directory while preventing stale Host/Thread/path responses from replacing a later selection
- **Upgrade check:** Boundary tests require a global 50-row bootstrap plus offset continuation, a distinct infinite-query cache shape under the existing realtime invalidation prefix, root-confined one-level listings, symlink escape rejection, AbortSignal propagation, and deferred A→B stale-result rejection. On upstream update, compare Sidebar bootstrap/query cache ownership and Host file APIs, preserve selected-Thread timeline behavior, and repeat local/Linux SSH Host lazy-navigation acceptance.

## Stalled-NFS directory isolation

- **Capability ID:** `stalled-nfs-directory-isolation`
- **Behavior:** 可能卡住的 NFS 文件系统调用在受限子进程中执行，不占用 daemon 的共享执行资源。
- **Regression:** NFS stat/realpath/readdir 卡住 libuv 池，使 Turn 和其他 RPC 停滞；目标是有时限和容量上限的子进程。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** Host child process、directory browse command、bb-app bundle。
- **Upstream disposition:** 上游可取消 FS API 变化时复核；不能删除容量上限来掩盖不可中断 syscall。

- **Owning files:** `apps/host-daemon/src/{app,command-dispatch,command-dispatch-support,command-router}.ts`; `apps/host-daemon/src/command-handlers/{directory-browser-child,directory-browser-process,host-files}.ts`; `apps/host-daemon/scripts/bundle-manifest.mjs`; `packages/bb-app/{package.json,src/launcher.ts,scripts/smoke-tarball.mjs}`; focused Host and bb-app tests
- **Upstream boundary:** Host-local implementation behind the unchanged `host.browse_directory` command and result; it introduced no wire change while protocol 77 was current. The repository is now on protocol 78 for lineage integration.
- **Reason:** Keep potentially unbounded NFS `stat`/`realpath`/`readdir` calls out of the daemon's shared libuv filesystem pool so directory discovery cannot consume Thread, model, or unrelated Host RPC execution resources
- **Upgrade check:** Each request runs in a child with a 7-second Host deadline, an 8 MiB response cap, and a daemon-wide maximum of two children that still count until `close`; timeout sends `SIGKILL`, while an OS-level uninterruptible syscall can retain its slot and cause bounded `directory_browser_busy` failures rather than unbounded spawning. Tests require real source-child results/errors, timeout/capacity behavior, and concurrent Turn plus Host RPC progress; build and tarball smoke must include and execute the packed child. On upstream update, re-audit any cancellable Node filesystem APIs and Server↔Host cancellation support before changing this boundary.

## Node 26 process-output normalization

- **Capability ID:** `node26-process-output-normalization`
- **Behavior:** Git 与 shell 的失败输出无论来自 string 还是 Buffer 都以稳定字符串返回。
- **Regression:** Node 26 子进程失败输出为 Buffer 时 Workspace 传播非字符串或丢诊断；目标是统一字符串。
- **Automated checks:** `packages/host-workspace/test/git.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** host-workspace Git wrapper、Node child_process 类型。
- **Upstream disposition:** 上游实现相同 normalizer 后接替；仅类型放宽不算修复。

- **Owning files:** `packages/host-workspace/src/git.ts`; `packages/host-workspace/test/git.test.ts`
- **并发读取范围：** 判断仓库是否有提交时，Git 只枚举当前 worktree 和共享 refs，避免同时创建的其他 worktree 的临时 HEAD 使查询失败。定向回归构造尚未完成的 worktree HEAD，集成回归并发创建 15 个任务。
- **Upstream boundary:** Host-local Git and shell process error handling.
- **Reason:** Node 26 types allow failed child-process output to be either strings or Buffers. Workspace operations return strings consistently, including allowed failures and output truncation.
- **Upgrade check:** Run the Git workspace tests and affected Host/Server typechecks; confirm failure output still preserves useful diagnostics. Remove this production delta only after upstream implements equivalent normalization.

## Durable permanent task deletion

- **Capability ID:** `durable-permanent-task-deletion`
- **Behavior:** 删除任务即时隐藏，随后可靠清理无引用执行 rollout 与私有存储；仍被后代引用的祖先安全归档。
- **Regression:** 删除仍被后代引用的 rollout 会损坏 lineage，或断线后残留私有存储；目标是 durable intent、retained/archive 与最终删除。
- **Automated checks:** `packages/db/test/data/thread-deletion-cleanups.test.ts`、`apps/server/test/threads/thread-deletion-cleanup.test.ts`、`apps/server/test/threads/thread-live-start-handoff.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** DB cleanup intent、Host delete cleanup、Codex App Server/protocol 177+。
- **Upstream disposition:** 上游变更删除协议时保留 execution-Thread 目标和 retained 语义；Backend/Cache Session 永不作为删除目标。

- **Owning files:** `packages/db/src/{schema,data/thread-deletion-cleanups}.ts`; `packages/db/test/data/thread-deletion-cleanups.test.ts`; `apps/server/test/threads/{thread-deletion-cleanup,thread-live-start-handoff}.test.ts`; `apps/host-daemon/test/command/{command-router,thread-stop-races}.test.ts`; `packages/host-daemon-contract/src/{commands,session}.ts`; `apps/host-daemon/src/{command-dispatch,command-router}.ts`; `apps/server/src/services/threads/{thread-deletion-cleanup,thread-lifecycle}.ts`; `apps/server/src/ws/daemon-protocol.ts`; `apps/server/src/services/environments/environment-provisioning-internal.ts`; `apps/server/src/{routes/threads/base,services/projects/project-deletion,internal/session-owner-side-effects,services/system/periodic-sweeps}.ts`
- **Upstream boundary:** New non-cascading deletion-cleanup intent and Host-owned idempotent `thread.delete_cleanup`, introduced in Host protocol 77 and restored onto official protocol 176 as protocol 177. Protocol 87 sends the exact `providerThreadId` (the provider Execution Thread/rollout) to the manifest-pinned App Server's protected `thread/delete`; protocol 88 also treats that exact Thread's `thread not found` and `no rollout found` responses as an already-completed delete so a lost acknowledgement can retry through Host-private storage removal. Protocol 89 removes the same Execution Thread's exact writer-lock and shell-snapshot files after App Server deletion succeeds. Protocol 90 treats only the Engine's exact retained-reference rejection as a protected-delete outcome and archives that same Execution Thread instead; other delete and fallback-archive failures remain durable cleanup failures. Protocol 91 returns the required `deleted`/`retained` disposition so the Server keeps retrying a retained ancestor until its last descendant reference disappears. Protocol 177 also accepts optional `bridgeLaunch` so a maintenance delete can spawn the provider after the Environment is gone. Nullable `providerSessionId` remains Backend/Cache Session provenance only and is never a deletion target.
- **Reason:** Hide confirmed deletion immediately, retain active tombstones until runtime stop, then permanently remove an unreferenced execution rollout, its thread-private Codex attachments, and that Thread's bb private storage across disconnect or Server restart. If the Engine reports that surviving descendants still reference the execution rollout, retain it as an archived ancestor instead of retrying an impossible delete or corrupting lineage. A Backend/Cache Session can be inherited by surviving historical branches, so it is never the cleanup target.
- **Upgrade check:** DB tests require deletion intent to survive Thread/Project cascade, exclusive leases, startup recovery, retained-result deferral without a false failure, Project-scoped wakeup, and backoff; Host tests require releasing an idle resident Codex writer before maintenance delete, exact already-deleted idempotency, explicit `deleted`/`retained` results, writer-lock/shell-snapshot removal from the explicit `codexSessionStateHome` used at startup, with sibling and `CODEX_HOME` authentication/configuration isolation, no Workspace reprovision, an execution-Thread target distinct from the Backend/Cache Session, and a legacy null-session cleanup. Tree tests require ordinary fork descendants to be submitted child-first, while the Engine rejects any source still referenced by a surviving rollout. Server tests require idle/active deletion, both orderings of start/stop completion during deletion, startup lease recovery, periodic retry, Host failure/reconnect, a retained ancestor surviving as a durable intent, and Project completion only after the final `deleted` acknowledgement. On upstream update, re-audit Thread finalization, resident runtime shutdown, App Server `thread/delete` reference protection, Codex attachment naming, and project cascade ownership, retain the protocol bump, and repeat real Mac/Linux SSH Host residual checks.

## Remote Workspace entry and integrated Preview

- **Capability ID:** `remote-workspace-entry-preview`
- **Behavior:** 本地与远程项目使用 App 内目录对话框，不打开系统原生选择窗口；支持新建、改路径、添加来源、浏览、输入路径与取消。用户可创建远程 Workspace、预检路径并安全浏览文件；Markdown Preview、Outline 与浮动窗口保持可用。
- **Regression:** 跨 Workspace 读取、路径预检丢结果或远程新项目按钮被禁用；本地单 Host 时绕过 App 弹出系统窗口；目标是受限路径与同窗口内可用 Preview/create flow。
- **Automated checks:** `apps/cli/src/__tests__/command-output/machine.test.ts`、`apps/app/src/hooks/useLocalPathPicker.test.tsx`、`apps/app/src/components/dialogs/ProjectPathDialog.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Host path API、Server hosts/files、App dialogs/File Preview。
- **Upstream disposition:** 上游改路径或面板接口时重做边界检查；不能以本地路径选择器替代远程入口。

- **Owning files:** `packages/host-daemon-contract/src/{commands,session}.ts`; `apps/host-daemon/src/{command-dispatch,command-handlers/host-files}.ts`; `packages/server-contract/src/api/hosts.ts`; `packages/sdk/src/areas/hosts.ts`; `apps/cli/src/commands/machine.ts`; `apps/cli/src/__tests__/command-output/machine.test.ts`; `apps/server/src/routes/{hosts,files,threads/data}.ts`; `apps/app/src/components/dialogs/ProjectPathDialog.tsx`; `apps/app/src/components/pickers/ProjectSelector.tsx`; `apps/app/src/hooks/{useQuickCreateProject,useLocalPathPicker}.tsx`; `apps/app/src/lib/{remote-workspace-paths,thread-local-file-links,floating-file-preview-state}.ts`; `apps/app/src/components/secondary-panel/{FilePreview,FloatingFilePreview,MarkdownFileOutline}.tsx`; `apps/app/src/views/thread-detail/ThreadDetailView.tsx` and focused tests
- **Upstream boundary:** Host path validation and App Server model probe, public SDK route, existing project-path dialog and file Preview; Host protocol remains the current task's version 76
- **Reason:** Expose Host directory listing and workspace-path preflight through the documented `bb machine directory` and `bb machine workspace-paths preflight` commands, preserving input order and per-path success or failure. Accept multiple Host-side paths with `~` expansion and per-path validation/Codex failures; provide rendered Markdown Outline and persistent eight-direction floating Preview while rejecting traversal/cross-Workspace reads before Host content access. Composer New remote project is a first-class create action: it stays clickable and opens the path dialog constrained to non-local hosts, instead of staying disabled until a remote Host is already connected. Creating from a folder names the project after that folder and does not reuse another project that only attached the same path as an extra source.
- **Upgrade check:** Contract/Host tests cover tilde expansion, mixed per-path results, one-level root confinement, and result invariants; Server tests cover Codex failure attribution and rootPath forwarding; App tests cover parsing, recent paths, cancellation, Outline fences, eight resize handles, persistence, link confinement, delayed identity changes, and Composer New remote project remaining enabled with a remote-only path dialog even when no remote host is connected. Creating a folder that is only an extra source on another project must return a new project named from that folder. Verify local single/multiple Host project entry never invokes the native folder picker, cancellation never submits, and remote selection retains its Host. On upstream update, re-audit file-read roots, path-dialog mutations, Markdown render hooks, and panel slots, then repeat local and Linux SSH Host Preview plus remote path-entry acceptance.

## Thread-aware GitHub Actions ownership

- **Capability ID:** `thread-aware-github-actions-ownership`
- **Behavior:** 只有受管的 thread push 能把一个精确 GitHub Actions run 归属到一个 Thread，并由 Server 耐久监控。
- **Regression:** provider git push 或分支 tip 被误归属到 Thread；目标是受管 push 的 repository/SHA/run 精确链。
- **Automated checks:** `apps/host-daemon/test/command/github-actions-dispatch.test.ts`、`apps/server/test/public/public-thread-github-actions-attention.test.ts`、`apps/server/test/public/public-thread-push.test.ts`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** Host workspace.push、GitHub API、Server monitor/CLI/SDK。
- **Upstream disposition:** 上游 Actions API 改动时保留 exact identity 和不接收原始 Actions/PR 文本的边界。

- **Owning files:** `packages/host-workspace/src/{workspace,provision,git-host,index}.ts`; `packages/host-daemon-contract/src/{commands,session}.ts`; `apps/host-daemon/src/command-dispatch.ts`; `apps/host-daemon/test/command/github-actions-dispatch.test.ts`; `packages/db/src/data/github-actions-monitors.ts`; `apps/server/src/services/github-actions/monitor.ts`; `apps/server/src/{routes/threads/actions,services/system/periodic-sweeps,ws/daemon-protocol}.ts`; `apps/server/test/public/public-thread-{github-actions-attention,push}.test.ts`; `apps/server/test/services/github-actions-monitor.test.ts`; `packages/{server-contract,sdk}/`; `apps/cli/src/commands/thread/actions.ts`
- **Upstream boundary:** An explicit Thread route and CLI/SDK operation dispatch the Host-owned `workspace.push` primitive. Protocol 82 adds the trusted push result; protocol 83 adds the read-only `github.actions_runs` lookup. Official protocol 176 dropped both Host RPCs; protocol 177 restores `github.actions_runs` and `github.actions_run_details`. The Host resolves the current branch's configured upstream and canonical GitHub remote, returns only repository, branch, and full commit SHA, then queries the exact identity through `gh api` and returns only validated run ID, attempt, status, conclusion, and canonical GitHub run URL.
- **Reason:** Multiple Threads can use one Environment and a provider may run arbitrary shell commands. A managed `bb thread push` is therefore the only trusted source that binds a GitHub Actions run to one exact Thread; provider terminal `git push`, a branch tip, environment identity, and recency have no capture or attribution path. The Server owns a durable lease/retry monitor and a globally idempotent `(repository, SHA, run ID, attempt)` record; it does not create a model Turn or accept workflow, PR, log, or custom-output text.
- **Upgrade check:** Contract and Host tests require a configured GitHub upstream, exact `HEAD:refs/heads/<upstream>` push, canonical repository, and a 40-character SHA; non-GitHub and no-upstream paths fail before any CI monitor exists. The Actions parser must exclude mismatched branch/SHA and noncanonical URLs before the Host wire. DB and Server tests cover lease ownership, duplicate poll/restart recovery, terminal and bounded retry states, and rejection of untrusted run URLs. Server, SDK, and CLI tests require the Thread ID on every public request and exercise two Threads sharing one Environment. 升级后必须同时检查 `push` 与 `githubActionsAttentionDetails` 的真实 Server 路由、启动时 monitor recovery、周期 sweep 注册；仅保留合约或 SDK 方法不能证明入口存在。 On upstream update, re-audit this exact identity chain and confirm that no raw Actions/PR text enters automatic Thread input.

## File Editor sidebar tree and Markdown Preview

- **Capability ID:** `file-editor-sidebar-markdown-preview`
- **Behavior:** 现有 File Editor 提供侧边文件树、创建文件夹、Markdown Source/Preview 与 KaTeX，草稿不会丢失。
- **Regression:** 编辑器升级会丢侧边树、未保存草稿或 KaTeX 资产；目标是现有插件持续提供这些功能。
- **Automated checks:** `plugins/monaco-editor/app.test.tsx`。其余行为按 **Upgrade check** 验证。
- **Dependencies:** monaco-editor plugin、bb.sdk.files、Monaco/KaTeX asset bundle。
- **Upstream disposition:** 上游插件结构变化时按现有插件重接；不要另建 explorer 或恢复废弃 height helper。

- **Owning files:** `plugins/monaco-editor/{app.tsx,server.ts,PLUGIN_OVERVIEW.md,components/{FileTreePanel,FileToolbar}.tsx,lib/{file-tree-height,file-tree-width,markdown-preview,markdown-katex*,languages,file-draft-store*}.ts}`; `plugins/monaco-editor/{app.test.tsx,lib/css-modules.d.ts,monaco-bundle/editor.js,scripts/stage-assets.mjs}`; `turbo.json` (`bb-plugin-monaco-editor#build:monaco`)
- **Upstream boundary:** Existing monaco-editor file opener and `bb.sdk.files` read/write/listPaths/mkdir. No Host protocol change.
- **Reason:** Keep in-app file editing on the existing File Editor plugin, and match Cursor's file sidebar plus Markdown Preview/Source with KaTeX instead of inventing a second explorer.
- **Upgrade check:** Plugin tests cover sidebar create-file, markdown path detection, tree width clamping, and KaTeX in Preview. On upstream monaco-editor updates, keep the side tree, Preview/Source, create file/folder, and live unsaved Markdown preview. Do not restore `lib/file-tree-height.ts`. Preserve per-source local drafts across opener unmounts and page reloads, edits made during Save, and explicit Reload conflict protection. Keep KaTeX CSS with the lazy Monaco asset bundle (inline fonts), since the generic single-file plugin builder does not emit font assets. Run the plugin typecheck/tests and Turbo `build:monaco`; verify the plugin can enable and render both Source and formulas in Preview.

## Workspace Files chrome tab

- **Capability ID:** `workspace-files-chrome-tab`
- **Behavior:** 右侧面板提供固定 Folder tab 浏览 Workspace Files，New tab 仍只提供搜索与动作。
- **Regression:** 文件树被放回 New tab 或成为可关闭文件标签；目标是 Info/Diff 间固定 Folder chrome tab。
- **Automated checks:** 验证缺口：当前条目没有可稳定定位的自动化测试路径；保留 **Upgrade check** 的人工或集成验收条件。
- **Dependencies:** secondary panel tabs、ThreadDetailView、workspaceDirectory。
- **Upstream disposition:** 上游重排右面板时保持 Folder 的固定位置和 New tab 职责。

- **Owning files:** `apps/app/src/components/secondary-panel/**`; `apps/app/src/views/thread-detail/ThreadDetailView.tsx`; `packages/client-core/src/panel/{fixed-panel-tabs-state,secondaryPanelTabState}.ts`
- **Upstream boundary:** Existing right-panel chrome tabs (Info/Diff) and `threads.workspaceDirectory`. No Host protocol change.
- **Reason:** Cursor Explorer is a dedicated activity, not a New-tab launcher section. bb's analog is a pinned Folder chrome tab beside Info/Diff. New tab stays search and actions. Opening a file still uses the File Editor plugin.
- **Upgrade check:** `workspace-files` is not a closable file tab. The Folder icon fills the panel with a filterable tree. New tab must not render that tree. On upstream right-panel chrome updates, keep Files between Info and Diff.
