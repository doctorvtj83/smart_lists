import { compareArticleNames } from "@/lib/catalog/sort";

/**
 * Name similarity for the „ähnlich: X" badge (spec A9, plan decision 7).
 *
 * Why it exists: the model (or a typo) proposes „Quack" while the catalog holds „Quark". An exact
 * match on the normalised name would create a second, near-duplicate article. The badge lets the
 * user tap through to the existing one instead. It is ONLY a hint, never an automatic merge, so a
 * false positive („Butter"/„Mutter") costs a glance and nothing more.
 */

/**
 * Optimal string alignment distance: the minimum number of insertions, deletions, substitutions
 * and adjacent transpositions to turn `a` into `b`.
 *
 * Why OSA and not plain Levenshtein: a swapped letter pair („Joghurt"/„Jogrhut") is the most common
 * typo and should cost 1, not 2. Why not full Damerau-Levenshtein: OSA is simpler and the
 * difference only shows for exotic edit sequences that do not matter for a badge.
 */
export function osaDistance(a: string, b: string): number {
  // Compare code points, not UTF-16 units, so an emoji or a surrogate pair counts as one character.
  const s = Array.from(a);
  const t = Array.from(b);
  // Dynamic-programming table: d[i][j] = distance between the first i chars of s and first j of t.
  const d: number[][] = Array.from({ length: s.length + 1 }, () => new Array<number>(t.length + 1).fill(0));
  // Turning a prefix into the empty string (or back) costs its length.
  for (let i = 0; i <= s.length; i++) d[i][0] = i;
  for (let j = 0; j <= t.length; j++) d[0][j] = j;
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1, // deletion
        d[i][j - 1] + 1, // insertion
        d[i - 1][j - 1] + cost, // substitution (or match)
      );
      // Adjacent transposition: "ab" vs "ba".
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[s.length][t.length];
}

/**
 * The allowed distance for a pair, derived from the SHORTER name's length (plan decision 7).
 * Short names tolerate nothing („Ei"/„Eis" are different things); long names tolerate two typos.
 */
function thresholdFor(a: string, b: string): number {
  const shorter = Math.min(Array.from(a).length, Array.from(b).length);
  if (shorter <= 4) return 0;
  if (shorter <= 7) return 1;
  return 2;
}

/**
 * True when two ALREADY NORMALISED names are close but not identical.
 * Equal names are an exact catalog match (handled before this is asked), so they are not "similar".
 */
export function isSimilarName(a: string, b: string): boolean {
  if (a === b) return false;
  return osaDistance(a, b) <= thresholdFor(a, b);
}

/**
 * The most similar candidate for a normalised name, or null.
 *
 * Smallest distance wins; ties fall back to the German article order so the answer is stable
 * regardless of the order the catalog was read in (a flaky badge would confuse users and tests).
 */
export function bestSimilar<T extends { name: string; normalizedName: string }>(
  normalized: string,
  candidates: T[],
): T | null {
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    if (!isSimilarName(normalized, candidate.normalizedName)) continue;
    const distance = osaDistance(normalized, candidate.normalizedName);
    if (
      distance < bestDistance ||
      (distance === bestDistance && best !== null && compareArticleNames(candidate.name, best.name) < 0)
    ) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}
