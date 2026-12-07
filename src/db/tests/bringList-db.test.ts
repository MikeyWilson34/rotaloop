/**
 * Bring lists in the database (20261128000000_bring_list.sql) through the real group-command
 * handler: the Job switch, items and their log, "first tap wins" on "I'll bring it", RLS, and
 * what happens when a household or a date goes away.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { bringDataByGroup, type BringCommand, type BringListRows } from '../bringList';
import { stateFromRows } from '../groupRows';
import { handleGroupCommand, type GroupStore, type HandlerContext } from '../handleGroupCommand';
import type { GroupCommandResponse } from '../protocol';
import { NOW, week } from './fixtures';
import { createTestDb, uuid, type TestDb } from './pglite';

const ANA = uuid(1);
const BEN = uuid(2);
const CAL = uuid(3);
const OUT = uuid(4);

let t: TestDb;
let nextUuid = 5000;

const contextFor = (accountId: string, extra: Partial<HandlerContext> = {}): HandlerContext => ({
  accountId,
  now: () => NOW,
  newId: () => uuid(nextUuid++),
  ...extra,
});

const send = (accountId: string, request: unknown, store: GroupStore = t.store) =>
  handleGroupCommand(store, request, contextFor(accountId));

function expectOk(response: GroupCommandResponse) {
  if (!response.ok) throw new Error(`Expected ok, got ${response.reason}: ${response.message}`);
  return response;
}

const bring = (accountId: string, groupId: string, command: BringCommand, store?: GroupStore) =>
  send(accountId, { action: 'bringList', groupId, command }, store);

beforeAll(async () => {
  t = await createTestDb();
  for (const id of [ANA, BEN, CAL, OUT]) await t.createAccount(id);
});

/** Ana's group with Ben and Cal; Dinner on four Sundays. Returns the ids. */
async function dinnerGroup() {
  const created = expectOk(
    await send(ANA, {
      action: 'createGroup',
      name: 'Family',
      memberName: 'Ana',
      responsibilities: [{ id: 'dinner', name: 'Family dinner', headcount: 1, requiresConfirmation: false }],
      eventSeries: [{ id: 'sun', name: 'Sundays', responsibilityIds: ['dinner'] }],
      creatorQualifiedFor: ['dinner'],
    }),
  );
  const { groupId } = created;
  const token = (
    await t.db.query<{ token: string }>('select token from public.invite_links where group_id = $1 and member_id is null', [groupId])
  ).rows[0].token;
  const ben = expectOk(await send(BEN, { action: 'join', token, memberName: 'Ben' }));
  const cal = expectOk(await send(CAL, { action: 'join', token, memberName: 'Cal' }));
  expectOk(
    await send(ANA, {
      action: 'command',
      groupId,
      command: { type: 'addEvents', events: [1, 2, 3, 4].map((n) => ({ id: `w${n}`, seriesId: 'sun', startsAt: week(n) })) },
    }),
  );
  return { groupId, ana: created.memberId, ben: ben.memberId, cal: cal.memberId };
}

async function rows(groupId: string) {
  return t.as('service_role', null, async () => {
    const { rows: r } = await t.db.query<{ rows: BringListRows }>('select public.bring_list_rows($1::uuid[]) as rows', [[groupId]]);
    return bringDataByGroup(r[0].rows).get(groupId);
  });
}

