# 在多台设备上使用 ThinkDeepWide

本 fork 在多台设备上有两条彼此独立的路径：

- **浏览器设备**是某一个 ThinkDeepWide Server 的控制界面，可查看 Project、发送提示和管理 Thread，但不执行任务。
- **执行机器**运行 Host daemon；同一个 ThinkDeepWide Server 可将 Project 源码和 Thread 环境调度到多台已注册机器。

两条路径可独立使用，也可组合。下文的 bb connect、getbb.app、手机配对和托管通道属于继承自上游 bb 的能力，尚不是本 fork 的已验证默认部署路线。本 fork 当前已验证的多机执行边界是 macOS Desktop／Host 与 Linux x86_64 SSH Host；Windows Desktop／Host 尚未验证。

本仓库不能以 `npx bb-app` 作为 ThinkDeepWide 的启动或配置入口：该命令从 npm registry 下载上游 bb-app，不包含本 fork。源码开发时，请在仓库根目录以 `scripts/bb-dev-app current` 启动当前检出目录；调用 CLI 使用 `scripts/dev-node pnpm tdw:dev -- <命令>`。下文的 `bb-app`／`tdw` 命令代表由当前 Server 提供并安装到目标 Host 的产物，或已按本仓库打包流程生成的产物，不代表 npm 上游包。

## 从另一台浏览器设备打开 ThinkDeepWide

上游的托管路径是 **bb connect**：在 Settings → Connect 配对 Server（或运行 `tdw connect --code ... --server ...`），再打开其 getbb.app URL。Server 持有 tunnel，并会在重启后重新连接。本 fork 没有把托管服务作为默认推荐；若采用此路径，应先单独确认当前产物、账户与网络边界。

若明确选择私有 tailnet 浏览器访问，可使用 Tailscale Serve。先启动当前检出目录并读取它实际分配的 Server port；`scripts/bb-dev-app current` 会按检出目录隔离端口，不能假定为 `38886`：

```bash
scripts/bb-dev-app current
scripts/bb-dev-app status
# 将 status 输出中的 Server port 填入 <server-port>
tailscale serve --bg --https=443 http://127.0.0.1:<server-port>
scripts/dev-node pnpm tdw:dev -- config set BB_APP_URL https://<machine>.<tailnet>.ts.net
```

打开该 HTTPS URL。Tailscale ACL 是这一路径的访问边界；不能经 Funnel 或公共互联网暴露 Server。bb connect URL 则需要已配对账户所有者的会话。

原来指向直接 tailnet IP 或 `http://<machine>.<tailnet>.ts.net:<port>` 的远程 Host daemon，必须在升级 Server 前迁移。继续采用私有 tailnet 时，通过 Tailscale Serve URL 打开 ThinkDeepWide，再从该页面重新运行 Add machine 安装器，使安装器记录私有访问路径。只有在另行决定采用上游 bb connect 通道时，才配对 bb connect 并从 Settings → Machines 重新添加机器，使安装器记录经账户门禁的路径。

对已按本仓库打包并安装的 `bb-app`，`bb-app --server-bind-host 0.0.0.0` 可启用直接 IPv4 网络访问。源码实例若确实需要经可信网络直接访问，应从仓库根目录运行 `scripts/dev-node pnpm start:worktree-remote`。公共 API 没有认证且允许命令执行与文件读取，因此通配监听只能置于可信网络边界之后，不能通过 Funnel 或公共互联网暴露。

在容器中，`0.0.0.0` 监听容器的 IPv4 接口；容器运行时仍须把端口发布到宿主机，例如 `docker run -p 3000:3000 ...`。宿主机防火墙和上游网络规则仍独立于 ThinkDeepWide 的 bind 设置。

### 使用浏览器设备已安装的编辑器

本地编辑器集成是可选能力。它把远程 ThinkDeepWide 页面连接到浏览器所在电脑上由 ThinkDeepWide desktop app 或 bb-app 启动、且仅监听 loopback 的 helper。helper 会发现已安装的编辑器并打开路径，不向网络公开 API。

若该浏览器需要用本地编辑器打开 work-host 文件，先确保浏览器设备正在运行 ThinkDeepWide。在该设备上确认 `ssh <work-host>` 成功，再把 server/work-host 映射到该 SSH target：

```bash
scripts/dev-node pnpm tdw:dev -- client ssh-target set <bb-server-origin> <ssh-target> --host-id <work-host-id>
```

