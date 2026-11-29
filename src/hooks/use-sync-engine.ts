import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, CancelledError } from "@/lib/client-api";
import { compareImport } from "@/lib/compare-import";
import { browserTimeZone } from "@/lib/dates";
import { executeSync } from "@/lib/execute-sync";
import { DEFAULT_OPTIONS, type PlanOptions } from "@/lib/import-work";
import { buildPlan, buildRequests, type SyncPlan, type SyncRequests } from "@/lib/plan";
import {
  emptyReview,
  matchFilm,
  type ReviewState,
  restoreReview,
  saveImportReview,
  saveReview,
  selectFilms,
} from "@/lib/review-state";
import { load, removeAll, save } from "@/lib/storage";
import type { Progress, SyncOutcome } from "@/lib/sync-run";
import type {
  AppErrorInfo,
  LetterboxdImport,
  Resolution,
  TraktLibrary,
  TraktMovieRef,
  Viewer,
} from "@/lib/types";
import { loadLibraryPage, pushChanges, resolveFilms } from "@/server/functions";

export type Stage = "upload" | "options" | "analyzing" | "review" | "syncing" | "done";

export type { Progress, SyncOutcome } from "@/lib/sync-run";

function toErrorInfo(err: unknown): AppErrorInfo {
  if (err instanceof ApiError) return err.info;
  if (err instanceof Error && err.name === "ImportError") {
    return { code: "bad_request", message: err.message };
  }
  console.error(err);
  return { code: "unavailable", message: "Something unexpected went wrong. Please try again." };
}

