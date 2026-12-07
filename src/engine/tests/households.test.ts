/**
 * Family dinner ticket 02: Households (docs/adr/0010-households.md). A Household (a couple or
 * a family) takes turns together in a Job whose turns go to each household. Its turns are held
 * under its lead (its first Member in the Group's order), and every Member shares them.
 */
import { describe, expect, it } from 'vitest';

import { sharers, turnHolder, type GroupState } from '../index';
import { act, afterWeek, assignmentOf, lineup, rejected, setup, timeOff } from './scenario';

const PEOPLE = ['mikey', 'sarah', 'josh', 'emily', 'carol'];

const queueOf = (state: GroupState, job = 'dinner') => state.rotations.find((r) => r.responsibilityId === job)?.queue;

/** Five people, a dinner whose turns go to each household (in `order`), and nobody grouped yet. */
function family(order: string[] = PEOPLE, extraJobs: { id: string; qualified: string[]; headcount?: number }[] = []) {
  let state = setup({
    members: PEOPLE,
    responsibilities: [{ id: 'dinner', turnsGoTo: 'household', qualified: PEOPLE }, ...extraJobs],
  });
  state = act(state, { type: 'reorderQueue', responsibilityId: 'dinner', queue: order }).state;
  return state;
}

function makeHousehold(state: GroupState, householdId: string, memberIds: string[], by = 'mikey') {
  return act(state, { type: 'makeHousehold', householdId, memberIds }, { by }).state;
}

/** Mikey & Sarah, Josh & Emily, and Carol on her own. */
function households(order: string[] = PEOPLE, extraJobs: { id: string; qualified: string[]; headcount?: number }[] = []) {
  let state = family(order, extraJobs);
  state = makeHousehold(state, 'h-wilson', ['mikey', 'sarah']);
  return makeHousehold(state, 'h-josh', ['josh', 'emily']);
}

describe('A Group with no households', () => {
  it('schedules a Job set to "Each household" exactly like "Each person"', () => {
    const byHousehold = family();
    const byPerson = setup({ members: PEOPLE, responsibilities: [{ id: 'dinner', qualified: PEOPLE }] });
    expect(lineup(byHousehold, 'dinner')).toEqual(lineup(byPerson, 'dinner'));
    expect(lineup(byHousehold, 'dinner').slice(0, 5)).toEqual(['w1 mikey', 'w2 sarah', 'w3 josh', 'w4 emily', 'w5 carol']);
  });

  it('changes no dates when a Job switches "Turns go to"', () => {
    const state = setup({ members: PEOPLE, responsibilities: [{ id: 'dinner', qualified: PEOPLE }] });
    const result = act(state, {
      type: 'editResponsibility',
      responsibilityId: 'dinner',
      changes: { turnsGoTo: 'household' },
    });
    expect(result.changes).toEqual([]);
    expect(result.state.rotations).toEqual(state.rotations);
    expect(result.state.responsibilities[0].turnsGoTo).toBe('household');
  });

  it('starts new Jobs on "Each person"', () => {
    const state = act(setup({ members: PEOPLE }), {
      type: 'addResponsibility',
      responsibility: { id: 'greeter', name: 'Greeter', headcount: 1, requiresConfirmation: false },
      qualifiedMemberIds: PEOPLE,
    }).state;
    expect(state.responsibilities.find((r) => r.id === 'greeter')?.turnsGoTo).toBe('person');
  });
});

