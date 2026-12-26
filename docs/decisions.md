# Decisions

Why the sync behaves the way it does. The rules themselves are in the code and its tests.

- **A write is never repeated after a network or server failure.** It may already have landed, and a second try could add a duplicate play. It is repeated only when Trakt certainly refused it (429 or 401). **Check again** shows what is left.
- **Reads share one budget per Trakt account.** Trakt allows 500 reads per five minutes for each user, so several tabs or Workers must not each count for themselves. Other apps on the same account are outside the budget, so a 429 can still happen.
- **An approval belongs to one film.** It stores the approved Trakt ID. If the match later changes, the old approval doesn't carry over.
- **Likely matches wait for the user.** Letterboxd exports have titles and years but no TMDB or IMDb IDs, so a close match can be the wrong film.
- **New plays are dated to noon local time**, which keeps them on the right day. Trakt removes duplicate plays by the minute, so a second play that day gets the next free minute.
- **Diary entries are compared by ID, not date,** because a watch date can be backdated. The public feed shows only recent entries, so a gap between two checks can mean missed ones.
- **Exports stay in the browser.** They are never uploaded, and nothing about a library is stored on the server.
- **Logs hold no film titles, account names or tokens.**
