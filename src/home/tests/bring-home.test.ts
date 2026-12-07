/** Home with Bring lists (family dinner ticket 04): "You're hosting", "Bring:" and "Still needed:" lines. */
import { describe, expect, it } from 'vitest';

import type { BringData, BringItem } from '../../db/bringList';
import { addedNote, bringSectionView } from '../../lib/bringView';
import { buildGroup, eventId, NOW, ZONE, type Built } from '../../schedule/tests/fixture';
import { bringLines, homeWeek, type HomeContext, type HomeGroup } from '../home';

// Sound on Sun Nov 22 is Ana's (the viewer by default); Dec 6 is Cal's.
const ctx: HomeContext = { now: NOW, viewerTimeZone: ZONE };
const NOV22 = eventId('2026-11-22');
const H = '00000000-0000-4000-8000-0000000000b1';

let n = 0;
function item(text: string, over: Partial<BringItem> = {}): BringItem {
  n++;
  return {
    id: `item-${n}`,
    eventId: NOV22,
    responsibilityId: 'sound',
    position: n,
    text,
    toHouseholdId: null,
    toMemberId: null,
    version: 1,
    createdBy: 'ana',
    createdAt: NOW,
    updatedBy: 'ana',
    updatedAt: NOW,
    ...over,
  };
}

function bring(items: BringItem[], extra: Partial<BringData> = {}): BringData {
  return { items, households: [], memberHousehold: {}, bringListJobIds: ['sound'], ...extra };
}

function home(built: Built, me: string, data?: BringData): HomeGroup {
  return { id: 'g1', name: 'Sunday Team', timeZone: ZONE, state: built.state, myMemberId: me, history: [], bring: data };
}

const LIST = () => bring([item('Salad', { toMemberId: 'ben' }), item('Ice')]);

describe('Home with a Bring list', () => {
  it('the host’s big card says "You\'re hosting" with the list so far', () => {
    const week = homeWeek([home(buildGroup(), 'ana', LIST())], ctx);
    expect(week.hero).toMatchObject({ responsibilityName: 'Sound', hosting: true, bringSummary: '2 contributions · 1 still needed' });
    expect(week.bringLines).toEqual([]);
  });

  it('without a Bring list nothing changes', () => {
    const week = homeWeek([home(buildGroup(), 'ana', bring([], { bringListJobIds: [] }))], ctx);
    expect(week.hero?.hosting).toBeUndefined();
    expect(week.hero?.bringSummary).toBeUndefined();
    expect(homeWeek([home(buildGroup(), 'ana')], ctx).hero?.hosting).toBeUndefined();
  });

  it('"Bring: Salad" for the person it was given to, with the open count', () => {
    const [line] = bringLines([home(buildGroup(), 'ben', LIST())], ctx);
    expect(line).toMatchObject({ title: 'Bring: Salad', sub: 'Sound · Sun · Ana is hosting', openCount: 1, date: '2026-11-22' });
    const week = homeWeek([home(buildGroup(), 'ben', LIST())], ctx);
    expect(week.bringLines).toHaveLength(1);
  });

  it('"Still needed: Ice" for everyone else; nothing when nothing is open', () => {
    expect(bringLines([home(buildGroup(), 'cal', LIST())], ctx)).toEqual([
      expect.objectContaining({ title: 'Still needed: Ice', openCount: 0 }),
    ]);
    expect(bringLines([home(buildGroup(), 'cal', bring([item('Salad', { toMemberId: 'ben' })]))], ctx)).toEqual([]);
  });

  it('a household gets its items on everyone’s Home', () => {
    const data = LIST();
    data.households = [{ id: H, name: null }];
    data.memberHousehold = { ben: H, cal: H };
    expect(bringLines([home(buildGroup(), 'cal', data)], ctx)[0]).toMatchObject({ title: 'Bring: Salad' });
  });

  it('only the next 7 days', () => {
    const later = bring([item('Pie', { eventId: eventId('2026-12-06') })]);
    expect(bringLines([home(buildGroup(), 'ben', later)], ctx)).toEqual([]);
  });
});

describe('the date’s Bring list section', () => {
  it('for the host: the add field, no "I\'ll bring it", and chips with Anyone first', () => {
    const built = buildGroup();
    const view = bringSectionView(built.state, LIST(), NOV22, 'sound', 'ana')!;
    expect(view).toMatchObject({ amHost: true, addOpen: true, handingOut: null, lastTime: null });
    expect(view.items).toEqual([
      expect.objectContaining({ text: 'Salad', who: 'Ben', tone: 'other', action: null }),
      expect.objectContaining({ text: 'Ice', who: 'Anyone', tone: 'open', action: null }),
    ]);
    expect(view.chips.map((c) => c.label)).toEqual(['Anyone', 'You', 'Ben', 'Cal', 'Pat']);
  });

  it('for the others: "+ Add an item", "I\'ll bring it" and "Can\'t bring it"', () => {
    const built = buildGroup();
    const view = bringSectionView(built.state, LIST(), NOV22, 'sound', 'ben')!;
    expect(view).toMatchObject({ amHost: false, addOpen: false, handingOut: 'Ana is hosting and asking for these.' });
    expect(view.items.map((i) => [i.who, i.action])).toEqual([
      ['You', 'giveBack'],
      ['Anyone', 'claim'],
    ]);
  });

  it('"Start from last time" when the list is empty and an earlier date had one', () => {
    const built = buildGroup();
    const dec6 = eventId('2026-12-06');
    const view = bringSectionView(built.state, LIST(), dec6, 'sound', 'cal')!;
    expect(view.lastTime).toEqual(['Salad', 'Ice']);
    expect(view.items).toEqual([]);
  });

  it('no section for a Job without a Bring list', () => {
    expect(bringSectionView(buildGroup().state, LIST(), NOV22, 'greeter', 'ana')).toBeNull();
  });

  it('says who gets told about a new item', () => {
    const state = buildGroup().state;
    expect(addedNote(state, LIST(), { memberId: 'cal' }, 'ana')).toBe('Cal gets a notification now.');
    expect(addedNote(state, LIST(), { memberId: 'ana' }, 'ana')).toBe('');
    expect(addedNote(state, LIST(), null, 'ana')).toBe('');
  });
});
