/**
 * Bring list notifications (family dinner ticket 05; spec "Prompting the hosts" and "What others
 * see and do"; prototype `itemNotice`, `firePrompts`, `promptNewHosts`). Pure, like plan.ts:
 * no I/O and no clock reads. The notify function loads the data (src/notify/bringRun.ts), calls
 * these and delivers through the same notification log, so nothing is sent twice.
 *
 * Item changes (`public.bring_item_log`):
 * - given → everyone in the household (or the person) it went to: "Bring Rolls to Family dinner,
 *   Sun, Dec 20 (Mikey & Sarah are hosting)";
 * - "Can't bring it" (givenBack) → the hosts;
 * - "I'll bring it" (claimed) → the rest of the claimer's household only (Activity for everyone);
 * - an item taken off someone → no push (a quiet Activity line).
 * Never the person who did it.
 *
 * The host prompt: each host (everyone sharing the date's turn) at their own Bring list reminder
 * (`profiles.bring_reminder_days`, default 7 days before, at their reminder time) while the list
 * is empty: "You're hosting Family dinner next Sunday. Hand out the bring list." When their lead is
 * more than 3 days, one follow-up 3 days before if it is still empty. New hosts after a cover or
 * swap who are already inside their timing are prompted straight away (`planBringPromptsAfterCommand`);
 * anyone inside their timing who was never prompted (a later lead, a new date) gets the prompt on
 * the next 15-minute run. One prompt key per person and date makes that once only.
 */
import { hasBringList, hostUnits, bringUnits, itemsOf, seatHolder, type BringData } from '../db/bringList';
import type { Assignment, GroupState, HistoryEntry, Instant, MemberId } from '../engine/types';
import { dateIn, daysBetween, formatDayLong, formatDayShort, safeZone } from '../schedule/format';
import {
  bringClaimedForHouseholdSentence,
  bringGivenBackSentence,
  bringGivenSentence,
  bringLogHosts,
  bringLogPeople,
  type BringLineContext,
  type BringLogRecord,
} from '../schedule/history';
import { assignmentUrl, reminderDueAt, SEND_GRACE_MS, type NotificationItem, type NotifyGroup, type NotifyProfile, type ProfileLookup } from './plan';

/** Me → "Bring list reminder" choices, in days before the date. */
export const BRING_REMINDER_DAYS = [14, 7, 3, 1] as const;
export const DEFAULT_BRING_REMINDER_DAYS = 7;
/** The follow-up goes this many days before, for leads longer than this. */
export const BRING_FOLLOW_UP_DAYS = 3;
/** Log rows older than this are marked notified without a push (the server was behind). */
export const BRING_LOG_FRESH_MS = 24 * 60 * 60 * 1000;

export type BringNotifyGroup = NotifyGroup & { bring: BringData };

/** Planned prompts: `send` go out; `silent` are only recorded, so they never go out later. */
export type BringPromptPlan = { send: NotificationItem[]; silent: NotificationItem[] };

/** The person's Bring list lead in days (an unknown value counts as the default). */
export function bringLeadOf(profile: Pick<NotifyProfile, 'bringReminderDays'>): number {
  const days = Number(profile.bringReminderDays);
  return (BRING_REMINDER_DAYS as readonly number[]).includes(days) ? days : DEFAULT_BRING_REMINDER_DAYS;
}

/** When the prompt and the follow-up (null: none, the lead is 3 days or less) are due. */
export function bringPromptTimes(
  eventStartsAt: Instant,
  profile: Pick<NotifyProfile, 'bringReminderDays' | 'reminderTime' | 'timeZone'>,
): { promptAt: Instant | null; followUpAt: Instant | null } {
  const lead = bringLeadOf(profile);
  return {
    promptAt: reminderDueAt(eventStartsAt, lead, profile),
    followUpAt: lead > BRING_FOLLOW_UP_DAYS ? reminderDueAt(eventStartsAt, BRING_FOLLOW_UP_DAYS, profile) : null,
  };
}

/** "today", "tomorrow", "on Thursday", "next Sunday", "on Sun, Dec 27" (the prototype's `whenFrom`). */
export function bringWhen(date: string, today: string): string {
  const n = daysBetween(today, date);
  const weekday = formatDayLong(date).split(',')[0];
  if (n <= 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n < 7) return `on ${weekday}`;
  if (n === 7) return `next ${weekday}`;
  return `on ${formatDayShort(date)}`;
}

type Recipient = { memberId: MemberId; accountId: string; profile: NotifyProfile };

function recipient(state: GroupState, profiles: ProfileLookup, memberId: MemberId): Recipient | null {
  const member = state.members.find((m) => m.id === memberId);
  if (!member || member.leftAt !== null || !member.accountId) return null;
  const profile = profiles.get(member.accountId);
  if (!profile?.pushEnabled) return null;
  return { memberId, accountId: member.accountId, profile };
}

