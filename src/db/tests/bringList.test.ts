/** Bring lists (family dinner ticket 04): the pure rules in src/db/bringList.ts. */
import { describe, expect, it } from 'vitest';

import { createGroupState, type GroupState } from '../../engine';
import {
  bringSummary,
  bringUnits,
  chipLabel,
  hostLine,
  hostUnits,
  itemsOf,
  itemUnit,
  lastTimeItems,
  planBringCommand,
  type BringCommand,
  type BringData,
  type BringItem,
  type BringPlanResult,
  type BringTo,
} from '../bringList';
import { parseBringCommand, parseRequest } from '../parseRequest';
import { NOW, run, week } from './fixtures';

const H1 = '00000000-0000-4000-8000-0000000000a1';
const H2 = '00000000-0000-4000-8000-0000000000a2';

/**
 * mikey & sarah (a household), josh & emily (another), carol on her own. Dinner takes turns
 * with a Bring list; Greeter has none. Three Sundays.
 */
function dinner(): GroupState {
  const names = ['mikey', 'sarah', 'josh', 'emily', 'carol'];
  const state = createGroupState({
    groupId: 'g',
    members: names.map((id) => ({ id, name: `${id[0].toUpperCase()}${id.slice(1)} Smith`, accountId: id })),
    responsibilities: [
      { id: 'dinner', name: 'Family dinner', headcount: 1, requiresConfirmation: false, qualifiedMemberIds: names },
      { id: 'greeter', name: 'Greeter', headcount: 1, requiresConfirmation: false, qualifiedMemberIds: names },
    ],
    eventSeries: [{ id: 'sun', name: 'Sundays', responsibilityIds: ['dinner', 'greeter'] }],
    events: [1, 2, 3].map((n) => ({ id: `w${n}`, seriesId: 'sun', startsAt: week(n) })),
  });
  return run(state, { type: 'fillSchedule' }, null).state;
}

const households = (): Pick<BringData, 'households' | 'memberHousehold'> => ({
  households: [
    { id: H1, name: null },
    { id: H2, name: 'The Parkers' },
  ],
  memberHousehold: { mikey: H1, sarah: H1, josh: H2, emily: H2 },
});

let n = 0;
function item(over: Partial<BringItem> = {}): BringItem {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    eventId: 'w2',
    responsibilityId: 'dinner',
    position: n,
    text: `Item ${n}`,
    toHouseholdId: null,
    toMemberId: null,
    version: 1,
    createdBy: 'mikey',
    createdAt: NOW,
    updatedBy: 'mikey',
    updatedAt: NOW,
    ...over,
  };
}

function data(items: BringItem[] = [], withHouseholds = true): BringData {
  return { items, bringListJobIds: ['dinner'], ...(withHouseholds ? households() : { households: [], memberHousehold: {} }) };
}

let ids = 0;
function plan(command: BringCommand, d: BringData = data(), actorId = 'carol', state = dinner()): BringPlanResult {
  return planBringCommand({ state, data: d, actorId, command, now: NOW, newId: () => `new-${++ids}` });
}

function ok(result: BringPlanResult) {
  if (!result.ok) throw new Error(`Expected ok, got ${result.reason}: ${result.message}`);
  return result;
}

