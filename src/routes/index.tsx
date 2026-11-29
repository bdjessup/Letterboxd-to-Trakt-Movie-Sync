import { createFileRoute, getRouteApi, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { DiarySource } from "@/components/diary-source";
import { DoneStep } from "@/components/done-step";
import { Faq } from "@/components/faq";
import { Landing } from "@/components/landing";
import { OptionsStep } from "@/components/options-step";
import { ProgressStep } from "@/components/progress-step";
import { ReviewStep } from "@/components/review-step";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Stepper } from "@/components/stepper";
import { Alert, Card, LinkButton, Spinner } from "@/components/ui";
import { UploadStep } from "@/components/upload-step";
import { type SyncEngine, useSyncEngine } from "@/hooks/use-sync-engine";
import type { Viewer } from "@/lib/types";

const AUTH_ERRORS: Record<string, string> = {
  denied: "Trakt access wasn't granted. Connect again whenever you're ready.",
  state: "That sign-in link expired or was opened in a different browser. Please try again.",
  exchange: "Trakt sign-in didn't complete. Please try again in a moment.",
  config: "This site is missing its Trakt credentials, so sign-in is unavailable.",
};

const root = getRouteApi("__root__");

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { auth_error?: string } =>
    typeof search.auth_error === "string" ? { auth_error: search.auth_error } : {},
  component: Home,
});

function Home() {
  const { viewer, configured } = root.useLoaderData();
  return (
    <AccountHome
      key={viewer?.slug || viewer?.username || ""}
      viewer={viewer}
      configured={configured}
    />
  );
}

function AccountHome({ viewer, configured }: { viewer: Viewer | null; configured: boolean }) {
  const { auth_error } = Route.useSearch();
  const navigate = useNavigate();
  const engine = useSyncEngine(viewer);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!auth_error) return;
    setAuthError(AUTH_ERRORS[auth_error] ?? AUTH_ERRORS.exchange ?? null);
    void navigate({ to: "/", search: {}, replace: true });
  }, [auth_error, navigate]);

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader viewer={viewer} onSignOut={engine.actions.cancel} />
      <main
        id="main-content"
        tabIndex={-1}
        className={`mx-auto w-full flex-1 px-4 pt-6 sm:px-6 sm:pt-8 ${viewer ? "max-w-4xl" : "max-w-6xl"}`}
      >
        {authError && (
          <div className="mb-6">
            <Alert title="Couldn't connect to Trakt" onDismiss={() => setAuthError(null)}>
              {authError}
            </Alert>
          </div>
        )}
        {viewer ? (
          <Workflow engine={engine} viewer={viewer} />
        ) : (
          <Landing configured={configured} />
        )}
        <Faq />
      </main>
      <SiteFooter engine={engine} />
    </div>
  );
}

function Workflow({ engine, viewer }: { engine: SyncEngine; viewer: Viewer }) {
  const { stage, error, hydrated } = engine;
  const contentRef = useRef<HTMLDivElement>(null);
  const previousStage = useRef(stage);

  useEffect(() => {
    if (previousStage.current === stage) return;
    previousStage.current = stage;
    const heading = contentRef.current?.querySelector("h2");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "nearest" });
    }
  }, [stage]);

  if (!hydrated) {
    return (
      <Card className="flex items-center justify-center gap-2 py-16 text-ink-3">
        <Spinner /> Loading…
      </Card>
    );
  }

  return (
    <div ref={contentRef} className="workflow">
      <div className="workflow-heading">
        <div>
          <h1>Your next double feature.</h1>
          <p>Your Letterboxd films, ready for your Trakt library.</p>
        </div>
        <span className="connected-label">
          <span /> Trakt connected
        </span>
      </div>
      <Stepper stage={stage} />
      {engine.imported?.feed?.possibleGap && (stage === "options" || stage === "review") && (
        <div className="mb-4">
          <Alert tone="warn" title="Your diary feed may have missed entries">
            Two checks had no diary entries in common. Use a full Letterboxd export to catch up on
            films between them.
          </Alert>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Alert
            title={error.code === "unauthorized" ? "Your Trakt session ended" : "That didn't work"}
            onDismiss={engine.actions.dismissError}
            action={
              error.code === "unauthorized" ? (
                <LinkButton href="/api/auth/login" size="sm">
                  Reconnect Trakt
                </LinkButton>
              ) : undefined
            }
          >
            {error.message}
            {error.code === "unauthorized" && " Your progress is saved in this browser."}
          </Alert>
        </div>
      )}
      {stage === "upload" && (
        <div className="space-y-4">
          <DiarySource key={engine.diaryProfile} engine={engine} />
          <UploadStep engine={engine} />
        </div>
      )}
      {stage === "options" && <OptionsStep engine={engine} />}
      {(stage === "analyzing" || stage === "syncing") && <ProgressStep engine={engine} />}
      {stage === "review" && <ReviewStep engine={engine} />}
      {stage === "done" && <DoneStep engine={engine} viewer={viewer} />}
      {(stage === "options" || stage === "done") && !engine.imported?.feed && (
        <div className="mt-4">
          <DiarySource key={engine.diaryProfile} engine={engine} />
        </div>
      )}
    </div>
  );
}
