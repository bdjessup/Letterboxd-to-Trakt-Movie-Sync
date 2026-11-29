import { afterEach, expect, it, vi } from "vitest";
import { resolveBatch } from "@/server/resolve";
import { validateFilmQueries } from "@/server/validate";
import { compareImport } from "./compare-import";
import { DEFAULT_OPTIONS } from "./import-work";
import { buildImport } from "./letterboxd";
import { buildPlan, buildRequests, reviewGroup } from "./plan";
import type { Resolution } from "./types";

const app = { clientId: "test", apiUrl: "https://api.trakt.tv" };
const imported = buildImport(
  [{ name: "ratings.csv", text: "Name,Year,Rating\nThe Same Film,2001,4" }],
  "ratings.csv",
);
const key = "the same film|2001";
const movie = (trakt: number) => ({
  trakt,
  slug: `film-${trakt}`,
  title: "The Same Film",
  year: 2001,
});

afterEach(() => vi.unstubAllGlobals());

it.each([
  { library: [10, 20], catalog: [10, 20], browserCached: false },
  { library: [20, 10], catalog: [20, 10], browserCached: false },
  { library: [10, 20], catalog: [20], browserCached: true },
  { library: [10, 20], catalog: [], browserCached: false },
])(
  "leaves a collision for review with library $library and catalog $catalog",
  async ({ library, catalog, browserCached }) => {
    const cached = movie(10);
    const found: Record<string, Resolution> = browserCached
      ? { [key]: { status: "matched", confidence: "exact", movie: cached } }
      : {};
    const match = vi.fn(async () => Response.json(cached));
    const put = vi.fn();
    vi.stubGlobal("caches", { default: { match, put } });
    const fetch = vi.fn(async () =>
      Response.json(
        catalog.map((trakt) => ({
          movie: { ...movie(trakt), ids: { trakt } },
        })),
      ),
    );
    vi.stubGlobal("fetch", fetch);

    const account = await compareImport({
      imported,
      options: DEFAULT_OPTIONS,
      signal: new AbortController().signal,
      getResolutions: () => found,
      readPage: async ({ page }) => ({
        ok: true,
        data: { kind: "ratings", page, pageCount: 1, items: [], movies: library.map(movie) },
      }),
      resolve: async (films) => ({
        ok: true,
        data: await resolveBatch(app, "token", validateFilmQueries({ films })),
      }),
      onResolved: (batch) => Object.assign(found, batch),
      onProgress: () => {},
    });

    expect(fetch).toHaveBeenCalled();
    expect(match).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(found[key]).toMatchObject({
      status: "matched",
      confidence: "likely",
      movie: { trakt: catalog[0] ?? library[0] },
    });
    const plan = buildPlan(imported, found, account, DEFAULT_OPTIONS, "UTC");
    expect(plan.films.map(reviewGroup)).toEqual(["review"]);
    expect(buildRequests(plan).ratings).toEqual([]);
  },
);