describe('Bring lists in the database', () => {
  it('needs the Job switch on, then adds, edits, claims, gives back and deletes items', async () => {
    const { groupId, ben } = await dinnerGroup();
    const add = { type: 'addItem', eventId: 'w2', responsibilityId: 'dinner', text: 'Salad', to: null } as const;
    expect(await bring(ANA, groupId, add)).toMatchObject({ ok: false, reason: 'invalid' });

    expectOk(await bring(BEN, groupId, { type: 'setBringList', responsibilityId: 'dinner', on: true }));
    expect((await rows(groupId))?.bringListJobIds).toEqual(['dinner']);
    // An engine write afterwards leaves the switch alone.
    expectOk(await send(ANA, { action: 'command', groupId, command: { type: 'addSkipDate', eventId: 'w4' } }));
    expect((await rows(groupId))?.bringListJobIds).toEqual(['dinner']);

    const added = expectOk(await bring(ANA, groupId, { ...add, to: { memberId: ben } }));
    expect(added.bringLog).toEqual([expect.objectContaining({ kind: 'given', text: 'Salad', to: { toHouseholdId: null, toMemberId: ben } })]);
    expectOk(await bring(ANA, groupId, { ...add, text: 'Rolls' }));
    let data = (await rows(groupId))!;
    expect(data.items.map((i) => [i.text, i.position, i.toMemberId])).toEqual([
      ['Salad', 0, ben],
      ['Rolls', 1, null],
    ]);

    const rolls = data.items[1];
    expectOk(await bring(CAL, groupId, { type: 'claimItem', itemId: rolls.id }));
    expect(await bring(BEN, groupId, { type: 'claimItem', itemId: rolls.id })).toMatchObject({ ok: false, reason: 'alreadyTaken' });
    expectOk(await bring(CAL, groupId, { type: 'giveBackItem', itemId: rolls.id }));
    expectOk(await bring(ANA, groupId, { type: 'editItem', itemId: rolls.id, text: 'Bread rolls' }));
    expectOk(await bring(ANA, groupId, { type: 'removeItem', itemId: data.items[0].id }));
    data = (await rows(groupId))!;
    expect(data.items.map((i) => [i.text, i.toMemberId, i.version])).toEqual([['Bread rolls', null, 4]]);

    const log = await t.db.query<{ kind: string; item_text: string }>(
      'select kind, item_text from public.bring_item_log where group_id = $1 order by id',
      [groupId],
    );
    expect(log.rows.map((r) => `${r.kind}:${r.item_text}`)).toEqual([
      'given:Salad',
      'claimed:Rolls',
      'givenBack:Rolls',
      'taken:Salad',
    ]);
  });

  it('"Start from last time" copies the earlier list', async () => {
    const { groupId, ben } = await dinnerGroup();
    expectOk(await bring(ANA, groupId, { type: 'setBringList', responsibilityId: 'dinner', on: true }));
    for (const text of ['Salad', 'Rolls']) {
      expectOk(await bring(ANA, groupId, { type: 'addItem', eventId: 'w1', responsibilityId: 'dinner', text, to: { memberId: ben } }));
    }
    expectOk(await bring(BEN, groupId, { type: 'startFromLastTime', eventId: 'w3', responsibilityId: 'dinner' }));
    const data = (await rows(groupId))!;
    expect(data.items.filter((i) => i.eventId === 'w3').map((i) => [i.text, i.toMemberId])).toEqual([
      ['Salad', null],
      ['Rolls', null],
    ]);
  });

  it('gives an open item to the first of two simultaneous "I\'ll bring it" taps', async () => {
    const { groupId } = await dinnerGroup();
    expectOk(await bring(ANA, groupId, { type: 'setBringList', responsibilityId: 'dinner', on: true }));
    expectOk(await bring(ANA, groupId, { type: 'addItem', eventId: 'w2', responsibilityId: 'dinner', text: 'Pie', to: null }));
    const pie = (await rows(groupId))!.items[0];

    // Both read the item before either writes.
    let loads = 0;
    let release: () => void = () => {};
    const firstMayGo = new Promise<void>((resolve) => (release = resolve));
    const barrier: GroupStore = {
      ...t.store,
      loadBring: async (id) => {
        const loaded = await t.store.loadBring(id);
        loads++;
        if (loads === 1) await firstMayGo;
        else if (loads === 2) release();
        return loaded;
      },
    };
    const claim = { type: 'claimItem', itemId: pie.id } as const;
    const results = await Promise.all([bring(BEN, groupId, claim, barrier), bring(CAL, groupId, claim, barrier)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ reason: 'alreadyTaken' });
    expect((await rows(groupId))!.items[0].version).toBe(2);
  });

  it('only the Group\'s Members can read items, and nobody but group-command can write them', async () => {
    const { groupId } = await dinnerGroup();
    expectOk(await bring(ANA, groupId, { type: 'setBringList', responsibilityId: 'dinner', on: true }));
    expectOk(await bring(ANA, groupId, { type: 'addItem', eventId: 'w2', responsibilityId: 'dinner', text: 'Pie', to: null }));
    expect(await bring(OUT, groupId, { type: 'claimItem', itemId: uuid(1) })).toMatchObject({ ok: false, reason: 'notMember' });

    const seen = (account: string) =>
      t.asUser(account, async () => {
        const items = await t.db.query('select * from public.bring_items where group_id = $1', [groupId]);
        const fn = await t.db.query<{ rows: BringListRows }>('select public.bring_list_rows($1::uuid[]) as rows', [[groupId]]);
        return { items: items.rows.length, viaRpc: fn.rows[0].rows.items.length, jobs: fn.rows[0].rows.jobs.length };
      });
    expect(await seen(BEN)).toEqual({ items: 1, viaRpc: 1, jobs: 1 });
    expect(await seen(OUT)).toEqual({ items: 0, viaRpc: 0, jobs: 0 });

    await expect(
      t.asUser(BEN, () => t.db.query(`update public.bring_items set text = 'x' where group_id = $1`, [groupId])),
    ).rejects.toThrow();
    await expect(t.asUser(BEN, () => t.db.query(`select public.apply_bring_list_change($1, '{}'::jsonb)`, [groupId]))).rejects.toThrow();
  });

  it('an item of a deleted household counts as Anyone; a removed date takes its list with it', async () => {
    const { groupId, ben, cal } = await dinnerGroup();
    expectOk(await bring(ANA, groupId, { type: 'setBringList', responsibilityId: 'dinner', on: true }));
    const household = uuid(9001);
    await t.as('service_role', null, async () => {
      await t.db.query('insert into public.households (id, group_id) values ($1, $2)', [household, groupId]);
      await t.db.query('update public.members set household_id = $1 where group_id = $2 and id = any($3)', [household, groupId, [ben, cal]]);
    });
    expectOk(await bring(ANA, groupId, { type: 'addItem', eventId: 'w2', responsibilityId: 'dinner', text: 'Pie', to: { memberId: ben } }));
    expectOk(await bring(ANA, groupId, { type: 'addItem', eventId: 'w3', responsibilityId: 'dinner', text: 'Ice', to: null }));
    let data = (await rows(groupId))!;
    expect(data.items[0]).toMatchObject({ toHouseholdId: household, toMemberId: null });
    expect(data.memberHousehold).toEqual({ [ben]: household, [cal]: household });

    await t.as('service_role', null, () => t.db.query('delete from public.households where id = $1', [household]));
    data = (await rows(groupId))!;
    expect(data.items[0]).toMatchObject({ toHouseholdId: null, toMemberId: null });

    // Removing the w3 date (a new pattern without it) removes its items too.
    const state = stateFromRows((await t.store.load(groupId))!.rows);
    expect(state.events.some((e) => e.id === 'w3')).toBe(true);
    expectOk(
      await send(ANA, {
        action: 'command',
        groupId,
        command: {
          type: 'editEventSeries',
          seriesId: 'sun',
          changes: {},
          replaceFutureEvents: [1, 2, 4].map((n) => ({ id: `w${n}`, seriesId: 'sun', startsAt: week(n) })),
        },
      }),
    );
    data = (await rows(groupId))!;
    expect(data.items.map((i) => i.eventId)).toEqual(['w2']);
  });
});
