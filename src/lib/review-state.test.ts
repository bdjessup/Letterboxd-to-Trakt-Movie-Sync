import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OPTIONS } from "./import-work";
import { buildPlan, buildRequests } from "./plan";
import {
  emptyReview,
  matchFilm,
  type ReviewState,
  restoreReview,
  saveImportReview,
  saveReview,
  selectFilms,
} from "./review-state";
import { load, removeAll, save } from "./storage";
import type { LetterboxdImport, Resolution, TraktMovieRef } from "./types";

const film = { key: "film|2001", title: "Film", year: 2001 };
const imported: LetterboxdImport = {
  sourceName: "export.zip",
  importedAt: "2025-03-01T12:00:00.000Z",
  films: { [film.key]: film },
  diary: [],
  ratings: {},
  watchlist: { [film.key]: { date: null } },
  watched: {},
};
const first: TraktMovieRef = { trakt: 41, slug: "film-41", title: film.title, year: film.year };
const correction: TraktMovieRef = { ...first, trakt: 82, slug: "film-82" };
const likely: Resolution = { status: "matched", movie: first, confidence: "likely" };
const initial: ReviewState = { resolutions: { [film.key]: likely }, decisions: {} };

function watchlistRequests(review: ReviewState) {
  const plan = buildPlan(
    imported,
    review.resolutions,
    { plays: {}, ratings: {}, watchlist: {} },
    DEFAULT_OPTIONS,
    "UTC",
    review.decisions,
  );
  return buildRequests(plan).watchlist;
}

