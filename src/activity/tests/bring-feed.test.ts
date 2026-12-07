/** Bring list lines in Activity (family dinner ticket 05): who sees which line, and its words. */
import { describe, expect, it } from 'vitest';

import type { GroupState } from '../../engine';
import { act, setup } from '../../engine/tests/scenario';
import { bringLogFromRow, describeBringLog, type BringLogRecord } from '../../schedule/history';
import type { ScheduleGroup } from '../../schedule/views';
import { bringActivityItems, filterActivity, mergeActivity, type BringFeedEntry } from '../feed';

const PEOPLE = ['mikey', 'sarah', 'josh', 'emily', 'carol'];

/** Mikey & Sarah host w1 (Sun Jan 3, 2027); Josh & Emily are a household; Carol is on her own. */
function family(): GroupState {
  let state = setup({ members: PEOPLE, responsibilities: [{ id: 'dinner', turnsGoTo: 'household', qualified: PEOPLE }] });
  state = act(state, { type: 'makeHousehold', householdId: 'h-wilson', memberIds: ['mikey', 'sarah'] }, { by: 'mikey' }).state;
  state = act(state, { type: 'makeHousehold', householdId: 'h-josh', memberIds: ['josh', 'emily'] }, { by: 'josh' }).state;
  return state;
}

const STATE = family();
const AT = '2026-12-28T10:00:00.000Z';
let n = 0;
function entry(over: Partial<BringLogRecord>): BringFeedEntry {
  return {
    id: String(++n),
    groupId: 'g1',
    kind: 'given',
    itemId: 'i1',
    eventId: 'w1',
    responsibilityId: 'dinner',
    text: 'Rolls',
    to: null,
    from: null,
    actorId: 'mikey',
    at: AT,
    ...over,
  };
}

const JOSHES = { toHouseholdId: 'h-josh', toMemberId: null };
const line = (e: BringLogRecord, me: string) => describeBringLog(e, { state: STATE, myMemberId: me, timeZone: 'UTC' })?.text ?? null;

describe('Bring list lines', () => {
  it('a given item: only for the household it went to', () => {
    const given = entry({ to: JOSHES });
    expect(line(given, 'emily')).toBe('Bring Rolls to dinner, Sun, Jan 3 (mikey & sarah are hosting).');
    expect(line(given, 'carol')).toBeNull();
    expect(line(given, 'mikey')).toBeNull();
  });

  it('taken off someone: a quiet line for them only', () => {
    const taken = entry({ kind: 'taken', from: JOSHES });
    expect(line(taken, 'josh')).toBe("You don't need to bring Rolls to dinner on Sun, Jan 3 any more.");
    expect(describeBringLog(taken, { state: STATE, myMemberId: 'josh', timeZone: 'UTC' })?.tone).toBe('neutral');
    expect(line(taken, 'carol')).toBeNull();
  });

  it('"I\'ll bring it" and "Can\'t bring it": for everyone', () => {
    const claimed = entry({ kind: 'claimed', to: JOSHES, actorId: 'emily' });
    expect(line(claimed, 'emily')).toBe("You'll bring Rolls to dinner on Sun, Jan 3.");
    expect(line(claimed, 'josh')).toBe('emily said your household will bring Rolls to dinner, Sun, Jan 3.');
    expect(line(claimed, 'carol')).toBe('josh & emily will bring Rolls to dinner on Sun, Jan 3.');
    const back = entry({ kind: 'givenBack', from: JOSHES, actorId: 'josh' });
    expect(line(back, 'mikey')).toBe("josh & emily can't bring Rolls to dinner on Sun, Jan 3. It's open for anyone now.");
    expect(line(back, 'josh')).toBe("You can't bring Rolls to dinner on Sun, Jan 3. It's open for anyone now.");
  });

  it('reads bring_item_log rows', () => {
    expect(
      bringLogFromRow({
        id: 7,
        group_id: 'g1',
        item_id: 'i1',
        event_id: 'w1',
        responsibility_id: 'dinner',
        kind: 'givenBack',
        item_text: 'Rolls',
        to_household_id: null,
        to_member_id: null,
        from_household_id: null,
        from_member_id: 'carol',
        actor_id: 'carol',
        at: '2026-12-28 10:00:00+00',
      }),
    ).toEqual({
      id: '7',
      groupId: 'g1',
      kind: 'givenBack',
      itemId: 'i1',
      eventId: 'w1',
      responsibilityId: 'dinner',
      text: 'Rolls',
      to: null,
      from: { toHouseholdId: null, toMemberId: 'carol' },
      actorId: 'carol',
      at: '2026-12-28T10:00:00.000Z',
    });
  });

  it('as feed items: opening the date, under "All" only, merged by time', () => {
    const group: ScheduleGroup = { id: 'g1', name: 'Family', timeZone: 'UTC', state: STATE, myMemberId: 'emily' };
    const ctx = { now: '2026-12-28T12:00:00.000Z', viewerTimeZone: 'UTC', lastSeenAt: '2026-12-28T09:00:00.000Z' };
    const items = bringActivityItems(
      [entry({ to: JOSHES }), entry({ kind: 'taken', from: { toHouseholdId: null, toMemberId: 'carol' } }), entry({ kind: 'givenBack', from: JOSHES, actorId: 'josh', at: '2026-12-28T11:00:00.000Z' })],
      [group],
      new Map(),
      ctx,
    );
    expect(items.map((i) => i.text)).toEqual([
      'Bring Rolls to dinner, Sun, Jan 3 (mikey & sarah are hosting).',
      "josh & emily can't bring Rolls to dinner on Sun, Jan 3. It's open for anyone now.",
    ]);
    const seat = STATE.assignments.find((a) => a.eventId === 'w1' && a.responsibilityId === 'dinner')!;
    expect(items[0]).toMatchObject({ icon: 'list', kind: 'bring', unread: true, target: { kind: 'assignment', groupId: 'g1', assignmentId: seat.id } });
    expect(filterActivity(items, 'change')).toEqual([]);
    expect(mergeActivity([], items).map((i) => i.at)).toEqual(['2026-12-28T11:00:00.000Z', AT]);
  });
});