export function useSyncEngine(viewer: Viewer | null) {
  const [hydrated, setHydrated] = useState(false);
  const [stage, setStage] = useState<Stage>("upload");
  const [imported, setImported] = useState<LetterboxdImport | null>(null);
  const [options, setOptions] = useState<PlanOptions>(DEFAULT_OPTIONS);
  const [review, setReview] = useState(emptyReview);
  const [library, setLibrary] = useState<TraktLibrary | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<AppErrorInfo | null>(null);
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null);
  const [busyReading, setBusyReading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const reviewRef = useRef(review);
  const optionsRef = useRef(options);
  const checkpointTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMatches = useRef<Record<string, Resolution>>({});

  const updateReview = useCallback((next: ReviewState) => {
    reviewRef.current = next;
    setReview(next);
  }, []);

  const clearCheckpointTimer = useCallback(() => {
    if (checkpointTimer.current !== null) clearTimeout(checkpointTimer.current);
    checkpointTimer.current = null;
    pendingMatches.current = {};
  }, []);

  const timeZone = viewer?.timeZone ?? browserTimeZone();

  // Restore saved work so a reload (or reconnecting Trakt) doesn't start over.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([restoreReview(), load<PlanOptions>("options")]).then(([restored, opts]) => {
      if (cancelled) return;
      if (restored.imported) {
        setImported(restored.imported);
        setStage("options");
      }
      if (opts) {
        optionsRef.current = { ...DEFAULT_OPTIONS, ...opts };
        setOptions(optionsRef.current);
      }
      updateReview(restored.review);
      setHydrated(true);
    });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
      clearCheckpointTimer();
    };
  }, [clearCheckpointTimer, updateReview]);

  const { decisions, resolutions } = review;
  const plan: SyncPlan | null = useMemo(() => {
    if (!imported || !library || (stage !== "review" && stage !== "syncing")) return null;
    return buildPlan(imported, resolutions, library, options, timeZone, decisions);
  }, [imported, library, resolutions, options, timeZone, stage, decisions]);

  const requests: SyncRequests | null = useMemo(() => (plan ? buildRequests(plan) : null), [plan]);

  const beginTask = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    return controller.signal;
  }, []);

  // ---------------------------------------------------------------------------------
  // Import

  const loadFile = useCallback(
    async (file: File) => {
      const signal = beginTask();
      setBusyReading(true);
      setError(null);
      try {
        // The CSV and ZIP parsers load on demand to keep the first page light.
        const { readExportFile } = await import("@/lib/letterboxd");
        const imp = await readExportFile(file);
        if (signal.aborted) return;
        clearCheckpointTimer();
        const next = { ...reviewRef.current, decisions: {} };
        updateReview(next);
        void saveImportReview(imp, next);
        setImported(imp);
        setLibrary(null);
        setOutcome(null);
        setStage("options");
      } catch (err) {
        if (signal.aborted) return;
        setError(toErrorInfo(err));
      } finally {
        if (abortRef.current?.signal === signal) setBusyReading(false);
      }
    },
    [beginTask, clearCheckpointTimer, updateReview],
  );

  const updateOptions = useCallback((patch: Partial<PlanOptions>) => {
    const next = { ...optionsRef.current, ...patch };
    optionsRef.current = next;
    setOptions(next);
    void save("options", next);
  }, []);

  // ---------------------------------------------------------------------------------
  // Analyze: read the Trakt library, then match every film that isn't matched yet.

  const analyze = useCallback(async () => {
    if (!imported) return;
    const signal = beginTask();
    const baseline = reviewRef.current;
    const checkpointMatches = () => {
      const found = pendingMatches.current;
      clearCheckpointTimer();
      if (Object.keys(found).length) {
        void saveReview(imported, baseline, { kind: "compare", resolutions: found });
      }
    };
    setStage("analyzing");
    setOutcome(null);
    try {
      const lib = await compareImport({
        imported,
        options,
        signal,
        getResolutions: () => reviewRef.current.resolutions,
        readPage: (data) => loadLibraryPage({ data }),
        resolve: (films) =>
          resolveFilms({
            data: {
              films: films.map(({ title, year, exactIdentityConflict }) => ({
                title,
                year,
                exactIdentityConflict,
              })),
            },
          }),
        onResolved: (found) => {
          if (abortRef.current?.signal !== signal || signal.aborted) return;
          const previous = reviewRef.current;
          updateReview({ ...previous, resolutions: { ...previous.resolutions, ...found } });
          Object.assign(pendingMatches.current, found);
          if (checkpointTimer.current === null) {
            checkpointTimer.current = setTimeout(checkpointMatches, 1_000);
          }
        },
        onProgress: (next) => {
          if (abortRef.current?.signal === signal && !signal.aborted) setProgress(next);
        },
      });
      if (abortRef.current?.signal !== signal || signal.aborted) return;
      checkpointMatches();
      setLibrary(lib);
      setProgress(null);
      setStage("review");
    } catch (err) {
      if (abortRef.current?.signal !== signal) return;
      checkpointMatches();
      setProgress(null);
      setStage("options");
      if (!(err instanceof CancelledError)) setError(toErrorInfo(err));
    }
  }, [imported, options, beginTask, clearCheckpointTimer, updateReview]);

  // ---------------------------------------------------------------------------------
  // Sync

  const sync = useCallback(async () => {
    if (!requests) return;
    const signal = beginTask();
    setStage("syncing");
    const result = await executeSync({
      requests,
      signal,
      push: (data) => pushChanges({ data }),
      onProgress: (next) => {
        if (abortRef.current?.signal === signal && !signal.aborted) setProgress(next);
      },
    });

    if (abortRef.current?.signal !== signal) return;
    setOutcome(result);
    setProgress(null);
    setStage("done");
  }, [requests, beginTask]);

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  // ---------------------------------------------------------------------------------
  // Review edits

  const setFilmSelected = useCallback(
    (keys: string[], selected: boolean) => {
      if (!imported) return;
      const previous = reviewRef.current;
      const next = selectFilms(previous, keys, selected);
      const decisions: ReviewState["decisions"] = {};
      for (const key of keys) {
        const decision = next.decisions[key];
        if (decision !== undefined) decisions[key] = decision;
      }
      updateReview(next);
      void saveReview(imported, previous, { kind: "selection", decisions });
    },
    [imported, updateReview],
  );

  const setManualMatch = useCallback(
    (key: string, movie: TraktMovieRef | null) => {
      if (!imported) return;
      const previous = reviewRef.current;
      updateReview(matchFilm(previous, key, movie));
      void saveReview(imported, previous, { kind: "manual", key, movie });
    },
    [imported, updateReview],
  );

  const backToOptions = useCallback(() => {
    abortRef.current?.abort();
    setStage(imported ? "options" : "upload");
    setOutcome(null);
  }, [imported]);

  const startOver = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    clearCheckpointTimer();
    const next = { ...reviewRef.current, decisions: {} };
    updateReview(next);
    void saveImportReview(null, next, imported);
    setImported(null);
    setBusyReading(false);
    setLibrary(null);
    setOutcome(null);
    setError(null);
    setStage("upload");
  }, [clearCheckpointTimer, imported, updateReview]);

  /** Forget everything stored in this browser, including cached matches. */
  const forgetEverything = useCallback(async () => {
    abortRef.current?.abort();
    abortRef.current = null;
    clearCheckpointTimer();
    const forgetting = removeAll();
    setImported(null);
    setBusyReading(false);
    setLibrary(null);
    updateReview(emptyReview());
    optionsRef.current = DEFAULT_OPTIONS;
    setOptions(DEFAULT_OPTIONS);
    setOutcome(null);
    setError(null);
    setStage("upload");
    await forgetting;
  }, [clearCheckpointTimer, updateReview]);

  return {
    hydrated,
    stage,
    imported,
    options,
    resolutions,
    plan,
    requests,
    progress,
    error,
    outcome,
    busyReading,
    timeZone,
    actions: {
      loadFile,
      updateOptions,
      analyze,
      sync,
      cancel,
      setFilmSelected,
      setManualMatch,
      backToOptions,
      startOver,
      forgetEverything,
      dismissError: () => setError(null),
    },
  };
}

export type SyncEngine = ReturnType<typeof useSyncEngine>;