function seatOf(state: GroupState, eventId: string, responsibilityId: string): Assignment | undefined {
  return state.assignments.find((a) => a.eventId === eventId && a.responsibilityId === responsibilityId);
}

function dateUrl(group: NotifyGroup, eventId: string, responsibilityId: string, handOut = false): string {
  const seat = seatOf(group.state, eventId, responsibilityId);
  if (!seat) return '/';
  return `${assignmentUrl(group.id, seat.id)}${handOut ? '?bring=1' : ''}`;
}

const withGroup = (text: string, group: NotifyGroup) => `${text} · ${group.name}`;

// ---------------------------------------------------------------------------
// Item changes

export interface BringItemInput {
  group: BringNotifyGroup;
  /** Unsent `bring_item_log` rows of the Group. */
  log: BringLogRecord[];
  profiles: ProfileLookup;
  now: Instant;
}

/** Whether a log row is still worth a push: recent, and its date hasn't started. */
export function bringLogIsFresh(state: GroupState, entry: BringLogRecord, now: Instant): boolean {
  const t = Date.parse(now);
  if (t - Date.parse(entry.at) > BRING_LOG_FRESH_MS) return false;
  const event = state.events.find((e) => e.id === entry.eventId);
  return !!event && !event.skipDate && Date.parse(event.startsAt) > t;
}