describe('who brings it', () => {
  it('lists households and people on their own, in join order, with generated names', () => {
    const units = bringUnits(dinner(), households());
    expect(units.map((u) => [u.key, u.name, u.memberIds])).toEqual([
      [`h:${H1}`, 'Mikey & Sarah', ['mikey', 'sarah']],
      [`h:${H2}`, 'The Parkers', ['josh', 'emily']],
      ['m:carol', 'Carol Smith', ['carol']],
    ]);
    const viewer = units[2];
    expect(units.map((u) => chipLabel(u, viewer))).toEqual(['Mikey & Sarah', 'The Parkers', 'You']);
  });

  it('is simply everyone while the group has no households', () => {
    const units = bringUnits(dinner(), { households: [], memberHousehold: {} });
    expect(units.map((u) => u.shortName)).toEqual(['Mikey', 'Sarah', 'Josh', 'Emily', 'Carol']);
  });

  it('three or more in a household read "A, B & C"', () => {
    const units = bringUnits(dinner(), { households: [{ id: H1, name: '  ' }], memberHousehold: { mikey: H1, sarah: H1, carol: H1 } });
    expect(units[0].name).toBe('Mikey, Sarah & Carol');
  });

  it('a gone household, or a person who left, counts as Anyone; a person now in a household brings it with them', () => {
    const units = bringUnits(dinner(), households());
    expect(itemUnit({ toHouseholdId: 'gone', toMemberId: null }, units)).toBeNull();
    expect(itemUnit({ toHouseholdId: null, toMemberId: 'nobody' }, units)).toBeNull();
    expect(itemUnit({ toHouseholdId: null, toMemberId: 'sarah' }, units)?.householdId).toBe(H1);
    expect(itemUnit({ toHouseholdId: null, toMemberId: null }, units)).toBeNull();
  });

  it('the hosts are the unit of whoever has the turn, all of a household', () => {
    const state = dinner();
    const units = bringUnits(state, households());
    const seat = state.assignments.find((a) => a.eventId === 'w1' && a.responsibilityId === 'dinner')!;
    const hosts = hostUnits(state, units, 'w1', 'dinner');
    expect(hosts).toHaveLength(1);
    expect(hosts[0].memberIds).toContain(seat.memberId);
    expect(hostLine([units[0]])).toBe('Mikey & Sarah are hosting');
    expect(hostLine([units[2]])).toBe('Carol is hosting');
    expect(hostLine([])).toBe('No one hosting yet');
  });

  it('summarises a list', () => {
    const units = bringUnits(dinner(), households());
    expect(bringSummary([], units)).toBe('Nothing asked for yet');
    expect(bringSummary([item({ toHouseholdId: H1 }), item()], units)).toBe('2 contributions · 1 still needed');
    expect(bringSummary([item({ toMemberId: 'carol' })], units)).toBe('1 contribution');
  });
});

