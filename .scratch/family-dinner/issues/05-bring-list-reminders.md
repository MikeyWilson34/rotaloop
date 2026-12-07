# 05 Bring list: notifications and per-person reminder timing

Status: ready-for-agent
Blocked by: 04

Item assigned / given back notifications, the host prompt (per-person timing in Me, default 1 week before), 3-days-before follow-up when the list is empty, immediate prompt for late hosts. Extends `supabase/functions/notify`.

## Notes from ticket 04 (coordinator, 2026-12-06)
Read the "For 05 (notifications)" part of 04's report: read `public.bring_item_log` where `notified_at is null`, then flip `BRING_PUSHES_LIVE` in `src/components/bring/useBringList.ts`. Also in scope here, since 04 left them out:
- the Home **"Needs you" card "Hand out the bring list"** for hosts (it shows until the list has an item), as in the prototype;
- **Activity lines** for bring list changes, from `bring_item_log` (Activity reads `schedule_history` today);
- the prototype's quiet Activity line for the household an item was taken from ("You don't need to bring … any more"), with no push.
