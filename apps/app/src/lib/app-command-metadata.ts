import {
  QUESTION_SELECT_APP_COMMAND_IDS,
  PANE_FOCUS_APP_COMMAND_IDS,
  THREAD_JUMP_APP_COMMAND_IDS,
  type AppCommandId,
} from "@bb/domain";
import type { AppLocale } from "@bb/domain";

interface AppCommandMetadata {
  command: AppCommandId;
  description: string;
  label: string;
  paletteVisible: boolean;
}

interface AppCommandGroup {
  commands: readonly AppCommandMetadata[];
  label: string;
}

function command(
  id: AppCommandId,
  label: string,
  description: string,
): AppCommandMetadata {
  return { command: id, description, label, paletteVisible: true };
}

function paletteHiddenCommand(
  id: AppCommandId,
  label: string,
  description: string,
): AppCommandMetadata {
  return { command: id, description, label, paletteVisible: false };
}

export const APP_COMMAND_GROUPS: readonly AppCommandGroup[] = [
  {
    label: "Threads",
    commands: [
      command(
        "thread.new",
        "New thread",
        "Start a thread in the active project.",
      ),
      command(
        "thread.search",
        "Search threads",
        "Search threads in the quick palette.",
      ),
      command("thread.rename", "Rename thread", "Rename the focused thread."),
      command(
        "thread.archive",
        "Archive thread",
        "Archive the focused thread.",
      ),
      command(
        "thread.previous",
        "Previous thread",
        "Open the previous visible sidebar thread.",
      ),
      command(
        "thread.next",
        "Next thread",
        "Open the next visible sidebar thread.",
      ),
      ...THREAD_JUMP_APP_COMMAND_IDS.map((id, index) =>
        paletteHiddenCommand(
          id,
          `Open thread ${index + 1}`,
          `Open visible sidebar thread ${index + 1}.`,
        ),
      ),
    ],
  },
  {
    label: "Window and layout",
    commands: [
      paletteHiddenCommand(
        "palette.open",
        "Open quick palette",
        "Search and run ThinkDeepWide commands from the keyboard.",
      ),
      command(
        "window.new",
        "New window",
        "Open another ThinkDeepWide desktop window.",
      ),
      command(
        "app.back",
        "Back to app",
        "Return from Settings or Extensions to the app.",
      ),
      command("settings.open", "Open settings", "Open ThinkDeepWide settings."),
      command(
        "settings.openServers",
        "Open server settings",
        "Open settings to add or manage ThinkDeepWide servers.",
      ),
      command(
        "sidebar.toggle",
        "Toggle sidebar",
        "Show or hide the app sidebar.",
      ),
      command(
        "panel.newTab",
        "New panel tab",
        "Open a tab in the secondary panel.",
      ),
      command(
        "panel.reopenClosedTab",
        "Reopen closed panel tab",
        "Reopen the most recently closed secondary panel tab.",
      ),
      command(
        "panel.close",
        "Close panel tab",
        "Close the active panel tab or terminal.",
      ),
      command(
        "panel.toggle",
        "Toggle panel",
        "Show or hide the secondary panel.",
      ),
      command(
        "pane.focus.previous",
        "Focus previous chat pane",
        "Focus the previous chat pane in reading order.",
      ),
      command(
        "pane.focus.next",
        "Focus next chat pane",
        "Focus the next chat pane in reading order.",
      ),
      ...PANE_FOCUS_APP_COMMAND_IDS.map((id, index) =>
        paletteHiddenCommand(
          id,
          `Focus chat pane ${index + 1}`,
          `Focus chat pane ${index + 1} in reading order.`,
        ),
      ),
      command(
        "pane.maximize.toggle",
        "Toggle focused chat pane size",
        "Maximize the focused chat pane or restore its split layout.",
      ),
      command(
        "pane.close",
        "Close focused chat pane",
        "Close the focused chat pane when more than one is open.",
      ),
      command(
        "logs.openServerDaemon",
        "Open server and daemon logs",
        "Open the desktop log viewer for the ThinkDeepWide server and host daemon.",
      ),
      command(
        "notifications.open",
        "Show all notifications",
        "Open the notification center to read and clear past notifications.",
      ),
    ],
  },
  {
    label: "Workspace",
    commands: [
      command(
        "file.quickOpen",
        "Quick open file",
        "Search workspace files in a new panel tab.",
      ),
      command(
        "diff.toggle",
        "Toggle diff",
        "Open or close the environment diff.",
      ),
      command(
        "terminal.open",
        "Open terminal",
        "Open a terminal in the secondary panel.",
      ),
      command(
        "workspace.openPreferred",
        "Open in preferred app",
        "Open the workspace in the preferred editor or terminal.",
      ),
    ],
  },
  {
    label: "Composer and models",
    commands: [
      command(
        "composer.focus",
        "Focus composer",
        "Focus the active composer's input and move the caret to the end.",
      ),
      command(
        "modelPicker.toggle",
        "Toggle model picker",
        "Open or close the focused composer's model picker.",
      ),
      paletteHiddenCommand(
        "modelPicker.cycleModel",
        "Cycle model forward",
        "Select the next model of the composer's provider, wrapping at the end.",
      ),
      paletteHiddenCommand(
        "modelPicker.cycleModelBackward",
        "Cycle model backward",
        "Select the previous model of the composer's provider, wrapping at the beginning.",
      ),
      paletteHiddenCommand(
        "modelPicker.cycleProvider",
        "Cycle provider forward",
        "Select the next provider for the composer, wrapping at the end.",
      ),
      paletteHiddenCommand(
        "modelPicker.cycleProviderBackward",
        "Cycle provider backward",
        "Select the previous provider for the composer, wrapping at the beginning.",
      ),
      paletteHiddenCommand(
        "modelPicker.cycleReasoning",
        "Cycle reasoning effort forward",
        "Select the next higher supported reasoning effort, wrapping after the highest.",
      ),
      paletteHiddenCommand(
        "modelPicker.cycleReasoningBackward",
        "Cycle reasoning effort backward",
        "Select the next lower supported reasoning effort, wrapping before the lowest.",
      ),
    ],
  },
  {
    label: "Browser",
    commands: [
      command(
        "browser.focusLocation",
        "Focus location",
        "Focus the embedded browser address bar.",
      ),
      command(
        "browser.reload",
        "Reload page",
        "Reload the active embedded browser page.",
      ),
      command(
        "browser.find",
        "Find in page",
        "Open the find bar for the active embedded browser page.",
      ),
    ],
  },
  {
    label: "Questions",
    commands: QUESTION_SELECT_APP_COMMAND_IDS.map((id, index) =>
      paletteHiddenCommand(
        id,
        `Choose answer ${index + 1}`,
        `Choose visible answer ${index + 1} when ThinkDeepWide asks a question.`,
      ),
    ),
  },
];

