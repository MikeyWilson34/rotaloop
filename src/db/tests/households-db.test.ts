/**
 * Family dinner ticket 02 in the database (20261127000000_households.sql): `households`,
 * `members.household_id` and `responsibilities.turns_go_to`, read back by group_state_rows,
 * written by apply_group_command_result, readable by the Group's Members only, and safe with a
 * group-command from before the migration.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { createGroupState, type CommandResult, type GroupState } from '../../engine';
import { rowsFromState, stateFromRows } from '../groupRows';
import { handleGroupCommand, type HandlerContext } from '../handleGroupCommand';
import { parseClientCommand } from '../parseRequest';
import { NOW, run, week } from './fixtures';
import { createTestDb, uuid, type TestDb } from './pglite';

type Ok = Extract<CommandResult, { ok: true }>;

const ANA = uuid(1);
const OUT = uuid(4);
const H1 = uuid(901);
const H2 = uuid(902);

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
  await t.createAccount(ANA, 'Ana');
  await t.createAccount(OUT, 'Out');
});

/** ana (on the app), ben, cal and dee (Stand-ins). Dinner takes turns by household. */
function dinnerGroup(groupId: string): GroupState {
  const names = ['ana', 'ben', 'cal', 'dee'];
  return createGroupState({
    groupId,
    members: names.map((id) => ({ id, name: id.toUpperCase(), accountId: id === 'ana' ? ANA : null })),
    responsibilities: [
      { id: 'dinner', name: 'Dinner', turnsGoTo: 'household', headcount: 1, requiresConfirmation: false, qualifiedMemberIds: names },
    ],
    eventSeries: [{ id: 'sundays', name: 'Sundays', responsibilityIds: ['dinner'] }],
    events: Array.from({ length: 4 }, (_, i) => ({ id: `w${i + 1}`, seriesId: 'sundays', startsAt: week(i + 1) })),
  });
}

async function persist(groupId: string, version: number | null, result: Ok, rows = rowsFromState(result.state)) {
  const next = await t.store.persist({
    groupId,
    expectedVersion: version,
    rows,
    newGroup: version === null ? { name: 'Family', time_zone: 'UTC', created_by: ANA } : undefined,
    history: result.history,
  });
  expect(next).not.toBeNull();
  return next as number;
}

async function reload(groupId: string) {
  return stateFromRows((await t.store.load(groupId))!.rows);
}

async function householdRows(groupId: string) {
  const { rows } = await t.db.query<{ id: string; name: string | null }>(
    'select id, name from public.households where group_id = $1 order by created_at, id',
    [groupId],
  );
  return rows;
}

describe('households in the database', () => {
  it('round-trips Households, who is in them and "Turns go to"; an ended Household’s row goes', async () => {
    const groupId = uuid(400);
    let result = run(dinnerGroup(groupId), { type: 'fillSchedule' }, 'ana');
    let version = await persist(groupId, null, result);
    result = run(result.state, { type: 'makeHousehold', householdId: H1, memberIds: ['ana', 'ben'] }, 'ana');
    version = await persist(groupId, version, result);
    result = run(result.state, { type: 'renameHousehold', householdId: H1, name: 'The As' }, 'ana');
    version = await persist(groupId, version, result);
    expect(await reload(groupId)).toEqual(result.state);
    expect(await householdRows(groupId)).toEqual([{ id: H1, name: 'The As' }]);
    expect(result.state.responsibilities[0].turnsGoTo).toBe('household');

    result = run(result.state, { type: 'removeFromHousehold', memberId: 'ben' }, 'ana');
    version = await persist(groupId, version, result);
    expect(await reload(groupId)).toEqual(result.state);
    expect(await householdRows(groupId)).toEqual([]);

    result = run(result.state, { type: 'editResponsibility', responsibilityId: 'dinner', changes: { turnsGoTo: 'person' } }, 'ana');
    await persist(groupId, version, result);
    expect((await reload(groupId)).responsibilities[0].turnsGoTo).toBe('person');
  });

  it('keeps Households and "Turns go to" when a group-command from before the migration writes', async () => {
    const groupId = uuid(401);
    let result = run(dinnerGroup(groupId), { type: 'fillSchedule' }, 'ana');
    let version = await persist(groupId, null, result);
    result = run(result.state, { type: 'makeHousehold', householdId: H2, memberIds: ['cal', 'dee'] }, 'ana');
    version = await persist(groupId, version, result);

    // The old function: no `households`, no `household_id`, no `turns_go_to`.
    result = run(result.state, { type: 'renameMember', memberId: 'ben', name: 'Benny' }, 'ana');
    const { households: _, ...old } = rowsFromState(result.state);
    const oldRows = {
      ...old,
      members: old.members.map(({ household_id: _h, ...m }) => m),
      responsibilities: old.responsibilities.map(({ turns_go_to: _t, ...r }) => r),
    };
    await persist(groupId, version, result, oldRows);
    const after = await reload(groupId);
    expect(after.households).toEqual(result.state.households);
    expect(after.members.map((m) => m.householdId)).toEqual([null, null, H2, H2]);
    expect(after.responsibilities[0].turnsGoTo).toBe('household');
  });

  it('lets Members read Households, and no one else; clients can’t write them', async () => {
    const groupId = uuid(402);
    let result = run(dinnerGroup(groupId), { type: 'fillSchedule' }, 'ana');
    const version = await persist(groupId, null, result);
    result = run(result.state, { type: 'makeHousehold', householdId: uuid(903), memberIds: ['ana', 'ben'] }, 'ana');
    await persist(groupId, version, result);
    const count = 'select count(*)::int as n from public.households where group_id = $1';
    const member = await t.asUser(ANA, () => t.db.query<{ n: number }>(count, [groupId]));
    expect(member.rows[0].n).toBe(1);
    const outsider = await t.asUser(OUT, () => t.db.query<{ n: number }>(count, [groupId]));
    expect(outsider.rows[0].n).toBe(0);
    await expect(
      t.asUser(ANA, () => t.db.query('insert into public.households (group_id) values ($1)', [groupId])),
    ).rejects.toThrow();
  });

  it('refuses a Member in another Group’s Household', async () => {
    const mine = uuid(403);
    const theirs = uuid(404);
    const a = run(dinnerGroup(mine), { type: 'fillSchedule' }, 'ana');
    await persist(mine, null, a);
    let b = run(dinnerGroup(theirs), { type: 'fillSchedule' }, 'ana');
    const vb = await persist(theirs, null, b);
    b = run(b.state, { type: 'makeHousehold', householdId: uuid(905), memberIds: ['cal', 'dee'] }, 'ana');
    await persist(theirs, vb, b);
    await expect(
      t.db.query(`update public.members set household_id = $1 where group_id = $2 and id = 'ana'`, [uuid(905), mine]),
    ).rejects.toThrow();
  });
});

