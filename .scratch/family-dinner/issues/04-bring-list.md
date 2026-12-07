# 04 Bring list: data, commands and UI

Status: done
Blocked by: 01

After prototype approval. Write ADR "Bring list" first. Job option, item table + RLS, add/edit/claim/give-back commands, date-view section, Home "Bring:" line, "Start from last time". Spec: `../spec.md`.

## Comments

### Worker report (ticket 04, merged with main after 02 landed)

**Files**
- New: `docs/adr/0011-bring-list.md`, `supabase/migrations/20261128000000_bring_list.sql`, `src/db/bringList.ts` (pure: units, hosts, planner, row mapping; shared with the function), `src/lib/bringList.ts` (fetch / `useBringData` / `runBringCommand`), `src/lib/bringView.ts` (pure view model), `src/components/bring/{BringList.tsx,useBringList.ts}`, tests `src/db/tests/bringList.test.ts` (23), `src/db/tests/bringList-db.test.ts` (5, PGlite), `src/home/tests/bring-home.test.ts`.
- Changed: `GLOSSARY.md` (Bring list, Hosts, Item / Anyone / "I'll bring it" / "Can't bring it" / Start from last time; engine words bring_items / bring_item_log), `src/db/{protocol,parseRequest,handleGroupCommand}.ts` (`action: 'bringList'`, failure `alreadyTaken`, reply `bringLog`), `src/db/tests/pglite.ts` (store loadBring/applyBring), `supabase/functions/group-command/index.ts`, `src/lib/groupErrors.ts`, `TurnSheet`, `JobEditSheet` + settings (Bring list switch under More options, turns jobs only), group page, assignment page (section before "Also at this Event"), Home (`home.ts`, `data.ts`, `Hero`, `Week`, tabs index), `scripts/e2e-nav.mjs`.

**Testing**
- `npm test` 61 files / 822 tests, `npm run typecheck`, `npm run lint`, `npm run functions:check` (both functions) and `npm run web:export` all pass after merging origin/main (PR #19).
- DB tests run the real migrations in PGlite: switch, full item lifecycle + log order, start from last time, a concurrent "I'll bring it" race (first wins, second gets alreadyTaken), RLS (members read, nobody writes directly), deleting a household / date.
- Browser (playwright-core + Edge, built `dist`, live engine, guest account): the bring list server isn't deployed, so a scratch script stood in for `bring_list_rows` and `group-command bringList` using the real `planBringCommand`. Flow: switch on in Edit job → More options, host's date (add field, Enter adds and keeps focus in "New item", chip resets to Anyone, + button, edit / reassign / delete, Done footer, Can't make it under More options), someone else's date ("+ Add an item", Start from last time, I'll bring it / Can't bring it), Home "You're hosting" + "2 on the bring list". Screens at 390px and 1280px, light and dark; no console errors; one main button per screen.
- `e2e-nav.mjs`: new "bring list" step, probes `bring_list_rows` and skips with "needs server deploy" until the migration and function are live. Home regex accepts "You're hosting".

**Decisions the spec didn't cover**
- Items are not engine state: own table, read by `bring_list_rows` (RLS), written only by group-command via service-role `apply_bring_list_change`, with a per-item `version` lock (first tap wins). No change to `group_state_rows` / `apply_group_command_result`, so no conflict with 02.
- Items are keyed to (event, job). They survive covers and swaps; they're deleted with the date (including when a schedule edit replaces the date).
- Hosts = `sharers()` for the date's seat holder (covered → coverer): the household when turns go to households, otherwise just that person. Households and `member.householdId` are read from engine state (02); `bring_list_rows` also returns them for Home's lighter load.
- An item given to a person who later joins a household is brought by that household. Deleted household / departed person → Anyone.
- Host footer: secondary "Done" + "See details"; non-hosts keep the existing primary "Can't make it".
- The group page reloads bring data on focus (found in the browser check: the switch set in settings didn't show until reload).
- Left out: Home host prompt / "Needs you" card for open items, and Activity lines from the log (Activity reads `schedule_history`).

**Depends on 02**: merged; the migration's FK and `bring_list_rows` need `public.households`. Test stub removed. "Turns go to" UI is ticket 03.

**For 05 (notifications)**: read `public.bring_item_log` where `notified_at is null` (kinds given → to_*, claimed, givenBack → hosts, taken → quiet), or use the `bringLog` in the group-command reply; then flip `BRING_PUSHES_LIVE` in `src/components/bring/useBringList.ts` to show "X gets a notification now." group-command's notifyInBackground currently sends nothing for bringList.

**Deploy order**: `db:push` (20261128000000), then `functions:deploy group-command`, then the app. The app tolerates a missing server (no bring lists shown).
