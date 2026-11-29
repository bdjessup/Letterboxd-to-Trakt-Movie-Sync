import type { MatchConfidence, TraktMovieRef } from "./types";

/** Lowercase, strip accents and punctuation, and spell out "&" so titles compare loosely. */
export function normalizeTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const LEADING_ARTICLE = /^(the|a|an|le|la|les|el|los|las|il|der|die|das) /;

function withoutArticle(normalized: string): string {
  return normalized.replace(LEADING_ARTICLE, "");
}

export function filmKey(title: string, year: number | null): string {
  return `${normalizeTitle(title)}|${year ?? ""}`;
}

/** Sørensen–Dice similarity of character bigrams, 0–1. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    bigrams.set(g, (bigrams.get(g) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const n = bigrams.get(g) ?? 0;
    if (n > 0) {
      bigrams.set(g, n - 1);
      overlap++;
    }
  }
  return (2 * overlap) / (a.length + b.length - 2);
}

function titleScore(wanted: string, candidate: string): number {
  const a = normalizeTitle(wanted);
  const b = normalizeTitle(candidate);
  if (a === b) return 1;
  if (withoutArticle(a) === withoutArticle(b)) return 0.97;
  return similarity(withoutArticle(a), withoutArticle(b));
}

export interface Match {
  movie: TraktMovieRef;
  confidence: Exclude<MatchConfidence, "manual">;
}

/** A known title/year identifies an exact match only when it names one distinct Trakt ID. */
export function indexExactIdentities(movies: TraktMovieRef[]): Map<string, Match> {
  const identities = new Map<string, Match>();
  for (const movie of movies) {
    if (movie.year === null) continue;
    const key = filmKey(movie.title, movie.year);
    if (key.startsWith("|")) continue; // No title remains after normalization.
    const existing = identities.get(key);
    if (!existing) identities.set(key, { movie, confidence: "exact" });
    else if (existing.movie.trakt !== movie.trakt)
      identities.set(key, { ...existing, confidence: "likely" });
  }
  return identities;
}

/**
 * Choose the Trakt movie that best matches a Letterboxd title and year.
 *
 * "exact" means the titles match (ignoring case, accents and punctuation) and the year
 * is known and the same, with one distinct Trakt ID. "likely" covers collisions,
 * off-by-one years, near-identical titles, and the top hit for the exact year when
 * display titles differ (often translations). Show likely matches for review.
 */
export function pickBestMatch(
  title: string,
  year: number | null,
  results: TraktMovieRef[],
  { yearFiltered = false }: { yearFiltered?: boolean } = {},
): Match | null {
  const identity =
    year === null ? undefined : indexExactIdentities(results).get(filmKey(title, year));
  if (identity) return identity;

  let best: { movie: TraktMovieRef; score: number } | null = null;

  for (const [rank, movie] of results.entries()) {
    const t = titleScore(title, movie.title);
    const yearDelta = year != null && movie.year != null ? Math.abs(year - movie.year) : null;
    const sameYear = yearDelta === 0 || (year == null && movie.year == null);
    const closeYear = yearDelta != null && yearDelta <= 1;

    let score = 0;
    if (t >= 0.97 && (sameYear || closeYear || year == null)) {
      score = 2.5;
    } else if (t >= 0.8 && (sameYear || closeYear)) {
      score = 2 + t / 10;
    } else if (rank === 0 && sameYear && yearFiltered) {
      // Trakt also searches translations and aliases, so its top hit for the
      // right year is usually right even when the display title differs.
      score = 1;
    }
    score -= rank * 0.001;
    if (score > 0 && (!best || score > best.score)) best = { movie, score };
  }

  if (!best) return null;
  return { movie: best.movie, confidence: "likely" };
}

/** Letterboxd half-stars (0.5–5) → Trakt hearts (1–10). */
export function toTraktRating(stars: number): number {
  return Math.min(10, Math.max(1, Math.round(stars * 2)));
}
