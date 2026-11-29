import { describe, expect, it } from "vitest";
import { resolveFromLibrary } from "./library-matches";
import { filmKey } from "./matching";
import type { Film, TraktMovieRef } from "./types";

const film = (title: string, year: number | null): Film => ({
  key: filmKey(title, year),
  title,
  year,
});

const movie = (trakt: number, title: string, year: number | null): TraktMovieRef => ({
  trakt,
  slug: `movie-${trakt}`,
  title,
  year,
});

describe("resolveFromLibrary", () => {
  it("reuses exact library identities while leaving different releases for search", () => {
    const dune = movie(1, "Dune", 1984);
    expect(
      resolveFromLibrary(
        [film("Dune", 1984), film("Dune", 2021), film("Parasite", 2020)],
        [dune, movie(2, "Parasite", 2019)],
      ).resolutions,
    ).toEqual({ "dune|1984": { status: "matched", movie: dune, confidence: "exact" } });
  });

  it("uses the same title normalization as export matching", () => {
    const amelie = movie(4, "Amélie!", 2001);
    expect(resolveFromLibrary([film("AMELIE", 2001)], [amelie]).resolutions).toEqual({
      "amelie|2001": { status: "matched", movie: amelie, confidence: "exact" },
    });
    expect(
      resolveFromLibrary([film("The Thing", 1982)], [movie(5, "Thing", 1982)]).resolutions,
    ).toEqual({});
  });

  it("does not infer an exact identity when either year is unknown", () => {
    expect(
      resolveFromLibrary(
        [film("Dune", null), film("Unknown", 2000), film("Untitled", null)],
        [movie(1, "Dune", 1984), movie(2, "Unknown", null), movie(3, "Untitled", null)],
      ).resolutions,
    ).toEqual({});
  });

  it("accepts repeated library entries for the same movie", () => {
    const heat = movie(6, "Heat", 1995);
    expect(resolveFromLibrary([film("Heat", 1995)], [heat, { ...heat }, heat]).resolutions).toEqual(
      {
        "heat|1995": { status: "matched", movie: heat, confidence: "exact" },
      },
    );
  });

  it("leaves same-title same-year collisions unresolved regardless of duplicate ordering", () => {
    const one = movie(1, "The Same Film", 2001);
    const two = movie(2, "The Same Film", 2001);
    const wanted = [film("The Same Film", 2001)];
    for (const movies of [
      [one, two, one],
      [two, one, two],
    ]) {
      const { resolutions, conflicts } = resolveFromLibrary(wanted, movies);
      expect(resolutions).toEqual({});
      expect(conflicts.get("the same film|2001")).toEqual(movies[0]);
    }
  });

  it("does not erase a collision when a movie has another title or year snapshot", () => {
    const original = movie(1, "Heat", 1995);
    const collision = movie(2, "Heat", 1995);
    const changed = movie(1, "Heat", 1996);
    for (const movies of [
      [original, collision, changed],
      [changed, collision, original],
    ]) {
      const { resolutions, conflicts } = resolveFromLibrary([film("Heat", 1995)], movies);
      expect(resolutions).toEqual({});
      expect(conflicts.has("heat|1995")).toBe(true);
    }
  });

  it("sets aside a cached automatic exact match that conflicts with library evidence", () => {
    const wanted = film("Heat", 1995);
    const one = movie(1, "Heat", 1995);
    const two = movie(2, "Heat", 1995);
    expect(
      resolveFromLibrary([wanted], [two], {
        [wanted.key]: { status: "matched", movie: one, confidence: "exact" },
      }),
    ).toEqual({
      resolutions: { [wanted.key]: { status: "matched", movie: one, confidence: "likely" } },
      conflicts: new Map([[wanted.key, one]]),
    });
    expect(
      resolveFromLibrary([wanted], [one, two], {
        [wanted.key]: { status: "matched", movie: one, confidence: "manual" },
      }),
    ).toEqual({ resolutions: {}, conflicts: new Map() });
  });
});
