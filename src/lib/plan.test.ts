import { describe, expect, it, vi } from "vitest";
import { DEFAULT_OPTIONS, type PlanOptions, selectImportWork } from "./import-work";
import { filmKey } from "./matching";
import { buildPlan, buildRequests, type FilmPlan, reviewGroup } from "./plan";
import type { LetterboxdImport, Resolution, TraktLibrary } from "./types";

const TZ = "America/Los_Angeles";

function makeImport(partial: Partial<LetterboxdImport> = {}): LetterboxdImport {
  const titles: [string, number][] = [
    ["Heat", 1995],
    ["Dune", 2021],
    ["Past Lives", 2023],
    ["Old Boy", 2003],
    ["Mystery", 2010],
  ];
  const films = Object.fromEntries(
    titles.map(([title, year]) => {
      const key = filmKey(title, year);
      return [key, { key, title, year }];
    }),
  );
  return {
    sourceName: "test.zip",
    importedAt: "2024-01-01T00:00:00.000Z",
    films,
    diary: [],
    ratings: {},
    watchlist: {},
    watched: {},
    ...partial,
  };
}

const HEAT = filmKey("Heat", 1995);
const DUNE = filmKey("Dune", 2021);
const PAST_LIVES = filmKey("Past Lives", 2023);
const OLD_BOY = filmKey("Old Boy", 2003);
const MYSTERY = filmKey("Mystery", 2010);

const heatMatch: Resolution = {
  status: "matched",
  confidence: "exact",
  movie: { trakt: 1, slug: "heat-1995", title: "Heat", year: 1995 },
};

const resolutions: Record<string, Resolution> = {
  [HEAT]: heatMatch,
  [DUNE]: {
    status: "matched",
    confidence: "exact",
    movie: { trakt: 2, slug: "dune-2021", title: "Dune", year: 2021 },
  },
  [PAST_LIVES]: {
    status: "matched",
    confidence: "exact",
    movie: { trakt: 3, slug: "past-lives-2023", title: "Past Lives", year: 2023 },
  },
  [OLD_BOY]: {
    status: "matched",
    confidence: "likely",
    movie: { trakt: 4, slug: "oldboy-2003", title: "Oldboy", year: 2003 },
  },
  [MYSTERY]: { status: "not_found" },
};

const emptyLibrary: TraktLibrary = { plays: {}, ratings: {}, watchlist: {} };

const diary = (
  filmKeyValue: string,
  watchedDate: string,
  id = `${filmKeyValue}@${watchedDate}`,
) => ({
  id,
  filmKey: filmKeyValue,
  watchedDate,
  rating: null,
  rewatch: false,
});

const plan = (imp: LetterboxdImport, library = emptyLibrary, options: Partial<PlanOptions> = {}) =>
  buildPlan(imp, resolutions, library, { ...DEFAULT_OPTIONS, ...options }, TZ);

const find = (films: FilmPlan[], key: string) => {
  const f = films.find((x) => x.film.key === key);
  if (!f) throw new Error(`missing ${key}`);
  return f;
};

