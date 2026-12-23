---
name: electron-best-practices
description: "用于 Electron 主进程、preload、IPC、窗口隔离、安全权限、打包签名或桌面启动边界的修改。普通 React 页面、通用状态逻辑和与 Electron 无关的构建修改不触发。"
license: MIT
metadata:
  author: agent-skills
  version: "1.0"
  domain: development
  type: utility
  mode: assistive
---

# Electron 运行边界

先沿项目已有主进程、preload 和 renderer 调用链定位职责，再修改。项目的架构和明确需求决定状态所有权、远程模式与构建工具；不要为了采用本 skill 的示例替换现有框架、状态库或打包器。

## 主进程与窗口安全

- 保持 `contextIsolation`、sandbox 和关闭 `nodeIntegration` 的安全窗口配置；涉及现有例外时核对其实际能力和信任边界。
- preload 只通过 `contextBridge` 暴露受控函数，不暴露原始 `ipcRenderer` 或任意文件、命令执行能力。
- IPC 参数在接收端校验；涉及权限的操作同时校验消息来源。类型声明不能替代运行时输入检查。
- 请求和响应沿用现有类型化契约；需要调用结果时优先 `invoke/handle`。跨进程错误只传需要的稳定字段，不假定 Error 的全部属性都能序列化。
- 注册事件必须有与窗口、组件或会话生命周期对应的移除路径。React effect 的重复挂载不能积累 IPC 监听器。
- 本地专用服务绑定 loopback；产品明确提供远程服务时，遵循该服务的监听地址、认证和权限约定，不能强行改成 `127.0.0.1`。
- 导航、外链打开、权限请求和 CSP 按窗口加载内容及可信来源限制；不要复制与当前加载方式不符的配置示例。

## 按当前问题读取参考

只读取对应主题，不遍历目录。参考中的工具和结构是示例，不能覆盖项目已有实现。

| 当前边界 | 参考 |
|---|---|
| 隔离与页面权限 | `references/security/context-isolation.md`、`references/security/csp-and-permissions.md` |
| IPC 类型与错误 | `references/ipc/typed-ipc.md`、`references/ipc/error-serialization.md` |
| 多窗口共享状态 | `references/architecture/multi-window-state.md` |
| 打包、签名或更新 | `references/packaging/code-signing.md`、`references/packaging/auto-updates.md` |
| Electron 自动化测试 | `references/testing/playwright-e2e.md` |

共享状态由项目的真实数据拥有者维护，不一律搬到 main。改动影响多窗口时检查一个窗口写入后其他窗口的订阅更新和关闭清理。

## 验证与可选脚本

按改变的边界验证：IPC 要检查参数拒绝和错误返回，窗口要检查创建与关闭，监听器要检查重复挂载和清理，打包要检查实际产物启动。真实桌面或远端验收沿项目现有隔离和清理入口执行。

`scripts/analyze-security.ts`、`scripts/scaffold-electron-app.ts` 和 `scripts/generate-ipc-types.ts` 是可选 Deno 工具。调用前先检查 Deno 和脚本参数，并核对平台适用性；不得静默安装依赖，不为现有项目重新生成脚手架。普通指导不需要 Deno。
