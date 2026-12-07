# 05 Bring list: notifications and per-person reminder timing

Status: done
Blocked by: 04

Item assigned / given back notifications, the host prompt (per-person timing in Me, default 1 week before), 3-days-before follow-up when the list is empty, immediate prompt for late hosts. Extends `supabase/functions/notify`.

## Notes from ticket 04 (coordinator, 2026-12-06)
Read the "For 05 (notifications)" part of 04's report: read `public.bring_item_log` where `notified_at is null`, then flip `BRING_PUSHES_LIVE` in `src/components/bring/useBringList.ts`. Also in scope here, since 04 left them out:
- the Home **"Needs you" card "Hand out the bring list"** for hosts (it shows until the list has an item), as in the prototype;
- **Activity lines** for bring list changes, from `bring_item_log` (Activity reads `schedule_history` today);
- the prototype's quiet Activity line for the household an item was taken from ("You don't need to bring … any more"), with no push.

## Comments

### Worker report (ticket 05, 2026-12-06)

**Files**
- New: `supabase/migrations/20261129000000_bring_reminders.sql` (`profiles.bring_reminder_days` smallint, default 7, check 1/3/7/14; `notification_kind` gets `bringItem` and `bringPrompt`), `src/notify/bring.ts` (pure planner: item pushes, host prompt, follow-up, new hosts), `src/notify/bringRun.ts` (loading, delivering, marking `bring_item_log.notified_at`; a `BringStore` for the function).
- Tests: `src/notify/tests/plan-bring.test.ts` (16), `src/notify/tests/bring-db.test.ts` (4, PGlite with the real migrations), `src/home/tests/bring-handout.test.ts` (4), `src/activity/tests/bring-feed.test.ts` (5), one more in `src/lib/tests/notificationPrefs.test.ts`; `pgliteNotifyStore.ts` gets `pgliteBringStore` and the new column.
- Changed:
  - `src/notify/plan.ts`: two kinds and an optional `bringReminderDays` on `NotifyProfile` only.
  - `src/notify/run.ts`: a `bring?` store on `NotifyDeps`, and one hook line each in `notifyAfterCommand` and `runScheduled`, plus the sweep after delivery. Bring failures are logged and never block the other notifications. Turn reminders are unchanged, so it should merge cleanly with ticket 03.
  - `supabase/functions/notify/index.ts`: the bring store, the new action `{ action: "bringList", groupId }`, and `bring_reminder_days` in the profiles select.
  - `supabase/functions/group-command/index.ts`: **outside my list, approved by the coordinator.** After a `bringList` command whose reply has `bringLog` entries, it posts `bringList` to notify.
  - `src/schedule/history.ts`: the bring section only (sentences, `describeBringLog`, row mapping).
  - `src/components/bring/useBringList.ts`: `BRING_PUSHES_LIVE = true`.
  - `src/lib/notificationPrefs.ts`: chips and the default.
  - `src/lib/bringList.ts`: `useHasBringList`.
  - `src/lib/database.types.ts`: the new column.
  - `src/app/(tabs)/profile.tsx`: Me chips.
  - `src/home/home.ts`, `src/app/(tabs)/index.tsx`, `src/components/home/parts.tsx`: the Needs you card and its icon.
  - **Outside my list, needed for "Activity lines":** `src/activity/{feed,data}.ts` and `src/app/activity.tsx`.
  - `GLOSSARY.md`: Bring list reminder, and the log.

**What it does**
- **Item pushes** use the prototype's wording, never to the person who acted:
  - **Given:** everyone in the household or person it went to. Title "Bring Rolls", body "Bring Rolls to Family dinner, Sun, Jan 3 (Mikey & Sarah are hosting)".
  - **Can't bring it:** the hosts. "Rolls is open again" / "Josh & Emily can't bring Rolls to … It's open for anyone now."
  - **I'll bring it:** the rest of the claimer's household only. "Sarah said your household will bring …"
  - **Taken:** no push.
  - Rows are marked `notified_at` whether or not anything went out.
  - **Once only:** the dedupe key is `bringItem:<group>:<log id>:<account>`, so the immediate call and the 15-minute sweep can both see a row and it still goes out once. The DB test runs both at the same moment.
- **Host prompt** (15-minute job):
  - Hosts are `hostUnits`: everyone sharing the date's turn. Each host gets it at their own `reminderDueAt(start, lead)` while the list is empty: "You're hosting Family dinner next Sunday. Hand out the bring list.", which opens `/assignment/…?bring=1` (item field focused).
  - **Follow-up:** 3 days before, within the grace hour, for leads over 3 days: "Family dinner is on Sunday and the bring list is still empty. Hand it out now?"
  - One key per person and date for the prompt, and one for the follow-up.
