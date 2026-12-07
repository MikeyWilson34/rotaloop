/**
 * Schedule history in plain sentences: what changed, why, and who (or the system) caused
 * it. Every Member can read their Group's history, so these lines name people plainly.
 *
 * Pure TypeScript (engine types only), unit-tested under Node. Entries are the engine's
 * `HistoryEntry` as stored in `schedule_history`; names and dates are looked up in the
 * Group's current state (former Members keep their names there).
 */
import type {
  Assignment,
  AssignmentChange,
  Cause,
  GroupSettings,
  GroupState,
  HistoryEntry,
  Instant,
  MakeUpTurn,
  MakeUpTurnChange,
  MemberId,
} from '../engine/types';
import { bringUnits, hostLine, hostUnits, itemUnit, type BringData, type BringLogEntry } from '../db/bringList';
import { dateIn, formatDayShort, formatMonthDay, formatTimeIn } from './format';
import { householdName, joinNames } from './households';

/** A stored history entry (`schedule_history`), with its row id. */
export type HistoryRecord = HistoryEntry & { id: string };

export type HistoryContext = {
  state: GroupState;
  /** The viewer's Member id, so their own actions read "You ...". */
  myMemberId: MemberId | null;
  /** Dates are shown in this time zone (the viewer's). */
  timeZone: string;
};

export type HistoryTone = 'ok' | 'bad' | 'info' | 'warn' | 'neutral';

export type HistoryLine = {
  /** One sentence: what happened and who did it. */
  text: string;
  /** What it did to the schedule, e.g. "3 Assignments changed.", or null. */
  detail: string | null;
  tone: HistoryTone;
};

// ---------------------------------------------------------------------------
// Names and dates

function nameOf(ctx: HistoryContext, id: MemberId | null | undefined, you = 'You'): string {
  if (!id) return 'Someone';
  if (id === ctx.myMemberId) return you;
  return ctx.state.members.find((m) => m.id === id)?.name ?? 'A former Member';
}

/** The actor, as a sentence subject: a Member's name, "You", or "The system" (scheduled jobs). */
function actorName(ctx: HistoryContext, actorId: MemberId | null): string {
  return actorId === null ? 'The system' : nameOf(ctx, actorId);
}

function responsibilityName(ctx: HistoryContext, id: string | null | undefined): string {
  return ctx.state.responsibilities.find((r) => r.id === id)?.name ?? 'a job';
}

function seriesName(ctx: HistoryContext, id: string): string {
  return ctx.state.eventSeries.find((s) => s.id === id)?.name ?? 'a job';
}

function eventDate(ctx: HistoryContext, eventId: string | null | undefined, short = true): string | null {
  const event = ctx.state.events.find((e) => e.id === eventId);
  if (!event) return null;
  const date = dateIn(event.startsAt, ctx.timeZone);
  return short ? formatDayShort(date) : formatMonthDay(date);
}

const onDate = (date: string | null) => (date ? ` on ${date}` : '');

/** The Assignment a command refers to, as it was in this entry (or now). */
function assignmentIn(entry: HistoryEntry, ctx: HistoryContext, assignmentId: string): Assignment | null {
  const change = entry.changes.find((c) => c.assignmentId === assignmentId);
  return change?.after ?? change?.before ?? ctx.state.assignments.find((a) => a.id === assignmentId) ?? null;
}

function assignmentPhrase(ctx: HistoryContext, a: Assignment | null): string {
  if (!a) return 'an Assignment';
  return `${responsibilityName(ctx, a.responsibilityId)}${onDate(eventDate(ctx, a.eventId))}`;
}

const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

/** Lower-cases a leading "You" mid-sentence. */
const object = (name: string) => (name === 'You' ? 'you' : name);

// ---------------------------------------------------------------------------
// Settings

const TIME_OFF = { routeAround: 'Route around', askVolunteer: 'Ask for a volunteer' } as const;

function settingPhrases(settings: Partial<GroupSettings>): string[] {
  const out: string[] = [];
  // The cover options are hidden now (simplify ticket 07): one plain phrase for any of them.
  if (settings.coveragePolicy || settings.replacementDuty || settings.replacementDeadlineMs !== undefined) {
    out.push('how covers work');
  }
  if (settings.timeOffHandling) out.push(`Time Off handling to ${TIME_OFF[settings.timeOffHandling]}`);
  if (settings.allowDoubling !== undefined) {
    out.push(settings.allowDoubling ? 'one person to hold two seats at an Event' : 'one seat per person per Event');
  }
  return out;
}

