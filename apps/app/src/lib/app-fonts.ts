import { atomWithStorage } from "jotai/utils";
import { createJsonLocalStorage } from "@/lib/browser-storage";

export const APP_FONTS_STORAGE_KEY = "bb.appearance.fonts";

export const APP_FONT_SANS_CSS_VARIABLE = "--font-sans";
export const APP_FONT_MONO_CSS_VARIABLE = "--font-mono";
export const APP_FONT_CJK_FAMILY = "bb-cjk";
export const APP_FONT_CJK_STYLE_ID = "bb-cjk-font-face";
export const APP_FONT_CJK_UNICODE_RANGE = [
  "U+2E80-2FDF",
  "U+3000-303F",
  "U+3040-30FF",
  "U+3100-312F",
  "U+31A0-31BF",
  "U+31C0-31EF",
  "U+3400-4DBF",
  "U+4E00-9FFF",
  "U+F900-FAFF",
  "U+FE10-FE1F",
  "U+FE30-FE4F",
  "U+FF00-FFEF",
  "U+20000-2FA1F",
].join(", ");

export const APP_FONT_UI_PRESET_IDS = [
  "system",
  "pingfang-sc",
  "inter",
] as const;
export type AppFontUiPresetId = (typeof APP_FONT_UI_PRESET_IDS)[number];

export const APP_FONT_MONO_PRESET_IDS = [
  "jetbrains-mono",
  "jetbrains-mono-nerd",
  "system-mono",
  "sf-mono",
  "menlo",
] as const;
export type AppFontMonoPresetId = (typeof APP_FONT_MONO_PRESET_IDS)[number];

export const APP_FONT_CJK_PRESET_IDS = [
  "platform",
  "pingfang-sc",
  "microsoft-yahei-ui",
  "noto-sans-cjk-sc",
] as const;
export type AppFontCjkPresetId = (typeof APP_FONT_CJK_PRESET_IDS)[number];

export interface AppFontPreferences {
  cjk: AppFontCjkPresetId;
  mono: AppFontMonoPresetId;
  ui: AppFontUiPresetId;
}

export const DEFAULT_APP_FONT_PREFERENCES: AppFontPreferences = {
  ui: "system",
  mono: "jetbrains-mono",
  cjk: "platform",
};

const SYSTEM_UI_FAMILIES = [
  "-apple-system",
  "BlinkMacSystemFont",
  "Segoe UI",
] as const;

const SYSTEM_MONO_FAMILIES = [
  "ui-monospace",
  "SFMono-Regular",
  "Menlo",
  "Monaco",
  "Consolas",
  "Liberation Mono",
  "Courier New",
] as const;

const JETBRAINS_MONO_FAMILIES = [
  "JetBrains Mono",
  "JetBrainsMono Nerd Font Mono",
  "JetBrainsMono Nerd Font",
] as const;

export const APP_FONT_UI_PRESETS: ReadonlyArray<{
  id: AppFontUiPresetId;
  label: "System" | "PingFang SC" | "Inter";
}> = [
  { id: "system", label: "System" },
  { id: "pingfang-sc", label: "PingFang SC" },
  { id: "inter", label: "Inter" },
];

export const APP_FONT_MONO_PRESETS: ReadonlyArray<{
  id: AppFontMonoPresetId;
  label:
    | "JetBrains Mono"
    | "JetBrainsMono Nerd Font Mono"
    | "System Mono"
    | "SF Mono"
    | "Menlo";
}> = [
  { id: "jetbrains-mono", label: "JetBrains Mono" },
  { id: "jetbrains-mono-nerd", label: "JetBrainsMono Nerd Font Mono" },
  { id: "system-mono", label: "System Mono" },
  { id: "sf-mono", label: "SF Mono" },
  { id: "menlo", label: "Menlo" },
];

export const APP_FONT_CJK_PRESETS: ReadonlyArray<{
  id: AppFontCjkPresetId;
  label:
    | "Platform"
    | "PingFang SC"
    | "Microsoft YaHei UI"
    | "Noto Sans CJK SC";
}> = [
  { id: "platform", label: "Platform" },
  { id: "pingfang-sc", label: "PingFang SC" },
  { id: "microsoft-yahei-ui", label: "Microsoft YaHei UI" },
  { id: "noto-sans-cjk-sc", label: "Noto Sans CJK SC" },
];

export type AppFontPlatform = "darwin" | "win32" | "linux";

export function detectAppFontPlatform(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): AppFontPlatform {
  if (/windows/i.test(userAgent)) return "win32";
  if (/linux/i.test(userAgent) && !/android/i.test(userAgent)) return "linux";
  return "darwin";
}

export function resolvePlatformCjkFamily(
  platform: AppFontPlatform = detectAppFontPlatform(),
): string {
  if (platform === "win32") return "Microsoft YaHei UI";
  if (platform === "linux") return "Noto Sans CJK SC";
  return "PingFang SC";
}

function isAppFontUiPresetId(value: string): value is AppFontUiPresetId {
  return (APP_FONT_UI_PRESET_IDS as readonly string[]).includes(value);
}

function isAppFontMonoPresetId(value: string): value is AppFontMonoPresetId {
  return (APP_FONT_MONO_PRESET_IDS as readonly string[]).includes(value);
}

