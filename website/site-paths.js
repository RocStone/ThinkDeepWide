// Path-based static bilingual routes: English at /, Chinese at /zh/.
export function languageForPath(pathname) {
  return pathname === "/zh" || pathname.startsWith("/zh/") ? "zh" : "en";
}

export function languageForUrl(href) {
  return languageForPath(new URL(href).pathname);
}

export function pagePath(page, language) {
  const prefix = language === "zh" ? "/zh" : "";
  return `${prefix}/${page ? `${page}/` : ""}`;
}

export function switchLanguageUrl(href, targetLanguage) {
  if (targetLanguage !== "zh" && targetLanguage !== "en")
    throw new Error("Unsupported language");
  const url = new URL(href);
  const basePath = url.pathname.replace(/^\/zh(?=\/|$)/, "") || "/";
  const normalized = basePath.startsWith("/") ? basePath : `/${basePath}`;
  url.pathname = targetLanguage === "zh" ? `/zh${normalized}` : normalized;
  return url.href;
}
