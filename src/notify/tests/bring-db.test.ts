/**
 * Bring list notifications against the real migrations (family dinner ticket 05): an item
 * given through group-command goes out once, whether the immediate call and the 15-minute sweep
 * both see it or not; the rows are marked; the host prompt follows profiles.bring_reminder_days.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import type { BringCommand } from '../../db/bringList';
import { stateFromRows } from '../../db/groupRows';
import { handleGroupCommand } from '../../db/handleGroupCommand';
import type { GroupCommandResponse } from '../../db/protocol';
import { NOW, week } from '../../db/tests/fixtures';
import { createTestDb, uuid, type TestDb } from '../../db/tests/pglite';
import { notifyBringLog, type BringDeps } from '../bringRun';
import { runScheduled, type WebPayload, type WebSubscription } from '../run';
import { pgliteBringStore, pgliteNotifyStore } from './pgliteNotifyStore';

const ANA = uuid(1);
const BEN = uuid(2);
const CAL = uuid(3);

let t: TestDb;
let nextUuid = 7000;
let groupId: string;
const ids: Record<string, string> = {};

const sub = (n: number): WebSubscription => ({
  endpoint: `https://push.example.test/send/${n}`,
  keys: { p256dh: 'BOr9cM1lfnFEcVhNZzVL6cW9bAZpZKs7dE1Wn5u7XvW0QwVQ8xjDQ8KQ6h9tZtM6YRXnSKs1wGEnHBEi1v3qD0s', auth: 'k8JV6sjdbhAi1n3_LDBLvA' },
});

const send = (accountId: string, request: unknown) =>
  handleGroupCommand(t.store, request, { accountId, now: () => NOW, newId: () => uuid(nextUuid++) });

function ok(response: GroupCommandResponse) {
  if (!response.ok) throw new Error(`Expected ok, got ${response.reason}: ${response.message}`);
  return response;
}

const bring = (accountId: string, command: BringCommand) => send(accountId, { action: 'bringList', groupId, command }).then(ok);

const sql = <T>(query: string, params: unknown[] = []) => t.as('service_role', null, async () => (await t.db.query<T>(query, params)).rows);

function deps() {
  const sent: { endpoint: string; payload: WebPayload }[] = [];
  const d: BringDeps = {
    store: pgliteNotifyStore(t),
    bring: pgliteBringStore(t),
    senders: {
      web: async (subscription, payload) => {
        sent.push({ endpoint: subscription.endpoint, payload });
        return 'ok';
      },
      expo: async () => [],
      expoReceipts: async () => ({}),
    },
  };
  return { deps: d, sent };
}

beforeEach(async () => {
  t = await createTestDb();
  for (const [id, name] of [[ANA, 'Ana'], [BEN, 'Ben'], [CAL, 'Cal']] as const) await t.createAccount(id, name);
  const created = ok(
    await send(ANA, {
      action: 'createGroup',
      name: 'Family',
      memberName: 'Ana',
      responsibilities: [{ id: 'dinner', name: 'Family dinner', headcount: 1, requiresConfirmation: false }],
      eventSeries: [{ id: 'sun', name: 'Sundays', responsibilityIds: ['dinner'] }],
      creatorQualifiedFor: ['dinner'],
    }),
  );
  groupId = created.groupId;
  ids.ana = created.memberId;
  const token = (await t.db.query<{ token: string }>('select token from public.invite_links where group_id = $1 and member_id is null', [groupId])).rows[0].token;
  ids.ben = ok(await send(BEN, { action: 'join', token, memberName: 'Ben' })).memberId;
  ids.cal = ok(await send(CAL, { action: 'join', token, memberName: 'Cal' })).memberId;
  ok(
    await send(ANA, {
      action: 'command',
      groupId,
      command: { type: 'addEvents', events: [1, 2, 3].map((n) => ({ id: `w${n}`, seriesId: 'sun', startsAt: week(n) })) },
    }),
  );
  await bring(ANA, { type: 'setBringList', responsibilityId: 'dinner', on: true });
  for (const [account, n] of [[ANA, 1], [BEN, 2], [CAL, 3]] as const) {
    await t.asUser(account, () => t.db.query('select public.register_web_push($1::jsonb)', [JSON.stringify(sub(n))]));
  }
});

/** The member who hosts a week's dinner. */
async function hostOf(eventId: string): Promise<string> {
  const loaded = await t.store.load(groupId);
  return stateFromRows(loaded!.rows).assignments.find((a) => a.eventId === eventId && a.responsibilityId === 'dinner')!.memberId!;
}

