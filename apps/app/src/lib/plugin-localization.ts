import type { AppLocale } from "@bb/domain";

export type PluginLocalizedText = Readonly<Partial<Record<AppLocale, string>>>;

interface LocalizableSettingDescriptor {
  label: string;
  description?: string;
  experimental_labelByLocale?: PluginLocalizedText;
  experimental_descriptionByLocale?: PluginLocalizedText;
}

export function resolvePluginLocalizedText(
  locale: AppLocale,
  fallback: string,
  localized: PluginLocalizedText | null | undefined,
): string {
  return localized?.[locale] ?? fallback;
}

export function parsePluginLocalizedText(
  value: unknown,
): PluginLocalizedText | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const parsed: Partial<Record<AppLocale, string>> = {};
  for (const key of Object.keys(source)) {
    if (key !== "en" && key !== "zh-Hans") return null;
    const text = source[key];
    if (typeof text !== "string" || text.trim().length === 0) return null;
    parsed[key] = text;
  }
  return parsed;
}

export function localizePluginSettingDescriptor<
  T extends LocalizableSettingDescriptor,
>(locale: AppLocale, descriptor: T): T {
  const description =
    descriptor.experimental_descriptionByLocale?.[locale] ??
    descriptor.description;
  return {
    ...descriptor,
    label: resolvePluginLocalizedText(
      locale,
      descriptor.label,
      descriptor.experimental_labelByLocale,
    ),
    ...(description === undefined ? {} : { description }),
  };
}
