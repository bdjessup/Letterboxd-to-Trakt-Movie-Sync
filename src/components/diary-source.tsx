import { type ComponentProps, useId, useState } from "react";
import type { SyncEngine } from "@/hooks/use-sync-engine";
import { RefreshIcon } from "./icons";
import { Button, Card } from "./ui";

export function CheckDiaryButton({
  reading,
  disabled,
  ...props
}: ComponentProps<typeof Button> & { reading: SyncEngine["reading"] }) {
  return (
    <Button disabled={reading !== null || disabled} {...props}>
      <RefreshIcon className="size-4" />{" "}
      {reading === "diary" ? "Reading diary…" : "Check recent diary"}
    </Button>
  );
}

export function DiarySource({ engine }: { engine: SyncEngine }) {
  const [profile, setProfile] = useState(engine.diaryProfile);
  const inputId = useId();
  return (
    <Card aria-labelledby="diary-source-title" aria-busy={engine.reading === "diary"}>
      <h2 id="diary-source-title" className="text-xl font-semibold tracking-tight">
        Keep your diary in sync
      </h2>
      <p id={`${inputId}-hint`} className="mt-2 max-w-prose text-sm text-ink-3">
        Check recent public diary entries and their ratings. This browser remembers your profile for
        next time. Use an export for older entries and your watchlist.
      </p>
      <form
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          void engine.actions.checkDiary(profile);
        }}
      >
        <label htmlFor={inputId} className="text-sm font-medium">
          Letterboxd username or profile URL
        </label>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
          <input
            id={inputId}
            aria-describedby={`${inputId}-hint`}
            className="h-11 min-w-0 flex-1 rounded-xl bg-surface-2 px-3 text-base ring-1 ring-line ring-inset focus:ring-2 focus:ring-brand focus:outline-none"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            value={profile}
            onChange={(event) => setProfile(event.target.value)}
            maxLength={200}
            required
            disabled={engine.reading !== null}
          />
          <CheckDiaryButton type="submit" reading={engine.reading} disabled={!profile.trim()} />
        </div>
      </form>
    </Card>
  );
}
