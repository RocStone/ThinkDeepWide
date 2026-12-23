interface GetMarkdownCodeLanguageArgs {
  className: string | undefined;
}

interface IsMarkdownCodeBlockArgs {
  codeText: string;
  language: string | null;
}

const MARKDOWN_CODE_LANGUAGE_CLASS_PREFIX = "language-";

const MARKDOWN_PLAIN_FENCE_LANGUAGES = new Set([
  "plain",
  "plaintext",
  "text",
  "txt",
]);

const MARKDOWN_CODE_LANGUAGE_LABELS: Record<string, string> = {
  bash: "Bash",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  css: "CSS",
  diff: "Diff",
  go: "Go",
  html: "HTML",
  java: "Java",
  javascript: "JavaScript",
  js: "JavaScript",
  json: "JSON",
  jsx: "JSX",
  kotlin: "Kotlin",
  less: "Less",
  markdown: "Markdown",
  md: "Markdown",
  php: "PHP",
  py: "Python",
  python: "Python",
  rust: "Rust",
  sh: "Shell",
  shell: "Shell",
  sql: "SQL",
  swift: "Swift",
  toml: "TOML",
  ts: "TypeScript",
  tsx: "TSX",
  typescript: "TypeScript",
  xml: "XML",
  yaml: "YAML",
  yml: "YAML",
  zsh: "Zsh",
};

export function getMarkdownCodeLanguage({
  className,
}: GetMarkdownCodeLanguageArgs): string | null {
  const classNames = className?.split(/\s+/u) ?? [];
  for (const classNamePart of classNames) {
    if (!classNamePart.startsWith(MARKDOWN_CODE_LANGUAGE_CLASS_PREFIX)) {
      continue;
    }

    const language = classNamePart
      .slice(MARKDOWN_CODE_LANGUAGE_CLASS_PREFIX.length)
      .trim();
    return language.length > 0 ? language.toLowerCase() : null;
  }
  return null;
}

export function isMarkdownCodeBlock({
  codeText,
  language,
}: IsMarkdownCodeBlockArgs): boolean {
  return language !== null || codeText.includes("\n");
}

export function isMarkdownPlainFenceLanguage(language: string | null): boolean {
  return language === null || MARKDOWN_PLAIN_FENCE_LANGUAGES.has(language);
}

export function formatMarkdownCodeLanguageLabel(language: string): string {
  const mapped = MARKDOWN_CODE_LANGUAGE_LABELS[language];
  if (mapped !== undefined) {
    return mapped;
  }
  return language.length === 0
    ? language
    : language.charAt(0).toUpperCase() + language.slice(1);
}
