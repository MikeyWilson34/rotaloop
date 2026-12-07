# 02 Households: data model and rotation engine

Status: done
Blocked by: 01

After prototype approval. Write ADR "Households" first (how a Turn belongs to a household: Rotation entries, Assignment ownership, Dates off = all members off, double booking, Cover/Swap between households, membership changes). Migration + RLS, engine rules, group-command commands. Spec: `../spec.md`.

## Comments

### Worker report (engine built, 2026-12-06)

**Design in one line:** a Household's turns are held under its **lead** (its first active Member in the Group's order). Seats, queue places and Swaps stay keyed by Member ids, so no existing column or foreign key changes. `turnHolder` maps a person to the id their turns are held under, and `sharers` maps a holder back to everyone in the Household. Both are the identity when there are no Households or the Job goes to each person. Full write-up: `docs/adr/0010-households.md`.

**Files**
- New: `docs/adr/0010-households.md`, `supabase/migrations/20261127000000_households.sql`, `src/engine/households.ts`, `src/engine/tests/households.test.ts` (31 tests), `src/db/tests/households-db.test.ts` (6 tests, PGlite).
- Changed: `GLOSSARY.md` (Household, Turns go to, Dates off note, engine word "Household lead"), `src/engine/{types,state,schedule,commands,index}.ts`, `src/engine/tests/scenario.ts` (a `turnsGoTo` option), `src/db/{groupRows,parseRequest,protocol,handleGroupCommand}.ts`, `src/lib/database.types.ts` (hand-updated).

**Migration contract:** as specified, unchanged. Additions on top of it: `unique (group_id, id)` on households plus a composite FK `members (group_id, household_id)` so a Member can't point at another Group's Household; enum `public.turns_go_to ('person','household')` for `responsibilities.turns_go_to` (default `'person'`); a new `make_up_turn_closed_reason` value `householdChanged`; households added to Realtime. `group_state_rows` returns `households` (ordered by created_at, id). `apply_group_command_result` writes Households first, then `members.household_id`, and deletes ended Households last. A payload from the currently deployed group-command (with no `households` and no `turns_go_to`) leaves them alone, so deploy order doesn't matter.

**Engine commands** (all through group-command, any active Member): `makeHousehold { memberIds, name? }` (the server picks the uuid; the client never sends one), `addToHousehold { householdId, memberIds }`, `renameHousehold { householdId, name | null }`, `removeFromHousehold { memberId }`, and `editResponsibility { changes: { turnsGoTo } }`. `addResponsibility` takes an optional `turnsGoTo`. It defaults to `household` once the Group has a Household.

**Tested:** `npm test` (58 files, 783 tests), `npm run typecheck`, `npm run lint` and `npm run functions:check` all pass. The engine tests cover a group with no households behaving exactly as today (same lineup, and switching "Turns go to" changes no dates), order carry-over, Dates off (one away vs all away), double booking (both directions), resting, Can't make it by any member, Cover and Swap between Households, the pick-a-cover and Outside cover paths, a Household ending, the lead leaving, removing Members, switching back to each person, Covers and Swaps inside a new Household, and merging a Stand-in. The DB tests cover the round trip, old-payload compatibility, RLS (members read, outsiders and client writes refused), the same-group FK, and the server-picked id.

**Decisions the spec didn't cover** (all in the ADR)
- Everyone in the hosting Household is busy for **other** Jobs that day (a seat held for the Household counts for each Member). The "busy only if every member is busy" rule applies to the Household Job itself.
- A Household that can't make a date isn't put back on any Job at that Event (all its Members count as having declined).
- A person taken out of a Household goes to the **back of the line** in household Jobs (prototype behaviour). The rest of the Household keeps the place. If the household ends, the one left keeps the place.
- Switching a Job back to "Each person" gives the Household's place to its Members in the Group's order.
- The cover's `arrangedBy` is the person who tapped "I'll cover". The Cover itself is held under their Household's lead.
- If two people with a Cover or Swap between them become one Household, the Cover is withdrawn (the turn needs cover again) and the Swap is cancelled (`householdChanged`).
- Merging a Stand-in: the real Member takes the Stand-in's Household place only if they aren't in a Household already. Otherwise they keep their own and the Stand-in just leaves its one.
- "A household of one ends" also removes the `households` row (no history of ended Households is kept).
- Known limit: past turns keep the Member they were held under. If a lead later leaves the Household, an old turn shows just that person, and the rest rule after that date uses today's membership.

**For ticket 03 (UI)**
- Show a Household seat as everyone's: `sharers(state, assignment.memberId!, assignment.responsibilityId).includes(me)`. Show the Household's name (`households[].name`, else the generated first names) wherever the lead's name would appear. Use `householdOf` / `householdMembers` for the Members list rows.
- "Turns go to" is `responsibility.turnsGoTo`. Hide it when `state.households.length === 0`. The one-time question = `editResponsibility { turnsGoTo: 'household' }` per Yes.
- `reorderQueue` on a household Job expects the holders (leads) currently in the queue.
- The Activity feed (`src/schedule/history.ts`) has no lines for the new commands yet: they fall back to "The schedule changed." I didn't touch it (outside my edit list). Suggested lines: "Mikey made Mikey & Sarah a household", "renamed … to …", "… takes turns on their own now".
- **Notifications** (`src/notify/plan.ts`) still push only to `assignment.memberId`, which is the lead. The spec says every Member of the Household is notified. That needs `sharers` in the notify planner. It's outside my edit list, so it needs a ticket (03 or its own).

**For ticket 04 (bring list):** the contract is as agreed. Items "to a household" can store `households.id`. For someone on their own there's no Household row, so 04 needs a member-id fallback (or a nullable household_id plus member_id) for "a household of one". The hosts of a date = `sharers(state, seat.memberId, jobId)` for that date's seat (use the Cover's holder when covered).

**Not done, as asked:** no db:push, no deploy, no commit.
