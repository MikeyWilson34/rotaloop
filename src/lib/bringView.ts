/**
 * What a date's Bring list section shows (prototype `bringSection`, `whoChips`), derived from
 * the engine state and the Bring list data. Pure: unit-tested under Node.
 */
import {
  bringToOf,
  bringUnits,
  chipLabel,
  hasBringList,
  hostUnits,
  isHost,
  itemsOf,
  itemUnit,
  joinNames,
  lastTimeItems,
  unitOfMember,
  type BringData,
  type BringTo,
  type BringUnit,
} from '../db/bringList';
import type { GroupState } from '../engine/types';

export type BringItemView = {
  id: string;
  text: string;
  /** "Anyone", "You", "Mikey & Sarah (you)" or the household's / person's name. */
  who: string;
  tone: 'open' | 'mine' | 'other';
  /** Who brings it now (null: Anyone), for the Edit item sheet. */
  to: BringTo;
  /** The row's button: "I'll bring it" (open items, not for hosts) or "Can't bring it" (yours). */
  action: 'claim' | 'giveBack' | null;
};

export type BringChip = { key: string; label: string; to: BringTo };

export type BringSectionView = {
  /** The viewer is one of the hosts. */
  amHost: boolean;
  /** "Mikey & Sarah are hosting and asking for these.", for everyone but the hosts (null without hosts). */
  handingOut: string | null;
  items: BringItemView[];
  /** "Start from last time": the earlier list's texts, when this one is empty. */
  lastTime: string[] | null;
  /** The add field shows straight away (hosts, or anyone while nobody is hosting); else "+ Add an item". */
  addOpen: boolean;
  /** "Anyone" first, then the households and people on their own. */
  chips: BringChip[];
};

export const ANYONE_CHIP: BringChip = { key: 'anyone', label: 'Anyone', to: null };

export function chipKey(to: BringTo): string {
  if (to === null) return 'anyone';
  return 'householdId' in to ? `h:${to.householdId}` : `m:${to.memberId}`;
}

/** The chips to pick who brings an item: Anyone, then each household or person on their own. */
export function bringChips(units: BringUnit[], viewer: BringUnit | null): BringChip[] {
  return [ANYONE_CHIP, ...units.map((u) => ({ key: u.key, label: chipLabel(u, viewer), to: bringToOf(u) }))];
}

/** One date's Bring list, as the viewer sees it. Null when the Job has no Bring list. */
export function bringSectionView(
  state: GroupState,
  data: BringData,
  eventId: string,
  responsibilityId: string,
  myMemberId: string | null,
): BringSectionView | null {
  if (!hasBringList(data, responsibilityId)) return null;
  const units = bringUnits(state, data);
  const mine = unitOfMember(units, myMemberId);
  const hosts = hostUnits(state, units, eventId, responsibilityId);
  const amHost = isHost(hosts, myMemberId);
  const list = itemsOf(data.items, eventId, responsibilityId);
  const items = list.map((item): BringItemView => {
    const unit = itemUnit(item, units);
    const isMine = !!unit && !!mine && unit.key === mine.key;
    return {
      id: item.id,
      text: item.text,
      who: !unit ? 'Anyone' : isMine ? (unit.householdId ? `${unit.name} (you)` : 'You') : unit.name,
      tone: !unit ? 'open' : isMine ? 'mine' : 'other',
      to: bringToOf(unit),
      action: isMine ? 'giveBack' : !unit && !amHost && !!mine ? 'claim' : null,
    };
  });
  const plural = hosts.length > 1 || (hosts[0]?.memberIds.length ?? 0) > 1;
  const last = list.length === 0 ? lastTimeItems(state, data.items, eventId, responsibilityId) : null;
  return {
    amHost,
    handingOut: hosts.length && !amHost ? `${joinNames(hosts.map((h) => h.shortName))} ${plural ? 'are' : 'is'} hosting and asking for these.` : null,
    items,
    lastTime: last && last.length ? last.map((i) => i.text) : null,
    addOpen: amHost || hosts.length === 0,
    chips: bringChips(units, mine),
  };
}

/** After adding an item for someone else: "Carol gets a notification now." (empty otherwise). */
export function addedNote(state: GroupState, data: BringData, to: BringTo, myMemberId: string | null): string {
  if (to === null) return '';
  const units = bringUnits(state, data);
  const unit = 'householdId' in to ? units.find((u) => u.householdId === to.householdId) : unitOfMember(units, to.memberId);
  const mine = unitOfMember(units, myMemberId);
  if (!unit || (mine && unit.key === mine.key)) return '';
  return `${unit.shortName} ${unit.memberIds.length > 1 ? 'get' : 'gets'} a notification now.`;
}
