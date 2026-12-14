export type PaletteGroup = "recent" | "focused" | "navigate" | "actions" | "search";

export interface PaletteCommandItem {
  id: string;
  group: Exclude<PaletteGroup, "recent">;
  title: string;
  subtitle?: string;
  shortcut?: string;
  aliases: readonly string[];
  keywords: readonly string[];
}

export const PALETTE_RECENTS_LIMIT = 6;

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Computes a subsequence fuzzy score (> 0 if every query char appears in order).
 * Prefers contiguous matches and word-boundary hits.
 */
function fuzzySubsequenceScore(query: string, target: string): number {
  if (!query || !target) return 0;
  let qi = 0;
  let score = 0;
  let consecutive = 0;

  for (let ti = 0; ti < target.length && qi < query.length; ti += 1) {
    if (target[ti] === query[qi]) {
      consecutive += 1;
      const isBoundary =
        ti === 0 ||
        target[ti - 1] === " " ||
        target[ti - 1] === "-" ||
        target[ti - 1] === "." ||
        target[ti - 1] === "/";
      score += 10 + consecutive * 4 + (isBoundary ? 12 : 0);
      qi += 1;
    } else {
      consecutive = 0;
    }
  }

  if (qi < query.length) return 0;
  // Slightly prefer shorter, tighter matches
  return Math.max(1, score - Math.floor((target.length - query.length) * 0.25));
}

export function scorePaletteItem(item: PaletteCommandItem, rawQuery: string): number {
  const query = normalize(rawQuery);
  if (!query) return 1;

  const title = normalize(item.title);
  const subtitle = normalize(item.subtitle ?? "");

  // 1. Exact alias hit (highest priority: cf, upsolve, hk, ics, snooze)
  for (const alias of item.aliases) {
    const normAlias = normalize(alias);
    if (normAlias === query) {
      return item.group === "focused" ? 1200 : 1000;
    }
    if (normAlias.startsWith(query)) {
      return item.group === "focused" ? 950 : 850;
    }
  }

  // 2. Title prefix or substring match
  if (title === query) return 900;
  if (title.startsWith(query)) return 750;
  if (title.includes(query)) return 600;

  // 3. Keyword exact / prefix / substring match (tags, verbs, contest ids)
  let bestKeyword = 0;
  for (const kw of item.keywords) {
    const normKw = normalize(kw);
    if (normKw === query) {
      bestKeyword = Math.max(bestKeyword, 580);
    } else if (normKw.startsWith(query)) {
      bestKeyword = Math.max(bestKeyword, 500);
    } else if (normKw.includes(query)) {
      bestKeyword = Math.max(bestKeyword, 420);
    }
  }
  if (bestKeyword > 0) return bestKeyword;

  // 4. Subtitle substring match
  if (subtitle.includes(query)) return 360;

  // 5. Fuzzy subsequence across title + subtitle + keywords
  const titleFuzzy = fuzzySubsequenceScore(query, title);
  if (titleFuzzy > 0) return 200 + Math.min(150, titleFuzzy);

  const combined = `${title} ${subtitle} ${item.keywords.map(normalize).join(" ")}`;
  const combinedFuzzy = fuzzySubsequenceScore(query, combined);
  if (combinedFuzzy > 0) return 100 + Math.min(90, combinedFuzzy);

  return 0;
}

export function filterAndRankPaletteItems<T extends PaletteCommandItem>(
  items: readonly T[],
  rawQuery: string,
  recentIds: readonly string[],
): T[] {
  const query = normalize(rawQuery);
  const recentRank = new Map<string, number>();
  recentIds.forEach((id, idx) => {
    if (!recentRank.has(id)) recentRank.set(id, idx);
  });

  if (!query) {
    // Empty query: recent items come first in recency order, then remaining items in stable order.
    const recents: T[] = [];
    const rest: T[] = [];
    for (const item of items) {
      if (recentRank.has(item.id)) {
        recents.push(item);
      } else {
        rest.push(item);
      }
    }
    recents.sort((a, b) => (recentRank.get(a.id) ?? 999) - (recentRank.get(b.id) ?? 999));
    return [...recents, ...rest];
  }

  const scored: Array<{ item: T; score: number; recentBoost: number; order: number }> = [];
  items.forEach((item, idx) => {
    const score = scorePaletteItem(item, query);
    if (score > 0) {
      const recIdx = recentRank.get(item.id);
      const recentBoost = recIdx !== undefined ? Math.max(1, 30 - recIdx * 4) : 0;
      scored.push({ item, score, recentBoost, order: idx });
    }
  });

  scored.sort((a, b) => {
    const totalDiff = b.score + b.recentBoost - (a.score + a.recentBoost);
    if (totalDiff !== 0) return totalDiff;
    return a.order - b.order;
  });

  return scored.map((entry) => entry.item);
}

export function recordRecentPaletteId(
  current: readonly string[],
  id: string,
  limit: number = PALETTE_RECENTS_LIMIT,
): string[] {
  const next = [id, ...current.filter((entry) => entry !== id)];
  return next.slice(0, Math.max(1, limit));
}
