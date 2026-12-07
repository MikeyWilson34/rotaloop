/**
 * Family dinner ticket 03: a household's turn reaches everyone in it (spec: "every member of the
 * household sees it as their own turn ... and notifications"). Ben and Cal share Greeter turns.
 */
import { describe, expect, it } from 'vitest';

import { planCommandNotifications, planScheduledNotifications, reminderDueAt, type NotificationItem } from '../plan';
import { ACCOUNT, NOW, profiles, TestGroup } from './helpers';

function household(): TestGroup {
  const t = new TestGroup();
  t.run({ type: 'makeHousehold', householdId: 'h-bc', memberIds: ['ben', 'cal'] }, 'ben');
  t.run({ type: 'editResponsibility', responsibilityId: 'greeter', changes: { turnsGoTo: 'household' } }, 'ben');
  return t;
}

/** The first upcoming Greeter turn held under Ben (the household's). */
function benGreeter(t: TestGroup) {
  return t.state.assignments.find((a) => a.responsibilityId === 'greeter' && a.memberId === 'ben' && !a.coverageRequest)!;
}

const accounts = (items: NotificationItem[], kind: string) => items.filter((i) => i.kind === kind).map((i) => i.accountId).sort();

describe('household turns: notifications', () => {
  it('reminds everyone in the household, each on their own clock', () => {
    const t = household();
    const a = benGreeter(t);
    const event = t.state.events.find((e) => e.id === a.eventId)!;
    const due = reminderDueAt(event.startsAt, 1, { reminderTime: '18:00:00', timeZone: 'America/Chicago' })!;
    const items = planScheduledNotifications({ groups: [t.group], profiles: profiles(), now: due }).filter(
      (i) => i.assignmentId === a.id,
    );
    expect(accounts(items, 'reminder')).toEqual([ACCOUNT.ben, ACCOUNT.cal]);
  });

  it('tells the whole household when it is covered, and doesn’t ask them to cover it', () => {
    const t = household();
    const a = benGreeter(t);
    t.run({ type: 'decline', assignmentId: a.id }, 'cal');
    const asked = planCommandNotifications({ group: t.group, history: t.last, stateVersion: t.version, profiles: profiles(), now: NOW });
    expect(accounts(asked, 'coverageRequest')).not.toContain(ACCOUNT.ben);
    expect(accounts(asked, 'coverageRequest')).not.toContain(ACCOUNT.cal);

    // Ana says Pat (a stand-in on Greeter) is covering.
    t.run({ type: 'markCovered', assignmentId: a.id, by: { memberId: 'pat' } }, 'ana');
    const covered = planCommandNotifications({ group: t.group, history: t.last, stateVersion: t.version, profiles: profiles(), now: NOW });
    expect(accounts(covered, 'covered')).toEqual([ACCOUNT.ben, ACCOUNT.cal]);
    expect(accounts(covered, 'askedToConfirmCover')).toEqual([]); // Pat isn't on the app
  });

  it('still reminds only the one person for a job that goes to each person', () => {
    const t = household();
    const a = t.state.assignments.find((x) => x.responsibilityId === 'sound' && x.memberId === 'ben')!;
    const event = t.state.events.find((e) => e.id === a.eventId)!;
    const due = reminderDueAt(event.startsAt, 1, { reminderTime: '18:00:00', timeZone: 'America/Chicago' })!;
    const items = planScheduledNotifications({ groups: [t.group], profiles: profiles(), now: due }).filter(
      (i) => i.assignmentId === a.id,
    );
    expect(accounts(items, 'reminder')).toEqual([ACCOUNT.ben]);
  });
});
