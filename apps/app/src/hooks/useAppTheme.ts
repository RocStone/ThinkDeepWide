import { useAtomValue } from "jotai";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { useSystemConfig } from "@/hooks/queries/system-queries";
import { refreshThemeColorMeta } from "@/hooks/useTheme";
import { applyResolvedCodeTheme } from "@/lib/code-theme";
import {
  appFontPreferencesAtom,
  applyAppFonts,
} from "@/lib/app-fonts";
import {
  applyMessageFontSize,
  messageFontSizeAtom,
} from "@/lib/message-font-size";
import {
  applyAppThemeCss,
  getAppThemeEpoch,
  resolveAppThemeCss,
  subscribeAppThemeChange,
} from "@/lib/themes";

export function useAppTheme(): void {
  const { data } = useSystemConfig();
  const appearance = data?.appearance;
  const css = appearance ? resolveAppThemeCss(appearance) : null;
  const messageFontSize = useAtomValue(messageFontSizeAtom);
  const fontPreferences = useAtomValue(appFontPreferencesAtom);

  useLayoutEffect(() => {
    applyMessageFontSize(messageFontSize);
  }, [messageFontSize]);

  useLayoutEffect(() => {
    applyAppFonts(fontPreferences);
  }, [fontPreferences]);

  useLayoutEffect(() => {
    if (appearance?.resolvedCodeTheme === undefined) return;
    applyResolvedCodeTheme(appearance.resolvedCodeTheme);
  }, [appearance?.resolvedCodeTheme]);

  useEffect(() => {
    if (css === null) return;
    applyAppThemeCss(css);
    refreshThemeColorMeta();
  }, [css]);
}

export function useAppThemeEpoch(): number {
  return useSyncExternalStore(
    subscribeAppThemeChange,
    getAppThemeEpoch,
    getAppThemeEpoch,
  );
}