function joinPhrases(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

// ---------------------------------------------------------------------------
// One entry

/** " (Holiday: Building closed)" for a Skip Date's reason (ticket 10), or nothing. */
function skipReasonPhrase(reason: string | null | undefined): string {
  const text = reason?.trim().replace(/[.!\s]+$/, '');
  return text ? ` (${text})` : '';
}

/** ", repeats weekly" for repeating Time Off, or nothing. */
function repeatPhrase(weeks: number | null | undefined): string {
  if (!weeks) return '';
  if (weeks === 1) return ', repeats weekly';
  if (weeks === 2) return ', every other week';
  return `, every ${weeks} weeks`;
}

/** The sentence for an entry's cause. */
function causeText(entry: HistoryEntry, ctx: HistoryContext): { text: string; tone: HistoryTone } {
  const cause: Cause = entry.cause;
  const actor = actorName(ctx, entry.actorId);
  const self = (id: MemberId) => entry.actorId === id;
  switch (cause.type) {
    case 'fillSchedule':
      return { text: 'The schedule was filled from the Rotations.', tone: 'neutral' };
    case 'addEvents': {
      const n = cause.events.length;
      return entry.actorId === null
        ? { text: `${plural(n, 'new Event')} added to the schedule.`, tone: 'neutral' }
        : { text: `${actor} added ${plural(n, 'Event')}.`, tone: 'neutral' };
    }
    case 'addSkipDate':
      return {
        text: `${actor} marked ${eventDate(ctx, cause.eventId) ?? 'an Event'} as a day off${skipReasonPhrase(cause.reason)}. Turns move forward one date.`,
        tone: 'neutral',
      };
    case 'removeSkipDate':
      return {
        text: `${actor} removed the day off${onDate(eventDate(ctx, cause.eventId))}. The turns are back as they were.`,
        tone: 'neutral',
      };
    case 'addTimeOff': {
      const { memberId, startsAt, endsAt } = cause.timeOff;
      const from = formatMonthDay(dateIn(startsAt, ctx.timeZone));
      const to = formatMonthDay(dateIn(new Date(Date.parse(endsAt) - 1).toISOString(), ctx.timeZone));
      const range = from === to ? from : `${from} – ${to}`;
      const whose = self(memberId) ? '' : ` for ${nameOf(ctx, memberId)}`;
      return { text: `${actor} added Time Off${whose} (${range}${repeatPhrase(cause.timeOff.repeatEveryWeeks)}).`, tone: 'neutral' };
    }
    case 'removeTimeOff': {
      const off = ctx.state.timeOff.find((t) => t.id === cause.timeOffId);
      const whose = off && !self(off.memberId) ? ` for ${nameOf(ctx, off.memberId)}` : '';
      return { text: `${actor} removed Time Off${whose}.`, tone: 'neutral' };
    }
    case 'requestConfirmation': {
      const n = cause.assignmentIds.length;
      return { text: `${n === 1 ? 'An Assignment was' : `${n} Assignments were`} asked to confirm.`, tone: 'warn' };
    }
    case 'confirm': {
      const a = assignmentIn(entry, ctx, cause.assignmentId);
      return { text: `${actor} confirmed ${assignmentPhrase(ctx, a)}.`, tone: 'ok' };
    }
    case 'decline': {
      const change = entry.changes.find((c) => c.assignmentId === cause.assignmentId);
      const a = assignmentIn(entry, ctx, cause.assignmentId);
      if (change?.before?.coverageRequest?.cover) {
        return { text: `${actor} can no longer cover ${assignmentPhrase(ctx, a)}. It needs cover again.`, tone: 'bad' };
      }
      const holder = change?.before?.memberId ?? a?.coverageRequest?.requestedBy ?? a?.memberId ?? null;
      const why = quoted(cause.reason);
      if (cause.coveredBy) {
        // The cover was found straight away ("I'll find someone to cover", "Pick someone to do it").
        const sentence = coverSentence(entry, ctx);
        if (sentence) return { text: sentence, tone: 'info' };
      }
      if (holder && entry.actorId !== null && holder !== entry.actorId) {
        // Someone saying it for a Stand-in.
        const name = nameOf(ctx, holder);
        return {
          text: `${actor} said ${object(name)} can't make ${assignmentPhrase(ctx, a)}${why}. The group was asked to cover.`,
          tone: 'bad',
        };
      }
      return { text: `${actor} can't make ${assignmentPhrase(ctx, a)}${why}. The group was asked to cover.`, tone: 'bad' };
    }
    case 'withdrawDecline': {
      // "Ana can make Sound on Sun, Nov 22 after all."
      const change = entry.changes.find((c) => c.assignmentId === cause.assignmentId);
      const a = assignmentIn(entry, ctx, cause.assignmentId);
      const holder = change?.after?.memberId ?? a?.memberId ?? null;
      const phrase = `can make ${assignmentPhrase(ctx, a)} after all.`;
      if (holder && entry.actorId !== null && holder !== entry.actorId) {
        return { text: `${actor} said ${object(nameOf(ctx, holder))} ${phrase}`, tone: 'ok' };
      }
      return { text: `${actor} ${phrase}`, tone: 'ok' };
    }
    case 'cover':
    case 'markCovered': {
      const sentence = coverSentence(entry, ctx);
      if (sentence) return { text: sentence, tone: 'info' };
      return { text: `${actor} covered ${assignmentPhrase(ctx, assignmentIn(entry, ctx, cause.assignmentId))}.`, tone: 'info' };
    }
    case 'changeSettings': {
      const parts = settingPhrases(cause.settings);
      return {
        text: parts.length ? `${actor} changed ${joinPhrases(parts)}.` : `${actor} changed the group's settings.`,
        tone: 'neutral',
      };
    }
    case 'rebalance':
      return { text: `${actor} reordered ${responsibilityName(ctx, cause.responsibilityId)} so whoever has done the fewest turns goes first.`, tone: 'neutral' };
    case 'addMember': {
      const name = cause.member.name;
      if (self(cause.member.id)) return { text: `${name} joined the group.`, tone: 'neutral' };
      const placeholder = !cause.member.accountId;
      return { text: `${actor} added ${name}${placeholder ? ' as a stand-in' : ''}.`, tone: 'neutral' };
    }
    case 'qualifyMember':
      return {
        text: `${actor} added ${object(nameOf(ctx, cause.memberId))} to the ${responsibilityName(ctx, cause.responsibilityId)} turns.`,
        tone: 'neutral',
      };
    case 'unqualifyMember':
      return {
        text: `${actor} took ${object(nameOf(ctx, cause.memberId))} out of the ${responsibilityName(ctx, cause.responsibilityId)} Rotation.`,
        tone: 'neutral',
      };
    case 'removeMember':
      return self(cause.memberId)
        ? { text: `${actor} left the group. Their future turns moved to others.`, tone: 'warn' }
        : { text: `${actor} removed ${object(nameOf(ctx, cause.memberId))} from the group. Their future turns moved to others.`, tone: 'warn' };
    case 'claimPlaceholder': {
      // "Ruth Smith joined and took over Ruth's turns." (new name, then the stand-in's old one)
      const who = nameOf(ctx, cause.memberId);
      const was = cause.standInName && cause.standInName !== ctx.state.members.find((m) => m.id === cause.memberId)?.name ? cause.standInName : null;
      const turns = was ? `${was}'s` : who === 'You' ? 'your' : 'their';
      return { text: `${who} joined and took over ${turns} turns.`, tone: 'neutral' };
    }
    case 'mergeStandIn': {
      // "Ruth's stand-in turns now belong to Ruth." The stand-in has left, so name them as added.
      const standIn = ctx.state.members.find((m) => m.id === cause.standInId)?.name;
      const into = nameOf(ctx, cause.intoMemberId, 'you');
      return {
        text: standIn ? `${standIn}'s stand-in turns now belong to ${into}.` : `A stand-in's turns now belong to ${into}.`,
        tone: 'neutral',
      };
    }
    case 'renameMember':
      if (!self(cause.memberId)) return { text: `${actor} renamed a Member to ${cause.name}.`, tone: 'neutral' };
      return actor === 'You'
        ? { text: `You changed your name to ${cause.name}.`, tone: 'neutral' }
        : { text: `${cause.name} changed their name.`, tone: 'neutral' };
    case 'setAdmin':
      // No Admins in the app for now (ADR 0006); older history still has these entries.
      if (self(cause.memberId)) return { text: `${actor} changed their group permissions.`, tone: 'neutral' };
      return { text: `${actor} changed ${object(nameOf(ctx, cause.memberId))}'s group permissions.`, tone: 'neutral' };
    case 'addResponsibility':
      return { text: `${actor} added the job ${cause.responsibility.name}.`, tone: 'neutral' };
    case 'editResponsibility': {
      const { changes } = cause;
      const parts: string[] = [];
      if (changes.name !== undefined) parts.push(`renamed it ${changes.name}`);
      if (changes.headcount !== undefined) {
        parts.push(`set it to ${changes.headcount} ${changes.headcount === 1 ? 'person' : 'people'} per Event`);
      }
      if (changes.requiresConfirmation !== undefined) {
        parts.push(changes.requiresConfirmation ? 'turned on confirmation' : 'turned off confirmation');
      }
      if (changes.turnsGoTo !== undefined) {
        parts.push(changes.turnsGoTo === 'household' ? 'turns go to each household' : 'turns go to each person');
      }
      const name = changes.name !== undefined ? 'a job' : responsibilityName(ctx, cause.responsibilityId);
      return { text: `${actor} changed ${name}${parts.length ? `: ${joinPhrases(parts)}` : ''}.`, tone: 'neutral' };
    }
    case 'makeHousehold':
    case 'addToHousehold':
    case 'renameHousehold':
    case 'removeFromHousehold':
      return householdText(cause, ctx, actor, entry.actorId);
    case 'removeResponsibility':
      return { text: `${actor} removed the job ${responsibilityName(ctx, cause.responsibilityId)}.`, tone: 'warn' };
    case 'reorderResponsibilities':
      return { text: `${actor} changed the order jobs are filled in.`, tone: 'neutral' };
    case 'setPrimaryResponsibility':
      return cause.responsibilityId
        ? { text: `${actor} made ${responsibilityName(ctx, cause.responsibilityId)} the group's main job.`, tone: 'neutral' }
        : { text: `${actor} cleared the group's main job.`, tone: 'neutral' };
    case 'reorderQueue':
      return { text: `${actor} reordered the ${responsibilityName(ctx, cause.responsibilityId)} Rotation.`, tone: 'neutral' };
    case 'addEventSeries': {
      const n = cause.events?.length ?? 0;
      return { text: `${actor} added dates for ${cause.series.name}${n ? ` (${plural(n, 'date')})` : ''}.`, tone: 'neutral' };
    }
    case 'editEventSeries': {
      const moved = cause.replaceFutureEvents !== undefined || cause.changes.repeat !== undefined;
      const name = cause.changes.name ?? seriesName(ctx, cause.seriesId);
      return {
        text: `${actor} changed when ${name} happens${moved ? '. Turns follow to the new dates' : ''}.`,
        tone: moved ? 'warn' : 'neutral',
      };
    }
    case 'removeEventSeries':
      return { text: `${actor} removed the dates for ${seriesName(ctx, cause.seriesId)}.`, tone: 'warn' };
    case 'removeEvent':
      return { text: `${actor} removed the Event${onDate(eventDate(ctx, cause.eventId))}.`, tone: 'warn' };
    case 'makeUpTurnPaid': {
      const turn = ctx.state.makeUpTurns.find((t) => t.id === cause.makeUpTurnId);
      if (!turn) return { text: 'A swapped turn was taken.', tone: 'ok' };
      return {
        text: `${nameOf(ctx, turn.debtorId)} took ${possessive(nameOf(ctx, turn.creditorId))} ${responsibilityName(ctx, turn.responsibilityId)} turn, as swapped.`,
        tone: 'ok',
      };
    }
    default:
      return { text: 'The schedule changed.', tone: 'neutral' };
  }
}

/** First names in the group's order, as households are named ("Mikey & Sarah"). */
function firstNames(ctx: HistoryContext, ids: MemberId[]): string {
  const known = ctx.state.members.filter((m) => ids.includes(m.id)).map((m) => m.name.trim().split(/s+/)[0] || m.name);
  return joinNames(known.length ? known : ['someone']);
}

/** A household as history names it: its name now, or "a household" once it has ended. */
function householdLabel(ctx: HistoryContext, householdId: string): string {
  return ctx.state.households.some((h) => h.id === householdId) ? householdName(ctx.state, householdId) : 'a household';
}

/**
 * Households (ADR 0010, family dinner ticket 03): "Mikey made Mikey & Sarah a household.",
 * "Mikey added Ben to Mikey & Sarah.", "Mikey named Mikey & Sarah “The Wilsons”.",
 * "Carol takes turns on their own now."
 */
function householdText(
  cause: Extract<Cause, { type: 'makeHousehold' | 'addToHousehold' | 'renameHousehold' | 'removeFromHousehold' }>,
  ctx: HistoryContext,
  actor: string,
  actorId: MemberId | null,
): { text: string; tone: HistoryTone } {
  switch (cause.type) {
    case 'makeHousehold':
      return { text: `${actor} made ${firstNames(ctx, cause.memberIds)} a household.`, tone: 'neutral' };
    case 'addToHousehold':
      return {
        text: `${actor} added ${firstNames(ctx, cause.memberIds)} to ${householdLabel(ctx, cause.householdId)}.`,
        tone: 'neutral',
      };
    case 'renameHousehold': {
      const members = ctx.state.members.filter((m) => m.leftAt === null && m.householdId === cause.householdId);
      const who = members.length ? firstNames(ctx, members.map((m) => m.id)) : 'a household';
      return cause.name
        ? { text: `${actor} named ${who} “${cause.name}”.`, tone: 'neutral' }
        : { text: `${actor} took the name off ${who}.`, tone: 'neutral' };
    }
    case 'removeFromHousehold': {
      const who = firstNameOf(ctx, cause.memberId);
      const own = who === 'You' ? 'You take turns on your own now.' : `${who} takes turns on their own now.`;
      return actorId === cause.memberId || actorId === null
        ? { text: own, tone: 'neutral' }
        : { text: `${actor} took ${object(who)} out of the household. ${own}`, tone: 'neutral' };
    }
  }
}

/** Causes about one Assignment, where "1 Assignment changed" adds nothing. */
const SINGLE_ASSIGNMENT = new Set(['confirm', 'decline', 'withdrawDecline', 'cover', 'markCovered', 'requestConfirmation']);

/** What happened to swaps (a cover's "takes your next turn"), in plain words. */
function makeUpTurnText(ctx: HistoryContext, changes: MakeUpTurnChange[]): string[] {
  const out: string[] = [];
  for (const c of changes) {
    const turn = ctx.state.makeUpTurns.find((t) => t.id === c.makeUpTurnId);
    if (!turn) continue;
    const debtor = nameOf(ctx, turn.debtorId);
    const creditor = possessive(nameOf(ctx, turn.creditorId));
    const what = responsibilityName(ctx, turn.responsibilityId);
    const takes = debtor === 'You' ? 'take' : 'takes';
    if (c.before === null && c.after === 'outstanding') {
      out.push(`${debtor} ${takes} ${creditor} next ${what} turn.`);
    } else if (c.after === 'cancelled' || c.after === 'settled') {
      out.push(`${debtor} no longer ${takes} ${creditor} next ${what} turn.`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Covers in plain words (simplify ticket 07)

/** How an outside cover (a typed name, not a Member) is labelled. */
export const NOT_IN_GROUP = 'Not in group';

/** "your" for the viewer, otherwise "Sam's". */
function possessive(name: string): string {
  return name === 'You' ? 'your' : `${name}'s`;
}

/** A Member's first name ("You" for the viewer), as covers are told in sentences. */
function firstNameOf(ctx: HistoryContext, id: MemberId): string {
  if (id === ctx.myMemberId) return 'You';
  const name = ctx.state.members.find((m) => m.id === id)?.name.trim();
  return name ? name.split(/\s+/)[0] : 'A former member';
}

/**
 * The sentence for a covered turn, from the viewer's side, with the swap the engine made
 * (`swapTurn`: the Make-up Turn the cover created; the date is the turn it was placed on):
 * - coverer: "You're covering Grace's Greeter turn on Nov 29. Grace takes your next turn on Dec 13."
 * - who couldn't make it: "Sam's covering for you on Nov 29. You'll take Sam's next turn on Dec 13."
 * - anyone else: "Sam is covering Grace's Greeter turn on Nov 29. Grace takes Sam's next turn on Dec 13."
 * An outside cover has no swap sentence. Null when the Assignment isn't covered.
 */
export function coverMessage(ctx: HistoryContext, a: Assignment, swapTurn: MakeUpTurn | null | undefined): string | null {
  const request = a.coverageRequest;
  const cover = request?.cover;
  if (!request || !cover) return null;
  const job = responsibilityName(ctx, a.responsibilityId);
  const date = eventDate(ctx, a.eventId, false);
  const on = date ? ` on ${date}` : '';
  const requester = request.requestedBy ? firstNameOf(ctx, request.requestedBy) : null;
  const coverer = cover.kind === 'guest' ? cover.guestName.trim() : firstNameOf(ctx, cover.memberId);

  let swapDate: string | null | undefined;
  if (cover.kind === 'member' && requester && swapTurn && (swapTurn.status === 'outstanding' || swapTurn.status === 'paid')) {
    const paying = ctx.state.assignments.find((x) => x.makeUpTurnId === swapTurn.id);
    swapDate = paying ? eventDate(ctx, paying.eventId, false) : null;
  }
  const swapOn = swapDate ? `turn on ${swapDate}` : `${job} turn`;

  if (coverer === 'You') {
    const what = requester ? `${possessive(requester)} ${job} turn` : job;
    const swap = swapDate !== undefined ? ` ${requester} takes your next ${swapOn}.` : '';
    return `You're covering ${what}${on}.${swap}`;
  }
  if (requester === 'You') {
    const swap = swapDate !== undefined ? ` You'll take ${coverer}'s next ${swapOn}.` : '';
    return `${coverer}'s covering for you${on}.${swap}`;
  }
  const what = requester ? `${possessive(requester)} ${job} turn` : job;
  const swap = swapDate !== undefined ? ` ${requester} takes ${coverer}'s next ${swapOn}.` : '';
  return `${coverer} is covering ${what}${on}.${swap}`;
}

/** The cover sentence for a history entry that covered a turn (`cover`, `markCovered`, `decline` with a cover). */
export function coverSentence(entry: HistoryEntry, ctx: HistoryContext): string | null {
  const cause = entry.cause;
  if (cause.type !== 'cover' && cause.type !== 'markCovered' && !(cause.type === 'decline' && cause.coveredBy)) return null;
  const after = entry.changes.find((c) => c.assignmentId === cause.assignmentId)?.after;
  if (!after?.coverageRequest?.cover) return null;
  const created = new Set(entry.makeUpTurns.filter((c) => c.before === null).map((c) => c.makeUpTurnId));
  const swapTurn = ctx.state.makeUpTurns.find((t) => created.has(t.id) && t.coverAssignmentId === after.id);
  return coverMessage(ctx, after, swapTurn);
}

/** Causes whose line is the cover sentence when they covered a turn. */
const COVER_CAUSES = new Set(['cover', 'markCovered', 'decline']);

/**
 * One history entry as a readable line, e.g. "Ben is covering Ana's Sound turn on Nov 22.
 * Ana takes Ben's next turn on Dec 6."
 */
export function describeHistoryEntry(entry: HistoryEntry, ctx: HistoryContext): HistoryLine {
  const { text, tone } = causeText(entry, ctx);
  const details = COVER_CAUSES.has(entry.cause.type) && coverSentence(entry, ctx) ? [] : makeUpTurnText(ctx, entry.makeUpTurns);
  const n = entry.changes.length;
  if (n > 0 && !SINGLE_ASSIGNMENT.has(entry.cause.type) && entry.cause.type !== 'makeUpTurnPaid') {
    details.unshift(`${plural(n, 'Assignment')} changed.`);
  }
  return { text, detail: details.length ? details.join(' ') : null, tone };
}

// ---------------------------------------------------------------------------
// One Assignment's history

export type AssignmentHistoryLine = {
  key: string;
  at: Instant;
  /** What happened to this Assignment. */
  text: string;
  /** Why: the entry's sentence, when it adds something. */
  detail: string | null;
  tone: HistoryTone;
};

function coverLabel(ctx: HistoryContext, a: Assignment): string | null {
  const cover = a.coverageRequest?.cover;
  if (!cover) return null;
  return cover.kind === 'guest' ? `${cover.guestName} (${NOT_IN_GROUP.toLowerCase()})` : object(nameOf(ctx, cover.memberId));
}

/** A Decline reason as ': “Traveling”', or nothing (ticket 16). */
function quoted(reason: string | null | undefined): string {
  const text = reason?.trim();
  return text ? `: “${text}”` : '';
}

/** "Moved from 9:00 AM to 10:30 AM on Sun, Nov 22" when only the time changed (ticket 16). */
function sameDayMove(ctx: HistoryContext, fromEventId: string, toEventId: string): string | null {
  const from = ctx.state.events.find((e) => e.id === fromEventId);
  const to = ctx.state.events.find((e) => e.id === toEventId);
  if (!from || !to) return null;
  const date = formatDayShort(dateIn(to.startsAt, ctx.timeZone));
  return `Moved from ${formatTimeIn(from.startsAt, ctx.timeZone)} to ${formatTimeIn(to.startsAt, ctx.timeZone)} on ${date}`;
}

/** What one change did to its Assignment, e.g. "Moved from Sun, Nov 22 to Sun, Nov 29". */
export function describeAssignmentChange(change: AssignmentChange, ctx: HistoryContext): { text: string; tone: HistoryTone } {
  const { before, after } = change;
  if (!before && after) {
    const who = after.memberId ? nameOf(ctx, after.memberId) : null;
    if (!who) return { text: 'Added. No one was available yet', tone: 'bad' };
    if (after.makeUpTurnId) return { text: `Assigned to ${object(who)} as a swapped turn`, tone: 'info' };
    return { text: `Assigned to ${object(who)} by Rotation`, tone: 'neutral' };
  }
  if (before && !after) return { text: 'Removed from the schedule', tone: 'warn' };
  if (!before || !after) return { text: 'Updated', tone: 'neutral' };

  if (before.eventId !== after.eventId) {
    const from = eventDate(ctx, before.eventId);
    const to = eventDate(ctx, after.eventId);
    const sameDay = from && from === to ? sameDayMove(ctx, before.eventId, after.eventId) : null;
    if (sameDay) return { text: sameDay, tone: 'warn' };
    return { text: from && to ? `Moved from ${from} to ${to}` : to ? `Moved to ${to}` : 'Moved to another Event', tone: 'warn' };
  }
  const coverBefore = before.coverageRequest?.cover ?? null;
  const coverAfter = after.coverageRequest?.cover ?? null;
  if (!coverBefore && coverAfter) return { text: `Covered by ${coverLabel(ctx, after)}`, tone: 'info' };
  if (coverBefore && !coverAfter && after.coverageRequest) return { text: 'Cover withdrawn. Needs cover again', tone: 'bad' };
  if (!before.coverageRequest && after.coverageRequest) {
    const who = nameOf(ctx, after.coverageRequest.requestedBy ?? after.memberId);
    const reason = after.coverageRequest.reason;
    if (reason === 'declined') return { text: `${who} can't make it${quoted(after.coverageRequest.note)}. Needs cover`, tone: 'bad' };
    if (reason === 'timeOff') return { text: `${who} ${who === 'You' ? 'have' : 'has'} dates off. Needs cover`, tone: 'bad' };
    return { text: 'No one available. Needs cover', tone: 'bad' };
  }
  if (before.coverageRequest && !after.coverageRequest) return { text: `Back with ${object(nameOf(ctx, after.memberId))}`, tone: 'neutral' };
  if (before.memberId !== after.memberId) {
    const to = after.memberId ? object(nameOf(ctx, after.memberId)) : 'no one';
    const from = before.memberId ? object(nameOf(ctx, before.memberId)) : 'no one';
    return { text: `Reassigned from ${from} to ${to}`, tone: 'warn' };
  }
  if (!before.makeUpTurnId && after.makeUpTurnId) return { text: 'Now a swapped turn', tone: 'info' };
  if (before.makeUpTurnId && !after.makeUpTurnId) return { text: 'No longer a swapped turn', tone: 'neutral' };
  if (before.confirmation !== after.confirmation) {
    if (after.confirmation === 'confirmed') return { text: `Confirmed by ${object(nameOf(ctx, after.memberId))}`, tone: 'ok' };
    if (after.confirmation === 'requested') return { text: `${nameOf(ctx, after.memberId)} asked to confirm`, tone: 'warn' };
    if (after.confirmation === 'notYetRequested') return { text: 'Confirmation will be asked for closer to the Event', tone: 'neutral' };
    return { text: 'No confirmation needed', tone: 'neutral' };
  }
  return { text: 'Updated', tone: 'neutral' };
}

/**
 * The timeline of one Assignment, oldest first: each change to it, plus the payment of a
 * Make-up Turn it carried.
 */
export function assignmentHistory(
  entries: HistoryRecord[],
  assignmentId: string,
  ctx: HistoryContext,
): AssignmentHistoryLine[] {
  const assignment = ctx.state.assignments.find((a) => a.id === assignmentId);
  const out: AssignmentHistoryLine[] = [];
  const ordered = [...entries].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || Number(a.id) - Number(b.id));
  for (const entry of ordered) {
    const change = entry.changes.find((c) => c.assignmentId === assignmentId);
    if (change) {
      const { text, tone } = describeAssignmentChange(change, ctx);
      const why = causeText(entry, ctx).text;
      const routine = entry.cause.type === 'fillSchedule' || (entry.cause.type === 'addEvents' && entry.actorId === null);
      out.push({ key: `${entry.id}:${assignmentId}`, at: entry.at, text, detail: routine ? null : why, tone });
    } else if (
      entry.cause.type === 'makeUpTurnPaid' &&
      assignment?.makeUpTurnId &&
      entry.cause.makeUpTurnId === assignment.makeUpTurnId
    ) {
      out.push({ key: `${entry.id}:paid`, at: entry.at, text: 'Swapped turn taken', detail: null, tone: 'ok' });
    }
  }
  return out;
}

/**
 * "Moved from Sun, Nov 22 to Sun, Nov 29: Sam marked Sun, Nov 22 as a Skip Date." for the
 * Assignment's latest move, or null when it never moved.
 */
export function movedNotice(entries: HistoryRecord[], assignmentId: string, ctx: HistoryContext): string | null {
  const ordered = [...entries].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || Number(b.id) - Number(a.id));
  for (const entry of ordered) {
    const change = entry.changes.find((c) => c.assignmentId === assignmentId);
    if (change?.before && change.after && change.before.eventId !== change.after.eventId) {
      const { text } = describeAssignmentChange(change, ctx);
      return `${text}. ${causeText(entry, ctx).text}`;
    }
  }
  return null;
}

/** Newest first, for the Group's "Schedule history" list. */
export function historyLines(entries: HistoryRecord[], ctx: HistoryContext): (HistoryLine & { key: string; at: Instant })[] {
  return [...entries]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || Number(b.id) - Number(a.id))
    .map((entry) => ({ key: entry.id, at: entry.at, ...describeHistoryEntry(entry, ctx) }));
}

// ---------------------------------------------------------------------------
// Bring list lines (family dinner ticket 05)
//
// What happened to a Bring list item (`public.bring_item_log`, docs/adr/0011-bring-list.md), in
// the same sentences for Activity and for push notifications (src/notify/bring.ts). Who sees a
// line follows the prototype: an item given to you, and an item taken off you, are only for
// your household; "I'll bring it" and "Can't bring it" are for the whole Group.

/** One `bring_item_log` row, with its row id. */
export type BringLogRecord = BringLogEntry & { id: string };

/** The `bring_item_log` columns the app and the notify function read. */
export type BringLogRow = {
  id: number | string;
  group_id: string;
  item_id: string;
  event_id: string;
  responsibility_id: string;
  kind: BringLogEntry['kind'];
  item_text: string;
  to_household_id: string | null;
  to_member_id: string | null;
  from_household_id: string | null;
  from_member_id: string | null;
  actor_id: string | null;
  at: string;
};

const columnsOrNull = (householdId: string | null, memberId: string | null) =>
  householdId || memberId ? { toHouseholdId: householdId, toMemberId: memberId } : null;

export function bringLogFromRow(row: BringLogRow): BringLogRecord & { groupId: string } {
  return {
    id: String(row.id),
    groupId: row.group_id,
    kind: row.kind,
    itemId: row.item_id,
    eventId: row.event_id,
    responsibilityId: row.responsibility_id,
    text: row.item_text,
    to: columnsOrNull(row.to_household_id, row.to_member_id),
    from: columnsOrNull(row.from_household_id, row.from_member_id),
    actorId: row.actor_id ?? '',
    at: new Date(Date.parse(row.at)).toISOString(),
  };
}

/** A Group's households, for the bring lines (the engine state has them when loaded whole). */
export type BringLineContext = HistoryContext & { bring?: Pick<BringData, 'households' | 'memberHousehold'> };

const NO_HOUSEHOLDS: Pick<BringData, 'households' | 'memberHousehold'> = { households: [], memberHousehold: {} };

function bringContext(ctx: BringLineContext, entry: BringLogEntry) {
  const { state } = ctx;
  const units = bringUnits(state, ctx.bring ?? NO_HOUSEHOLDS);
  const event = state.events.find((e) => e.id === entry.eventId);
  const day = event ? formatDayShort(dateIn(event.startsAt, ctx.timeZone)) : null;
  const job = state.responsibilities.find((r) => r.id === entry.responsibilityId)?.name ?? 'the dinner';
  return {
    units,
    job,
    /** "Family dinner, Sun, Dec 20" */
    jobDay: day ? `${job}, ${day}` : job,
    /** "Family dinner on Sun, Dec 20" */
    jobOnDay: day ? `${job} on ${day}` : job,
    to: entry.to ? itemUnit(entry.to, units) : null,
    from: entry.from ? itemUnit(entry.from, units) : null,
    hosts: hostUnits(state, units, entry.eventId, entry.responsibilityId),
  };
}

const firstOf = (state: GroupState, id: MemberId | null | undefined) => {
  const name = id ? state.members.find((m) => m.id === id)?.name.trim() : '';
  return name ? name.split(/\s+/)[0] : 'Someone';
};

/** "Bring Rolls to Family dinner, Sun, Dec 20 (Mikey & Sarah are hosting)": an item was given to you. */
export function bringGivenSentence(entry: BringLogEntry, ctx: BringLineContext): string {
  const c = bringContext(ctx, entry);
  const hosting = c.hosts.length ? hostLine(c.hosts) : 'no one hosting yet';
  return `Bring ${entry.text} to ${c.jobDay} (${hosting})`;
}

/** "Carol can't bring Rolls to Family dinner on Sun, Dec 20. It's open for anyone now." */
export function bringGivenBackSentence(entry: BringLogEntry, ctx: BringLineContext): string {
  const c = bringContext(ctx, entry);
  const who = c.from?.shortName ?? firstOf(ctx.state, entry.actorId);
  return `${who} can't bring ${entry.text} to ${c.jobOnDay}. It's open for anyone now.`;
}

/** "Sarah said your household will bring Rolls to Family dinner, Sun, Dec 20." */
export function bringClaimedForHouseholdSentence(entry: BringLogEntry, ctx: BringLineContext): string {
  const c = bringContext(ctx, entry);
  return `${firstOf(ctx.state, entry.actorId)} said your household will bring ${entry.text} to ${c.jobDay}.`;
}

/** The people an entry's item went to (`to`) or was taken from (`from`), as active Member ids. */
export function bringLogPeople(entry: BringLogEntry, ctx: BringLineContext, side: 'to' | 'from'): MemberId[] {
  const c = bringContext(ctx, entry);
  return (side === 'to' ? c.to : c.from)?.memberIds ?? [];
}

/** The date's hosts (everyone sharing its turn), as Member ids. */
export function bringLogHosts(entry: BringLogEntry, ctx: BringLineContext): MemberId[] {
  return bringContext(ctx, entry).hosts.flatMap((h) => h.memberIds);
}

/**
 * The Activity line for a Bring list change, for the viewer, or null when it isn't theirs to
 * see: a given item is only for the household it went to, an item taken off someone only for
 * them (a quiet line, never a push). Your own actions aren't repeated back to you, except
 * "I'll bring it" and "Can't bring it", which the whole Group sees.
 */
export function describeBringLog(entry: BringLogEntry, ctx: BringLineContext): HistoryLine | null {
  const me = ctx.myMemberId;
  const c = bringContext(ctx, entry);
  const mineTo = !!me && !!c.to?.memberIds.includes(me);
  const mineFrom = !!me && !!c.from?.memberIds.includes(me);
  const byMe = !!me && entry.actorId === me;
  switch (entry.kind) {
    case 'given':
      if (!mineTo || byMe) return null;
      return { text: `${bringGivenSentence(entry, ctx)}.`, detail: null, tone: 'info' };
    case 'taken':
      if (!mineFrom || byMe) return null;
      return { text: `You don't need to bring ${entry.text} to ${c.jobOnDay} any more.`, detail: null, tone: 'neutral' };
    case 'claimed': {
      if (byMe) return { text: `You'll bring ${entry.text} to ${c.jobOnDay}.`, detail: null, tone: 'ok' };
      if (mineTo) return { text: bringClaimedForHouseholdSentence(entry, ctx), detail: null, tone: 'ok' };
      const who = c.to?.name ?? firstOf(ctx.state, entry.actorId);
      return { text: `${who} will bring ${entry.text} to ${c.jobOnDay}.`, detail: null, tone: 'ok' };
    }
    case 'givenBack':
      if (byMe) return { text: `You can't bring ${entry.text} to ${c.jobOnDay}. It's open for anyone now.`, detail: null, tone: 'warn' };
      return { text: bringGivenBackSentence(entry, ctx), detail: null, tone: 'warn' };
  }
}
