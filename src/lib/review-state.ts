import { loadTogether, updateTogether } from "./storage";
import type { LetterboxdImport, Resolution, ReviewDecisions, TraktMovieRef } from "./types";

export interface ReviewState {
  resolutions: Record<string, Resolution>;
  decisions: ReviewDecisions;
}

export function emptyReview(): ReviewState {
  return { resolutions: {}, decisions: {} };
}

interface ReviewCheckpoint extends ReviewState {
  importedAt: string | null;
}

export async function restoreReview(): Promise<{
  imported: LetterboxdImport | null;
  review: ReviewState;
}> {
  const [imported = null, checkpoint] = await loadTogether<
    LetterboxdImport | null,
    ReviewCheckpoint
  >("import", "review");
  if (checkpoint) {
    return {
      imported,
      review: {
        resolutions: checkpoint.resolutions,
        decisions:
          imported && imported.importedAt === checkpoint.importedAt ? checkpoint.decisions : {},
      },
    };
  }

  const [resolutions = {}, selection = {}] = await loadTogether<
    Record<string, Resolution>,
    Record<string, boolean>
  >("resolutions", "selection");
  const review = emptyReview();
  for (const [key, resolution] of Object.entries(resolutions)) {
    if (resolution.status === "matched" && resolution.confidence === "manual") {
      review.resolutions[key] = resolution;
    }
  }
  // The old writes had separate timers. A true flag cannot identify the movie approved.
  for (const key of Object.keys(selection)) {
    if (imported?.films[key]) review.decisions[key] = false;
  }
  return { imported, review };
}

type ReviewChange =
  | { kind: "compare"; resolutions: ReviewState["resolutions"] }
  | { kind: "selection"; decisions: ReviewState["decisions"] }
  | { kind: "manual"; key: string; movie: TraktMovieRef | null };

export function saveReview(
  imported: LetterboxdImport,
  baseline: ReviewState,
  change: ReviewChange,
): Promise<void> {
  return updateTogether<LetterboxdImport | null, ReviewCheckpoint>(
    "import",
    "review",
    (active, saved) => {
      // The checkpoint contains the active import ID. Read the export only for v2 migration.
      if ((saved ? saved.importedAt : active?.importedAt) !== imported.importedAt) {
        return [undefined, undefined];
      }
      const current = saved?.importedAt === imported.importedAt ? saved : baseline;
      let next: ReviewState;
      switch (change.kind) {
        case "manual":
          next = matchFilm(current, change.key, change.movie);
          break;
        case "selection": {
          const decisions = { ...current.decisions };
          for (const [key, decision] of Object.entries(change.decisions)) {
            const resolution = current.resolutions[key];
            if (
              decision === false ||
              (resolution?.status === "matched" && resolution.movie.trakt === decision)
            ) {
              decisions[key] = decision;
            }
          }
          next = { ...current, decisions };
          break;
        }
        case "compare": {
          const resolutions = { ...current.resolutions };
          for (const [key, resolution] of Object.entries(change.resolutions)) {
            const existing = current.resolutions[key];
            if (existing?.status === "matched" && existing.confidence === "manual") continue;
            const decision = current.decisions[key];
            if (
              typeof decision === "number" &&
              decision !== baseline.decisions[key] &&
              existing?.status === "matched" &&
              existing.movie.trakt === decision &&
              (resolution.status !== "matched" || resolution.movie.trakt !== decision)
            )
              continue;
            if (
              existing?.status === "not_found" &&
              current.decisions[key] === false &&
              baseline.resolutions[key]?.status !== "not_found"
            )
              continue;
            resolutions[key] = resolution;
          }
          next = { ...current, resolutions };
          break;
        }
      }
      return [undefined, { ...next, importedAt: imported.importedAt }];
    },
    (saved) => saved === undefined,
  );
}

export function saveImportReview(
  imported: LetterboxdImport | null,
  review: ReviewState,
  previous?: LetterboxdImport | null,
): Promise<void> {
  return updateTogether<LetterboxdImport | null, ReviewCheckpoint>(
    "import",
    "review",
    (active, saved) => {
      const activeId = saved ? saved.importedAt : (active?.importedAt ?? null);
      if (previous !== undefined && activeId !== (previous?.importedAt ?? null)) {
        return [undefined, undefined];
      }
      return [
        imported,
        {
          resolutions: saved?.resolutions ?? review.resolutions,
          // A refresh can finish after another tab has edited this diary's selections.
          decisions:
            previous && imported ? (saved?.decisions ?? review.decisions) : review.decisions,
          importedAt: imported?.importedAt ?? null,
        },
      ];
    },
    (saved) => saved === undefined && previous !== undefined,
  );
}

export function selectFilms(review: ReviewState, keys: string[], selected: boolean): ReviewState {
  const decisions = { ...review.decisions };
  for (const key of keys) {
    const resolution = review.resolutions[key];
    if (!selected) decisions[key] = false;
    else if (resolution?.status === "matched") decisions[key] = resolution.movie.trakt;
  }
  return { ...review, decisions };
}

export function matchFilm(
  review: ReviewState,
  key: string,
  movie: TraktMovieRef | null,
): ReviewState {
  return {
    resolutions: {
      ...review.resolutions,
      [key]: movie ? { status: "matched", movie, confidence: "manual" } : { status: "not_found" },
    },
    decisions: { ...review.decisions, [key]: movie ? movie.trakt : false },
  };
}
