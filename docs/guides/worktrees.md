# 工作副本、初始化与清理脚本

ThinkDeepWide 的普通任务可以使用项目现有 checkout，也可以选择托管的 Git worktree：它与主 checkout 共用 Git 仓库，但有独立目录和分支。本页说明 ThinkDeepWide 继承的这项能力；同一棵树的 Node 共用所选工作环境，不会为每个 Node 单独创建 worktree。

新 worktree 可以通过 `.worktreeinclude` 复制必要的本机文件，通过 `.bb-env-setup.sh` 在 Agent 启动前准备依赖，也可以通过 `.bb-env-teardown.sh` 释放目录之外的资源。这些文件是否存在、运行了什么和是否成功，会影响任务实际启动结果。

## 创建托管 worktree

托管 worktree 使用 `git worktree add` 创建独立分支，目录为 `<BB_DATA_DIR>/worktrees/<environment-id>/<repo-name>`，例如 `~/.thinkdeepwide/worktrees/env_abc.../myrepo`。使用该环境的全部任务归档或删除后，ThinkDeepWide 会清理 worktree 及其分支。

在应用的新任务环境选择器中选择 **New worktree**，或使用本仓库 CLI：

```bash
pnpm tdw thread spawn \
  --project <project-id> \
  --new-environment worktree \
  --prompt "..."
```

省略 `--base-branch` 时采用 ThinkDeepWide 的默认分支选择；显式值精确匹配，`main` 表示本地分支，`origin/main` 表示远程引用。

## 复制本机文件

Git checkout 默认只包含已跟踪文件。需要把主 checkout 中的未跟踪文件复制到新 worktree 时，在仓库根提交 `.worktreeinclude`，使用 gitignore 语法：每行一个模式，`#` 为注释，`!` 排除此前匹配。

```gitignore
# 按项目实际需要选择本机文件
.env
.env.*
!.env.example
certs/
```

ThinkDeepWide 在创建 worktree 后、运行初始化脚本前逐个复制匹配的未跟踪文件：

- 每个 worktree 获得独立副本，不创建符号链接；修改副本不改变主 checkout。
- 不覆盖目标已存在的文件；分支中已跟踪的同路径文件优先，跳过会被记录。
- 跳过来源中的符号链接，也不会通过目标中的符号链接写入。
- 模式没有匹配、文件无法读取或复制失败都会记录在准备日志中，但准备流程继续。
- 大目录按文件复制会较慢；`node_modules` 等依赖应由初始化脚本安装。

## 初始化脚本

在项目根提交 `.bb-env-setup.sh`，ThinkDeepWide 创建 worktree 时会先在新目录中运行它，再交给 Agent。文件复制由 `.worktreeinclude` 负责；脚本用于安装依赖、生成本地资源等准备工作。

```bash
#!/usr/bin/env bash
set -euo pipefail

pnpm install
```

脚本以 `env bash` 执行，当前目录为新 worktree，标准输入关闭，标准输出和错误进入应用的任务准备日志。非零退出、信号中止或超过 15 分钟都会使准备失败，Agent 不会启动。现有脚本依赖 POSIX，适用于 macOS、Linux 或 WSL2；不能据此声称原生 Windows 已支持，平台事实见[平台现状](../reference/platform-support.md)。

## 环境销毁

全部关联任务归档或删除后，ThinkDeepWide 自动移除 worktree 和分支。需要保留的成果应在释放环境之前提交，并按授权推送或创建 PR。

删除目录前，ThinkDeepWide 停止当前工作目录位于 worktree 内的进程，包括 Provider、后台开发服务、MCP 服务、`nohup` 作业，以及用户自己在该目录打开的 shell 或编辑器终端。先发送 `SIGTERM`，短暂等待后仍未退出则发送 `SIGKILL`。需要继续使用的个人 shell 应先切换到该目录之外。

## 清理外部资源

初始化创建了外部数据库、代理注册、容器或端口预留时，在项目根提交 `.bb-env-teardown.sh`，只释放该环境拥有的资源。例如：

```bash
#!/usr/bin/env bash
set -euo pipefail

docker rm -f "my-project-${USER}"
```

ThinkDeepWide 仅在销毁托管 worktree 时执行清理脚本。命令为 `env bash .bb-env-teardown.sh`，工作目录仍是待删除的 worktree，因此还能读取其中的已跟踪和生成文件。标准输入关闭，输出进入环境销毁日志，环境变量经过与初始化相同的清理，独立超时为 15 分钟。

清理脚本非零退出、被信号中止或超时都会报告失败，但不会阻止 ThinkDeepWide 继续移除 worktree。脚本同样依赖 POSIX，原生 Windows 行为尚未验证。

## 排查准备失败

先看应用中的任务准备日志，`git worktree add` 的分支、目录或名称错误会保留原 Git 信息。初始化脚本需要存在于所用分支的提交中，仅在主 checkout 的未提交文件不会自动进入新 worktree；交互式命令因标准输入关闭无法等待用户输入。

可以在独立的干净测试 checkout 中运行 `bash .bb-env-setup.sh`，先验证脚本自身；销毁测试环境前验证 `.bb-env-teardown.sh`，确认重复执行不会误删共享资源。真实 Provider 测试仍遵守项目规定的隔离工作目录。
