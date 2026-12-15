import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

/**
 * Lexicographic (ASCII / Postgres COLLATE "C") comparison for fractional index keys.
 */
export function comparePositions(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Generates a fractional index key strictly between `before` and `after`.
 * Pass `null` for `before` to prepend, `null` for `after` to append, or both `null` for an empty column.
 */
export function generatePositionBetween(
  before: string | null | undefined,
  after: string | null | undefined,
): string {
  return generateKeyBetween(before ?? null, after ?? null);
}

/**
 * Generates `count` strictly ascending fractional index keys.
 */
export function generatePositionList(
  count: number,
  before: string | null = null,
  after: string | null = null,
): string[] {
  if (count <= 0) return [];
  return generateNKeysBetween(before, after, count);
}
