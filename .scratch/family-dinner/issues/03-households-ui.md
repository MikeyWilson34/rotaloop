# 03 Households: app UI

Status: done
Blocked by: 01, 02

After prototype approval. Members list grouping, "Same household as…", the household sheet, the Job's "Turns go to" setting, household turns on Home/schedule/notifications. Follow the approved prototype.

## Notes from ticket 02 (coordinator, 2026-12-06)
Read the "For ticket 03" part of 02's report. Also in scope here:
- **Notifications go to the whole household:** `src/notify/plan.ts` still pushes only to the household lead (`assignment.memberId`). Use `sharers(...)` so every Member of the Household gets the turn's reminders and cover messages (spec: everyone in the household is notified).
- **Activity lines** in `src/schedule/history.ts` for makeHousehold / addToHousehold / renameHousehold / removeFromHousehold and the turnsGoTo change. Today they show "The schedule changed."

## Comments

### Worker report (households UI built, 2026-12-06)

Merged `origin/main` (ticket 04, PR #20) into this workspace first. The only conflict was the `GroupAction` list in `groupErrors.ts` (both `household` and `bringList` kept). Nothing is committed.

**Files**
- New: `src/schedule/households.ts` (pure helpers: household names, "is this seat mine/ours", Members list rows, the picker's options and the command Save sends, the jobs the one-time question asks about), `src/components/group/HouseholdSheets.tsx` (person sheet, household sheet, picker, rename, the one-time question), `src/components/group/SeatAvatar.tsx` (two overlapping avatars for a household), tests `src/schedule/tests/households.test.ts` (16) and `src/notify/tests/plan-households.test.ts` (3).
- Members list: `src/components/group/MembersSection.tsx`. A household is one row ("Mikey & Sarah", "Household · Mikey (you), Sarah (stand-in)"). Every row opens a sheet, your own too (no Remove on yours). "Add a household" is the last row while anyone is on their own.
- Edit job: `JobEditSheet.tsx` puts "Turns go to: Each household / Each person" above ticket 04's Bring list switch under More options, only when the group has households. More options now also shows for a group with households and no bring list support.
- Schedule and Home: `src/schedule/views.ts`, `src/lib/groupPage.ts` (Coming up, Turn order), `ComingUp.tsx`, `TurnOrderSheet.tsx`, `TurnSheet.tsx`, `Hero.tsx`, `src/home/home.ts`. A household's turn is every member's own (tinted, "mine", Can't make it). It shows the household's name and both avatars. The Home card's second line reads "In 1 week · The Wilsons".
- Cover flow: `src/coverage/sheets.ts` and `actions.ts`, `AssignmentActions.tsx`. "For Mikey & Sarah. Pick how to get it covered…", "We'll find someone to cover", "We can make it after all", "We can't make it after all". "Mikey & Sarah can't make it." for others. Nobody in the household is offered as its cover. "Busy that day" and "in the line for this job" go through the household.
- Dates off: `src/app/time-off.tsx` and `src/schedule/timeOff.ts`. Added the hint "Your household keeps its turns unless everyone in it is away…" when you're in a household and a job takes turns by household. Household jobs now count as yours (the job chips, the calendar's serving days).
- Data: `src/lib/schedule.ts` now loads `households` and members' `household_id` for Home and the schedule (members `select('*')`, like responsibilities already do). A missing table (PGRST205/42P01) reads as none. Realtime watches `households`. `src/lib/groups.ts`: the group page also reloads on `households` changes (a rename only touches that row).
- Notifications: `src/notify/plan.ts`. New `seatRecipients` / `seatPeople` (via `sharers`) are used for turn reminders, "covered", "you're covering", "needs cover again", confirmation requests and schedule changes. Nobody in the requester's household is asked to cover. I kept it in its own functions for ticket 05.
- Activity: `src/schedule/history.ts` (`householdText`), with icons in `src/activity/feed.ts`. Lines: "Mikey made Mikey & Sarah a household.", "You added Pat to Ben, Cal & Pat.", "Cal named Ben, Cal & Pat “The Smiths”.", "Cal took the name off …", "Carol takes turns on their own now." (or "Mikey took Carol out of the household. Carol takes turns on their own now."), and "Ben changed Greeter: turns go to each household."
- `src/lib/groupErrors.ts`: a `household` action with its own invalid/notFound messages.
- `scripts/e2e-nav.mjs`: a households step that taps your own row → Same household as… → ticks the second stand-in → Save → answers the one-time question → checks the household row → opens it → × takes the stand-in out → checks the Activity line. It is skipped with "needs server deploy" until the households table exists (probe: `GET /rest/v1/households`).

**Tested**
- `npm test` (63 files, 841 tests), `npm run typecheck`, `npm run lint` and `npm run functions:check` all pass. `npm run web:export` builds.
- **The live Supabase project doesn't have the households migration, or ticket 04's bring list migration** (`/rest/v1/households` and `rpc/bring_list_rows` both return 404). So plain `npm run e2e:nav` fails on main and here at "the new group: coming up". The browser logs those 404s as console errors. **Run `db:push` (both migrations) and deploy group-command before the web deploy.**
- To check navigation anyway, I ran a throwaway copy of e2e-nav that stubs only those two reads: **PASS, 150 checks** (households step skipped as designed).
- For the screens, a throwaway Playwright script (deleted) faked households on the network: group_state_rows, members, households, responsibilities, plus group-command for the household commands. It went through: Members with no households (as today, plus "Add a household"), your own sheet → Same household as… → picker → Save → "Should Family dinner take turns by household?" → Yes. Then the household row, Coming up with both avatars, the household sheet, Rename, a stand-in's sheet, "Add a household", Edit job → More options (Turns go to above Bring list), Home ("In 1 week · The Wilsons") and Dates off (the hint). Screenshots at 390px and 1280px, light and dark. No console errors, no engine words on any of those screens, at most one main button per sheet.
- Found on the way, not from this ticket: the welcome screen says "Rotations keep track so nobody has to." (an engine word).

**Decisions the spec didn't cover**
- **A stand-in's row now opens their person sheet** (prototype `person`): Same household as…, Invite <name>, This is someone in the group, Remove. The "Invite <name>" link under the row still opens their link directly, so the existing e2e steps are unchanged.
- **No "Make a household" hint in Edit job** when the group has none. The spec mentions one, but the prototype (approved) moved the way in to "Add a household" under Members. The brief also says a group with no households must look exactly as today.
- **The one-time question** shows when the group's first household is saved (`state.households` was empty) and it has take-turns jobs still on each person. One job: "Should X take turns by household?" (Yes / No). Several: Yes/No per job, then Done. Closing the sheet counts as No. No stored "asked" flag is needed.
- **New jobs** in a group with households start on "Each household" (the engine default). Choosing "Each person" in More options sends an `editResponsibility` after the add.
- **"Add someone"** from a household's sheet saves and returns to that sheet. Rename returns there too. Taking out the second-to-last person ends the household and closes the sheet ("Mikey and Sarah take turns on their own now").
- **The household sheet's line** is "They share one turn." ("… when a job takes turns by household" while no job does). I left the prototype's "and get the same bring list items" for ticket 04/05 to add, so it doesn't promise bring list behaviour from here.
- **Past turns and covers** are labelled by today's membership (ADR 0010's known limit).

**For ticket 04/05**
- `src/schedule/households.ts` has `seatHousehold(state, holderId, jobId)`, `sharesSeat(...)` and `householdName(...)`. Home's `TurnView` now carries `household: { name, names } | null`, which is the natural place for "You're hosting · Mikey & Sarah". Home's schedule state now has real `households` and `householdId`, so `bringUnits` will take them from the state (`fromState`).
- Notify: ticket 05 should reuse `seatRecipients(state, profiles, holderId, jobId)` in `plan.ts` for "everyone in the hosting household". My changes are inside the existing turn/cover paths only.
- TurnSheet: my edits are the name/avatar line, the "We can make it after all" label and `canCover`. Ticket 04's Done footer and bring section are untouched.

**Engine gaps:** none found. `confirm` still says "Only the assigned Member can confirm". I didn't check whether a non-lead household member can confirm a job that asks for confirmation. That's an older feature that only older groups use.
