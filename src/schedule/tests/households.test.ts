/**
 * Family dinner ticket 03: households as the app shows them. Ben and Cal become a household and
 * Greeter takes turns by household, so a Greeter turn held under Ben is Cal's too.
 */
import { describe, expect, it } from 'vitest';

import { cantMakeItView, coverPickerView, needsCoverView } from '../../coverage/sheets';
import { comingUp, turnOrderJobs } from '../../lib/groupPage';
import { describeHistoryEntry } from '../history';
import {
  canAddHousehold,
  householdName,
  householdRowDetail,
  jobsToAsk,
  joinNames,
  membersListRows,
  pickOptions,
  pickResult,
  seatHousehold,
  sharesSeat,
  togglePick,
} from '../households';
import { slotView } from '../views';
import { asGroup, buildGroup, NOW, run, ZONE, type Built } from './fixture';

const H = 'h-bc';

/** Ben & Cal share Greeter turns (Sound stays one person at a time). */
function withHousehold(): Built {
  const built = buildGroup();
  run(built, { type: 'makeHousehold', householdId: H, memberIds: ['ben', 'cal'] }, 'ben');
  run(built, { type: 'editResponsibility', responsibilityId: 'greeter', changes: { turnsGoTo: 'household' } }, 'ben');
  return built;
}

const greeterSeatOf = (built: Built, holder: string) =>
  built.state.assignments.find((a) => a.responsibilityId === 'greeter' && a.memberId === holder && !a.coverageRequest)!;

describe('household names', () => {
  it('joins first names, or uses the name someone gave it', () => {
    expect(joinNames(['Mikey', 'Sarah'])).toBe('Mikey & Sarah');
    expect(joinNames(['Mikey', 'Sarah', 'Ben'])).toBe('Mikey, Sarah & Ben');
    const built = withHousehold();
    expect(householdName(built.state, H)).toBe('Ben & Cal');
    run(built, { type: 'renameHousehold', householdId: H, name: 'The Smiths' }, 'cal');
    expect(householdName(built.state, H)).toBe('The Smiths');
  });
});

describe('the Members list', () => {
  it('shows a household as one row where its first person stands', () => {
    const rows = membersListRows(withHousehold().state, 'cal');
    expect(rows.map((r) => (r.kind === 'household' ? `household:${r.name}` : r.id))).toEqual(['ana', 'household:Ben & Cal', 'pat']);
    const household = rows[1];
    if (household.kind !== 'household') throw new Error('expected a household');
    expect(household.hasMe).toBe(true);
    expect(householdRowDetail(household.people)).toBe('Household · Ben, Cal (you)');
  });

  it('looks exactly as before with no households', () => {
    const rows = membersListRows(buildGroup().state, 'ana');
    expect(rows.every((r) => r.kind === 'person')).toBe(true);
    expect(rows.map((r) => r.id)).toEqual(['ana', 'ben', 'cal', 'pat']);
  });

  it('offers "Add a household" while anyone is on their own', () => {
    const built = withHousehold();
    expect(canAddHousehold(built.state)).toBe(true);
    run(built, { type: 'makeHousehold', householdId: 'h-ap', memberIds: ['ana', 'pat'] }, 'ana');
    expect(canAddHousehold(built.state)).toBe(false);
  });
});