const APP_COMMAND_METADATA = new Map(
  APP_COMMAND_GROUPS.flatMap((group) =>
    group.commands.map((metadata) => [metadata.command, metadata]),
  ),
);

export function getAppCommandMetadata(
  commandId: AppCommandId,
): AppCommandMetadata {
  const metadata = APP_COMMAND_METADATA.get(commandId);
  if (metadata === undefined) {
    throw new Error(`Missing metadata for app command ${commandId}`);
  }
  return metadata;
}

const APP_COMMAND_GROUP_LABELS_ZH_HANS: Readonly<Record<string, string>> = {
  Threads: "任务",
  "Window and layout": "窗口与布局",
  Workspace: "工作区",
  "Composer and models": "输入框与模型",
  Browser: "浏览器",
  Questions: "问题",
};

const APP_COMMAND_METADATA_ZH_HANS: Readonly<
  Partial<
    Record<AppCommandId, Omit<AppCommandMetadata, "command" | "paletteVisible">>
  >
> = {
  "thread.new": { label: "新建任务", description: "在当前项目中开始新任务。" },
  "thread.search": { label: "搜索任务", description: "聚焦侧边栏任务搜索。" },
  "thread.previous": {
    label: "上一个任务",
    description: "打开侧边栏中上一个可见任务。",
  },
  "thread.next": {
    label: "下一个任务",
    description: "打开侧边栏中下一个可见任务。",
  },
  "window.new": {
    label: "新建窗口",
    description: "打开另一个 ThinkDeepWide 桌面窗口。",
  },
  "settings.open": {
    label: "打开设置",
    description: "打开 ThinkDeepWide 设置。",
  },
  "settings.openServers": {
    label: "打开服务器设置",
    description: "打开用于添加或管理 ThinkDeepWide 服务器的设置。",
  },
  "sidebar.toggle": {
    label: "显示或隐藏侧边栏",
    description: "显示或隐藏应用侧边栏。",
  },
  "panel.newTab": {
    label: "新建面板标签页",
    description: "在辅助面板中打开标签页。",
  },
  "panel.close": {
    label: "关闭面板标签页",
    description: "关闭当前面板标签页或终端。",
  },
  "panel.toggle": {
    label: "显示或隐藏面板",
    description: "显示或隐藏辅助面板。",
  },
  "pane.focus.previous": {
    label: "聚焦上一个对话面板",
    description: "按阅读顺序聚焦上一个对话面板。",
  },
  "pane.focus.next": {
    label: "聚焦下一个对话面板",
    description: "按阅读顺序聚焦下一个对话面板。",
  },
  "pane.maximize.toggle": {
    label: "切换当前对话面板大小",
    description: "最大化当前对话面板，或恢复分栏布局。",
  },
  "pane.close": {
    label: "关闭当前对话面板",
    description: "打开多个对话面板时关闭当前面板。",
  },
  "file.quickOpen": {
    label: "快速打开文件",
    description: "在新面板标签页中搜索工作区文件。",
  },
  "diff.toggle": {
    label: "显示或隐藏差异",
    description: "打开或关闭环境差异。",
  },
  "terminal.open": { label: "打开终端", description: "在辅助面板中打开终端。" },
  "workspace.openPreferred": {
    label: "在首选应用中打开",
    description: "在首选编辑器或终端中打开工作区。",
  },
  "composer.focus": {
    label: "聚焦输入框",
    description: "聚焦当前输入框，并将光标移到末尾。",
  },
  "modelPicker.toggle": {
    label: "显示或隐藏模型选择器",
    description: "打开或关闭当前输入框的模型选择器。",
  },
  "modelPicker.cycleModel": {
    label: "下一个模型",
    description: "选择当前提供方的下一个模型。",
  },
  "modelPicker.cycleReasoning": {
    label: "下一个推理级别",
    description: "选择当前模型的下一个推理级别。",
  },
  "browser.focusLocation": {
    label: "聚焦地址栏",
    description: "聚焦内嵌浏览器地址栏。",
  },
  "browser.reload": {
    label: "重新加载页面",
    description: "重新加载当前内嵌浏览器页面。",
  },
};

