interface MarkdownFence {
  character: MarkdownFenceCharacter;
  length: number;
}

type MarkdownFenceCharacter = "`" | "~";

const MARKDOWN_FENCE_PATTERN = /^( {0,3})(`{3,}|~{3,})/u;
const MARKDOWN_INDENTED_CODE_PATTERN = /^(?: {4}|\t)/u;

function splitMarkdownLines(content: string): string[] {
  const lines: string[] = [];
  let startIndex = 0;

  while (startIndex < content.length) {
    const newlineIndex = content.indexOf("\n", startIndex);
    if (newlineIndex === -1) {
      lines.push(content.slice(startIndex));
      return lines;
    }

    lines.push(content.slice(startIndex, newlineIndex + 1));
    startIndex = newlineIndex + 1;
  }

  return lines;
}

function parseMarkdownFence(line: string): MarkdownFence | null {
  const match = MARKDOWN_FENCE_PATTERN.exec(line);
  const fenceMarker = match?.[2];
  if (!fenceMarker) {
    return null;
  }

  const character = fenceMarker[0];
  if (character !== "`" && character !== "~") {
    return null;
  }

  return { character, length: fenceMarker.length };
}

function isMarkdownFenceClose(line: string, fence: MarkdownFence): boolean {
  const trimmedLine = line.replace(/\r?\n$/u, "");
  const leadingWhitespaceMatch = /^( {0,3})/u.exec(trimmedLine);
  const markerStartIndex = leadingWhitespaceMatch?.[0].length ?? 0;
  let markerLength = 0;

  for (
    let index = markerStartIndex;
    index < trimmedLine.length && trimmedLine[index] === fence.character;
    index += 1
  ) {
    markerLength += 1;
  }

  return (
    markerLength >= fence.length &&
    trimmedLine.slice(markerStartIndex + markerLength).trim().length === 0
  );
}

function isEscaped(value: string, index: number): boolean {
  let backslashCount = 0;
  for (
    let cursor = index - 1;
    cursor >= 0 && value[cursor] === "\\";
    cursor -= 1
  ) {
    backslashCount += 1;
  }
  return backslashCount % 2 === 1;
}

export function unescapeMarkdownEscapesInTex(value: string): string {
  let unescaped = "";
  for (let index = 0; index < value.length; index += 1) {
    if (
      value[index] === "\\" &&
      value[index + 1] === "*" &&
      !isEscaped(value, index)
    ) {
      unescaped += "*";
      index += 1;
      continue;
    }
    unescaped += value[index];
  }
  return unescaped;
}

function countRepeated(
  value: string,
  startIndex: number,
  character: string,
): number {
  let count = 0;
  for (
    let index = startIndex;
    index < value.length && value[index] === character;
    index += 1
  ) {
    count += 1;
  }
  return count;
}

function findCodeSpanEnd(value: string, openingIndex: number): number | null {
  const markerLength = countRepeated(value, openingIndex, "`");
  const closingMarker = "`".repeat(markerLength);
  const closingIndex = value.indexOf(
    closingMarker,
    openingIndex + markerLength,
  );
  return closingIndex === -1 ? null : closingIndex + markerLength;
}

function findUnescapedBackslashDelimiter(
  value: string,
  startIndex: number,
  closingCharacter: ")" | "]",
): number | null {
  for (let index = startIndex; index < value.length - 1; index += 1) {
    if (
      value[index] === "\\" &&
      value[index + 1] === closingCharacter &&
      !isEscaped(value, index)
    ) {
      return index;
    }
  }
  return null;
}

function normalizeMarkdownMathSegment(content: string): string {
  let normalized = "";

  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === "`" && !isEscaped(content, index)) {
      const codeSpanEnd = findCodeSpanEnd(content, index);
      if (codeSpanEnd !== null) {
        normalized += content.slice(index, codeSpanEnd);
        index = codeSpanEnd - 1;
        continue;
      }
    }

    if (
      content[index] === "\\" &&
      !isEscaped(content, index) &&
      content[index + 1] === "["
    ) {
      const closingIndex = findUnescapedBackslashDelimiter(
        content,
        index + 2,
        "]",
      );

      if (closingIndex !== null) {
        const formula = unescapeMarkdownEscapesInTex(
          content.slice(index + 2, closingIndex),
        );
        normalized += `\n\n$$\n${formula}\n$$\n\n`;
        index = closingIndex + 1;
        continue;
      }
    }

    if (
      content[index] === "\\" &&
      !isEscaped(content, index) &&
      content[index + 1] === "("
    ) {
      const closingIndex = findUnescapedBackslashDelimiter(
        content,
        index + 2,
        ")",
      );

      if (closingIndex !== null) {
        const formula = unescapeMarkdownEscapesInTex(
          content.slice(index + 2, closingIndex),
        );
        normalized += `\\(${formula}\\)`;
        index = closingIndex + 1;
        continue;
      }
    }

    normalized += content[index];
  }

  return normalized;
}

/**
 * Normalizes the accepted TeX delimiters before remark-math parses Markdown.
 *
 * The scan protects Markdown code spans and code blocks, and turns only
 * closed, unescaped delimiters into the established dollar form that
 * remark-math already owns. Incomplete or ambiguous delimiters stay in source
 * form, which keeps streamed text, shell variables, and currency stable.
 */
export function normalizeMarkdownMathDelimiters(content: string): string {
  if (!content.includes("$") && !content.includes("\\")) {
    return content;
  }

  let normalized = "";
  let markdownSegment = "";
  let fence: MarkdownFence | null = null;

  const flushMarkdownSegment = () => {
    normalized += normalizeMarkdownMathSegment(markdownSegment);
    markdownSegment = "";
  };

  for (const line of splitMarkdownLines(content)) {
    if (fence !== null) {
      flushMarkdownSegment();
      normalized += line;
      if (isMarkdownFenceClose(line, fence)) {
        fence = null;
      }
      continue;
    }

    const openingFence = parseMarkdownFence(line);
    if (openingFence !== null || MARKDOWN_INDENTED_CODE_PATTERN.test(line)) {
      flushMarkdownSegment();
      normalized += line;
      fence = openingFence;
      continue;
    }

    markdownSegment += line;
  }

  flushMarkdownSegment();
  return normalized;
}
