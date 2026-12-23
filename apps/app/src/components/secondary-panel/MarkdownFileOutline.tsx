import { useLayoutEffect, type RefObject } from "react";
import { cn } from "@bb/shared-ui/lib/utils";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { remarkTexParenMath } from "@/components/ui/markdown-tex-paren-math";
import { visit } from "unist-util-visit";
import type { PhrasingContent } from "mdast";
import { appMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";

export interface MarkdownFileOutlineHeading {
  id: string;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
}

interface MarkdownFileOutlineProps {
  headings: readonly MarkdownFileOutlineHeading[];
  previewRef: RefObject<HTMLElement | null>;
}

function markdownHeadingText(children: readonly PhrasingContent[]): string {
  return children
    .map((child) => {
      switch (child.type) {
        case "break":
          return " ";
        case "footnoteReference":
          return child.label ?? child.identifier;
        case "image":
        case "imageReference":
          return child.alt ?? "";
        case "inlineCode":
        case "inlineMath":
        case "text":
          return child.value;
        case "delete":
        case "emphasis":
        case "link":
        case "linkReference":
        case "strong":
          return markdownHeadingText(child.children);
      }
    })
    .join("")
    .replace(/\s+/gu, " ")
    .trim();
}

function slugifyHeading(source: string): string {
  const slug = source
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/[\s-]+/gu, "-");
  return slug.length > 0 ? slug : "section";
}

function toMarkdownHeadingLevel(
  length: number,
): MarkdownFileOutlineHeading["level"] {
  switch (length) {
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
      return length;
    default:
      return 1;
  }
}

/** Builds an outline from the same Markdown syntax extensions as MarkdownPreview. */
export function buildMarkdownFileOutline(
  source: string,
): readonly MarkdownFileOutlineHeading[] {
  const headings: MarkdownFileOutlineHeading[] = [];
  const slugCounts = new Map<string, number>();

  const tree = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath, { singleDollarTextMath: false })
    .use(remarkTexParenMath)
    .parse(source);

  visit(tree, "heading", (heading) => {
    const text = markdownHeadingText(heading.children);
    if (text.length === 0) {
      return;
    }
    const slug = slugifyHeading(text);
    const occurrence = (slugCounts.get(slug) ?? 0) + 1;
    slugCounts.set(slug, occurrence);
    headings.push({
      id: `markdown-heading-${slug}${occurrence === 1 ? "" : `-${occurrence}`}`,
      level: toMarkdownHeadingLevel(heading.depth),
      text,
    });
  });

  return headings;
}

/** Assigns generated IDs to the headings produced by MarkdownPreview. */
export function useRenderedMarkdownHeadingIds({
  headings,
  previewRef,
}: MarkdownFileOutlineProps): void {
  useLayoutEffect(() => {
    const preview = previewRef.current;
    if (preview === null) {
      return;
    }
    const renderedHeadings = preview.querySelectorAll<HTMLElement>(
      "h1, h2, h3, h4, h5, h6",
    );
    headings.forEach((heading, index) => {
      const renderedHeading = renderedHeadings[index];
      if (renderedHeading === undefined) {
        return;
      }
      renderedHeading.id = heading.id;
      renderedHeading.tabIndex = -1;
    });
  }, [headings, previewRef]);
}

export function MarkdownFileOutline({
  headings,
  previewRef,
}: MarkdownFileOutlineProps) {
  const locale = useAppLocale();
  if (headings.length === 0) {
    return null;
  }

  return (
    <nav
      aria-label={appMessage(locale, "documentOutline")}
      className="mb-4 rounded-md border border-border bg-surface-raised p-2"
    >
      <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
        {appMessage(locale, "outline")}
      </p>
      <ol className="space-y-0.5">
        {headings.map((heading) => (
          <li key={heading.id}>
            <button
              type="button"
              className={cn(
                "block w-full rounded-sm px-2 py-1 text-left text-sm leading-5 text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                heading.level > 1 && "pl-5",
                heading.level > 2 && "pl-8",
                heading.level > 3 && "pl-11",
              )}
              onClick={() => {
                const target = Array.from(
                  previewRef.current?.querySelectorAll<HTMLElement>(
                    "h1, h2, h3, h4, h5, h6",
                  ) ?? [],
                ).find((element) => element.id === heading.id);
                if (target === null || target === undefined) {
                  return;
                }
                target.scrollIntoView({ behavior: "smooth", block: "start" });
                target.focus({ preventScroll: true });
              }}
            >
              {heading.text}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