function indexedCommandMetadata(
  commandId: AppCommandId,
): AppCommandMetadata | null {
  const index = Number(commandId.split(".").at(-1));
  if (!Number.isInteger(index)) return null;
  if (commandId.startsWith("thread.jump.")) {
    return {
      command: commandId,
      label: `打开第 ${index} 个任务`,
      description: `打开侧边栏中第 ${index} 个可见任务。`,
      paletteVisible: false,
    };
  }
  if (commandId.startsWith("pane.focus.")) {
    return {
      command: commandId,
      label: `聚焦第 ${index} 个对话面板`,
      description: `按阅读顺序聚焦第 ${index} 个对话面板。`,
      paletteVisible: false,
    };
  }
  if (commandId.startsWith("question.select.")) {
    return {
      command: commandId,
      label: `选择第 ${index} 个答案`,
      description: `ThinkDeepWide 提问时选择第 ${index} 个可见答案。`,
      paletteVisible: false,
    };
  }
  return null;
}

export function getLocalizedAppCommandMetadata(
  commandId: AppCommandId,
  locale: AppLocale,
): AppCommandMetadata {
  const source = getAppCommandMetadata(commandId);
  if (locale === "en") return source;
  const translated = APP_COMMAND_METADATA_ZH_HANS[commandId];
  if (translated !== undefined) {
    return {
      command: commandId,
      paletteVisible: source.paletteVisible,
      ...translated,
    };
  }
  const indexed = indexedCommandMetadata(commandId);
  if (indexed !== null) return indexed;
  throw new Error(`Missing zh-Hans metadata for app command ${commandId}`);
}

export function getLocalizedAppCommandGroupLabel(
  label: string,
  locale: AppLocale,
): string {
  if (locale === "en") return label;
  const translated = APP_COMMAND_GROUP_LABELS_ZH_HANS[label];
  if (translated === undefined) {
    throw new Error(`Missing zh-Hans label for app command group ${label}`);
  }
  return translated;
}