describe('Making a household', () => {
  it('needs two people, and one id per Household', () => {
    const state = family();
    expect(rejected(state, { type: 'makeHousehold', householdId: 'h1', memberIds: ['mikey'] }, { by: 'mikey' })).toBe(
      'invalid',
    );
    expect(
      rejected(state, { type: 'makeHousehold', householdId: 'h1', memberIds: ['mikey', 'ghost'] }, { by: 'mikey' }),
    ).toBe('notFound');
    const made = makeHousehold(state, 'h1', ['mikey', 'sarah']);
    expect(rejected(made, { type: 'makeHousehold', householdId: 'h1', memberIds: ['josh', 'emily'] }, { by: 'josh' })).toBe(
      'invalid',
    );
  });

  it('records the Household and who is in it; any Member may do it', () => {
    const state = makeHousehold(family(), 'h1', ['sarah', 'mikey'], 'carol');
    expect(state.households).toEqual([{ id: 'h1', name: null }]);
    expect(state.members.filter((m) => m.householdId === 'h1').map((m) => m.id)).toEqual(['mikey', 'sarah']);
  });

  it('carries the turn order over: the Household takes the earliest place its Members had', () => {
    const before = family();
    expect(lineup(before, 'dinner').slice(0, 3)).toEqual(['w1 mikey', 'w2 sarah', 'w3 josh']);
    const state = households();
    expect(queueOf(state)).toEqual(['mikey', 'josh', 'carol']);
    // The dates already planned for the first people in line stay put.
    expect(lineup(state, 'dinner').slice(0, 6)).toEqual(['w1 mikey', 'w2 josh', 'w3 carol', 'w4 mikey', 'w5 josh', 'w6 carol']);
  });

  it('keeps the earlier Member’s date when the later one in the Group’s order comes first in line', () => {
    // Sarah was first in line: the Household (held under Mikey, its lead) keeps her date.
    const state = makeHousehold(family(['sarah', 'josh', 'carol', 'mikey', 'emily']), 'h1', ['mikey', 'sarah']);
    expect(queueOf(state)).toEqual(['mikey', 'josh', 'carol', 'emily']);
    expect(lineup(state, 'dinner')[0]).toBe('w1 mikey');
  });

  it('leaves Jobs whose turns go to each person alone', () => {
    const state = households(PEOPLE, [{ id: 'greeter', qualified: PEOPLE }]);
    expect(queueOf(state, 'greeter')).toEqual(PEOPLE);
    expect(sharers(state, 'mikey', 'greeter')).toEqual(['mikey']);
    expect(turnHolder(state, 'sarah', 'greeter')).toBe('sarah');
  });

  it('starts new Jobs on "Each household" once the Group has one', () => {
    const state = act(households(), {
      type: 'addResponsibility',
      responsibility: { id: 'dessert', name: 'Dessert', headcount: 1, requiresConfirmation: false },
      qualifiedMemberIds: PEOPLE,
    }).state;
    expect(state.responsibilities.find((r) => r.id === 'dessert')?.turnsGoTo).toBe('household');
    expect(queueOf(state, 'dessert')).toEqual(['mikey', 'josh', 'carol']);
  });

  it('adds someone to an existing Household, which keeps its place', () => {
    let state = households();
    state = act(state, { type: 'addToHousehold', householdId: 'h-wilson', memberIds: ['carol'] }, { by: 'sarah' }).state;
    expect(queueOf(state)).toEqual(['mikey', 'josh']);
    expect(sharers(state, 'mikey', 'dinner')).toEqual(['mikey', 'sarah', 'carol']);
    expect(rejected(state, { type: 'addToHousehold', householdId: 'nope', memberIds: ['carol'] })).toBe('notFound');
  });

  it('moves someone from another Household, which ends when one Member is left', () => {
    let state = households();
    state = act(state, { type: 'addToHousehold', householdId: 'h-wilson', memberIds: ['emily'] }, { by: 'emily' }).state;
    expect(state.households.map((h) => h.id)).toEqual(['h-wilson']);
    expect(state.members.find((m) => m.id === 'josh')?.householdId).toBeNull();
    expect(queueOf(state)).toEqual(['mikey', 'josh', 'carol']);
  });

  it('renames a Household (blank clears the name)', () => {
    let state = act(households(), { type: 'renameHousehold', householdId: 'h-wilson', name: '  The Wilsons ' }).state;
    expect(state.households[0].name).toBe('The Wilsons');
    state = act(state, { type: 'renameHousehold', householdId: 'h-wilson', name: '   ' }).state;
    expect(state.households[0].name).toBeNull();
    expect(rejected(state, { type: 'renameHousehold', householdId: 'h-wilson', name: 'x'.repeat(81) })).toBe('invalid');
  });
});