从 `tdw machine list` 复制 work-host ID。Server 恰好只有一台机器时可省略 `--host-id`。若浏览器运行在已注册的执行机器上，则同一机器不需要 SSH mapping：已连接的 daemon 会把 helper port 报告给 Server，启用集成后浏览器会发现对应的本地 helper。

随后在该浏览器打开 Settings → Files，并启用 **Local editor integration**。浏览器可能首次询问是否允许连接这台电脑上的软件。ThinkDeepWide 不会在普通远程页面加载时请求该权限；只有发现和启动本地编辑器时才需要。

若 Settings 显示无法连接 helper：

1. 确认浏览器设备正在运行 ThinkDeepWide desktop app 或当前检出目录的 `scripts/bb-dev-app current`。
2. 确认浏览器允许 ThinkDeepWide 页面访问本地网络。
3. 注册到该确切 Server 的 helper 自动信任其 origin。若另一个本地 ThinkDeepWide helper 为自定义 HTTPS 或 Tailscale 页面服务，用 `scripts/dev-node pnpm tdw:dev -- config set BB_APP_URL <origin>` 配置该确切 origin 后重启 ThinkDeepWide。
4. 回到 Settings → Files，选择 **Retry**。

手机和平板不需要 helper；编辑器启动操作在这些设备上不可用。

## 使用上游 bb mobile app

上游 bb mobile app 是 ThinkDeepWide Server 的客户端，本身不运行任务。它通过 bb connect 以与 ThinkDeepWide desktop app 相同的方式配对：手机作为 connect machine 注册，拥有独立凭据，getbb.app dashboard 可以列出并撤销它。

1. 先通过 Settings → Remote access 或 `tdw connect --code … --server …` 将 ThinkDeepWide Server 与 bb connect 配对。
2. 在 Settings → Experiments 或运行 `tdw settings experiment mobileApp true` 启用 **Mobile app** experiment。该 app 处于 early access 时，未启用此项不会显示手机配对。
3. 在 Settings → Remote access → **Add mobile device** 生成手机配对码，页面显示 QR code、文本代码及倒计时；也可运行 `tdw connect machine-code`，`--json` 输出 `{code, serverUrl, apex, expiresAt}`。
4. 在 mobile app 中通过 bb connect 添加 ThinkDeepWide Server，扫描 QR code 或输入代码。代码有效期 10 分钟，且只能使用一次。

手机将凭据保存在设备 keychain 中，并据此取得短时 session；它从不持有 Server 配对 secret。要断开某部手机，请在 getbb.app dashboard 的 machine list 中撤销它。每部手机占用账户的一个 machine slot；machine-limit 错误表示应先撤销未使用设备。在可信网络中，app 也可使用直接 ThinkDeepWide Server URL（Tailscale Serve 或 `--server-bind-host 0.0.0.0`），限制与浏览器相同。支持的平台（先支持 iOS）及手机不能完成的操作见 [platform-support.md](../reference/platform-support.md)。

### 自托管 Server 的推送通知

内置 Push notifications plugin 通过 Expo 发送消息。自托管 Server 必须能访问 `https://exp.host`，不需要 Apple 或 Google key。

Expo push token 的持有者可以向一个 app installation 发送通知。该 token 不能读取通知、访问手机或认证 ThinkDeepWide Server。泄露会造成非预期通知，因此应视为私密数据。

Server 会发送 Thread title 与简短预览。用下列命令管理设备注册并检查 sender：

```bash
tdw push-notifications list
tdw push-notifications add --token <expo-push-token> --platform ios --label <device-name>
tdw push-notifications remove <id>
tdw push-notifications status
```

运行 `tdw plugin disable push-notifications` 关闭投递。plugin 把注册信息保存在其私有存储中；重新启用 plugin 即恢复投递。

`expoPushUrl` plugin setting 可更改 Expo endpoint，只能用于受控测试服务或兼容 relay：

```bash
tdw plugin config push-notifications set expoPushUrl <url>
```

Expo 请求支持 `HTTPS_PROXY` 和 `NO_PROXY`。

## 让 desktop app 指向另一台 ThinkDeepWide Server

desktop app 的 Server 菜单列出 “This Mac”、账户中的每个 bb connect Server 及自定义 URL。选择远程 Server 后，app 停止在这台 Mac 上启动 ThinkDeepWide Server；只有重新选择 “This Mac” 才会再次启动。

