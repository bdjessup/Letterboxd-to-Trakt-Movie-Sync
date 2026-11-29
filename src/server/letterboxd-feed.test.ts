import { describe, expect, it, vi } from "vitest";
import { hasDiaryGap } from "@/lib/diary";
import { DEFAULT_OPTIONS } from "@/lib/import-work";
import { buildPlan, buildRequests } from "@/lib/plan";
import type { Resolution, TraktLibrary } from "@/lib/types";
import { fetchDiaryFeed, parseDiaryFeed } from "./letterboxd-feed";

const profile = "film_fan";
const account = "trakt-viewer";
const rss = (items: string) => `<?xml version="1.0"?>
<rss version="2.0" xmlns:lb="https://letterboxd.com" xmlns:tmdb="https://themoviedb.org">
  <channel><link>https://letterboxd.com/film_fan/</link>${items}</channel>
</rss>`;

function viewing(id: string, date: string, stars: string, extra = "") {
  return `<item><guid>${id}</guid><lb:filmTitle>Me &amp; You</lb:filmTitle><lb:filmYear>2012</lb:filmYear>
    <lb:watchedDate>${date}</lb:watchedDate><lb:memberRating>${stars}</lb:memberRating>${extra}
    <description><![CDATA[<p>A review.</p>]]></description></item>`;
}

describe("public Letterboxd diaries", () => {
  it("detects a missing feed window by entry ID even when the newer entry is backdated", () => {
    const old = viewing("old", "2025-03-01", "4");
    const fresh = viewing("new", "2025-01-01", "4");
    const snapshot = (items: string) => parseDiaryFeed(rss(items), profile, account);
    expect(hasDiaryGap(snapshot(old), snapshot(fresh + old))).toBe(false);
    expect(hasDiaryGap(snapshot(old), snapshot(fresh))).toBe(true);
    expect(hasDiaryGap(snapshot(""), snapshot(fresh))).toBe(false);
  });
  it("uses watch dates, keeps distinct same-day rewatches and ignores duplicate feed items, lists and TV", () => {
    const recent = viewing("second", "2025-09-18", "4.5", "<lb:rewatch>Yes</lb:rewatch>");
    const xml = rss(
      recent +
        recent +
        viewing("first", "2025-09-18", "3") +
        viewing("old", "2025-02-01", "5") +
        viewing("tv", "2025-09-19", "4", "<tmdb:tvId>12</tmdb:tvId>") +
        viewing("review", "", "2", "<pubDate>Fri, 19 Sep 2025 12:00:00 GMT</pubDate>") +
        "<item><title>A list</title><guid>list</guid></item>",
    );
    const result = parseDiaryFeed(xml, profile, account);
    expect(result.feed).toEqual({ username: profile, traktAccount: account });
    expect(Object.values(result.films)).toEqual([
      { key: "me and you|2012", title: "Me & You", year: 2012 },
    ]);
    expect(result.diary.map(({ id, rewatch }) => [id, rewatch])).toEqual([
      ["old", false],
      ["first", false],
      ["second", true],
    ]);
    expect(result.ratings["me and you|2012"]).toEqual({ rating: 4.5, date: "2025-09-18" });
    expect(result.watchlist).toEqual({});
  });

  it("accepts a valid empty profile and skips invalid dates or ratings without creating a play from publication time", () => {
    expect(parseDiaryFeed(rss(""), profile, account).diary).toEqual([]);
    const result = parseDiaryFeed(
      rss(viewing("bad-date", "2025-02-30", "4") + viewing("unrated", "2025-02-28", "9")),
      profile,
      account,
    );
    expect(result.diary).toHaveLength(1);
    expect(result.diary[0]?.rating).toBeNull();
    expect(result.ratings).toEqual({});
  });

  it.each(["<html/>", "<rss><channel>", rss("").replace("film_fan/", "different/")])(
    "rejects unreadable or unrelated feeds",
    (xml) => {
      expect(() => parseDiaryFeed(xml, profile, account)).toThrow("readable diary feed");
    },
  );

  it("fetches fresh entries on consecutive checks and proposes only missing plays and ratings", async () => {
    const first = viewing("first", "2025-04-03", "4");
    const both = rss(viewing("rewatch", "2025-04-03", "4", "<lb:rewatch>Yes</lb:rewatch>") + first);
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(rss(first)))
      .mockResolvedValueOnce(new Response(both))
      .mockResolvedValueOnce(new Response(both));
    const library: TraktLibrary = { plays: {}, ratings: {}, watchlist: {} };
    const matches: Record<string, Resolution> = {
      "me and you|2012": {
        status: "matched",
        confidence: "exact",
        movie: { trakt: 10, slug: "me-and-you", title: "Me & You", year: 2012 },
      },
    };
    const check = async (input: string) =>
      buildRequests(
        buildPlan(await fetchDiaryFeed(input, account), matches, library, DEFAULT_OPTIONS, "UTC"),
      );
    const initial = await check("https://letterboxd.com/Film_Fan/rss/");
    expect(initial.history).toHaveLength(1);
    expect(initial.ratings[0]?.rating).toBe(8);
    library.plays[10] = initial.history.map((play) => play.watchedAt);
    library.ratings[10] = 8;
    const next = await check("@Film_Fan");
    expect(next.history).toHaveLength(1);
    expect(next.ratings).toEqual([]);
    library.plays[10].push(...next.history.map((play) => play.watchedAt));
    expect(await check(profile)).toEqual({ history: [], ratings: [], watchlist: [] });
    for (const [url, init] of fetch.mock.calls) {
      expect(url).toBe("https://letterboxd.com/film_fan/rss/");
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
    }
  });

  it("rejects non-profile input before fetching", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    for (const input of [
      "",
      "https://example.org/profile",
      "https://letterboxd.com/film/heat/",
      null,
    ]) {
      await expect(fetchDiaryFeed(input, account)).rejects.toMatchObject({ code: "bad_request" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [404, "bad_request"],
    [302, "unavailable"],
    [429, "unavailable"],
    [503, "unavailable"],
  ])("gives a recoverable error for HTTP %i", async (status, code) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: Number(status) }));
    await expect(fetchDiaryFeed(profile, account)).rejects.toMatchObject({ code });
  });

  it("bounds the response even when no length is advertised", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array(4 * 1024 * 1024 + 1)),
    );
    await expect(fetchDiaryFeed(profile, account)).rejects.toThrow("too large");
  });
});
