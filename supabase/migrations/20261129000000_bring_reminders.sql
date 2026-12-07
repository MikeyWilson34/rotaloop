-- Bring list notifications and per-person reminder timing (family dinner ticket 05).
-- Additive only.
--
-- - profiles.bring_reminder_days: when the hosts of a date with a Bring list are prompted to hand
--   it out ("You're hosting Family dinner next Sunday. Hand out the bring list."), in days before
--   the date, at the person's reminder time. Me → "Bring list reminder": 2 weeks / 1 week (the
--   default) / 3 days / 1 day before. One setting per person, for all their groups.
-- - notification_kind gets 'bringItem' (an item given to you, given back to the hosts, or claimed
--   for your household) and 'bringPrompt' (the host prompt, its 3-days-before follow-up, and the
--   prompt for new hosts after a cover or swap). The notification log's unique dedupe key keeps
--   each one to a single send.
--
-- The notify function reads public.bring_item_log rows where notified_at is null (right after a
-- Bring list command, and on the 15-minute job as a backstop), sends, then sets notified_at.

alter table public.profiles
  add column bring_reminder_days smallint not null default 7
    check (bring_reminder_days in (1, 3, 7, 14));

alter type public.notification_kind add value if not exists 'bringItem';
alter type public.notification_kind add value if not exists 'bringPrompt';