/** The pushes for some Bring list changes (see the header). */
export function planBringItemNotifications(input: BringItemInput): NotificationItem[] {
  const { group, profiles, now } = input;
  const { state } = group;
  const items: NotificationItem[] = [];
  for (const entry of input.log) {
    if (!bringLogIsFresh(state, entry, now)) continue;
    const base: BringLineContext = { state, myMemberId: null, timeZone: 'UTC', bring: group.bring };
    let people: MemberId[];
    if (entry.kind === 'given' || entry.kind === 'claimed') people = bringLogPeople(entry, base, 'to');
    else if (entry.kind === 'givenBack') people = bringLogHosts(entry, base);
    else continue; // taken: Activity only
    for (const memberId of new Set(people)) {
      if (memberId === entry.actorId) continue;
      const r = recipient(state, profiles, memberId);
      if (!r) continue;
      const ctx: BringLineContext = { ...base, myMemberId: memberId, timeZone: safeZone(r.profile.timeZone) };
      const content =
        entry.kind === 'given'
          ? { title: `Bring ${entry.text}`, body: bringGivenSentence(entry, ctx) }
          : entry.kind === 'claimed'
            ? { title: `Your household is bringing ${entry.text}`, body: bringClaimedForHouseholdSentence(entry, ctx) }
            : { title: `${entry.text} is open again`, body: bringGivenBackSentence(entry, ctx) };
      items.push({
        dedupeKey: `bringItem:${group.id}:${entry.id}:${r.accountId}`,
        accountId: r.accountId,
        kind: 'bringItem',
        groupId: group.id,
        groupName: group.name,
        assignmentId: seatOf(state, entry.eventId, entry.responsibilityId)?.id ?? null,
        eventId: entry.eventId,
        offsetKey: entry.kind,
        title: content.title,
        body: withGroup(content.body, group),
        url: dateUrl(group, entry.eventId, entry.responsibilityId),
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// The host prompt

type HostDate = { group: BringNotifyGroup; eventId: string; responsibilityId: string; jobName: string; startsAt: Instant; hosts: MemberId[] };

/** Upcoming dates of Bring list Jobs whose list is still empty, with their hosts. */
function emptyHostedDates(group: BringNotifyGroup, now: Instant, only?: Set<string>): HostDate[] {
  const { state, bring } = group;
  const t = Date.parse(now);
  const units = bringUnits(state, bring);
  const out: HostDate[] = [];
  for (const job of state.responsibilities) {
    if (job.removedAt !== null || job.kind !== 'turns' || !hasBringList(bring, job.id)) continue;
    for (const event of state.events) {
      if (event.skipDate || Date.parse(event.startsAt) <= t) continue;
      if (only && !only.has(`${event.id}:${job.id}`)) continue;
      if (!seatOf(state, event.id, job.id)) continue;
      if (itemsOf(bring.items, event.id, job.id).length > 0) continue;
      const hosts = hostUnits(state, units, event.id, job.id).flatMap((h) => h.memberIds);
      if (hosts.length === 0) continue;
      out.push({ group, eventId: event.id, responsibilityId: job.id, jobName: job.name, startsAt: event.startsAt, hosts });
    }
  }
  return out;
}

function promptItem(
  d: HostDate,
  r: Recipient,
  variant: 'prompt' | 'followUp' | 'newHost',
  now: Instant,
): NotificationItem {
  const zone = safeZone(r.profile.timeZone);
  const date = dateIn(d.startsAt, zone);
  const when = bringWhen(date, dateIn(now, zone));
  const content =
    variant === 'followUp'
      ? { title: 'Nothing asked for yet', body: `${d.jobName} is ${when} and nobody's been asked to bring anything yet. Ask for contributions now?` }
      : variant === 'newHost'
        ? { title: `You're now hosting ${d.jobName}`, body: `You're now hosting ${d.jobName} on ${formatDayShort(date)}. Ask for contributions.` }
        : { title: `You're hosting ${d.jobName}`, body: `You're hosting ${d.jobName} ${when}. Ask for contributions.` };
  // One prompt per person and date, whichever way it went out; the follow-up has its own key.
  const offsetKey = variant === 'followUp' ? 'followUp' : 'prompt';
  return {
    dedupeKey: `bringPrompt:${d.group.id}:${d.eventId}:${d.responsibilityId}:${offsetKey}:${r.accountId}`,
    accountId: r.accountId,
    kind: 'bringPrompt',
    groupId: d.group.id,
    groupName: d.group.name,
    assignmentId: seatOf(d.group.state, d.eventId, d.responsibilityId)?.id ?? null,
    eventId: d.eventId,
    offsetKey,
    title: content.title,
    body: withGroup(content.body, d.group),
    url: dateUrl(d.group, d.eventId, d.responsibilityId, true),
  };
}

export interface BringPromptInput {
  groups: BringNotifyGroup[];
  profiles: ProfileLookup;
  now: Instant;
  /** Default SEND_GRACE_MS. */
  graceMs?: number;
}

/**
 * The 15-minute job's prompts. For each host of an empty list, from their prompt time on:
 * - at the follow-up time (within the grace period): the follow-up, and the prompt is recorded
 *   silently so it never comes after it;
 * - otherwise: the prompt (once; on time, or late for someone who wasn't a host or hadn't this
 *   lead at their prompt time).
 */
export function planBringPrompts(input: BringPromptInput): BringPromptPlan {
  const { profiles, now } = input;
  const grace = input.graceMs ?? SEND_GRACE_MS;
  const t = Date.parse(now);
  const plan: BringPromptPlan = { send: [], silent: [] };
  for (const group of input.groups) {
    for (const d of emptyHostedDates(group, now)) {
      for (const memberId of new Set(d.hosts)) {
        const r = recipient(group.state, profiles, memberId);
        if (!r) continue;
        const { promptAt, followUpAt } = bringPromptTimes(d.startsAt, r.profile);
        if (!promptAt || t < Date.parse(promptAt)) continue;
        if (followUpAt && t >= Date.parse(followUpAt) && t - Date.parse(followUpAt) < grace) {
          plan.send.push(promptItem(d, r, 'followUp', now));
          plan.silent.push(promptItem(d, r, 'prompt', now));
        } else {
          plan.send.push(promptItem(d, r, 'prompt', now));
        }
      }
    }
  }
  return plan;
}

/**
 * Dates (`eventId:responsibilityId`) whose turn changed hands in these history entries: a cover,
 * a swap, a reassignment. New dates aren't here; the 15-minute job prompts their hosts.
 */
export function hostChangedDates(history: HistoryEntry[]): Set<string> {
  const out = new Set<string>();
  for (const entry of history) {
    for (const { before, after } of entry.changes) {
      if (!before || !after) continue;
      const holder = seatHolder(after);
      if (holder && holder !== seatHolder(before)) out.add(`${after.eventId}:${after.responsibilityId}`);
    }
  }
  return out;
}

export interface BringAfterCommandInput {
  group: BringNotifyGroup;
  history: HistoryEntry[];
  profiles: ProfileLookup;
  now: Instant;
}

/**
 * New hosts after a cover or swap: "You're now hosting Family dinner on Sun, Dec 20. Hand out the
 * bring list.", straight away, to each one already inside their own timing, while the list is
 * empty. Whoever made the change isn't told; their prompt is recorded silently so the job doesn't
 * send it later. Hosts who were already prompted for that date hear nothing new.
 */
export function planBringPromptsAfterCommand(input: BringAfterCommandInput): BringPromptPlan {
  const { group, profiles, now } = input;
  const plan: BringPromptPlan = { send: [], silent: [] };
  const changed = hostChangedDates(input.history);
  if (changed.size === 0 || group.bring.bringListJobIds.length === 0) return plan;
  const actors = new Set(input.history.map((e) => e.actorId).filter((id): id is MemberId => !!id));
  const t = Date.parse(now);
  for (const d of emptyHostedDates(group, now, changed)) {
    for (const memberId of new Set(d.hosts)) {
      const r = recipient(group.state, profiles, memberId);
      if (!r) continue;
      const { promptAt } = bringPromptTimes(d.startsAt, r.profile);
      if (!promptAt || t < Date.parse(promptAt)) continue;
      (actors.has(memberId) ? plan.silent : plan.send).push(promptItem(d, r, 'newHost', now));
    }
  }
  return plan;
}