describe("saved Review decisions", () => {
  beforeEach(async () => {
    await removeAll();
  });

  it("restores the manual match and its approval together after an immediate reload", async () => {
    await saveImportReview(imported, initial);
    const before = await restoreReview();
    const saving = saveReview(imported, before.review, {
      kind: "manual",
      key: film.key,
      movie: correction,
    });
    const after = await restoreReview();
    await saving;
    expect(after.review.resolutions[film.key]).toEqual({
      status: "matched",
      movie: correction,
      confidence: "manual",
    });
    expect(watchlistRequests(after.review)).toEqual([{ trakt: 82 }]);
  });

  it("restores explicit approval only for the selected Trakt movie", async () => {
    await saveImportReview(imported, selectFilms(initial, [film.key], true));
    const restored = await restoreReview();
    expect(watchlistRequests(restored.review)).toEqual([{ trakt: 41 }]);

    await saveReview(imported, restored.review, {
      kind: "compare",
      resolutions: { [film.key]: { status: "matched", movie: correction, confidence: "exact" } },
    });
    expect(watchlistRequests((await restoreReview()).review)).toEqual([]);
  });

  it("keeps explicit deselection across Compare and clears it when loading a different export", async () => {
    const deselected = selectFilms(matchFilm(initial, film.key, correction), [film.key], false);
    await saveImportReview(imported, deselected);
    const restored = await restoreReview();
    expect(watchlistRequests(restored.review)).toEqual([]);

    await saveImportReview(null, { ...restored.review, decisions: {} });
    const restarted = await restoreReview();
    expect(restarted.imported).toBeNull();
    const followingImport = { ...imported, importedAt: "2025-03-02T12:00:00.000Z" };
    await saveImportReview(followingImport, restarted.review);
    const next = await restoreReview();
    expect(next.imported).toEqual(followingImport);
    expect(watchlistRequests(next.review)).toEqual([{ trakt: 82 }]);

    await removeAll();
    expect(await restoreReview()).toEqual({ imported: null, review: emptyReview() });
  });

  it("rolls back the import if the Review write fails", async () => {
    const review = matchFilm(initial, film.key, correction);
    await saveImportReview(imported, review);
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (key === "review") throw new DOMException("Cannot clone checkpoint", "DataCloneError");
      return put.call(this, value, key);
    });
    await saveImportReview(null, emptyReview());
    spy.mockRestore();
    expect(await restoreReview()).toEqual({ imported, review });
  });

  it("retains the previous checkpoint if a manual correction transaction aborts", async () => {
    await saveImportReview(imported, initial);
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const request = put.call(this, value, key);
      if (key === "review") request.addEventListener("success", () => this.transaction.abort());
      return request;
    });
    const edited = matchFilm(initial, film.key, correction);
    await saveReview(imported, initial, { kind: "manual", key: film.key, movie: correction });
    spy.mockRestore();

    expect(watchlistRequests(edited)).toEqual([{ trakt: 82 }]);
    expect((await restoreReview()).review).toEqual(initial);
    expect(watchlistRequests((await restoreReview()).review)).toEqual([]);
  });

  it("retains v2 imports, options, manual matches and deselection without inheriting approval", async () => {
    const manual = matchFilm(initial, film.key, correction).resolutions[film.key];
    const options = { ...DEFAULT_OPTIONS, history: false };
    await save("import", imported);
    await save("options", options);
    await save("resolutions", { [film.key]: manual, automatic: likely });
    await save("selection", { [film.key]: true });
    const restored = await restoreReview();
    expect(restored).toEqual({
      imported,
      review: { resolutions: { [film.key]: manual }, decisions: { [film.key]: false } },
    });
    expect(watchlistRequests(restored.review)).toEqual([]);
    expect(await load("options")).toEqual(options);

    await save("selection", { [film.key]: false });
    expect((await restoreReview()).review.decisions).toEqual({ [film.key]: false });
  });

  it("merges a late Compare batch without replacing a manual edit from another tab", async () => {
    await saveImportReview(imported, initial);
    const comparing = await restoreReview();
    const reviewing = await restoreReview();

    await saveReview(imported, reviewing.review, {
      kind: "manual",
      key: film.key,
      movie: correction,
    });
    await saveReview(imported, comparing.review, {
      kind: "compare",
      resolutions: { [film.key]: likely, other: likely },
    });

    const restored = await restoreReview();
    expect(restored.review.resolutions.other).toEqual(likely);
    expect(restored.review.decisions[film.key]).toBe(82);
    expect(watchlistRequests(restored.review)).toEqual([{ trakt: 82 }]);

    await saveReview(imported, comparing.review, {
      kind: "selection",
      decisions: { [film.key]: 41 },
    });
    expect((await restoreReview()).review.decisions[film.key]).toBe(82);
  });

  it("ignores a late checkpoint after another tab replaces or forgets the import", async () => {
    await saveImportReview(imported, initial);
    const comparing = await restoreReview();
    const lateChange = { kind: "compare", resolutions: { other: likely } } as const;
    const followingImport = { ...imported, importedAt: "2025-03-02T12:00:00.000Z" };
    await saveImportReview(followingImport, initial);
    await saveReview(imported, comparing.review, lateChange);
    expect(await restoreReview()).toEqual({ imported: followingImport, review: initial });

    await removeAll();
    await saveReview(imported, comparing.review, lateChange);
    await saveImportReview(null, comparing.review, imported);
    expect(await restoreReview()).toEqual({ imported: null, review: emptyReview() });
  });

  it("keeps a concurrent manual correction and its approval when the same diary is refreshed", async () => {
    const feed = { ...imported, feed: { username: "movie_fan", traktAccount: "viewer" } };
    await saveImportReview(feed, initial);
    const refreshing = await restoreReview();
    await saveReview(feed, initial, { kind: "manual", key: film.key, movie: correction });
    const newer = { ...feed, importedAt: "2025-03-03T12:00:00.000Z" };
    await saveImportReview(newer, refreshing.review, feed);
    expect(await restoreReview()).toEqual({
      imported: newer,
      review: matchFilm(initial, film.key, correction),
    });
  });

  it("keeps another tab's new approval when an in-flight Compare found a different movie", async () => {
    await saveImportReview(imported, initial);
    const comparing = await restoreReview();
    const reviewing = await restoreReview();
    await saveReview(imported, reviewing.review, {
      kind: "selection",
      decisions: { [film.key]: 41 },
    });
    await saveReview(imported, comparing.review, {
      kind: "compare",
      resolutions: { [film.key]: { status: "matched", confidence: "exact", movie: correction } },
    });
    expect(watchlistRequests((await restoreReview()).review)).toEqual([{ trakt: 41 }]);
  });

  it("lets Review work in memory when IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    vi.resetModules();
    try {
      const unavailable = await import("./review-state");
      const review = unavailable.matchFilm(initial, film.key, correction);
      await unavailable.saveImportReview(imported, review);
      expect(watchlistRequests(review)).toEqual([{ trakt: 82 }]);
      expect(await unavailable.restoreReview()).toEqual({ imported: null, review: emptyReview() });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
