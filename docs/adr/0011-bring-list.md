# Bring lists live on a date, outside the engine

A family Group's dinner hosts hand out side dishes ("you bring salad, you bring dessert"), and the list is different every time (spec: `.scratch/family-dinner/spec.md`, prototype `design/prototype/households.html`). A Job gets a **Bring list** option (off by default, only for Jobs that take turns), and each date of that Job gets a list of **Items**, each given to a Household, to one person on their own, or to **Anyone**.

## Decisions

- **An item belongs to the date, not to the hosts.** `public.bring_items` rows are keyed to one Event and one Responsibility (one date of one Job). A Cover or Swap changes who hosts, not the list, so the new hosts see it. If the date itself goes away (a new pattern for the Job drops it), its items go with it (`on delete cascade`).
- **Who brings it**: `to_household_id` (a Household, ADR 0010), `to_member_id` (a person not in one), or both null (Anyone). An item given to a person who later joins a Household is brought by that Household. A deleted Household's items, and a departed person's, count as Anyone. The chips are "Anyone", then each Household and each person on their own, in join order; while a Group has no Households that is simply everyone.
- **Hosts** are everyone who shares the date's Turn (`sharers`, ADR 0010): the whole Household when the Job's Turns go to each household, otherwise just the person. Only Jobs with a Bring list call the Turn "hosting" ("You're hosting" on Home).
- **Who can edit: any Member** (ADR 0006). The screen is written for the hosts: they see the add field straight away and a quiet "Done" (with "Can't make it" under More options); others get "+ Add an item" and "I'll bring it" on open items. Hosts give items to themselves with a chip instead of "I'll bring it".
- **"Start from last time"** shows on an empty list when an earlier date of the same Job had one. It copies the latest earlier list's texts, in order, all to Anyone, so the hosts reassign or delete in place.
- **Not engine state.** Items never change who has a Turn, so they don't go through `applyCommand`, `group_state_rows` / `apply_group_command_result` or `groups.state_version` (and they don't contend with schedule writes). This refines [0004](0004-schedule-writes-go-through-the-engine.md): Bring list writes still go only through `group-command` (`action: 'bringList'`), which checks the caller is an active Member and plans the change with the pure `planBringCommand` (`src/db/bringList.ts`), then writes it with the service-role-only `apply_bring_list_change`. Each item has a `version`; every written item must still be at the version it was read at, or nothing is written and the handler plans again on fresh rows. That makes "I'll bring it" first-tap-wins: the second tap sees the item taken (`alreadyTaken`). The Job's switch is `responsibilities.bring_list`, written by the same function; `apply_group_command_result` doesn't list that column, so engine writes leave it alone.
- **Reading**: `bring_list_rows(group ids)` (security invoker, so RLS applies: Members of the Group only) returns items, households, who is in which household and the Bring list Jobs. The app reads it for the open Group and for Home, and treats any error as "no Bring lists", so an app ahead of the server looks as it does today. `bring_items` is in the Realtime publication.
- **Notifications read the log** (built in ticket 05: `src/notify/bring.ts`; group-command asks notify to send straight away, and the 15-minute run sweeps anything unsent). Every change that concerns someone writes a `public.bring_item_log` row: `given` (to `to_*`: tell them), `claimed` (the claimer's Household, not the hosts), `givenBack` (from `from_*`: tell the hosts) and `taken` (moved away from or deleted for `from_*`: a quiet Activity line, no push). `notified_at` is for the notify function to mark what it sent. The `group-command` reply also carries the entries as `bringLog`.

## Consequences

- Bring lists depend on Households (`20261127000000_households.sql`) for their foreign key and for `bring_list_rows`.
- Deleting a Group hides its items like everything else (`is_group_member` is false for a deleted Group).
- Editing a Job's schedule so a date is replaced by a new one loses that date's list. Dates that stay at the same time keep their ids and their lists.
- No Activity entries yet: Activity is built from `schedule_history`, and items aren't schedule changes. The log can feed Activity later.

## Words (2026-12-06)

The product owner renamed the feature on screen to **Contributions** (one item is a contribution; "Ask for contributions" for hosts). Code, tables, functions and this ADR keep "bring list" (`bringList`, `bring_items`, `responsibilities.bring_list`). Lines about one item stay plain: "Bring: Salad", "Still needed: Ice", "I'll bring it", "Can't bring it". The banned-words test keeps "bring list" off the screen.
