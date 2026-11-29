import { localNoonToIso, toLocalDate, toUtcDate } from "./dates";
import type { PlanOptions } from "./import-work";
import type { FilmPlan } from "./plan";
import type { DiaryEntry } from "./types";

const MINUTE_MS = 60_000;

export interface HistoryFilm {
  plan: FilmPlan;
  entries: DiaryEntry[];
  undatedDate: string | null | undefined;
}

interface DateSupply {
  singleDatePlays: number;
  sharedPlays: Map<DateSupply, SharedPlays>;
}

interface SharedPlays {
  remaining: number;
  assigned: Map<DateSupply, number>;
}

interface DateSearch {
  date: DateSupply;
  previous?: { parent: DateSearch; plays: SharedPlays };
}

// A UTC-midnight play can cover either date. Search for a free play by following
// prior assignments that can move to another date.
function takePlay(start: DateSupply): boolean {
  const queue: DateSearch[] = [{ date: start }];
  const visited = new Set([start]);
  for (const node of queue) {
    const { date } = node;
    if (date.singleDatePlays > 0) {
      date.singleDatePlays--;
    } else {
      const free = [...date.sharedPlays.values()].find((plays) => plays.remaining > 0);
      if (!free) {
        for (const [other, plays] of date.sharedPlays) {
          if (!visited.has(other) && (plays.assigned.get(other) ?? 0) > 0) {
            visited.add(other);
            queue.push({ date: other, previous: { parent: node, plays } });
          }
        }
        continue;
      }
      free.remaining--;
      free.assigned.set(date, (free.assigned.get(date) ?? 0) + 1);
    }

    // Move a shared play to each previous date. Every already covered date keeps its count.
    let current = node;
    while (current.previous) {
      const { parent, plays } = current.previous;
      plays.assigned.set(current.date, (plays.assigned.get(current.date) ?? 0) - 1);
      plays.assigned.set(parent.date, (plays.assigned.get(parent.date) ?? 0) + 1);
      current = parent;
    }
    return true;
  }
  return false;
}

function indexPlays(plays: string[], timeZone: string) {
  const occupied = new Set<number>();
  const dates = new Map<string, DateSupply>();

  function getDate(date: string): DateSupply {
    const supply = dates.get(date) ?? { singleDatePlays: 0, sharedPlays: new Map() };
    dates.set(date, supply);
    return supply;
  }

  for (const iso of plays) {
    const timestamp = Date.parse(iso);
    occupied.add(Math.floor(timestamp / MINUTE_MS) * MINUTE_MS);
    const localDate = toLocalDate(iso, timeZone);
    const local = getDate(localDate);
    const legacyDate = timestamp % 86_400_000 === 0 ? toUtcDate(iso) : localDate;
    if (legacyDate === localDate) {
      local.singleDatePlays++;
      continue;
    }
    const legacy = getDate(legacyDate);
    const shared = local.sharedPlays.get(legacy) ?? { remaining: 0, assigned: new Map() };
    shared.remaining++;
    local.sharedPlays.set(legacy, shared);
    legacy.sharedPlays.set(local, shared);
  }

  const exhausted = new Set<string>();
  return {
    occupied,
    take(date: string) {
      const supply = dates.get(date);
      if (!supply || exhausted.has(date)) return false;
      if (supply.singleDatePlays > 0) {
        supply.singleDatePlays--;
        return true;
      }
      if (supply.sharedPlays.size > 0 && takePlay(supply)) return true;
      // Adding more covered entries cannot make a previously failed assignment possible.
      exhausted.add(date);
      return false;
    },
  };
}

/** Trakt deduplicates plays by minute. Prefer noon, capped at now for today's entries. */
function reservePlayTime(date: string, timeZone: string, occupied: Set<number>): string {
  const latest = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
  const noon = Math.floor(Date.parse(localNoonToIso(date, timeZone)) / MINUTE_MS) * MINUTE_MS;
  const preferred = Math.min(noon, latest);
  let minute = preferred;
  while (occupied.has(minute)) minute += MINUTE_MS;
  if (minute > latest || toLocalDate(new Date(minute).toISOString(), timeZone) !== date) {
    minute = preferred - MINUTE_MS;
    while (occupied.has(minute)) minute -= MINUTE_MS;
  }
  const iso = new Date(minute).toISOString();
  if (toLocalDate(iso, timeZone) !== date) {
    throw new Error(`Trakt has no free minute for another viewing on ${date}.`);
  }
  occupied.add(minute);
  return iso;
}

/** Allocate existing plays across aliases for one Trakt film, starting with selected diary entries. */
export function planHistory(
  films: HistoryFilm[],
  existing: string[],
  { skipWatchedFilms }: Pick<PlanOptions, "skipWatchedFilms">,
  timeZone: string,
  latestDate: string,
) {
  const { occupied, take } = indexPlays(existing, timeZone);
  const hasExisting = existing.length > 0;
  for (const selected of [true, false]) {
    const cohort = films.filter(({ plan }) => plan.selected === selected);
    let hasSelectedPlay = false;
    for (const { plan, entries } of cohort) {
      for (const { id, watchedDate } of entries) {
        if (watchedDate > latestDate) continue;
        if ((skipWatchedFilms && hasExisting) || take(watchedDate)) {
          plan.playsOnTrakt++;
        } else {
          plan.plays.push({
            diaryId: id,
            date: watchedDate,
            watchedAt: reservePlayTime(watchedDate, timeZone, occupied),
            undated: false,
          });
          hasSelectedPlay = selected;
        }
      }
    }

    for (const { plan, undatedDate } of cohort) {
      if (undatedDate === undefined) continue;
      if (hasExisting || hasSelectedPlay) {
        plan.playsOnTrakt++;
      } else if (undatedDate && undatedDate <= latestDate) {
        plan.plays.push({
          diaryId: null,
          date: undatedDate,
          watchedAt: reservePlayTime(undatedDate, timeZone, occupied),
          undated: true,
        });
        hasSelectedPlay = selected;
      }
    }
  }
}
