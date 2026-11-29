import { filmKey, indexExactIdentities } from "./matching";
import type { Film, Resolution, TraktMovieRef } from "./types";

/** Reuse exact library identities and carry conflicting evidence into catalog searches. */
export function resolveFromLibrary(
  films: Film[],
  movies: TraktMovieRef[],
  cached: Record<string, Resolution> = {},
) {
  const identities = indexExactIdentities(movies);

  const resolutions: Record<string, Resolution> = {};
  const conflicts = new Map<string, TraktMovieRef>();
  for (const film of films) {
    if (film.year === null) continue;
    const match = identities.get(filmKey(film.title, film.year));
    if (!match) continue;
    const previous = cached[film.key];
    if (previous?.status === "matched" && previous.confidence !== "exact") continue;
    if (
      match.confidence === "likely" ||
      (previous?.status === "matched" && match.movie.trakt !== previous.movie.trakt)
    ) {
      conflicts.set(film.key, previous?.status === "matched" ? previous.movie : match.movie);
      if (previous?.status === "matched") {
        resolutions[film.key] = { ...previous, confidence: "likely" };
      }
    } else if (previous?.status !== "matched") {
      resolutions[film.key] = { status: "matched", ...match };
    }
  }
  return { resolutions, conflicts };
}