要在没有本地 Server 的情况下访问 bb connect，app 会先将自己注册一次为 connect machine。该步骤需要本地 Server，所以首次切换到远程 Server 仍会启动本地 ThinkDeepWide Server。app 将自身凭据以 OS keychain 加密保存，从不持有 Server pairing secret。它会出现在 getbb.app dashboard 的 machine list 中，可从那里撤销；撤销后 app 丢弃凭据并再次请求本地 Server。

远程 Server 没有 keybinding 和 theme 的 realtime link。app 会在启动、变为 active 以及每五分钟重新读取它们。

## 添加执行机器

打开 Settings → Machines，选择 Add machine。请在需要执行任务的电脑上运行生成的一行安装器。它会安装并注册 Host daemon；bb connect 已配对时，安装器也会配置机器凭据，使 daemon 可经账户门禁连接 ThinkDeepWide Server。未使用 bb connect 时，应在生成安装器前通过 Tailscale Serve URL 打开 Server；loopback listener 不能从另一台机器直接访问。bb connect 未配对且 Server URL 为 loopback 或未指定地址时，对话框不显示安装器，而会链接到 Settings → Remote access。

安装器始终安装该 Server 在 `/install/bb-app.tgz` 暴露的精确 host-only `bb-app` package。package 包含 Host daemon、provider/plugin worker、native host dependency 和内置 `tdw` CLI，不包含 web app 或 Server。仅当 Server 不提供 package 时，才复用 PATH 中已有的 `bb-app` 并查询 npm registry。版本字符串无法区分未发布 build，因此该 route 同时发布 SHA-256 digest。安装器验证该 digest，并在后续运行时以 conditional request 跳过相同 artifact。package route 和 `/install.sh` 一样公开：`bb-app` 是公开软件，经已配对 tunnel 略早暴露未发布 build 是接受的取舍。npm 把 package 安装到机器的 ThinkDeepWide data directory，不放入系统全局 prefix，因此注册不需要 `sudo` 或修改 PATH。

每个加入的 Server 都有独立 daemon instance、data directory（`~/.thinkdeepwide-machines/<server-host>`；运行安装器时可用 `BB_DATA_DIR` 覆盖）。新连接的 port 登记位于 `~/.thinkdeepwide-machines/host-daemon-ports/`；同一 Host 的既有 `~/.roc-chattree-machines/` 或 `~/.bb-machines/` 根目录可原位读取，正在运行的根目录不搬移。安装器把选定 port 持久化在该 data directory，并原子保留，即使 `BB_DATA_DIR` 指向别处也是如此。后续运行会复用这一保留；向安装器传入 `--host-daemon-port <port>` 可覆盖选择。因此一台机器可同时服务多个 ThinkDeepWide Server；加入不会触碰完整本地 ThinkDeepWide install 的 `~/.thinkdeepwide`。每个 instance 在其 data directory 下保留自己的 `bb-app`，并针对自己的 Server 自更新，因此同一台机器上不同 ThinkDeepWide version 的 Server 彼此隔离。

已安装的 launchd/systemd service 启用 `--auto-update`。session open 报告更高 Server protocol 时，daemon 下载 Server artifact、验证 SHA-256 digest、更新私有 install，然后退出以让 service manager 重启。相同 artifact 已安装时，Server 返回 `304`，daemon 重启而不再次下载或运行 npm。失败会回退到正常重连行为，并将 exponential retry backoff 持久化为 5 秒到 5 分钟。Settings → Machines 和 `tdw machine retry-update <id-or-name>` 可跳过当前 backoff。daemon 从不降级到较旧 Server protocol。若要退出自动更新，请从 `~/Library/LaunchAgents/app.getbb.host-daemon.<server>.plist` 或 `~/.config/systemd/user/bb-host-daemon-<server>.service` 删除 `--auto-update`，再重新加载 service。

连接后：

1. 要从该机器创建 Project，选择 New project，选择机器并浏览其文件夹。要将已有 Project 映射到该机器，则在 project settings 添加路径或 clone source。
2. 创建 Thread 时选择该机器，或使用 `tdw thread spawn --machine <id-or-name> ...`。
3. 运行 `tdw machine list` 检查已注册机器。

Machine name 只是便利名称且可重复；CLI 按名称定位时必须唯一。ID 始终可用。从 Settings 移除机器会阻止 ThinkDeepWide 向它调度新任务；丢失机器还应在 getbb.app dashboard 撤销其 bb connect access。

浏览器访问与执行始终独立：在 laptop 打开 ThinkDeepWide 不会注册该 laptop；将它注册为 machine 也不会公开 ThinkDeepWide UI。
