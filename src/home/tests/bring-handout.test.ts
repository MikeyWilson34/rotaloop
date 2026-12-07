/** Home's "Hand out the bring list" card (family dinner ticket 05). */
import { describe, expect, it } from 'vitest';

import type { BringData, BringItem } from '../../db/bringList';
import { buildGroup, eventId, NOW, ZONE } from '../../schedule/tests/fixture';
import { bringAttentionItems, homeWeek, type HomeContext, type HomeGroup } from '../home';

// Sound on Sun Nov 22 is Ana's; NOW is Wed Nov 18.
const NOV22 = eventId('2026-11-22');
const ctx = (bringReminderDays?: number): HomeContext => ({ now: NOW, viewerTimeZone: ZONE, bringReminderDays });

function data(items: BringItem[] = [], extra: Partial<BringData> = {}): BringData {
  return { items, households: [], memberHousehold: {}, bringListJobIds: ['sound'], ...extra };
}

const rolls: BringItem = {
  id: 'i1',
  eventId: NOV22,
  responsibilityId: 'sound',
  position: 0,
  text: 'Rolls',
  toHouseholdId: null,
  toMemberId: null,
  version: 1,
  createdBy: 'ana',
  createdAt: NOW,
  updatedBy: 'ana',
  updatedAt: NOW,
};

function home(me: string, bring?: BringData): HomeGroup {
  return { id: 'g1', name: 'Sunday Team', timeZone: ZONE, state: buildGroup().state, myMemberId: me, history: [], bring };
}

const handOut = (me: string, bring?: BringData, c = ctx()) =>
  homeWeek([home(me, bring)], c).needsYou.filter((i) => i.kind === 'bringList');

describe('"Hand out the bring list"', () => {
  it('shows for the host while the list is empty, and opens the date to hand it out', () => {
    expect(handOut('ana', data())).toEqual([
      expect.objectContaining({
        title: 'Hand out the bring list',
        sub: "You're hosting Sound · Sun, Nov 22",
        tone: 'warn',
        icon: 'list',
        actions: [{ kind: 'handOut', label: 'Hand out', variant: 'secondary' }],
        assignmentId: buildGroup().state.assignments.find((a) => a.eventId === NOV22 && a.responsibilityId === 'sound')!.id,
      }),
    ]);
  });

  it('goes away once the list has an item; never for others or without a Bring list', () => {
    expect(handOut('ana', data([rolls]))).toEqual([]);
    expect(handOut('ben', data())).toEqual([]);
    expect(handOut('ana', data([], { bringListJobIds: [] }))).toEqual([]);
    expect(handOut('ana')).toEqual([]);
  });

  it('starts at the viewer’s own Bring list reminder', () => {
    // Nov 22 is 4 days away: inside a week, not inside 3 days.
    expect(handOut('ana', data(), ctx(3))).toEqual([]);
    expect(handOut('ana', data(), ctx(7))).toHaveLength(1);
    // With 2 weeks, later dates show too, past Home's 7 days.
    const state = buildGroup().state;
    const later = state.assignments
      .filter((a) => a.responsibilityId === 'sound' && a.memberId === 'ana')
      .map((a) => a.eventId)
      .filter((e) => e !== NOV22 && e <= eventId('2026-12-02'));
    const twoWeeks = bringAttentionItems([home('ana', data())], ctx(14)).map((i) => i.date);
    expect(twoWeeks[0]).toBe('2026-11-22');
    expect(twoWeeks.length).toBe(1 + later.length);
  });

  it('everyone in the hosting household sees it', () => {
    const H = '00000000-0000-4000-8000-0000000000c1';
    const shared = data([], { households: [{ id: H, name: null }], memberHousehold: { ana: H, ben: H } });
    // Sound goes to each person here, so only Ana hosts; Ben is in her household but not hosting.
    expect(handOut('ben', shared)).toEqual([]);
    expect(handOut('ana', shared)).toHaveLength(1);
  });
});