- **New hosts:** after any engine command where a date's turn changed hands (cover, swap, reassignment), new hosts already inside their timing get "You're now hosting Family dinner on Sun, Jan 3. Hand out the bring list." straight away, under the same prompt key. Whoever made the change gets no push; their prompt is recorded silently instead.
- **Me:** "Bring list reminder" chips (2 weeks / 1 week / 3 days / 1 day before) under "Reminder time", with one line of help. They show only when a `responsibilities` row with `bring_list` is visible to you.
- **Home:** a Needs you card "Hand out the bring list · You're hosting Family dinner · Sun, Dec 13" with a "Hand out" (secondary) button, which opens the date with `?bring=1`. It shows from the viewer's own Bring list reminder until the list has an item.
- **Activity:**
  - The newest 100 `bring_item_log` rows are merged into the feed (under "All" only), with the prototype's visibility: given items only for the receiving household, "You don't need to bring … any more" only for the household it was taken from, "I'll bring it" and "Can't bring it" for everyone.
  - Tapping a line opens the date.

**Testing**
- All pass: `npm test` (65 files, 852 tests), `npm run typecheck`, `npm run lint`, `npm run functions:check` (both functions) and `npm run web:export`.
- **Planner tests:** default and per-person timing (14/7/3/1), the follow-up only for leads over 3 and only while empty, the prompt recorded with the follow-up, late hosts and longer leads, and a 15-minute simulation from Dec 20 to the dinners showing each prompt and follow-up sent exactly once. Also: households (both hosts prompted, each on their own timing), cover → new household prompted and the coverer silent, an early cover waits for the person's timing, and the item push recipients and texts, including stale rows and dates that have started.
- **DB tests (real migrations, PGlite):** a group-command `addItem` is sent once while the immediate call and the sweep run together, and rows get marked; a taken entry and an open item are marked without a push; `runScheduled` prompts at `bring_reminder_days = 14`, once; the column's default and check.
- **Browser:** playwright-core with Edge, the built `dist` and the live engine, with a fresh guest who creates a group. The bring list server (04) and this migration aren't deployed, so the script stood in for `bring_list_rows`, the `bring_list` query, `bring_item_log` and the profiles column (script: `check05.mjs` in my scratchpad).
  - **Home:** the "Hand out the bring list" card; "Hand out" opens the date with "New item" focused.
  - **Me:** the chips, 1 week selected by default, and 2 weeks saved.
  - **Activity:** both bring lines.
  - Screenshots at 390px and 1280px, light and dark. No console or page errors, no engine words on Home, Me or Activity, and no more than one main button on any of them.
  - I copied the main checkout's `.env` into this worktree for the export; it is git-ignored.

**Decisions the spec didn't cover**
- **Push title and body:** the title is short ("Bring Rolls", "You're hosting Family dinner", "The bring list is still empty"); the body is the prototype's full sentence plus " · Group".
- **No topic toggle:** item pushes and prompts aren't gated by "Schedule changes". Like reminders, they only need push on.
- **Late prompts:**
  - Anyone inside their timing who was never prompted gets the prompt on the next 15-minute run, at any hour. That covers new dates, a longer lead set in Me, and the first deploy (so hosts already inside their timing get one prompt right after deploy).
  - Past the follow-up time, a late host gets the prompt, not the follow-up.
  - Only covers and swaps get the immediate "You're now hosting".
- **Old log rows:** rows older than 24 hours, and rows for dates that have started, are marked without a push. This keeps a backlog from going out after deploy.
- **Activity badge:** the unread count on the bell still counts schedule history only. The bring lines show unread dots inside Activity.
- **Card timing:** the Home card follows the viewer's own Bring list reminder, so with 2 weeks it can show a date beyond Home's 7 days.
- **Small things for review:**
  - `docs/adr/0011-bring-list.md` still says "Notifications are a seam, not built here". I didn't edit it because docs/adr wasn't in my list. Worth a line: "Built in ticket 05: notify reads the log; see src/notify/bring.ts".
  - `e2e-nav.mjs` has no ticket 05 step.
  - The date page still shows "Assignment" and "Also at this Event". These predate this ticket.

**Deploy steps (in this order)**
1. `npm run db:push`: migrations `20261127000000` (households) and `20261128000000` (bring list), if they're not live yet, then `20261129000000_bring_reminders.sql`. The notify function selects `profiles.bring_reminder_days`, so the migration must land before the function.
2. `npm run functions:deploy`: both **notify** (new `bringList` action, prompts, sweep) and **group-command** (posts `bringList` to notify).
3. Then the app (web deploy), and `e2e:nav` against live.

No new secrets, and no cron change: the existing 15-minute `run-notifications` job runs the prompts and the sweep.