describe('the household picker', () => {
  it('"Add a household" needs two or more, and asks about jobs only for the first one', () => {
    const state = buildGroup().state;
    expect(pickResult(state, { kind: 'new' }, ['ana']).command).toBeNull();
    const result = pickResult(state, { kind: 'new' }, ['cal', 'ana']);
    expect(result.command).toEqual({ type: 'makeHousehold', memberIds: ['ana', 'cal'] });
    expect(result.name).toBe('Ana & Cal');
    expect(result.first).toBe(true);
    expect(jobsToAsk(state).map((j) => j.id)).toEqual(['sound', 'greeter']);
    expect(pickResult(withHousehold().state, { kind: 'new' }, ['ana', 'pat']).first).toBe(false);
  });

  it('"Same household as…" a household adds the person to it', () => {
    const state = withHousehold().state;
    const options = pickOptions(state, { kind: 'same', memberId: 'ana' }, 'ana');
    expect(options.map((o) => `${o.kind}:${o.id}`)).toEqual([`household:${H}`, 'person:pat']);
    const result = pickResult(state, { kind: 'same', memberId: 'ana' }, [H]);
    expect(result.command).toEqual({ type: 'addToHousehold', householdId: H, memberIds: ['ana'] });
    expect(result.name).toBe('Ana, Ben & Cal');
  });

  it('"Add someone" lists only people on their own', () => {
    const state = withHousehold().state;
    expect(pickOptions(state, { kind: 'add', householdId: H }, 'ana').map((o) => o.id)).toEqual(['ana', 'pat']);
    expect(pickResult(state, { kind: 'add', householdId: H }, ['pat']).command).toEqual({
      type: 'addToHousehold',
      householdId: H,
      memberIds: ['pat'],
    });
  });

  it('lets only one household be ticked', () => {
    const built = withHousehold();
    run(built, { type: 'makeHousehold', householdId: 'h-ap', memberIds: ['ana', 'pat'] }, 'ana');
    expect(togglePick(built.state, ['x', H], 'h-ap')).toEqual(['x', 'h-ap']);
    expect(togglePick(built.state, ['x', H], H)).toEqual(['x']);
  });

  it('asks only about take-turns jobs still going to each person', () => {
    expect(jobsToAsk(withHousehold().state).map((j) => j.id)).toEqual(['sound']);
  });
});

describe('a household turn on the schedule', () => {
  it('is every member’s own and shows the household’s name', () => {
    const built = withHousehold();
    const a = greeterSeatOf(built, 'ben');
    expect(seatHousehold(built.state, 'ben', 'greeter')?.name).toBe('Ben & Cal');
    expect(sharesSeat(built.state, 'ben', 'greeter', 'cal')).toBe(true);
    // Sound still goes to each person.
    expect(sharesSeat(built.state, 'ben', 'sound', 'cal')).toBe(false);

    const event = built.state.events.find((e) => e.id === a.eventId)!;
    const asCal = slotView(asGroup(built.state, 'cal'), a, event.startsAt, NOW);
    expect(asCal.mine).toBe(true);
    expect(asCal.whoLabel).toBe('Ben & Cal');
    expect(asCal.who).toMatchObject({ kind: 'member', isMe: true, household: { name: 'Ben & Cal', names: ['Ben', 'Cal'] } });
    const asAna = slotView(asGroup(built.state, 'ana'), a, event.startsAt, NOW);
    expect(asAna.mine).toBe(false);
    expect(asAna.whoLabel).toBe('Ben & Cal');
  });

  it('is tinted as Cal’s in Coming up, with both avatars', () => {
    const built = withHousehold();
    const a = greeterSeatOf(built, 'ben');
    const rows = comingUp(asGroup(built.state, 'cal'), NOW, ZONE).flatMap((d) => (d.kind === 'turns' ? d.rows : []));
    const row = rows.find((r) => r.assignmentId === a.id)!;
    expect(row.mine).toBe(true);
    expect(row.person).toMatchObject({ kind: 'member', label: 'Ben & Cal', householdNames: ['Ben', 'Cal'] });
  });

  it('shows the household in Turn order', () => {
    const greeter = turnOrderJobs(withHousehold().state, ZONE, new Date(NOW)).find((j) => j.responsibilityId === 'greeter')!;
    expect(greeter.order.map((p) => p.name)).toContain('Ben & Cal');
    expect(greeter.order.map((p) => p.memberId)).not.toContain('cal');
  });
});