describe('household commands through group-command', () => {
  let next = 950;
  const context = (): HandlerContext => ({ accountId: ANA, now: () => NOW, newId: () => uuid(next++) });

  it('makes a Household with an id the server picks', async () => {
    const created = await handleGroupCommand(t.store, { action: 'createGroup', name: 'Fam', memberName: 'Ana' }, context());
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const groupId = created.groupId;
    const stand = await handleGroupCommand(
      t.store,
      { action: 'command', groupId, command: { type: 'addMember', member: { name: 'Ben' } } },
      context(),
    );
    expect(stand.ok).toBe(true);
    const ben = (await reload(groupId)).members.find((m) => m.name === 'Ben')!.id;
    const response = await handleGroupCommand(
      t.store,
      { action: 'command', groupId, command: { type: 'makeHousehold', memberIds: [created.memberId, ben], householdId: 'x' } },
      context(),
    );
    expect(response.ok).toBe(true);
    const state = await reload(groupId);
    expect(state.households).toHaveLength(1);
    expect(state.households[0].id).toMatch(/^00000000-0000-4000-8000-/);
    expect(state.members.every((m) => m.householdId === state.households[0].id)).toBe(true);
  });
});

describe('parsing household requests', () => {
  it('parses the household commands and "Turns go to"', () => {
    expect(parseClientCommand({ type: 'makeHousehold', memberIds: ['a', 'b'], householdId: 'sneaky' })).toEqual({
      type: 'makeHousehold',
      memberIds: ['a', 'b'],
    });
    expect(parseClientCommand({ type: 'makeHousehold', memberIds: ['a', 'b'], name: ' The Bs ' })).toEqual({
      type: 'makeHousehold',
      memberIds: ['a', 'b'],
      name: 'The Bs',
    });
    expect(parseClientCommand({ type: 'addToHousehold', householdId: H1.toUpperCase(), memberIds: ['c'] })).toEqual({
      type: 'addToHousehold',
      householdId: H1,
      memberIds: ['c'],
    });
    expect(() => parseClientCommand({ type: 'addToHousehold', householdId: 'h1', memberIds: ['c'] })).toThrow();
    expect(parseClientCommand({ type: 'renameHousehold', householdId: H1, name: null })).toEqual({
      type: 'renameHousehold',
      householdId: H1,
      name: null,
    });
    expect(parseClientCommand({ type: 'removeFromHousehold', memberId: 'a' })).toEqual({
      type: 'removeFromHousehold',
      memberId: 'a',
    });
    expect(
      parseClientCommand({ type: 'editResponsibility', responsibilityId: 'r', changes: { turnsGoTo: 'household' } }),
    ).toEqual({ type: 'editResponsibility', responsibilityId: 'r', changes: { turnsGoTo: 'household' } });
    expect(() =>
      parseClientCommand({ type: 'editResponsibility', responsibilityId: 'r', changes: { turnsGoTo: 'family' } }),
    ).toThrow();
  });
});
