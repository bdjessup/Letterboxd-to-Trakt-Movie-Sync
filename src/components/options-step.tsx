import { useMemo } from "react";
import type { SyncEngine } from "@/hooks/use-sync-engine";
import { TRAKT_READS_PER_SECOND } from "@/lib/client-api";
import { formatDuration, plural } from "@/lib/format";
import { selectImportWork } from "@/lib/import-work";
import { summarizeImport } from "@/lib/summary";
import { CheckDiaryButton } from "./diary-source";
import { ArrowRightIcon, CheckIcon, FilmIcon } from "./icons";
import { Button, Card, Switch } from "./ui";

export function OptionsStep({ engine }: { engine: SyncEngine }) {
  const { imported, options, resolutions } = engine;
  const { updateOptions, analyze, startOver } = engine.actions;

  const summary = useMemo(() => (imported ? summarizeImport(imported) : null), [imported]);
  const work = useMemo(
    () => (imported ? selectImportWork(imported, options) : null),
    [imported, options],
  );

  if (!imported || !summary || !work) return null;
  const historyAvailable = summary.diaryEntries > 0 || summary.undated > 0;
  const nothingChosen = work.films.length === 0;
  const feed = imported.feed;
  const emptyFeed = feed && summary.diaryEntries === 0;
  const canCheck = feed ? emptyFeed || options.history || options.ratings : !nothingChosen;
  const unmatched = work.films.filter((film) => resolutions[film.key]?.status !== "matched").length;
  const shortest = formatDuration((unmatched / TRAKT_READS_PER_SECOND) * 1000);
  const longest = formatDuration((unmatched / TRAKT_READS_PER_SECOND) * 2000);
  const estimate = shortest === longest ? shortest : `${shortest} to ${longest}`;

  return (
    <Card aria-labelledby="options-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="options-title" className="text-xl font-semibold tracking-tight">
            Choose what to sync
          </h2>
          <p className="mt-2 text-sm text-ink-3">Bring everything, or just the parts you want.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={startOver}>
          Change source
        </Button>
      </div>

      <div className="option-summary">
        <FilmIcon className="size-5 shrink-0 text-brand-ink" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={imported.sourceName}>
            {imported.sourceName}
          </p>
          <p className="mt-0.5 text-xs text-ink-3">
            {feed
              ? `Last read ${new Date(imported.importedAt).toLocaleString()} · ${plural(summary.diaryEntries, "public diary entry", "public diary entries")}`
              : `${plural(summary.films, "film")} found in your export`}
          </p>
        </div>
        <span className="flex items-center gap-1 text-xs font-medium text-good">
          <CheckIcon className="size-4" /> Ready
        </span>
      </div>

      <div className="mt-4 divide-y divide-line">
        <Switch
          checked={historyAvailable && options.history}
          onChange={(history) => updateOptions({ history })}
          disabled={!historyAvailable}
          label="Watch history"
          description={
            summary.diaryEntries > 0
              ? `${plural(summary.diaryEntries, "diary entry", "diary entries")}${
                  summary.rewatches ? ` (${plural(summary.rewatches, "rewatch", "rewatches")})` : ""
                } become plays on the dates you logged.`
              : feed
                ? "No recent public film entries with watch dates."
                : "No diary entries in this export."
          }
        />
        {options.history && summary.undated > 0 && (
          <div className="pl-4">
            <Switch
              checked={options.undated}
              onChange={(undated) => updateOptions({ undated })}
              label="Also add films without a diary date"
              description={`${plural(summary.undated, "film is", "films are")} marked watched with no diary entry. They'll be dated to when you marked them on Letterboxd.`}
            />
          </div>
        )}
        <Switch
          checked={summary.ratings > 0 && options.ratings}
          onChange={(ratings) => updateOptions({ ratings })}
          disabled={summary.ratings === 0}
          label="Ratings"
          description={
            summary.ratings > 0
              ? `${plural(summary.ratings, "rating")}, converted from stars to Trakt's 1–10 scale.`
              : feed
                ? "No ratings on these diary entries."
                : "No ratings in this export."
          }
        />
        <Switch
          checked={summary.watchlist > 0 && options.watchlist}
          onChange={(watchlist) => updateOptions({ watchlist })}
          disabled={summary.watchlist === 0}
          label="Watchlist"
          description={
            summary.watchlist > 0
              ? `${plural(summary.watchlist, "film")} added to your Trakt watchlist.`
              : feed
                ? "Use a Letterboxd export to sync your watchlist."
                : "No watchlist in this export."
          }
        />
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-ink-3">
          {emptyFeed
            ? "Log a film in your public diary, then check again."
            : nothingChosen
              ? "Choose a category with films to check."
              : unmatched > 0
                ? `Matching ${plural(unmatched, "film")} on Trakt takes ${estimate}. Trakt pauses can add time. Nothing is changed until you confirm.`
                : "Nothing is changed on Trakt until you confirm."}
        </p>
        {feed ? (
          <CheckDiaryButton
            size="lg"
            reading={engine.reading}
            onClick={analyze}
            disabled={!canCheck}
            className="shrink-0"
          />
        ) : (
          <Button
            size="lg"
            onClick={analyze}
            disabled={nothingChosen || engine.reading !== null}
            className="shrink-0"
          >
            Check against Trakt <ArrowRightIcon className="size-4" />
          </Button>
        )}
      </div>
    </Card>
  );
}
