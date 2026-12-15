export interface UnfurledPageMetadata {
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function cleanText(raw: string | undefined, maxLen: number): string | null {
  if (!raw) return null;
  const decoded = decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
  if (!decoded) return null;
  return decoded.slice(0, maxLen);
}

function parseAttributes(tagBody: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null = attrRe.exec(tagBody);
  while (match !== null) {
    const key = match[1]?.toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (key) {
      attrs.set(key, value);
    }
    match = attrRe.exec(tagBody);
  }
  return attrs;
}

function resolveSafeHttpUrl(raw: string | undefined, baseUrl: string): string | null {
  if (!raw) return null;
  const trimmed = decodeHtmlEntities(raw).trim();
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    return resolved.toString().slice(0, 2048);
  } catch {
    return null;
  }
}

/**
 * Pure HTML `<head>` metadata extractor (OpenGraph -> Twitter -> `<title>` / `<meta name="description">`).
 * Never executes scripts or parses DOM. Safe to run on untrusted HTML strings.
 */
export function extractPageMetadata(html: string, pageUrl: string): UnfurledPageMetadata {
  // Inspect only up to </head> (or first 128 KB) so body content is never mistaken for head metadata.
  const headEnd = html.search(/<\/head>/i);
  const headChunk = headEnd !== -1 ? html.slice(0, headEnd) : html.slice(0, 131_072);

  const metaByKey = new Map<string, string>();
  const metaTagRe = /<meta\b([^>]{1,4000})>/gi;
  let match: RegExpExecArray | null = metaTagRe.exec(headChunk);
  while (match !== null) {
    const attrs = parseAttributes(match[1] ?? "");
    const key = (attrs.get("property") ?? attrs.get("name") ?? "").trim().toLowerCase();
    const content = attrs.get("content");
    if (key && content !== undefined && !metaByKey.has(key)) {
      metaByKey.set(key, content);
    }
    match = metaTagRe.exec(headChunk);
  }

  const titleTagMatch = /<title\b[^>]*>([\s\S]{1,1000}?)<\/title>/i.exec(headChunk);
  const rawTitle =
    metaByKey.get("og:title") ?? metaByKey.get("twitter:title") ?? titleTagMatch?.[1];
  const rawDescription =
    metaByKey.get("og:description") ??
    metaByKey.get("twitter:description") ??
    metaByKey.get("description");
  const rawImage = metaByKey.get("og:image") ?? metaByKey.get("twitter:image");
  const rawSiteName = metaByKey.get("og:site_name");

  return {
    title: cleanText(rawTitle, 200),
    description: cleanText(rawDescription, 500),
    image: resolveSafeHttpUrl(rawImage, pageUrl),
    siteName: cleanText(rawSiteName, 100),
  };
}
