# Households: a Turn held by a couple or a family

The product owner's family has dinner on the 3rd Sunday of each month. Families take turns hosting, and a married couple shares one turn (spec: `.scratch/family-dinner/spec.md`, prototype `design/prototype/households.html`, approved 2026-12-06). A **Household** is Members of one Group who take turns together. Someone not in a Household is, for the engine, a household of one; the app never calls them that. A Household always has at least two active Members: when only one would be left, it ends.

Each take-turns Job has a **"Turns go to"** setting: each person (the default, and every Job that existed before) or each household. With no Households in the Group the two behave the same, so groups that don't use Households see no change. Once the Group has a Household, new Jobs default to each household (`addResponsibility` without `turnsGoTo`); existing Jobs change only when someone answers the app's one-time question. Extends [0001](0001-hybrid-queue-rotation.md), [0005](0005-rotation-rules.md), [0007](0007-stand-ins-and-outside-covers.md) and [0008](0008-merging-a-stand-in.md).

## How a Turn belongs to a Household

The engine keeps every seat, queue place and swap keyed by a Member id (and the database has foreign keys to `members` on all of them), so we don't add a second kind of id. Instead a Household's turns are **held under its lead**: its first active Member in the Group's order (`householdLead` in `src/engine/households.ts`).

- **Rotation entries.** In a Job whose turns go to each household, the queue has one place per Household (held by the lead) and one per Member on their own. ADR 0005's rules apply between these places exactly as between people.
- **Assignment ownership.** A Household's Assignment has the lead as `memberId` and `turnOf`. Every Member of the Household shares it: it is their turn on Home, in the schedule highlight and in notifications. `sharers(state, memberId, jobId)` gives the people behind a holder, and `turnHolder(state, memberId, jobId)` the holder a person's turns are under. Both are the identity for a Job that goes to each person, or for anyone not in a Household. The app shows the Household's name, never the lead's.
- **Who may act.** Any Member of the Household may say "Can't make it" for its turn, take it back ("We can make it after all") or confirm it (`actsForSeat`). The Coverage Request is asked by the lead.

## Rules

- **Dates off.** A Household is off only when **every** Member is off for that date (and Job). One spouse away doesn't move the family's turn; if that's a problem, they tap "Can't make it".
- **No double booking** (0005 rule 3). A seat held for a Household is a seat for each of its Members, so everyone in the hosting Household is busy for other Jobs that day. A Household is busy for a household Job only when **every** Member already has a seat that day. A Household that can't make a date isn't put back on any Job at that Event.
- **No back-to-back** (0005 rule 2). The whole Household rests after any of its Members served the previous date (the past server is mapped to their Household's holder).
- **Cover and Swap.** Between Households exactly as between people. When someone covers, the Cover is held under their Household's lead (`arrangedBy` keeps who tapped it), and the Make-up Turn is owed from Household to Household: the Household that couldn't make it takes the coverer's Household's next turn. A Household can't cover its own turn (`invalid`). "Pick someone to do it" names a person and covers with their Household. An Outside cover still works and creates no Swap. A Household's Cover is withdrawn by Dates off only when everyone in it is now away.

## The turn order carries over

When Households change, the saved order keeps its shape so the dates already planned don't reshuffle (the first prototype reshuffled every date, and the product owner rejected that). After every command, `settleHouseholds` runs before the schedule step:

- A Household's place is the **earliest place any of its Members had** (keeping that place's early turns). Mikey (1st), Josh (2nd), Sarah (3rd) becoming "Mikey & Sarah" gives the Household the 1st place, so Mikey & Sarah still host the 1st date.
- Its Members' future seats, Can't-make-its, Covers and outstanding Swaps in household Jobs move to the Household.
- A Cover or Swap between two Members who are now one Household can't stand: the Cover is withdrawn (the turn needs cover again, asked by the Household) and the Swap is cancelled (`closedReason: 'householdChanged'`, a new enum value).
- Switching a Job from "Each household" back to "Each person" gives each Household's place to its Members, in the Group's order. Switching to "Each household" collapses places as above.

## Membership changes

- **Joining** ("Make a household", "Same household as…", "Add someone"): `makeHousehold` (needs two people; the server picks the uuid) or `addToHousehold`. Someone already in another Household moves, and that one may end. The new Household takes the earliest place, as above.
- **Leaving the Household** ("Not in this household", `removeFromHousehold`): the Household keeps its place, future turns, Can't-make-its and Swaps with whoever is left (what was held under the person leaving passes to the next lead). The person who left takes turns on their own from the back of the line in household Jobs, like someone new.
- **A household of one ends**: when one Member would be left, the Household is removed (its row is deleted) and the one left keeps its place as a person.
- **Removing a Member** from the Group: they leave their Household first (as above), then leave the Group as today. When the last Member of a Household goes, its future turns go to the next in line, like removing a Member today.
- **A merged Stand-in** ("This is someone in the group", 0008): the real Member takes the Stand-in's place in its Household if they aren't in one already (one Household, one place: the earlier of the two, as 0008 does for people). If they are already in a Household, they stay in theirs and the Stand-in simply leaves its Household.
- **Renaming** (`renameHousehold`): optional, up to 80 characters; blank shows the Members' names again ("Mikey & Sarah").
- **Deleting a Group** (0009): Households are hidden with everything else, because their RLS policy uses `is_group_member()`. A hard delete cascades from `groups`.

Any active Member may run these commands (0006).

## Data

Migration `20261127000000_households.sql`:

- `public.households (id uuid primary key default gen_random_uuid(), group_id uuid not null references public.groups on delete cascade, name text null, created_at timestamptz not null default now())`, plus `unique (group_id, id)`.
- `public.members.household_id uuid null references public.households on delete set null` (at most one Household each), plus a composite foreign key `(group_id, household_id)` so it stays inside the Member's Group.
- `public.responsibilities.turns_go_to public.turns_go_to not null default 'person'` (`'person' | 'household'`).
- RLS like the Group's other tables: Members of the Group read; only `group-command` (service role) writes, through `apply_group_command_result` (which now writes Households first and deletes ended ones last). `group_state_rows` returns `households`. A payload from a `group-command` deployed before the migration leaves Households, `household_id` and `turns_go_to` alone.

## Considered Options

- **Household ids in the queues and seats.** Cleaner in the engine, but `assignments.member_id`, `turn_of` and the Swap columns have foreign keys to `members`, and every reader (Home, notify, Activity) would need a second kind of holder. Rejected for the lead.
- **A stored lead.** Derived is simpler and can't go stale; `settleHouseholds` re-keys when it changes.
- **Busy when any Member is busy.** One spouse greeting at church would push the family's dinner off that Sunday. The spec says "only if every member", so a Household with someone free still hosts.

## Consequences

- Everything a Household holds is stored under one Member, so readers must go through `sharers` / the Household to show it as everyone's (Home, schedule, notifications: ticket 03 and the notify planner).
- Past turns keep the Member they were held under. History shows the Household by today's membership; if the lead later leaves it, an old turn shows just that person.
- Workload counts (hidden, used by Rebalance) count a Household's turns under its lead at the time.
- In the UI these are Household, "Turns go to: Each household / Each person", "Same household as…", "Not in this household". Lead stays an engine word.