describe('A household’s turns', () => {
  it('are held under the lead and shared by every Member', () => {
    const state = households();
    expect(turnHolder(state, 'sarah', 'dinner')).toBe('mikey');
    expect(sharers(state, 'mikey', 'dinner')).toEqual(['mikey', 'sarah']);
    expect(assignmentOf(state, 'w1', 'mikey', 'dinner').memberId).toBe('mikey');
  });

  it('Dates off: one Member away doesn’t move the Household’s turn', () => {
    let state = households();
    state = act(state, { type: 'addTimeOff', timeOff: timeOff('t1', 'sarah', 1) }, { by: 'sarah' }).state;
    expect(lineup(state, 'dinner').slice(0, 3)).toEqual(['w1 mikey', 'w2 josh', 'w3 carol']);
  });

  it('Dates off: the Household is off when everyone in it is', () => {
    let state = households();
    state = act(state, { type: 'addTimeOff', timeOff: timeOff('t1', 'sarah', 1) }, { by: 'sarah' }).state;
    state = act(state, { type: 'addTimeOff', timeOff: timeOff('t2', 'mikey', 1) }, { by: 'mikey' }).state;
    // The next in line takes the date and the Household takes theirs: it keeps its place.
    expect(lineup(state, 'dinner').slice(0, 4)).toEqual(['w1 josh', 'w2 mikey', 'w3 carol', 'w4 mikey']);
  });

  it('No double booking: a Household is busy only when every Member already has a turn that day', () => {
    // Setup is filled first. Mikey sets up on week 1, but Sarah is free, so the Household still hosts.
    const one = households(PEOPLE, [{ id: 'setup', qualified: PEOPLE }]);
    const reordered = act(one, { type: 'reorderResponsibilities', responsibilityIds: ['setup', 'dinner'] }).state;
    expect(lineup(reordered, 'setup')[0]).toBe('w1 mikey');
    expect(lineup(reordered, 'dinner')[0]).toBe('w1 mikey');

    // Two people set up: Mikey and Sarah both have a turn on week 1, so the Household is busy.
    let two = households(PEOPLE, [{ id: 'setup', qualified: PEOPLE, headcount: 2 }]);
    two = act(two, { type: 'reorderResponsibilities', responsibilityIds: ['setup', 'dinner'] }).state;
    expect(lineup(two, 'setup')[0]).toBe('w1 mikey+sarah');
    expect(lineup(two, 'dinner')[0]).toBe('w1 josh');
  });

  it('No double booking: everyone in the hosting Household is busy for other Jobs that day', () => {
    // Dinner is filled first: Mikey & Sarah host week 1, so neither of them sets up that day.
    let state = households(PEOPLE, [{ id: 'setup', qualified: PEOPLE }]);
    state = act(state, { type: 'reorderQueue', responsibilityId: 'setup', queue: ['sarah', 'josh', 'emily', 'carol', 'mikey'] }).state;
    expect(lineup(state, 'dinner')[0]).toBe('w1 mikey');
    expect(lineup(state, 'setup')[0]).toBe('w1 josh');
  });

  it('No back-to-back: the whole Household rests after any of its Members had the previous date', () => {
    // Sarah had week 1 on her own. Then she and Mikey become a Household, which is next in
    // line (Mikey's place), but rests at week 2.
    let state = family(['sarah', 'mikey', 'josh', 'emily', 'carol']);
    state = act(state, { type: 'makeHousehold', householdId: 'h1', memberIds: ['mikey', 'sarah'] }, { at: afterWeek(1) }).state;
    expect(queueOf(state)).toEqual(['mikey', 'josh', 'emily', 'carol']);
    expect(lineup(state, 'dinner').slice(0, 4)).toEqual(['w1 sarah', 'w2 josh', 'w3 mikey', 'w4 emily']);
  });
});

