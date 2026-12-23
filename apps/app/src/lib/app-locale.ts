import {
  createContext,
  createElement,
  useContext,
  useEffect,
  type PropsWithChildren,
  type ReactElement,
} from "react";
import {
  defaultAppSettings,
  type AppLocale,
  type LanguagePreference,
} from "@bb/domain";
import { useSystemConfig } from "@/hooks/queries/system-queries";

const AppLocaleContext = createContext<AppLocale>("en");

export function AppLocaleOverrideProvider({
  children,
  locale,
}: PropsWithChildren<{ locale: AppLocale }>): ReactElement {
  return createElement(AppLocaleContext.Provider, { value: locale }, children);
}

/**
 * Resolve the host preference to the concrete language a rendered App surface
 * uses. We intentionally support only Simplified Chinese; all other system
 * locales fall back to English until they are explicitly supported.
 */
export function resolveAppLocale(
  preference: LanguagePreference,
  systemLanguages: readonly string[],
): AppLocale {
  if (preference !== "system") return preference;
  return systemLanguages.some((language) => {
    const normalized = language.toLowerCase();
    return (
      normalized === "zh-hans" ||
      normalized === "zh-cn" ||
      normalized === "zh-sg"
    );
  })
    ? "zh-Hans"
    : "en";
}

/** Explicit local film URLs may override presentation only; host config is never written. */
export function resolveFilmLocale(hostname: string, search: string): AppLocale | null {
  if (hostname !== "127.0.0.1") return null;
  const params = new URLSearchParams(search);
  if (params.get("film") !== "thinkdeepwide-sample") return null;
  const language = params.get("filmLanguage");
  return language === "en" || language === "zh-Hans" ? language : null;
}

/** Resolve the persisted preference through the existing config channel. */
function useResolvedAppLocale(): AppLocale {
  const systemConfig = useSystemConfig();
  const languages = typeof navigator === "undefined" ? [] : navigator.languages;
  const filmLocale = typeof window === "undefined" ? null : resolveFilmLocale(window.location.hostname, window.location.search);
  if (filmLocale) return filmLocale;
  return resolveAppLocale(
    systemConfig.data?.generalSettings.language ?? defaultAppSettings.language,
    languages,
  );
}

/**
 * Own the effective locale once at the App root. Isolated component tests and
 * plugin previews intentionally receive English when no provider is mounted.
 */
export function AppLocaleProvider({
  children,
}: PropsWithChildren): ReactElement {
  const locale = useResolvedAppLocale();
  useEffect(() => {
    const root = globalThis.document?.documentElement;
    if (root === undefined) return;
    const previous = root.lang;
    root.lang = locale === "zh-Hans" ? "zh-Hans" : "en";
    return () => {
      root.lang = previous;
    };
  }, [locale]);
  return createElement(AppLocaleOverrideProvider, { locale }, children);
}

/** The product-wide effective locale for every mounted App surface. */
export function useAppLocale(): AppLocale {
  return useContext(AppLocaleContext);
}
