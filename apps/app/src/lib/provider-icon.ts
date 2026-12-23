import type { CSSProperties, ComponentType } from "react";
import { createElement, useSyncExternalStore } from "react";
import { isPresentationTintColor, type ProviderInfo } from "@bb/domain";
import { Icon, ICON_NAMES, type IconName } from "@bb/shared-ui/icon";
import { getPluginSlotSnapshot, subscribePluginSlots } from "./plugin-slots";

interface ProviderIconInfo {
  icon: ComponentType<{ className?: string }>;
  ariaLabel: string;
}

const GenericAcpIcon: ComponentType<{ className?: string }> = ({ className }) =>
  createElement(Icon, { name: "Code", className, "aria-hidden": "true" });

const ACP_FAMILY = "acp";

// The Codex provider can be present in a cached or partially available
// ProviderInfo before its plugin-served logo is available. Keep the provider
// mark visible in that state with the same currentColor SVG used by the
// provider's declared icon asset.
const CODEX_ICON_PATH =
  "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.8956zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z";

const CodexIcon: ComponentType<{ className?: string }> = ({ className }) =>
  createElement(
    "svg",
    {
      "aria-hidden": "true",
      className,
      fill: "currentColor",
      fillRule: "evenodd",
      viewBox: "0 0 24 24",
      xmlns: "http://www.w3.org/2000/svg",
    },
    createElement("path", { d: CODEX_ICON_PATH }),
  );

interface ProviderIconSource {
  logoUrl: string | null;
  icon?: { glyph: string };
  family?: string;
  displayName?: string;
}

function isIconName(name: string): name is IconName {
  return (ICON_NAMES as readonly string[]).includes(name);
}

const declaredGlyphIcons = new Map<
  string,
  ComponentType<{ className?: string }>
>();

function getDeclaredGlyphIcon(
  glyph: string,
): ComponentType<{ className?: string }> | undefined {
  if (!isIconName(glyph)) {
    return undefined;
  }
  const cached = declaredGlyphIcons.get(glyph);
  if (cached !== undefined) {
    return cached;
  }
  const GlyphIcon: ComponentType<{ className?: string }> = ({ className }) =>
    createElement(Icon, { name: glyph, className, "aria-hidden": "true" });
  declaredGlyphIcons.set(glyph, GlyphIcon);
  return GlyphIcon;
}

function providerLogoMaskStyle(logoUrl: string): CSSProperties {
  const image = `url("${logoUrl.replace(/["\\]/gu, "\\$&")}")`;
  return {
    maskImage: image,
    WebkitMaskImage: image,
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskPosition: "center",
    WebkitMaskPosition: "center",
    maskSize: "contain",
    WebkitMaskSize: "contain",
  };
}

const configuredProviderLogoIcons = new Map<
  string,
  ComponentType<{ className?: string }>
>();

function getConfiguredProviderLogoIcon(
  providerId: string,
  logoUrl: string,
  family: string | undefined,
): ComponentType<{ className?: string }> {
  const cacheKey = `${providerId}\0${logoUrl}\0${family ?? ""}`;
  const cached = configuredProviderLogoIcons.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const ProviderLogoIcon: ComponentType<{ className?: string }> = ({
    className,
  }) =>
    createElement("span", {
      "aria-hidden": "true",
      className: `${className ?? ""} inline-block shrink-0 bg-current`.trim(),
      "data-provider-logo": logoUrl,
      style: providerLogoMaskStyle(logoUrl),
    });
  configuredProviderLogoIcons.set(cacheKey, ProviderLogoIcon);
  return ProviderLogoIcon;
}

function getRegisteredPluginProviderIcon(
  providerId: string,
): ComponentType<{ className?: string }> | undefined {
  return getPluginSlotSnapshot().providerIcons.find(
    (slot) => slot.providerId === providerId,
  )?.icon;
}

const pluginAwareProviderIcons = new Map<
  string,
  ComponentType<{ className?: string }>
>();

function getPluginAwareProviderIcon(
  providerId: string,
  source: ProviderIconSource,
  staticIcon: ComponentType<{ className?: string }> | undefined,
): ComponentType<{ className?: string }> {
  const cacheKey = `${providerId}\0${source.logoUrl ?? ""}\0${source.icon?.glyph ?? ""}\0${source.family ?? ""}`;
  const cached = pluginAwareProviderIcons.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const ProviderIcon: ComponentType<{ className?: string }> = ({
    className,
  }) => {
    "use no memo";
    const pluginIcon = useSyncExternalStore(subscribePluginSlots, () =>
      getRegisteredPluginProviderIcon(providerId),
    );
    const ResolvedIcon = pluginIcon ?? staticIcon;
    return ResolvedIcon === undefined
      ? null
      : createElement(ResolvedIcon, { className });
  };
  pluginAwareProviderIcons.set(cacheKey, ProviderIcon);
  return ProviderIcon;
}

export function getProviderIconInfo(
  providerId: string,
  source: ProviderIconSource | null = null,
): ProviderIconInfo | undefined {
  const resolvedSource = source ?? { logoUrl: null };
  const staticInfo = resolveStaticProviderIconInfo(providerId, resolvedSource);
  const pluginIcon = getRegisteredPluginProviderIcon(providerId);
  if (staticInfo === undefined && pluginIcon === undefined) {
    return undefined;
  }
  return {
    icon: getPluginAwareProviderIcon(
      providerId,
      resolvedSource,
      staticInfo?.icon,
    ),
    ariaLabel:
      resolvedSource.displayName ?? staticInfo?.ariaLabel ?? providerId,
  };
}

function resolveStaticProviderIconInfo(
  providerId: string,
  source: ProviderIconSource,
): ProviderIconInfo | undefined {
  if (source.logoUrl !== null) {
    return {
      icon: getConfiguredProviderLogoIcon(
        providerId,
        source.logoUrl,
        source.family,
      ),
      ariaLabel: "Provider logo",
    };
  }

  const glyphIcon =
    source.icon === undefined
      ? undefined
      : getDeclaredGlyphIcon(source.icon.glyph);
  if (glyphIcon !== undefined) {
    return { icon: glyphIcon, ariaLabel: "Provider icon" };
  }

  if (source.family === ACP_FAMILY) {
    return { icon: GenericAcpIcon, ariaLabel: "ACP provider" };
  }

  if (providerId === "codex") {
    return { icon: CodexIcon, ariaLabel: "Codex" };
  }

  return undefined;
}

export function getProviderIconTintStyle(
  provider: Pick<ProviderInfo, "strings"> | undefined,
): CSSProperties | undefined {
  const tint = provider?.strings?.iconTint;
  if (
    tint === undefined ||
    !isPresentationTintColor(tint.light) ||
    !isPresentationTintColor(tint.dark)
  ) {
    return undefined;
  }
  return { color: `light-dark(${tint.light.trim()}, ${tint.dark.trim()})` };
}