describe('planBringCommand', () => {
  const add = (text: string, to: BringTo = null) =>
    ({ type: 'addItem', eventId: 'w2', responsibilityId: 'dinner', text, to }) as const;

  it('adds an item at the end, given to a household, and logs it for them', () => {
    const existing = item({ position: 4 });
    const result = ok(plan(add('  Salad   bowl ', { householdId: H1 }), data([existing])));
    expect(result.upserts).toHaveLength(1);
    expect(result.upserts[0]).toMatchObject({
      expectedVersion: 0,
      item: { text: 'Salad bowl', position: 5, toHouseholdId: H1, toMemberId: null, version: 1, createdBy: 'carol' },
    });
    expect(result.log).toEqual([expect.objectContaining({ kind: 'given', text: 'Salad bowl', to: { toHouseholdId: H1, toMemberId: null } })]);
  });

  it('adds an item for Anyone without a log entry', () => {
    const result = ok(plan(add('Ice')));
    expect(result.upserts[0].item).toMatchObject({ toHouseholdId: null, toMemberId: null, position: 0 });
    expect(result.log).toEqual([]);
  });

  it('gives an item to a person in a household to their household', () => {
    const result = ok(plan(add('Rolls', { memberId: 'josh' })));
    expect(result.upserts[0].item).toMatchObject({ toHouseholdId: H2, toMemberId: null });
  });

  it('gives an item to one person while there are no households', () => {
    const result = ok(plan(add('Rolls', { memberId: 'josh' }), data([], false)));
    expect(result.upserts[0].item).toMatchObject({ toHouseholdId: null, toMemberId: 'josh' });
  });

  it('refuses Jobs without a Bring list, unknown dates, past dates, bad text and strangers', () => {
    expect(plan({ ...add('Salad'), responsibilityId: 'greeter' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(plan({ ...add('Salad'), eventId: 'nope' })).toMatchObject({ ok: false, reason: 'notFound' });
    expect(plan(add('x'.repeat(81)))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(plan(add('   '))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(plan(add('Salad', { householdId: 'other-group' }))).toMatchObject({ ok: false, reason: 'notFound' });
    const later = planBringCommand({
      state: dinner(),
      data: data(),
      actorId: 'carol',
      command: add('Salad'),
      now: week(3),
      newId: () => 'x',
    });
    expect(later).toMatchObject({ ok: false, reason: 'eventHasPassed' });
  });

  it('"I\'ll bring it" takes an open item for the caller\'s household; the second tap finds it taken', () => {
    const open = item();
    const result = ok(plan({ type: 'claimItem', itemId: open.id }, data([open]), 'emily'));
    expect(result.upserts[0]).toMatchObject({ expectedVersion: 1, item: { toHouseholdId: H2, version: 2, updatedBy: 'emily' } });
    expect(result.log[0]).toMatchObject({ kind: 'claimed', to: { toHouseholdId: H2 } });
    expect(plan({ type: 'claimItem', itemId: open.id }, data([result.upserts[0].item]), 'carol')).toMatchObject({
      ok: false,
      reason: 'alreadyTaken',
    });
  });

  it('"I\'ll bring it" on an item whose household is gone works (it counts as open)', () => {
    const orphan = item({ toHouseholdId: 'gone' });
    expect(ok(plan({ type: 'claimItem', itemId: orphan.id }, data([orphan]), 'carol')).upserts[0].item.toMemberId).toBe('carol');
  });

  it('"Can\'t bring it" opens the item again and logs who gave it back', () => {
    const given = item({ toHouseholdId: H1 });
    const result = ok(plan({ type: 'giveBackItem', itemId: given.id }, data([given]), 'sarah'));
    expect(result.upserts[0].item).toMatchObject({ toHouseholdId: null, toMemberId: null });
    expect(result.log[0]).toMatchObject({ kind: 'givenBack', from: { toHouseholdId: H1 }, to: null });
    expect(plan({ type: 'giveBackItem', itemId: item().id }, data([]), 'sarah')).toMatchObject({ ok: false, reason: 'notFound' });
  });

  it('edits text and who brings it: the old household hears it was taken, the new one that it was given', () => {
    const given = item({ toHouseholdId: H1, text: 'Salad' });
    const result = ok(plan({ type: 'editItem', itemId: given.id, text: 'Green salad', to: { memberId: 'carol' } }, data([given])));
    expect(result.upserts[0].item).toMatchObject({ text: 'Green salad', toHouseholdId: null, toMemberId: 'carol', version: 2 });
    expect(result.log.map((l) => l.kind)).toEqual(['taken', 'given']);
    // Only the text: nobody is told anything.
    const textOnly = ok(plan({ type: 'editItem', itemId: given.id, text: 'Big salad' }, data([given])));
    expect(textOnly.log).toEqual([]);
    expect(textOnly.upserts[0].item.toHouseholdId).toBe(H1);
    // No change at all writes nothing.
    expect(ok(plan({ type: 'editItem', itemId: given.id, text: 'Salad' }, data([given]))).upserts).toEqual([]);
  });

  it('deletes an item, telling its household quietly', () => {
    const given = item({ toHouseholdId: H2, version: 3 });
    const result = ok(plan({ type: 'removeItem', itemId: given.id }, data([given])));
    expect(result.deletes).toEqual([{ id: given.id, expectedVersion: 3 }]);
    expect(result.log[0]).toMatchObject({ kind: 'taken', from: { toHouseholdId: H2 } });
  });

  it('"Start from last time" copies the latest earlier list, in order, all for Anyone', () => {
    const before = [item({ eventId: 'w1', text: 'Salad', position: 1, toHouseholdId: H1 }), item({ eventId: 'w1', text: 'Rolls', position: 0 })];
    const later = item({ eventId: 'w3', text: 'Pie' });
    const d = data([...before, later]);
    expect(lastTimeItems(dinner(), d.items, 'w2', 'dinner')?.map((i) => i.text)).toEqual(['Rolls', 'Salad']);
    const result = ok(plan({ type: 'startFromLastTime', eventId: 'w2', responsibilityId: 'dinner' }, d));
    expect(result.upserts.map((u) => [u.item.text, u.item.position, u.item.toHouseholdId, u.item.eventId])).toEqual([
      ['Rolls', 0, null, 'w2'],
      ['Salad', 1, null, 'w2'],
    ]);
    expect(result.log).toEqual([]);
    // Not onto a list that already has items, and not with nothing earlier.
    expect(plan({ type: 'startFromLastTime', eventId: 'w3', responsibilityId: 'dinner' }, d)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(plan({ type: 'startFromLastTime', eventId: 'w2', responsibilityId: 'dinner' }, data([later]))).toMatchObject({
      ok: false,
      reason: 'notFound',
    });
  });

  it('switches a Job\'s Bring list on and off, only for Jobs that take turns', () => {
    expect(ok(plan({ type: 'setBringList', responsibilityId: 'greeter', on: true })).setBringList).toEqual({ responsibilityId: 'greeter', on: true });
    expect(plan({ type: 'setBringList', responsibilityId: 'nope', on: true })).toMatchObject({ ok: false, reason: 'notFound' });
  });

  it('orders one date\'s items by position', () => {
    const a = item({ position: 2, text: 'b' });
    const b = item({ position: 1, text: 'a' });
    expect(itemsOf([a, b, item({ eventId: 'w1' })], 'w2', 'dinner').map((i) => i.text)).toEqual(['a', 'b']);
  });
});

describe('parsing', () => {
  it('accepts each command and rebuilds it from known fields', () => {
    const itemId = '00000000-0000-4000-8000-00000000ABCD';
    expect(parseBringCommand({ type: 'addItem', eventId: 'w1', responsibilityId: 'dinner', text: ' Salad ', to: { householdId: H1 }, extra: 1 })).toEqual({
      type: 'addItem',
      eventId: 'w1',
      responsibilityId: 'dinner',
      text: 'Salad',
      to: { householdId: H1 },
    });
    expect(parseBringCommand({ type: 'addItem', eventId: 'w1', responsibilityId: 'dinner', text: 'Salad' })).toMatchObject({ to: null });
    expect(parseBringCommand({ type: 'editItem', itemId, to: null })).toEqual({ type: 'editItem', itemId: itemId.toLowerCase(), to: null });
    expect(parseBringCommand({ type: 'claimItem', itemId })).toEqual({ type: 'claimItem', itemId: itemId.toLowerCase() });
    expect(parseBringCommand({ type: 'setBringList', responsibilityId: 'dinner', on: false })).toEqual({
      type: 'setBringList',
      responsibilityId: 'dinner',
      on: false,
    });
    expect(parseRequest({ action: 'bringList', groupId: H1, command: { type: 'removeItem', itemId } })).toMatchObject({
      action: 'bringList',
      command: { type: 'removeItem' },
    });
  });

  it('rejects bad input', () => {
    expect(() => parseBringCommand({ type: 'claimItem', itemId: 'not-a-uuid' })).toThrow();
    expect(() => parseBringCommand({ type: 'addItem', eventId: 'w1', responsibilityId: 'dinner', text: 'x'.repeat(81) })).toThrow();
    expect(() => parseBringCommand({ type: 'editItem', itemId: H1, to: { householdId: H1, memberId: 'a' } })).toThrow();
    expect(() => parseBringCommand({ type: 'nope' })).toThrow();
  });
});

describe('with the engine’s households (ADR 0010)', () => {
  /** mikey & sarah share a household in the engine state; Dinner's turns go to `turnsGoTo`. */
  function withHousehold(turnsGoTo: 'household' | 'person'): GroupState {
    const state = dinner();
    return {
      ...state,
      households: [{ id: H1, name: null }],
      members: state.members.map((m) => (m.id === 'mikey' || m.id === 'sarah' ? { ...m, householdId: H1 } : m)),
      responsibilities: state.responsibilities.map((r) => (r.id === 'dinner' ? { ...r, turnsGoTo } : r)),
    };
  }
  const noData = { households: [], memberHousehold: {} };

  it('reads households from the state', () => {
    const units = bringUnits(withHousehold('household'), noData);
    expect(units[0]).toMatchObject({ householdId: H1, name: 'Mikey & Sarah', memberIds: ['mikey', 'sarah'] });
  });

  it('hosts are the whole household when turns go to households, else the one person', () => {
    for (const [mode, expected] of [
      ['household', ['mikey', 'sarah']],
      ['person', ['mikey']],
    ] as const) {
      const base = withHousehold(mode);
      const seat = base.assignments.find((a) => a.eventId === 'w1' && a.responsibilityId === 'dinner')!;
      const state = { ...base, assignments: base.assignments.map((a) => (a === seat ? { ...a, memberId: 'mikey' } : a)) };
      const hosts = hostUnits(state, bringUnits(state, noData), 'w1', 'dinner');
      expect(hosts.flatMap((h) => h.memberIds)).toEqual(expected);
    }
  });
});