const accountOf = (memberId: string) => ({ [ids.ana]: ANA, [ids.ben]: BEN, [ids.cal]: CAL })[memberId];

describe('Bring list item pushes', () => {
  it('an item given to someone reaches them once, from the immediate call and the sweep together', async () => {
    const hostW2 = await hostOf('w2');
    const giver = hostW2;
    const receiver = [ids.ana, ids.ben, ids.cal].find((m) => m !== hostW2)!;
    const reply = await bring(accountOf(giver), {
      type: 'addItem',
      eventId: 'w2',
      responsibilityId: 'dinner',
      text: 'Rolls',
      to: { memberId: receiver },
    });
    expect(reply.bringLog).toHaveLength(1);
    const { deps: d, sent } = deps();
    // The immediate call (group-command) and the job's sweep run at the same moment.
    const now = '2026-12-01T00:01:00.000Z';
    const [first, second] = await Promise.all([notifyBringLog(d, { groupId, now }), notifyBringLog(d, { now })]);
    expect(first.claimed + second.claimed).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].endpoint).toBe(sub({ [ids.ana]: 1, [ids.ben]: 2, [ids.cal]: 3 }[receiver]!).endpoint);
    expect(sent[0].payload).toMatchObject({ title: 'Bring Rolls' });
    expect(sent[0].payload.body).toMatch(/^Bring Rolls to Family dinner, Sun, Jan 10 \((Ana|Ben|Cal) is hosting\) · Family$/);

    const log = await sql<{ notified_at: Date | null }>('select notified_at from public.bring_item_log');
    expect(log.every((r) => r.notified_at !== null)).toBe(true);
    const logged = await sql<{ kind: string; account_id: string }>("select kind, account_id from public.notification_log where kind = 'bringItem'");
    expect(logged).toEqual([{ kind: 'bringItem', account_id: accountOf(receiver) }]);

    // Later runs find nothing unsent.
    expect((await notifyBringLog(d, { now: '2026-12-01T00:15:00.000Z' })).rows).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('a "taken" entry and an open item are marked without a push', async () => {
    const host = await hostOf('w2');
    const other = [ids.ana, ids.ben, ids.cal].find((m) => m !== host)!;
    const add = await bring(accountOf(host), { type: 'addItem', eventId: 'w2', responsibilityId: 'dinner', text: 'Ice', to: null });
    expect(add.bringLog).toEqual([]);
    const items = await sql<{ id: string }>('select id from public.bring_items');
    await bring(accountOf(host), { type: 'editItem', itemId: items[0].id, to: { memberId: other } });
    await bring(accountOf(host), { type: 'removeItem', itemId: items[0].id });
    const { deps: d, sent } = deps();
    const report = await notifyBringLog(d, { groupId, now: '2026-12-01T00:01:00.000Z' });
    // given (to `other`) and taken (from `other`): one push, both rows marked.
    expect(report.rows).toBe(2);
    expect(sent).toHaveLength(1);
    expect(await sql('select id from public.bring_item_log where notified_at is null')).toEqual([]);
  });
});

describe('the host prompt in the 15-minute job', () => {
  it('goes to the host at their own Bring list reminder, once', async () => {
    const host = accountOf(await hostOf('w1'));
    // w1 is Sun Jan 3, 2027 09:00 UTC. 2 weeks before at 18:00 UTC: Dec 20.
    await t.asUser(host, () => t.db.query('update public.profiles set bring_reminder_days = 14 where id = $1', [host]));
    const { deps: d, sent } = deps();
    await runScheduled(d, '2026-12-20T18:05:00.000Z');
    const prompts = sent.filter((s) => s.payload.title === "You're hosting Family dinner");
    expect(prompts).toHaveLength(1);
    expect(prompts[0].payload.body).toBe("You're hosting Family dinner on Sun, Jan 3. Hand out the bring list. · Family");
    expect(prompts[0].payload.url).toMatch(/\?bring=1$/);
    await runScheduled(d, '2026-12-20T18:20:00.000Z');
    expect(sent.filter((s) => s.payload.title === "You're hosting Family dinner")).toHaveLength(1);
  });

  it('bring_reminder_days defaults to 7 and only takes 14, 7, 3 or 1', async () => {
    expect(await sql('select bring_reminder_days from public.profiles where id = $1', [BEN])).toEqual([{ bring_reminder_days: 7 }]);
    await expect(t.asUser(BEN, () => t.db.query('update public.profiles set bring_reminder_days = 5 where id = $1', [BEN]))).rejects.toThrow(/check/);
  });
});
