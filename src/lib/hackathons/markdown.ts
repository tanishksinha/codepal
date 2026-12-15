export type SafeInlineNode =
  | { type: "text"; value: string }
  | { type: "strong"; value: string }
  | { type: "em"; value: string }
  | { type: "code"; value: string }
  | { type: "link"; label: string; href: string; external: boolean };

export type SafeMarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; inlines: SafeInlineNode[] }
  | { type: "paragraph"; inlines: SafeInlineNode[] }
  | { type: "list"; ordered: boolean; items: SafeInlineNode[][] }
  | { type: "blockquote"; inlines: SafeInlineNode[] }
  | { type: "code"; language: string; content: string };

function sanitizeLinkHref(rawHref: string): { href: string; external: boolean } | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return { href: parsed.toString(), external: true };
    }
    if (parsed.protocol === "mailto:") {
      return { href: parsed.toString(), external: false };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Parses inline Markdown (`**bold**`, `*italic*`, `` `code` ``, `[label](url)`) into safe AST nodes.
 * Raw HTML is kept strictly as literal text — never parsed or executed.
 */
export function parseSafeInlines(text: string): SafeInlineNode[] {
  const nodes: SafeInlineNode[] = [];
  const tokenRe = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[([^\]\n]+)\]\(([^)\s]+)\))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRe.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }

    if (match[1]) {
      nodes.push({ type: "code", value: match[1].slice(1, -1) });
    } else if (match[2]) {
      nodes.push({ type: "strong", value: match[2].slice(2, -2) });
    } else if (match[3]) {
      nodes.push({ type: "em", value: match[3].slice(1, -1) });
    } else if (match[4] && match[5] && match[6]) {
      const safe = sanitizeLinkHref(match[6]);
      if (safe) {
        nodes.push({
          type: "link",
          label: match[5],
          href: safe.href,
          external: safe.external,
        });
      } else {
        // Unsafe scheme (e.g. javascript:) degrades safely to plain text label
        nodes.push({ type: "text", value: match[5] });
      }
    }

    lastIndex = tokenRe.lastIndex;
    match = tokenRe.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push({ type: "text", value: text.slice(lastIndex) });
  }

  return nodes;
}

/**
 * Pure, XSS-safe Markdown block parser for card notes preview (SPEC §8.4 & §14).
 * Consumed by a React renderer that emits plain React elements (zero dangerouslySetInnerHTML).
 */
export function parseSafeMarkdown(markdown: string): SafeMarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: SafeMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim().slice(0, 24);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing fence
      blocks.push({ type: "code", language, content: codeLines.join("\n") });
      continue;
    }

    // Heading (#, ##, ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch && headingMatch[1] && headingMatch[2]) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      blocks.push({ type: "heading", level, inlines: parseSafeInlines(headingMatch[2].trim()) });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", inlines: parseSafeInlines(quoteLines.join(" ")) });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: SafeInlineNode[][] = [];
      while (i < lines.length && /^[-*+]\s+/.test((lines[i] ?? "").trim())) {
        const text = (lines[i] ?? "").trim().replace(/^[-*+]\s+/, "");
        items.push(parseSafeInlines(text));
        i += 1;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: SafeInlineNode[][] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? "").trim())) {
        const text = (lines[i] ?? "").trim().replace(/^\d+\.\s+/, "");
        items.push(parseSafeInlines(text));
        i += 1;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const curr = (lines[i] ?? "").trim();
      if (
        !curr ||
        curr.startsWith("```") ||
        /^#{1,3}\s+/.test(curr) ||
        curr.startsWith(">") ||
        /^[-*+]\s+/.test(curr) ||
        /^\d+\.\s+/.test(curr)
      ) {
        break;
      }
      paraLines.push(curr);
      i += 1;
    }
    blocks.push({ type: "paragraph", inlines: parseSafeInlines(paraLines.join(" ")) });
  }

  return blocks;
}
