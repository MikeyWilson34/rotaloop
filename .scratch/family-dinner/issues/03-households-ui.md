# 03 Households: app UI

Status: needs-triage
Blocked by: 01, 02

After prototype approval. Members list grouping, "Same household as…", the household sheet, the Job's "Turns go to" setting, household turns on Home/schedule/notifications. Follow the approved prototype.

## Notes from ticket 02 (coordinator, 2026-12-06)
Read the "For ticket 03" part of 02's report. Also in scope here:
- **Notifications go to the whole household:** `src/notify/plan.ts` still pushes only to the household lead (`assignment.memberId`). Use `sharers(...)` so every Member of the Household gets the turn's reminders and cover messages (spec: everyone in the household is notified).
- **Activity lines** in `src/schedule/history.ts` for makeHousehold / addToHousehold / renameHousehold / removeFromHousehold and the turnsGoTo change. Today they show "The schedule changed."