function isAppFontCjkPresetId(value: string): value is AppFontCjkPresetId {
  return (APP_FONT_CJK_PRESET_IDS as readonly string[]).includes(value);
}

export function isAppFontPreferences(
  value: unknown,
): value is AppFontPreferences {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.ui === "string" &&
    isAppFontUiPresetId(record.ui) &&
    typeof record.mono === "string" &&
    isAppFontMonoPresetId(record.mono) &&
    typeof record.cjk === "string" &&
    isAppFontCjkPresetId(record.cjk)
  );
}

export const appFontPreferencesAtom = atomWithStorage<AppFontPreferences>(
  APP_FONTS_STORAGE_KEY,
  DEFAULT_APP_FONT_PREFERENCES,
  createJsonLocalStorage(isAppFontPreferences),
  { getOnInit: true },
);

export function cssFamilyName(name: string): string {
  if (name.startsWith("-") || /^[A-Za-z][\w-]*$/.test(name)) return name;
  return `"${name.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function uniqueFamilies(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const families: string[] = [];
  for (const name of names) {
    const trimmed = name.trim();
    if (trimmed.length === 0) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    families.push(trimmed);
  }
  return families;
}

function resolveUiFamilies(ui: AppFontUiPresetId): readonly string[] {
  if (ui === "system") return SYSTEM_UI_FAMILIES;
  if (ui === "pingfang-sc") return ["PingFang SC"];
  return ["Inter Variable", "Inter"];
}

function resolveMonoFamilies(mono: AppFontMonoPresetId): readonly string[] {
  if (mono === "jetbrains-mono") return JETBRAINS_MONO_FAMILIES;
  if (mono === "jetbrains-mono-nerd") {
    return [
      "JetBrainsMono Nerd Font Mono",
      "JetBrainsMono Nerd Font",
      "JetBrains Mono",
    ];
  }
  if (mono === "sf-mono") return ["SF Mono", "SFMono-Regular"];
  if (mono === "menlo") return ["Menlo"];
  return SYSTEM_MONO_FAMILIES;
}

function resolveCjkFamily(
  cjk: AppFontCjkPresetId,
  platform: AppFontPlatform,
): string {
  if (cjk === "platform") return resolvePlatformCjkFamily(platform);
  if (cjk === "microsoft-yahei-ui") return "Microsoft YaHei UI";
  if (cjk === "noto-sans-cjk-sc") return "Noto Sans CJK SC";
  return "PingFang SC";
}

function cjkLocalSources(family: string): string {
  return uniqueFamilies([family, `${family} Regular`])
    .map((name) => `local(${cssFamilyName(name)})`)
    .join(", ");
}

export function buildCjkFontFaceCss(family: string): string {
  return [
    "@font-face {",
    `  font-family: ${cssFamilyName(APP_FONT_CJK_FAMILY)};`,
    `  src: ${cjkLocalSources(family)};`,
    "  font-weight: 100 900;",
    "  font-style: normal;",
    `  unicode-range: ${APP_FONT_CJK_UNICODE_RANGE};`,
    "}",
  ].join("\n");
}

function applyCjkFontFace(family: string): void {
  const css = buildCjkFontFaceCss(family);
  let element = document.getElementById(APP_FONT_CJK_STYLE_ID);
  if (!(element instanceof HTMLStyleElement)) {
    element = document.createElement("style");
    element.id = APP_FONT_CJK_STYLE_ID;
    document.head.appendChild(element);
  }
  if (element.textContent !== css) element.textContent = css;
}

export function buildSansFontStack(
  preferences: AppFontPreferences,
  platform: AppFontPlatform = detectAppFontPlatform(),
): string {
  const cjk = resolveCjkFamily(preferences.cjk, platform);
  return [
    APP_FONT_CJK_FAMILY,
    ...uniqueFamilies([...resolveUiFamilies(preferences.ui), cjk]),
    "sans-serif",
  ]
    .map(cssFamilyName)
    .join(", ");
}

export function buildMonoFontStack(
  preferences: AppFontPreferences,
  platform: AppFontPlatform = detectAppFontPlatform(),
): string {
  const cjk = resolveCjkFamily(preferences.cjk, platform);
  const latin = resolveMonoFamilies(preferences.mono);
  const extras =
    preferences.mono === "system-mono" ? [] : SYSTEM_MONO_FAMILIES;
  return [
    APP_FONT_CJK_FAMILY,
    ...uniqueFamilies([...latin, cjk, ...extras]),
    "monospace",
  ]
    .map(cssFamilyName)
    .join(", ");
}

export function applyAppFonts(
  preferences: AppFontPreferences,
  platform: AppFontPlatform = detectAppFontPlatform(),
): void {
  if (typeof document === "undefined") return;
  applyCjkFontFace(resolveCjkFamily(preferences.cjk, platform));
  const root = document.documentElement.style;
  root.setProperty(
    APP_FONT_SANS_CSS_VARIABLE,
    buildSansFontStack(preferences, platform),
  );
  root.setProperty(
    APP_FONT_MONO_CSS_VARIABLE,
    buildMonoFontStack(preferences, platform),
  );
}
