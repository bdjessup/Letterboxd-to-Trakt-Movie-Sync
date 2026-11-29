import { DOMParser, type Element } from "@xmldom/xmldom";
import { isIsoDate } from "@/lib/dates";
import { applyDiaryEntries } from "@/lib/diary";
import { letterboxdUsername } from "@/lib/letterboxd-profile";
import { filmKey } from "@/lib/matching";
import type { LetterboxdImport } from "@/lib/types";

const LETTERBOXD = "https://letterboxd.com";
const TMDB = "https://themoviedb.org";
const MAX_BYTES = 4 * 1024 * 1024;
const UNREADABLE = "Letterboxd didn't return a readable diary feed. Try again or use an export.";

export class FeedError extends Error {
  constructor(
    readonly code: "bad_request" | "unavailable",
    message: string,
  ) {
    super(message);
  }
}

function field(element: Element, name: string, namespace: string | null = null): string {
  return (
    Array.from(element.children)
      .find((child) => child.localName === name && child.namespaceURI === namespace)
      ?.textContent?.trim() ?? ""
  );
}

export function parseDiaryFeed(
  xml: string,
  username: string,
  traktAccount: string,
): LetterboxdImport {
  const unreadable = () => new FeedError("unavailable", UNREADABLE);
  if (/<!DOCTYPE\b/i.test(xml)) throw unreadable();
  let root: Element | null;
  try {
    root = new DOMParser({
      onError: () => {
        throw unreadable();
      },
    }).parseFromString(xml, "application/xml").documentElement;
  } catch {
    throw unreadable();
  }
  const channel = root?.getElementsByTagName("channel").item(0);
  if (
    root?.tagName !== "rss" ||
    !channel ||
    letterboxdUsername(field(channel, "link")) !== username
  ) {
    throw unreadable();
  }

  const imported: LetterboxdImport = {
    sourceName: `@${username} on Letterboxd`,
    importedAt: new Date().toISOString(),
    feed: { username, traktAccount },
    films: {},
    diary: [],
    ratings: {},
    watched: {},
    watchlist: {},
  };
  const seen = new Set<string>();
  for (const item of Array.from(channel.getElementsByTagName("item"))) {
    const title = field(item, "filmTitle", LETTERBOXD);
    const watchedDate = field(item, "watchedDate", LETTERBOXD);
    const id = field(item, "guid") || field(item, "link");
    if (!title || !isIsoDate(watchedDate) || !id || seen.has(id) || field(item, "tvId", TMDB))
      continue;
    seen.add(id);
    const yearValue = Number(field(item, "filmYear", LETTERBOXD));
    const year =
      Number.isInteger(yearValue) && yearValue > 1800 && yearValue < 3000 ? yearValue : null;
    const key = filmKey(title, year);
    imported.films[key] ??= { key, title, year };
    const stars = Number(field(item, "memberRating", LETTERBOXD));
    imported.diary.push({
      id,
      filmKey: key,
      watchedDate,
      rating: stars >= 0.5 && stars <= 5 && Number.isInteger(stars * 2) ? stars : null,
      rewatch: field(item, "rewatch", LETTERBOXD).toLowerCase() === "yes",
    });
  }
  // RSS lists newest first. For two ratings on the same watch date the newer entry wins.
  applyDiaryEntries(imported.diary.reverse(), imported.watched, imported.ratings);
  return imported;
}

async function readFeed(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new FeedError("unavailable", UNREADABLE);
  const decoder = new TextDecoder();
  let bytes = 0;
  let xml = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return xml + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        await reader.cancel();
        throw new FeedError(
          "bad_request",
          "This diary feed is too large. Use a Letterboxd export.",
        );
      }
      xml += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function fetchDiaryFeed(
  profile: unknown,
  traktAccount: string,
): Promise<LetterboxdImport> {
  const username = letterboxdUsername(profile);
  if (!username)
    throw new FeedError(
      "bad_request",
      "Enter a Letterboxd username or a full Letterboxd profile URL.",
    );
  try {
    const response = await fetch(`${LETTERBOXD}/${username}/rss/`, {
      headers: { Accept: "application/rss+xml, application/xml, text/xml" },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404)
      throw new FeedError(
        "bad_request",
        "Letterboxd couldn't find that profile. Check the username.",
      );
    if (!response.ok)
      throw new FeedError(
        "unavailable",
        "Letterboxd couldn't share this diary right now. Try again later or use an export.",
      );
    return parseDiaryFeed(await readFeed(response), username, traktAccount);
  } catch (error) {
    if (error instanceof FeedError) throw error;
    throw new FeedError(
      "unavailable",
      "Couldn't reach Letterboxd. Try again in a moment or use an export.",
    );
  }
}
