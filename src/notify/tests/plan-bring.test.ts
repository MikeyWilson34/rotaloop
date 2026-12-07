/**
 * Bring list notifications (family dinner ticket 05): the host prompt at each person's own timing,
 * the 3-days-before follow-up, late hosts after a cover, no duplicates, and the item pushes.
 */
import { describe, expect, it } from 'vitest';

import type { BringData, BringItem } from '../../db/bringList';
import type { GroupState, HistoryEntry, Instant } from '../../engine';
import { act, setup } from '../../engine/tests/scenario';
import type { BringLogRecord } from '../../schedule/history';
import {
  bringWhen,
  hostChangedDates,
  planBringItemNotifications,
  planBringPrompts,
  planBringPromptsAfterCommand,
  type BringNotifyGroup,
} from '../bring';
import type { NotificationItem, NotifyProfile } from '../plan';

const PEOPLE = ['mikey', 'sarah', 'josh', 'emily', 'carol'];

/**
 * Mikey & Sarah and Josh & Emily are households; Carol is on her own. Family dinner (turns by
 * household, Bring list on) every Sunday from Jan 3, 2027 at 09:00 UTC: w1 Mikey & Sarah, w2 Josh
 * & Emily, w3 Carol. Greeter takes turns by person, without a Bring list.
 */
function family(): GroupState {
  let state = setup({
    members: PEOPLE,
    responsibilities: [
      { id: 'dinner', turnsGoTo: 'household', qualified: PEOPLE },
      { id: 'greeter', qualified: PEOPLE },
    ],
  });
  state = act(state, { type: 'renameMember', memberId: 'mikey', name: 'Mikey Wilson' }).state;
  state = act(state, { type: 'makeHousehold', householdId: 'h-wilson', memberIds: ['mikey', 'sarah'] }, { by: 'mikey' }).state;
  state = act(state, { type: 'makeHousehold', householdId: 'h-josh', memberIds: ['josh', 'emily'] }, { by: 'josh' }).state;
  return { ...state, responsibilities: state.responsibilities.map((r) => (r.id === 'dinner' ? { ...r, name: 'Family dinner' } : r)) };
}

const hosts = (state: GroupState, week: string) => state.assignments.find((a) => a.eventId === week && a.responsibilityId === 'dinner')!;

function profile(id: string, over: Partial<NotifyProfile> = {}): NotifyProfile {
  return {
    accountId: `acct-${id}`,
    pushEnabled: true,
    notifyCoverageRequests: true,
    notifyChanges: true,
    reminderDaysBefore: [1],
    reminderTime: '18:00:00',
    timeZone: 'UTC',
    adminAlertLeadTimeMs: 0,
    ...over,
  };
}

function profiles(over: Record<string, Partial<NotifyProfile>> = {}) {
  return new Map(PEOPLE.map((p) => [`acct-${p}`, profile(p, over[p])]));
}

function item(over: Partial<BringItem> = {}): BringItem {
  return {
    id: 'i1',
    eventId: 'w1',
    responsibilityId: 'dinner',
    position: 0,
    text: 'Rolls',
    toHouseholdId: null,
    toMemberId: null,
    version: 1,
    createdBy: 'mikey',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedBy: 'mikey',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...over,
  };
}

function group(state = family(), items: BringItem[] = [], jobs = ['dinner']): BringNotifyGroup {
  const bring: BringData = { items, households: [], memberHousehold: {}, bringListJobIds: jobs };
  return { id: 'g1', name: 'Family', state, bring };
}

const who = (items: NotificationItem[]) => items.map((i) => i.accountId.replace('acct-', '')).sort();

// w1 is Sun Jan 3, 09:00 UTC. With the default 1 week at 18:00: Sun Dec 27, 18:00.
const PROMPT = '2026-12-27T18:00:00.000Z';
const FOLLOW_UP = '2026-12-31T18:00:00.000Z';
const at = (iso: string, minutes = 0): Instant => new Date(Date.parse(iso) + minutes * 60_000).toISOString();

