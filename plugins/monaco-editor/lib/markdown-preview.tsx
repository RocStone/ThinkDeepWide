import { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import {
  markdownMayContainMath,
  useRehypeKatex,
} from "./markdown-katex-loader.js";

export function MarkdownPreviewPane({ content }: { content: string }) {
  const mayContainMath = useMemo(
    () => markdownMayContainMath(content),
    [content],
  );
  const rehypeKatex = useRehypeKatex(mayContainMath);
  const remarkPlugins = useMemo(() => [remarkGfm, remarkMath], []);
  const rehypePlugins = useMemo(
    () => (rehypeKatex === null ? [] : [rehypeKatex]),
    [rehypeKatex],
  );

  return (
    <div
      className="min-h-0 flex-1 overflow-auto px-4 py-3 text-sm leading-6 text-foreground"
      data-markdown-preview=""
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
