import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, CancelledError } from "@/lib/client-api";
import { compareImport } from "@/lib/compare-import";
import { browserTimeZone } from "@/lib/dates";
import { hasDiaryGap } from "@/lib/diary";
import { executeSync } from "@/lib/execute-sync";
import { DEFAULT_OPTIONS, type PlanOptions, selectImportWork } from "@/lib/import-work";
import { letterboxdUsername } from "@/lib/letterboxd-profile";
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
import { loadDiaryFeed, loadLibraryPage, pushChanges, resolveFilms } from "@/server/functions";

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
  const account = viewer?.slug || viewer?.username;
  const profileKey = account ? `diaryProfile:${account}` : null;
  const [diaryProfile, setDiaryProfile] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [stage, setStage] = useState<Stage>("upload");
  const [imported, setImported] = useState<LetterboxdImport | null>(null);
  const [options, setOptions] = useState<PlanOptions>(DEFAULT_OPTIONS);
  const [review, setReview] = useState(emptyReview);
  const [library, setLibrary] = useState<TraktLibrary | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<AppErrorInfo | null>(null);
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null);
  const [reading, setReading] = useState<"file" | "diary" | null>(null);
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
    void Promise.all([
      restoreReview(),
      load<PlanOptions>("options"),
      profileKey ? load<string>(profileKey) : undefined,
    ]).then(([restored, opts, profile]) => {
      if (cancelled) return;
      const imp = restored.imported;
      const visible = !imp?.feed || imp.feed.traktAccount === account;
      if (imp && visible) {
        setImported(imp);
        setStage("options");
      }
      setDiaryProfile((visible && imp?.feed?.username) || profile || "");
      if (opts) {
        optionsRef.current = { ...DEFAULT_OPTIONS, ...opts };
        setOptions(optionsRef.current);
      }
      updateReview(visible ? restored.review : { ...restored.review, decisions: {} });
      setHydrated(true);
    });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
      clearCheckpointTimer();
    };
  }, [account, profileKey, clearCheckpointTimer, updateReview]);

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
    setReading(null);
    return controller.signal;
  }, []);

  // ---------------------------------------------------------------------------------
  // Import

  const acceptImport = useCallback(
    (imp: LetterboxdImport) => {
      clearCheckpointTimer();
      const feed = imp.feed;
      const sameFeed =
        feed !== undefined &&
        feed.username === imported?.feed?.username &&
        feed.traktAccount === imported.feed.traktAccount;
      const previous = reviewRef.current;
      const next = sameFeed ? previous : { ...previous, decisions: {} };
      const source =
        sameFeed && hasDiaryGap(imported, imp)
          ? { ...imp, feed: { ...feed, possibleGap: true } }
          : imp;
      updateReview(next);
      void saveImportReview(source, next, sameFeed ? imported : undefined);
      setImported(source);
      setLibrary(null);
      setOutcome(null);
      setStage("options");
    },
    [clearCheckpointTimer, imported, updateReview],
  );

  const loadFile = useCallback(
    async (file: File) => {
      const signal = beginTask();
      setReading("file");
      try {
        // The CSV and ZIP parsers load on demand to keep the first page light.
        const { readExportFile } = await import("@/lib/letterboxd");
        const imp = await readExportFile(file);
        if (signal.aborted) return;
        acceptImport(imp);
      } catch (err) {
        if (signal.aborted) return;
        setError(toErrorInfo(err));
      } finally {
        if (abortRef.current?.signal === signal) setReading(null);
      }
    },
    [beginTask, acceptImport],
  );

  const updateOptions = useCallback((patch: Partial<PlanOptions>) => {
    const next = { ...optionsRef.current, ...patch };
    optionsRef.current = next;
    setOptions(next);
    void save("options", next);
  }, []);

  // ---------------------------------------------------------------------------------
  // Analyze: read the Trakt library, then match every film that isn't matched yet.

  const compare = useCallback(
    async (source: LetterboxdImport, signal: AbortSignal) => {
      const baseline = reviewRef.current;
      const checkpointMatches = () => {
        const found = pendingMatches.current;
        clearCheckpointTimer();
        if (Object.keys(found).length) {
          void saveReview(source, baseline, { kind: "compare", resolutions: found });
        }
      };
      setStage("analyzing");
      setOutcome(null);
      try {
        const lib = await compareImport({
          imported: source,
          options: optionsRef.current,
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
    },
    [clearCheckpointTimer, updateReview],
  );

  const checkDiary = useCallback(
    async (input: string) => {
      if (!profileKey) return;
      const username = letterboxdUsername(input);
      if (!username) {
        setError({
          code: "bad_request",
          message: "Enter a Letterboxd username or a full Letterboxd profile URL.",
        });
        return;
      }
      const signal = beginTask();
      setReading("diary");
      try {
        const result = await loadDiaryFeed({ data: username, signal });
        if (signal.aborted) return;
        if (!result.ok) throw new ApiError(result.error);
        const fresh = result.data;
        if (fresh.feed?.traktAccount !== account) {
          throw new ApiError({
            code: "unauthorized",
            message: "Your Trakt account changed. Reconnect to check this diary.",
          });
        }
        acceptImport(fresh);
        setDiaryProfile(username);
        if (diaryProfile !== username) void save(profileKey, username);
        setReading(null);
        if (selectImportWork(fresh, optionsRef.current).films.length) await compare(fresh, signal);
      } catch (err) {
        if (!signal.aborted) setError(toErrorInfo(err));
      } finally {
        if (abortRef.current?.signal === signal) setReading(null);
      }
    },
    [account, profileKey, diaryProfile, beginTask, acceptImport, compare],
  );

  const analyze = useCallback(() => {
    if (!imported) return;
    if (imported.feed) return checkDiary(imported.feed.username);
    return compare(imported, beginTask());
  }, [imported, checkDiary, compare, beginTask]);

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
    setReading(null);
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
    setDiaryProfile("");
    setImported(null);
    setReading(null);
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
    reading,
    diaryProfile,
    timeZone,
    actions: {
      loadFile,
      checkDiary,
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