describe('Can’t make it for a household', () => {
  it('speaks for the household: "For Ben & Cal." and "We’ll find someone to cover"', () => {
    const built = withHousehold();
    const a = greeterSeatOf(built, 'ben');
    const ctx = { state: built.state, groupName: 'Sunday Team', viewerTimeZone: ZONE, me: 'cal', now: NOW };
    const view = cantMakeItView(ctx, a.id)!;
    expect(view.message).toBe('For Ben & Cal. Pick how to get it covered. Turns stay fair automatically.');
    expect(view.findLabel).toBe("We'll find someone to cover");
    // Nobody in the household can cover it.
    expect(coverPickerView(ctx, a.id)!.options.map((o) => o.memberId)).not.toContain('cal');
  });

  it('is the household’s own request when Cal says it, and named for others', () => {
    const built = withHousehold();
    const a = greeterSeatOf(built, 'ben');
    run(built, { type: 'decline', assignmentId: a.id }, 'cal');
    const forBen = needsCoverView({ state: built.state, groupName: 'Sunday Team', viewerTimeZone: ZONE, me: 'ben', now: NOW }, a.id, false)!;
    expect(forBen.detail).toMatch(/^We’ll tell you/);
    const forAna = needsCoverView({ state: built.state, groupName: 'Sunday Team', viewerTimeZone: ZONE, me: 'ana', now: NOW }, a.id, false)!;
    expect(forAna.detail).toMatch(/^Ben & Cal can’t make it\./);
  });

  it('keeps one person’s wording without households', () => {
    const built = buildGroup();
    const a = built.state.assignments.find((x) => x.responsibilityId === 'greeter' && x.memberId === 'ben')!;
    const view = cantMakeItView({ state: built.state, groupName: 'Sunday Team', viewerTimeZone: ZONE, me: 'ben', now: NOW }, a.id)!;
    expect(view.message).toBe('Pick how to get it covered. Turns stay fair automatically.');
    expect(view.findLabel).toBe("I'll find someone to cover");
  });
});

describe('Activity lines for households', () => {
  const line = (built: Built, viewer: string | null = 'ana') =>
    describeHistoryEntry(built.history[built.history.length - 1], { state: built.state, myMemberId: viewer, timeZone: ZONE }).text;

  it('names who made, grew, renamed and left a household', () => {
    const built = withHousehold();
    const made = built.history.find((e) => e.cause.type === 'makeHousehold')!;
    expect(describeHistoryEntry(made, { state: built.state, myMemberId: 'ana', timeZone: ZONE }).text).toBe(
      'Ben made Ben & Cal a household.',
    );
    expect(line(built)).toBe('Ben changed Greeter: turns go to each household.');

    run(built, { type: 'addToHousehold', householdId: H, memberIds: ['pat'] }, 'ana');
    expect(line(built)).toBe('You added Pat to Ben, Cal & Pat.');

    run(built, { type: 'renameHousehold', householdId: H, name: 'The Smiths' }, 'cal');
    expect(line(built)).toBe('Cal named Ben, Cal & Pat “The Smiths”.');
    run(built, { type: 'renameHousehold', householdId: H, name: null }, 'cal');
    expect(line(built)).toBe('Cal took the name off Ben, Cal & Pat.');

    run(built, { type: 'removeFromHousehold', memberId: 'pat' }, 'ana');
    expect(line(built)).toBe('You took Pat out of the household. Pat takes turns on their own now.');
    run(built, { type: 'removeFromHousehold', memberId: 'cal' }, 'cal');
    expect(line(built)).toBe('Cal takes turns on their own now.');
    expect(line(built, 'cal')).toBe('You take turns on your own now.');
  });
  it('uses first names, split at spaces (not at the letter s)', () => {
    const built = withHousehold();
    const state = {
      ...built.state,
      members: built.state.members.map((m) =>
        m.id === 'ben' ? { ...m, name: 'Chris Wilson' } : m.id === 'cal' ? { ...m, name: 'Jess Smith' } : m,
      ),
    };
    const made = built.history.find((e) => e.cause.type === 'makeHousehold')!;
    expect(describeHistoryEntry(made, { state, myMemberId: 'ana', timeZone: ZONE }).text).toMatch(/made Chris & Jess a household\.$/);
  });
});