describe('the host prompt', () => {
  it('the fixture: Mikey & Sarah host w1, Josh & Emily w2, Carol w3', () => {
    const state = family();
    expect(['w1', 'w2', 'w3'].map((w) => hosts(state, w).memberId)).toEqual(['mikey', 'josh', 'carol']);
  });

  it('goes to everyone in the hosting household at their reminder time a week before', () => {
    expect(planBringPrompts({ groups: [group()], profiles: profiles(), now: at(PROMPT, -1) }).send.filter((i) => i.eventId === 'w1')).toEqual([]);
    const { send } = planBringPrompts({ groups: [group()], profiles: profiles(), now: at(PROMPT, 5) });
    const w1 = send.filter((i) => i.eventId === 'w1');
    expect(who(w1)).toEqual(['mikey', 'sarah']);
    expect(w1[0]).toMatchObject({
      kind: 'bringPrompt',
      offsetKey: 'prompt',
      title: "You're hosting Family dinner",
      body: "You're hosting Family dinner next Sunday. Ask for contributions. · Family",
      url: `/assignment/g1/${hosts(group().state, 'w1').id}?bring=1`,
    });
  });

  it('each host has their own timing: 2 weeks, 3 days, 1 day before', () => {
    const p = profiles({ mikey: { bringReminderDays: 14 }, sarah: { bringReminderDays: 3 } });
    const twoWeeks = planBringPrompts({ groups: [group()], profiles: p, now: '2026-12-20T18:05:00.000Z' }).send;
    expect(who(twoWeeks.filter((i) => i.eventId === 'w1'))).toEqual(['mikey']);
    expect(twoWeeks.find((i) => i.eventId === 'w1')?.body).toMatch(/^You're hosting Family dinner on Sun, Jan 3\./);
    const threeDays = planBringPrompts({ groups: [group()], profiles: p, now: '2026-12-31T18:05:00.000Z' }).send.filter((i) => i.eventId === 'w1');
    expect(threeDays.find((i) => i.accountId === 'acct-sarah')).toMatchObject({ offsetKey: 'prompt', body: expect.stringMatching(/hosting Family dinner on Sunday\./) });
    // Mikey (2 weeks) gets the follow-up at the same moment instead.
    expect(threeDays.find((i) => i.accountId === 'acct-mikey')).toMatchObject({ offsetKey: 'followUp' });
  });

  it('not for a list with an item, a Job without a Bring list, or someone with push off', () => {
    const now = at(PROMPT, 5);
    const w1 = (g: BringNotifyGroup, p = profiles()) => planBringPrompts({ groups: [g], profiles: p, now }).send.filter((i) => i.eventId === 'w1');
    expect(w1(group(family(), [item()]))).toEqual([]);
    // With the Bring list on Greeter instead, only Greeter's host hears (Greeter goes to each person).
    expect(w1(group(family(), [], ['greeter'])).every((i) => i.title === "You're hosting greeter")).toBe(true);
    expect(who(w1(group(), profiles({ sarah: { pushEnabled: false } })))).toEqual(['mikey']);
  });

  it('follows up 3 days before while it is still empty, only for leads over 3 days', () => {
    const p = profiles({ sarah: { bringReminderDays: 3 } });
    const plan = planBringPrompts({ groups: [group()], profiles: p, now: at(FOLLOW_UP, 5) });
    const followUps = plan.send.filter((i) => i.eventId === 'w1' && i.offsetKey === 'followUp');
    expect(who(followUps)).toEqual(['mikey']);
    expect(followUps[0]).toMatchObject({
      title: 'Nothing asked for yet',
      body: "Family dinner is on Sunday and nobody's been asked to bring anything yet. Ask for contributions now? · Family",
    });
    // The prompt is recorded with it, so it can't come after the follow-up.
    expect(plan.silent.map((i) => i.dedupeKey)).toContain(`bringPrompt:g1:w1:dinner:prompt:acct-mikey`);
    expect(planBringPrompts({ groups: [group(family(), [item()])], profiles: p, now: at(FOLLOW_UP, 5) }).send.filter((i) => i.eventId === 'w1')).toEqual([]);
  });

  it('sends each prompt once, simulating the 15-minute job from Dec 20 to the dinners', { timeout: 30_000 }, () => {
    const p = profiles({ sarah: { bringReminderDays: 1 }, josh: { bringReminderDays: 14 } });
    const claimed = new Set<string>();
    const sent: NotificationItem[] = [];
    for (let t = Date.parse('2026-12-20T00:00:00.000Z'); t < Date.parse('2027-01-10T09:00:00.000Z'); t += 15 * 60_000) {
      const plan = planBringPrompts({ groups: [group()], profiles: p, now: new Date(t).toISOString() });
      for (const i of plan.silent) claimed.add(i.dedupeKey);
      for (const i of plan.send) {
        if (claimed.has(i.dedupeKey)) continue;
        claimed.add(i.dedupeKey);
        sent.push(i);
      }
    }
    const w1 = sent.filter((i) => i.eventId === 'w1').map((i) => `${i.accountId.replace('acct-', '')} ${i.offsetKey} ${i.title}`);
    expect(w1).toEqual([
      "mikey prompt You're hosting Family dinner",
      'mikey followUp Nothing asked for yet',
      "sarah prompt You're hosting Family dinner",
    ]);
    // Josh & Emily host w2 (Jan 10): Josh 2 weeks before plus the follow-up, Emily a week before plus the follow-up.
    expect(sent.filter((i) => i.eventId === 'w2').map((i) => `${i.accountId.replace('acct-', '')} ${i.offsetKey}`)).toEqual([
      'josh prompt',
      'emily prompt',
      'josh followUp',
      'emily followUp',
    ]);
  });

  it('a late host (or a longer lead) is prompted on the next run, once', () => {
    // Two days past Sarah's prompt time, long after the grace period: she still gets it.
    const late = planBringPrompts({ groups: [group()], profiles: profiles(), now: '2026-12-29T03:00:00.000Z' }).send.filter((i) => i.eventId === 'w1');
    expect(who(late)).toEqual(['mikey', 'sarah']);
    expect(late[0]).toMatchObject({ offsetKey: 'prompt', body: expect.stringMatching(/^You're hosting Family dinner on Sunday\./) });
    // Past the follow-up time, a late host gets the prompt (once), not a follow-up.
    const later = planBringPrompts({ groups: [group()], profiles: profiles(), now: '2027-01-02T03:00:00.000Z' }).send.filter((i) => i.eventId === 'w1');
    expect(later.map((i) => i.offsetKey)).toEqual(['prompt', 'prompt']);
    expect(later.map((i) => i.dedupeKey)).toEqual(late.map((i) => i.dedupeKey));
  });

  it('says when: today, tomorrow, on Thursday, next Sunday, or the date', () => {
    expect(['2027-01-03', '2027-01-04', '2027-01-07', '2027-01-10', '2027-01-17'].map((d) => bringWhen(d, '2027-01-03'))).toEqual([
      'today',
      'tomorrow',
      'on Thursday',
      'next Sunday',
      'on Sun, Jan 17',
    ]);
  });
});

describe('new hosts after a cover', () => {
  /** Mikey & Sarah can't make w1; Emily covers it on `when`. */
  function covered(when: Instant): { state: GroupState; history: HistoryEntry[] } {
    let state = family();
    const turn = hosts(state, 'w1');
    state = act(state, { type: 'decline', assignmentId: turn.id }, { by: 'sarah', at: when }).state;
    const result = act(state, { type: 'cover', assignmentId: turn.id }, { by: 'emily', at: when });
    return { state: result.state, history: result.history };
  }

  it('finds the dates that changed hands', () => {
    const { history } = covered('2026-12-30T12:00:00.000Z');
    expect([...hostChangedDates(history)]).toContain('w1:dinner');
  });

  it('prompts the new household straight away when they are inside their timing; not the one who covered', () => {
    const now = '2026-12-30T12:00:00.000Z';
    const { state, history } = covered(now);
    const plan = planBringPromptsAfterCommand({ group: group(state), history, profiles: profiles(), now });
    expect(who(plan.send)).toEqual(['josh']);
    expect(plan.send[0]).toMatchObject({
      offsetKey: 'prompt',
      title: "You're now hosting Family dinner",
      body: "You're now hosting Family dinner on Sun, Jan 3. Ask for contributions. · Family",
    });
    // Emily covered it herself: her prompt is recorded, not sent, so the job doesn't send it later.
    expect(who(plan.silent)).toEqual(['emily']);
    // The job's next run plans the same keys, which are taken by then.
    const job = planBringPrompts({ groups: [group(state)], profiles: profiles(), now: at(now, 15) }).send.filter((i) => i.eventId === 'w1');
    expect(job.map((i) => i.dedupeKey).sort()).toEqual([...plan.send, ...plan.silent].map((i) => i.dedupeKey).sort());
  });

  it('waits for their own timing when the cover is early, and skips a list that has items', () => {
    const early = '2026-12-21T12:00:00.000Z';
    const { state, history } = covered(early);
    expect(planBringPromptsAfterCommand({ group: group(state), history, profiles: profiles(), now: early }).send).toEqual([]);
    expect(who(planBringPromptsAfterCommand({ group: group(state), history, profiles: profiles({ josh: { bringReminderDays: 14 } }), now: early }).send)).toEqual(['josh']);
    const late = '2026-12-30T12:00:00.000Z';
    const after = covered(late);
    expect(planBringPromptsAfterCommand({ group: group(after.state, [item()]), history: after.history, profiles: profiles(), now: late }).send).toEqual([]);
  });
});

describe('item notifications', () => {
  const NOW = '2026-12-28T10:00:00.000Z';
  let id = 0;
  function entry(over: Partial<BringLogRecord>): BringLogRecord {
    return {
      id: String(++id),
      kind: 'given',
      itemId: 'i1',
      eventId: 'w1',
      responsibilityId: 'dinner',
      text: 'Rolls',
      to: null,
      from: null,
      actorId: 'mikey',
      at: NOW,
      ...over,
    };
  }
  const plan = (log: BringLogRecord[], p = profiles()) => planBringItemNotifications({ group: group(), log, profiles: p, now: NOW });

  it('an item given to a household: everyone in it, in the prototype’s words', () => {
    const items = plan([entry({ to: { toHouseholdId: 'h-josh', toMemberId: null } })]);
    expect(who(items)).toEqual(['emily', 'josh']);
    expect(items[0]).toMatchObject({
      kind: 'bringItem',
      offsetKey: 'given',
      title: 'Bring Rolls',
      body: 'Bring Rolls to Family dinner, Sun, Jan 3 (Mikey & sarah are hosting) · Family',
      url: `/assignment/g1/${hosts(group().state, 'w1').id}`,
    });
    expect(items.map((i) => i.dedupeKey).sort()).toEqual([`bringItem:g1:${id}:acct-emily`, `bringItem:g1:${id}:acct-josh`]);
  });

  it('an item given to a person on their own; never to whoever gave it', () => {
    expect(who(plan([entry({ to: { toHouseholdId: null, toMemberId: 'carol' } })]))).toEqual(['carol']);
    expect(plan([entry({ to: { toHouseholdId: null, toMemberId: 'carol' }, actorId: 'carol' })])).toEqual([]);
    // A host gives an item to their own household: only the other host hears.
    expect(who(plan([entry({ to: { toHouseholdId: 'h-wilson', toMemberId: null } })]))).toEqual(['sarah']);
  });

  it('"Can\'t bring it" tells the hosts', () => {
    const items = plan([entry({ kind: 'givenBack', from: { toHouseholdId: 'h-josh', toMemberId: null }, actorId: 'emily' })]);
    expect(who(items)).toEqual(['mikey', 'sarah']);
    expect(items[0]).toMatchObject({
      title: 'Rolls is open again',
      body: "josh & emily can't bring Rolls to Family dinner on Sun, Jan 3. It's open for anyone now. · Family",
    });
  });

  it('"I\'ll bring it" tells the rest of the claimer’s household only; a taken item sends nothing', () => {
    const claimed = plan([entry({ kind: 'claimed', to: { toHouseholdId: 'h-josh', toMemberId: null }, actorId: 'emily' })]);
    expect(who(claimed)).toEqual(['josh']);
    expect(claimed[0].body).toBe('emily said your household will bring Rolls to Family dinner, Sun, Jan 3. · Family');
    expect(plan([entry({ kind: 'claimed', to: { toHouseholdId: null, toMemberId: 'carol' }, actorId: 'carol' })])).toEqual([]);
    expect(plan([entry({ kind: 'taken', from: { toHouseholdId: 'h-josh', toMemberId: null } })])).toEqual([]);
  });

  it('nothing for an old entry, a date that started, or push off', () => {
    const to = { toHouseholdId: null, toMemberId: 'carol' };
    expect(plan([entry({ to, at: '2026-12-26T09:00:00.000Z' })])).toEqual([]);
    expect(planBringItemNotifications({ group: group(), log: [entry({ to })], profiles: profiles(), now: '2027-01-03T10:00:00.000Z' })).toEqual([]);
    expect(plan([entry({ to })], profiles({ carol: { pushEnabled: false } }))).toEqual([]);
  });
});