describe("history", () => {
  it("adds every diary entry, at local noon", () => {
    const imp = makeImport({ diary: [diary(DUNE, "2024-02-09"), diary(DUNE, "2024-03-01")] });
    const dune = find(plan(imp).films, DUNE);
    expect(dune.status).toBe("sync");
    expect(dune.plays.map((p) => p.watchedAt)).toEqual([
      "2024-02-09T20:00:00.000Z",
      "2024-03-01T20:00:00.000Z",
    ]);
  });

  it("skips entries that already have a play on the same local date", () => {
    const imp = makeImport({ diary: [diary(DUNE, "2024-02-09"), diary(DUNE, "2024-03-01")] });
    // 2024-02-10T05:00Z is the evening of Feb 9 in Los Angeles.
    const library: TraktLibrary = { ...emptyLibrary, plays: { 2: ["2024-02-10T05:00:00.000Z"] } };
    const dune = find(plan(imp, library).films, DUNE);
    expect(dune.playsOnTrakt).toBe(1);
    expect(dune.plays.map((p) => p.date)).toEqual(["2024-03-01"]);
  });

  it("recognizes plays written at UTC midnight by the previous version of this app", () => {
    const imp = makeImport({ diary: [diary(HEAT, "2024-01-01")] });
    const library: TraktLibrary = { ...emptyLibrary, plays: { 1: ["2024-01-01T00:00:00.000Z"] } };
    const heat = find(plan(imp, library).films, HEAT);
    expect(heat.plays).toEqual([]);
    expect(heat.status).toBe("synced");
  });

  it.each([false, true])(
    "covers both dates when midnight is also a local evening (reverse: %s)",
    (reverse) => {
      const imp = makeImport({ diary: [diary(HEAT, "2024-01-01"), diary(HEAT, "2024-01-02")] });
      const plays = ["2024-01-02T00:00:00.000Z", "2024-01-01T20:00:00.000Z"];
      const library = { ...emptyLibrary, plays: { 1: reverse ? plays.toReversed() : plays } };
      const result = plan(imp, library);
      expect(find(result.films, HEAT).playsOnTrakt).toBe(2);
      expect(buildRequests(result).history).toEqual([]);
    },
  );

  it("reassigns multiple midnight plays to cover viewings on consecutive days", () => {
    const imp = makeImport({
      diary: ["02", "03", "04", "01"].map((day) => diary(HEAT, `2024-01-${day}`)),
    });
    const library = {
      ...emptyLibrary,
      plays: {
        1: [
          "2024-01-02T00:00:00.000Z",
          "2024-01-03T00:00:00.000Z",
          "2024-01-04T00:00:00.000Z",
          "2024-01-04T20:00:00.000Z",
        ],
      },
    };
    const result = plan(imp, library);
    expect(find(result.films, HEAT).playsOnTrakt).toBe(4);
    expect(buildRequests(result).history).toEqual([]);
  });

  it("doesn't mistake an evening play for a viewing on the next local day", () => {
    const imp = makeImport({ diary: [diary(HEAT, "2024-01-02")] });
    const library: TraktLibrary = { ...emptyLibrary, plays: { 1: ["2024-01-02T04:00:00.000Z"] } };
    const requests = buildRequests(plan(imp, library));
    expect(requests.history).toEqual([{ trakt: 1, watchedAt: "2024-01-02T20:00:00.000Z" }]);
  });

  it("needs one Trakt play per viewing on the same day", () => {
    const imp = makeImport({
      diary: [diary(HEAT, "2024-01-01", "a"), diary(HEAT, "2024-01-01", "b")],
    });
    const library: TraktLibrary = { ...emptyLibrary, plays: { 1: ["2024-01-01T20:00:00.000Z"] } };
    const heat = find(plan(imp, library).films, HEAT);
    expect(heat.playsOnTrakt).toBe(1);
    expect(heat.plays.map((play) => play.watchedAt)).toEqual(["2024-01-01T20:01:00.000Z"]);
  });

  it("sends distinct same-day diary entries and adds nothing when checked again", () => {
    const imp = makeImport({
      diary: [diary(HEAT, "2024-01-01", "a"), diary(HEAT, "2024-01-01", "b")],
    });
    const requests = buildRequests(plan(imp));
    expect(requests.history).toEqual([
      { trakt: 1, watchedAt: "2024-01-01T20:00:00.000Z" },
      { trakt: 1, watchedAt: "2024-01-01T20:01:00.000Z" },
    ]);
    const library: TraktLibrary = {
      ...emptyLibrary,
      plays: { 1: requests.history.map((item) => item.watchedAt) },
    };
    expect(buildRequests(plan(imp, library)).history).toEqual([]);
  });

  it("reserves distinct minutes and consumes existing plays across film aliases", () => {
    const alias = filmKey("The Heat", 1995);
    const imp = makeImport({
      diary: [diary(HEAT, "2024-01-01", "original"), diary(alias, "2024-01-01", "alias")],
    });
    imp.films[alias] = { key: alias, title: "The Heat", year: 1995 };
    const matches: Record<string, Resolution> = {
      ...resolutions,
      [alias]: {
        status: "matched",
        confidence: "manual",
        movie: { trakt: 1, slug: "heat-1995", title: "Heat", year: 1995 },
      },
    };
    const aliasPlan = (library: TraktLibrary) =>
      buildPlan(imp, matches, library, DEFAULT_OPTIONS, TZ);
    const requests = buildRequests(aliasPlan(emptyLibrary));
    expect(requests.history).toEqual([
      { trakt: 1, watchedAt: "2024-01-01T20:00:00.000Z" },
      { trakt: 1, watchedAt: "2024-01-01T20:01:00.000Z" },
    ]);
    const library: TraktLibrary = {
      ...emptyLibrary,
      plays: { 1: ["2024-01-01T20:00:00.000Z"] },
    };
    expect(buildRequests(aliasPlan(library)).history).toEqual([
      { trakt: 1, watchedAt: "2024-01-01T20:01:00.000Z" },
    ]);
    library.plays[1] = requests.history.map((item) => item.watchedAt);
    expect(buildRequests(aliasPlan(library)).history).toEqual([]);
  });

  it("covers the selected alias on recheck and still offers the distinct unchecked viewing", () => {
    const imp = makeImport({
      diary: [diary(HEAT, "2024-01-01"), diary(OLD_BOY, "2024-01-01")],
    });
    const matches = { ...resolutions, [OLD_BOY]: heatMatch };
    const onlySecond = { [HEAT]: false } as const;
    const first = buildPlan(imp, matches, emptyLibrary, DEFAULT_OPTIONS, TZ, onlySecond);
    const acknowledged = buildRequests(first).history;
    expect(acknowledged).toEqual([{ trakt: 1, watchedAt: "2024-01-01T20:00:00.000Z" }]);

    const library = { ...emptyLibrary, plays: { 1: acknowledged.map((play) => play.watchedAt) } };
    const recheck = buildPlan(imp, matches, library, DEFAULT_OPTIONS, TZ, onlySecond);
    expect(buildRequests(recheck).history).toEqual([]);
    expect(find(recheck.films, OLD_BOY)).toMatchObject({ status: "synced", playsOnTrakt: 1 });
    expect(find(recheck.films, HEAT)).toMatchObject({ status: "sync", playsOnTrakt: 0 });

    const both = buildPlan(imp, matches, library, DEFAULT_OPTIONS, TZ);
    expect(buildRequests(both).history).toEqual([
      { trakt: 1, watchedAt: "2024-01-01T20:01:00.000Z" },
    ]);
  });

  it("prioritizes exact matches over aliases that still need approval", () => {
    const imp = makeImport({
      diary: [diary(OLD_BOY, "2024-01-01"), diary(HEAT, "2024-01-01")],
    });
    const likelyAlias: Resolution = {
      status: "matched",
      confidence: "likely",
      movie: { trakt: 1, slug: "heat-1995", title: "Heat", year: 1995 },
    };
    const library = { ...emptyLibrary, plays: { 1: ["2024-01-01T20:00:00.000Z"] } };
    const result = buildPlan(
      imp,
      { ...resolutions, [OLD_BOY]: likelyAlias },
      library,
      DEFAULT_OPTIONS,
      TZ,
    );
    expect(buildRequests(result).history).toEqual([]);
    expect(find(result.films, HEAT).playsOnTrakt).toBe(1);
    expect(find(result.films, OLD_BOY)).toMatchObject({
      status: "sync",
      needsReview: true,
      playsOnTrakt: 0,
    });
  });

  it("keeps many same-day viewings within their local day when noon onward is occupied", () => {
    const imp = makeImport({
      diary: Array.from({ length: 722 }, (_, i) => diary(HEAT, "2024-01-01", String(i))),
    });
    const requests = buildRequests(plan(imp));
    expect(requests.history).toHaveLength(722);
    expect(requests.history[720]).toEqual({ trakt: 1, watchedAt: "2024-01-01T19:59:00.000Z" });
    expect(new Set(requests.history.map((item) => item.watchedAt)).size).toBe(722);
    expect(requests.history.every((item) => item.watchedAt.endsWith(":00.000Z"))).toBe(true);
  });

  it("uses distinct past minutes for today's entries before local noon", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T17:30:42.000Z"));
    try {
      const imp = makeImport({
        diary: [diary(HEAT, "2024-01-01", "a"), diary(HEAT, "2024-01-01", "b")],
      });
      expect(buildRequests(plan(imp)).history).toEqual([
        { trakt: 1, watchedAt: "2024-01-01T17:30:00.000Z" },
        { trakt: 1, watchedAt: "2024-01-01T17:29:00.000Z" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("only sends one play for repeated copies of the same diary entry", () => {
    const entry = diary(HEAT, "2024-01-01", "same-entry");
    const imp = makeImport({ diary: [entry, entry] });
    expect(buildRequests(plan(imp)).history).toEqual([
      { trakt: 1, watchedAt: "2024-01-01T20:00:00.000Z" },
    ]);
  });

  it("is idempotent: planning again after a sync adds nothing", () => {
    const imp = makeImport({ diary: [diary(DUNE, "2024-02-09"), diary(HEAT, "2023-12-31")] });
    const first = plan(imp);
    const requests = buildRequests(first);
    const library: TraktLibrary = { ...emptyLibrary, plays: {} };
    for (const item of requests.history) {
      library.plays[item.trakt] = [...(library.plays[item.trakt] ?? []), item.watchedAt];
    }
    const second = buildRequests(plan(imp, library));
    expect(second.history).toEqual([]);
  });

  it("can skip films that already have any play", () => {
    const imp = makeImport({ diary: [diary(DUNE, "2024-02-09")] });
    const library: TraktLibrary = { ...emptyLibrary, plays: { 2: ["2021-10-22T20:00:00.000Z"] } };
    expect(find(plan(imp, library).films, DUNE).plays).toHaveLength(1);
    expect(find(plan(imp, library, { skipWatchedFilms: true }).films, DUNE).plays).toHaveLength(0);
  });

  it("only adds undated films when asked, and only if Trakt has no plays", () => {
    const imp = makeImport({
      watched: { [HEAT]: { date: "2020-05-05" }, [DUNE]: { date: "2022-01-01" } },
    });
    expect(plan(imp).films).toHaveLength(0);
    const library: TraktLibrary = { ...emptyLibrary, plays: { 2: ["2021-10-22T20:00:00.000Z"] } };
    const p = plan(imp, library, { undated: true });
    expect(find(p.films, HEAT).plays).toEqual([
      { diaryId: null, date: "2020-05-05", watchedAt: "2020-05-05T19:00:00.000Z", undated: true },
    ]);
    expect(find(p.films, DUNE).status).toBe("synced");
  });

  it("keeps the undated alias available when only the diary alias is selected", () => {
    const imp = makeImport({
      diary: [diary(HEAT, "2024-01-01")],
      watched: { [OLD_BOY]: { date: "2024-01-01" } },
    });
    const matches = { ...resolutions, [OLD_BOY]: heatMatch };
    const options = { ...DEFAULT_OPTIONS, undated: true };
    const onlyDiary = { [OLD_BOY]: false } as const;
    const result = buildPlan(imp, matches, emptyLibrary, options, TZ, onlyDiary);
    expect(find(result.films, OLD_BOY)).toMatchObject({ status: "sync", playsOnTrakt: 0 });
    expect(buildRequests(result).history).toEqual([
      { trakt: 1, watchedAt: "2024-01-01T20:00:00.000Z" },
    ]);

    const both = buildPlan(imp, matches, emptyLibrary, options, TZ);
    expect(buildRequests(both).history).toEqual([
      { trakt: 1, watchedAt: "2024-01-01T20:00:00.000Z" },
    ]);
  });

  it("ignores future dates", () => {
    const imp = makeImport({ diary: [diary(DUNE, "2999-01-01")] });
    expect(find(plan(imp).films, DUNE).plays).toEqual([]);
  });
});

describe("ratings", () => {
  const imp = makeImport({
    ratings: {
      [HEAT]: { rating: 5, date: "2023-05-01" },
      [DUNE]: { rating: 3.5, date: null },
      [PAST_LIVES]: { rating: 4, date: "2024-01-01" },
    },
  });
  const library: TraktLibrary = { ...emptyLibrary, ratings: { 1: 10, 2: 6 } };

  it("adds missing ratings and leaves matching ones alone", () => {
    const p = plan(imp, library);
    expect(find(p.films, HEAT).ratingStatus).toBe("same");
    expect(find(p.films, PAST_LIVES).ratingStatus).toBe("add");
    expect(find(p.films, PAST_LIVES).rating).toMatchObject({ value: 8, stars: 4 });
  });

  it("reports conflicts without overwriting by default", () => {
    const p = plan(imp, library);
    const dune = find(p.films, DUNE);
    expect(dune.ratingStatus).toBe("conflict");
    expect(dune.status).toBe("synced");
    expect(p.counts.ratingConflicts).toBe(1);
    expect(buildRequests(p).ratings.map((r) => r.trakt)).toEqual([3]);
  });

  it("overwrites conflicts when asked", () => {
    const p = plan(imp, library, { overwriteRatings: true });
    const dune = find(p.films, DUNE);
    expect(dune.ratingStatus).toBe("overwrite");
    expect(dune.rating?.previous).toBe(6);
    expect(buildRequests(p).ratings).toContainEqual({
      trakt: 2,
      rating: 7,
      ratedAt: undefined,
    });
  });
});

describe("watchlist", () => {
  it("adds films not already on the watchlist or watched", () => {
    const imp = makeImport({
      watchlist: { [HEAT]: { date: null }, [DUNE]: { date: null }, [PAST_LIVES]: { date: null } },
    });
    const library: TraktLibrary = {
      plays: { 1: ["2020-01-01T00:00:00.000Z"] },
      ratings: {},
      watchlist: { 2: true },
    };
    const p = plan(imp, library);
    expect(find(p.films, HEAT).watchlistStatus).toBe("watched");
    expect(find(p.films, DUNE).watchlistStatus).toBe("present");
    expect(find(p.films, PAST_LIVES).watchlistStatus).toBe("add");
  });
});

describe("review groups and selection", () => {
  const imp = makeImport({
    diary: [diary(HEAT, "2024-01-01"), diary(OLD_BOY, "2024-01-02"), diary(MYSTERY, "2024-01-03")],
  });
  const p = plan(imp);

  it("groups films for review", () => {
    expect(reviewGroup(find(p.films, HEAT))).toBe("to_sync");
    expect(reviewGroup(find(p.films, OLD_BOY))).toBe("review");
    expect(reviewGroup(find(p.films, MYSTERY))).toBe("not_found");
    expect(p.counts).toMatchObject({ toSync: 1, review: 1, notFound: 1, upToDate: 0 });
  });

  it("leaves likely matches out until the user confirms them", () => {
    expect(buildRequests(p).history.map((h) => h.trakt)).toEqual([1]);
    expect(
      buildRequests(
        buildPlan(imp, resolutions, emptyLibrary, DEFAULT_OPTIONS, TZ, { [OLD_BOY]: 4 }),
      )
        .history.map((h) => h.trakt)
        .sort(),
    ).toEqual([1, 4]);
  });

  it("marks films without a resolution as unresolved", () => {
    const unresolved = buildPlan(imp, {}, emptyLibrary, DEFAULT_OPTIONS, TZ, { [HEAT]: 1 });
    expect(unresolved.films.every((f) => f.status === "unresolved")).toBe(true);
    expect(buildRequests(unresolved).history).toEqual([]);
  });
});

describe("selectImportWork", () => {
  it("only includes films relevant to the chosen options", () => {
    const imp = makeImport({
      diary: [diary(HEAT, "2024-01-01")],
      ratings: { [DUNE]: { rating: 4, date: null } },
      watchlist: { [PAST_LIVES]: { date: null } },
      watched: { [OLD_BOY]: { date: "2020-01-01" } },
    });
    const keys = (o: Partial<PlanOptions>) =>
      selectImportWork(imp, { ...DEFAULT_OPTIONS, ...o })
        .films.map((f) => f.key)
        .sort();
    expect(keys({})).toEqual([DUNE, HEAT, PAST_LIVES].sort());
    expect(keys({ undated: true })).toEqual([DUNE, HEAT, OLD_BOY, PAST_LIVES].sort());
    expect(keys({ ratings: false, watchlist: false })).toEqual([HEAT]);
  });
});
