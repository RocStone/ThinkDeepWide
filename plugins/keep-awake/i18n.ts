type KeepAwakeLocale = "en" | "zh-Hans";

interface KeepAwakeMessages {
  allHosts: string;
  allHostsDescription: string;
  connected: string;
  errorFallback: string;
  hosts: string;
  hostsDescription: string;
  keepAwake: string;
  loadingHosts: string;
  noHosts: string;
  offline: string;
  preventIdleSleep: string;
  preventIdleSleepDescription: string;
  saved: string;
  saving: string;
  specificHosts: string;
  specificHostsDescription: string;
}

const MESSAGES: Record<KeepAwakeLocale, KeepAwakeMessages> = {
  en: {
    allHosts: "All hosts",
    allHostsDescription:
      "Include hosts added in the future. Only macOS hosts are supported.",
    connected: "Connected",
    errorFallback: "Could not update Keep Awake.",
    hosts: "Hosts",
    hostsDescription: "Choose which Macs to keep awake.",
    keepAwake: "Keep Awake",
    loadingHosts: "Loading hosts…",
    noHosts: "No hosts available.",
    offline: "Offline",
    preventIdleSleep: "Prevent idle sleep",
    preventIdleSleepDescription:
      "Keep selected Macs awake while ThinkDeepWide is running. Closing the lid or choosing Sleep still sleeps the Mac.",
    saved: "Saved",
    saving: "Saving…",
    specificHosts: "Specific hosts",
    specificHostsDescription: "Choose individual Macs below.",
  },
  "zh-Hans": {
    allHosts: "全部主机",
    allHostsDescription: "包含以后添加的主机。仅支持 macOS。",
    connected: "已连接",
    errorFallback: "无法更新保持唤醒。",
    hosts: "主机",
    hostsDescription: "选择要保持唤醒的 Mac。",
    keepAwake: "保持唤醒",
    loadingHosts: "正在加载主机…",
    noHosts: "没有可用的主机。",
    offline: "离线",
    preventIdleSleep: "防止空闲睡眠",
    preventIdleSleepDescription:
      "ThinkDeepWide 运行时阻止选定 Mac 因空闲进入睡眠。合盖或手动选择睡眠仍会让 Mac 休眠。",
    saved: "已保存",
    saving: "正在保存…",
    specificHosts: "指定主机",
    specificHostsDescription: "在下方选择具体的 Mac。",
  },
};

export function keepAwakeMessages(locale: string): KeepAwakeMessages {
  return locale === "zh-Hans" ? MESSAGES["zh-Hans"] : MESSAGES.en;
}
