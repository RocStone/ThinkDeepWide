import type { MessageBoxOptions, MessageBoxReturnValue } from "electron";

interface DesktopUpdateInstallerArgs {
  locale: () => string;
  isReady: () => boolean;
  confirm: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>;
  install: () => Promise<void>;
}

/** All windows share one confirmation; cancellation never stops the runtime. */
export function createDesktopUpdateInstaller(args: DesktopUpdateInstallerArgs) {
  let pending: Promise<void> | null = null;
  return () => {
    if (pending !== null) return pending;
    if (!args.isReady()) return Promise.resolve();
    const chinese = args.locale().startsWith("zh");
    pending = (async () => {
      const result = await args.confirm({
        type: "question",
        title: "ThinkDeepWide",
        message: chinese
          ? "重启并安装更新？"
          : "Restart and install the update?",
        detail: chinese
          ? "重启可能中断正在执行的任务。请先等待任务完成，再安装更新。"
          : "Restarting may interrupt running tasks. Wait for your tasks to finish before installing the update.",
        buttons: chinese
          ? ["稍后", "重启并安装"]
          : ["Later", "Restart and install"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (result.response === 1 && args.isReady()) await args.install();
    })().finally(() => {
      pending = null;
    });
    return pending;
  };
}