describe('Can’t make it, Cover and Swap between households', () => {
  it('any Member of the Household can say it, and only another Household can cover', () => {
    let state = households();
    const turn = assignmentOf(state, 'w1', 'mikey', 'dinner');
    expect(rejected(state, { type: 'decline', assignmentId: turn.id }, { by: 'josh' })).toBe('notPermitted');
    state = act(state, { type: 'decline', assignmentId: turn.id }, { by: 'sarah' }).state;
    expect(state.assignments.find((a) => a.id === turn.id)?.coverageRequest).toMatchObject({ requestedBy: 'mikey' });
    // The Household can't cover its own turn.
    expect(rejected(state, { type: 'cover', assignmentId: turn.id }, { by: 'sarah' })).toBe('invalid');
    expect(rejected(state, { type: 'cover', assignmentId: turn.id }, { by: 'mikey' })).toBe('invalid');
  });

  it('a Cover by a Member covers for their Household, and the Swap is between Households', () => {
    let state = households();
    const turn = assignmentOf(state, 'w1', 'mikey', 'dinner');
    state = act(state, { type: 'decline', assignmentId: turn.id }, { by: 'sarah' }).state;
    // Emily covers: the Cover is held under Josh, her Household's lead.
    state = act(state, { type: 'cover', assignmentId: turn.id }, { by: 'emily' }).state;
    const covered = state.assignments.find((a) => a.id === turn.id);
    expect(covered?.coverageRequest?.cover).toMatchObject({ kind: 'member', memberId: 'josh', arrangedBy: 'emily' });
    expect(state.makeUpTurns.at(-1)).toMatchObject({ debtorId: 'mikey', creditorId: 'josh', status: 'outstanding' });
    // Swap: Mikey & Sarah take Josh & Emily's next turn (week 2), then the order goes on (ADR 0005).
    expect(lineup(state, 'dinner').slice(0, 5)).toEqual(['w1 josh', 'w2 mikey', 'w3 carol', 'w4 mikey', 'w5 josh']);
  });

  it('"Pick someone to do it" names a person and covers with their Household; an Outside cover still works', () => {
    let state = households();
    const first = assignmentOf(state, 'w1', 'mikey', 'dinner');
    state = act(state, { type: 'decline', assignmentId: first.id, coveredBy: { memberId: 'emily' } }, { by: 'sarah' }).state;
    expect(state.assignments.find((a) => a.id === first.id)?.memberId).toBe('josh');
    expect(
      rejected(households(), { type: 'decline', assignmentId: first.id, coveredBy: { memberId: 'sarah' } }, { by: 'mikey' }),
    ).toBe('invalid');

    const third = assignmentOf(state, 'w3', 'carol', 'dinner');
    state = act(state, { type: 'decline', assignmentId: third.id, coveredBy: { guestName: 'Aunt May' } }, { by: 'carol' }).state;
    expect(state.assignments.find((a) => a.id === third.id)?.coverageRequest?.cover).toMatchObject({ kind: 'guest' });
  });

  it('any Member of the Household can take the Can’t make it back', () => {
    let state = households();
    const turn = assignmentOf(state, 'w1', 'mikey', 'dinner');
    state = act(state, { type: 'decline', assignmentId: turn.id }, { by: 'mikey' }).state;
    state = act(state, { type: 'withdrawDecline', assignmentId: turn.id }, { by: 'sarah' }).state;
    expect(lineup(state, 'dinner')[0]).toBe('w1 mikey');
  });

  it('a Household’s Cover is withdrawn only when everyone in it adds those Dates off', () => {
    let state = households();
    const turn = assignmentOf(state, 'w3', 'carol', 'dinner');
    state = act(state, { type: 'decline', assignmentId: turn.id }, { by: 'carol' }).state;
    state = act(state, { type: 'cover', assignmentId: turn.id }, { by: 'sarah' }).state;
    state = act(state, { type: 'addTimeOff', timeOff: timeOff('t1', 'sarah', 3) }, { by: 'sarah' }).state;
    expect(state.assignments.find((a) => a.id === turn.id)?.coverageRequest?.cover).not.toBeNull();
    state = act(state, { type: 'addTimeOff', timeOff: timeOff('t2', 'mikey', 3) }, { by: 'mikey' }).state;
    expect(state.assignments.find((a) => a.id === turn.id)?.coverageRequest?.cover).toBeNull();
  });
});

describe('Membership changes', () => {
  it('"Not in this household": a household of one ends, the one left keeps the place', () => {
    let state = households();
    state = act(state, { type: 'removeFromHousehold', memberId: 'mikey' }, { by: 'mikey' }).state;
    expect(state.households.map((h) => h.id)).toEqual(['h-josh']);
    expect(state.members.find((m) => m.id === 'sarah')?.householdId).toBeNull();
    // Sarah keeps the Household's place (week 1); Mikey goes to the back of the line.
    expect(queueOf(state)).toEqual(['sarah', 'josh', 'carol', 'mikey']);
    expect(lineup(state, 'dinner').slice(0, 4)).toEqual(['w1 sarah', 'w2 josh', 'w3 carol', 'w4 mikey']);
    expect(rejected(state, { type: 'removeFromHousehold', memberId: 'mikey' })).toBe('invalid');
  });

  it('the Household keeps its place, Can’t make its and swaps when its lead leaves it', () => {
    let state = act(households(), { type: 'addToHousehold', householdId: 'h-wilson', memberIds: ['carol'] }).state;
    const turn = assignmentOf(state, 'w1', 'mikey', 'dinner');
    state = act(state, { type: 'decline', assignmentId: turn.id }, { by: 'mikey' }).state;
    state = act(state, { type: 'cover', assignmentId: turn.id }, { by: 'josh' }).state;
    state = act(state, { type: 'removeFromHousehold', memberId: 'mikey' }, { by: 'mikey' }).state;
    expect(state.households.map((h) => h.id)).toEqual(['h-wilson', 'h-josh']);
    expect(state.assignments.find((a) => a.id === turn.id)?.coverageRequest?.requestedBy).toBe('sarah');
    expect(state.makeUpTurns.at(-1)).toMatchObject({ debtorId: 'sarah', creditorId: 'josh', status: 'outstanding' });
    expect(queueOf(state)).toEqual(['sarah', 'josh', 'mikey']);
  });

  it('removing a Member from the Group: the Household keeps its place with whoever is left', () => {
    let state = households();
    state = act(state, { type: 'removeMember', memberId: 'mikey' }, { by: 'sarah' }).state;
    expect(state.members.find((m) => m.id === 'mikey')).toMatchObject({ householdId: null });
    expect(state.households.map((h) => h.id)).toEqual(['h-josh']);
    expect(lineup(state, 'dinner').slice(0, 3)).toEqual(['w1 sarah', 'w2 josh', 'w3 carol']);
  });

  it('when the last Member leaves, the turns go to the next in line', () => {
    let state = households();
    state = act(state, { type: 'removeMember', memberId: 'mikey' }).state;
    state = act(state, { type: 'removeMember', memberId: 'sarah' }).state;
    expect(lineup(state, 'dinner').slice(0, 3)).toEqual(['w1 josh', 'w2 carol', 'w3 josh']);
  });

  it('switching a Job back to "Each person" gives a Household’s place to its Members', () => {
    const state = act(households(), {
      type: 'editResponsibility',
      responsibilityId: 'dinner',
      changes: { turnsGoTo: 'person' },
    }).state;
    expect(queueOf(state)).toEqual(['mikey', 'sarah', 'josh', 'emily', 'carol']);
    expect(lineup(state, 'dinner').slice(0, 3)).toEqual(['w1 mikey', 'w2 sarah', 'w3 josh']);
  });

  it('a Cover between people who end up in one Household needs cover again, and their swap goes', () => {
    let state = family();
    const turn = assignmentOf(state, 'w1', 'mikey', 'dinner');
    state = act(state, { type: 'decline', assignmentId: turn.id }, { by: 'mikey' }).state;
    state = act(state, { type: 'cover', assignmentId: turn.id }, { by: 'sarah' }).state;
    const swap = state.makeUpTurns.at(-1)!;
    state = makeHousehold(state, 'h1', ['mikey', 'sarah']);
    const after = state.assignments.find((a) => a.id === turn.id);
    expect(after?.coverageRequest).toMatchObject({ requestedBy: 'mikey', cover: null });
    expect(state.makeUpTurns.find((t) => t.id === swap.id)?.status).toBe('cancelled');
  });

  it('a swap owed between two people who end up in one Household is cancelled', () => {
    let state = family();
    const turn = assignmentOf(state, 'w1', 'mikey', 'dinner');
    state = act(state, { type: 'decline', assignmentId: turn.id }, { by: 'mikey' }).state;
    state = act(state, { type: 'cover', assignmentId: turn.id }, { by: 'sarah' }).state;
    state = act(state, { type: 'fillSchedule' }, { at: afterWeek(1) }).state;
    const swap = state.makeUpTurns.at(-1)!;
    expect(swap.status).toBe('outstanding');
    state = act(state, { type: 'makeHousehold', householdId: 'h1', memberIds: ['mikey', 'sarah'] }, { at: afterWeek(1) }).state;
    expect(state.makeUpTurns.find((t) => t.id === swap.id)).toMatchObject({
      status: 'cancelled',
      closedReason: 'householdChanged',
    });
  });

  it('a merged Stand-in: the real Member takes the Stand-in’s place in the Household', () => {
    let state = households();
    state = act(state, { type: 'addMember', member: { id: 'gran', name: 'Gran' }, qualifiedFor: ['dinner'] }, { by: 'carol' }).state;
    state = act(state, { type: 'addMember', member: { id: 'ruth', name: 'Ruth', accountId: 'acct-ruth' }, qualifiedFor: ['dinner'] }).state;
    state = makeHousehold(state, 'h-carol', ['carol', 'gran'], 'carol');
    expect(queueOf(state)).toEqual(['mikey', 'josh', 'carol', 'ruth']);
    state = act(state, { type: 'mergeStandIn', standInId: 'gran', intoMemberId: 'ruth' }, { by: 'ruth' }).state;
    expect(state.members.find((m) => m.id === 'ruth')?.householdId).toBe('h-carol');
    expect(state.members.find((m) => m.id === 'gran')).toMatchObject({ householdId: null });
    // Ruth's own place goes: one Household, one place (the earlier one, Carol's).
    expect(queueOf(state)).toEqual(['mikey', 'josh', 'carol']);
  });
});
