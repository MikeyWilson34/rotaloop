/**
 * Households as the app shows them (docs/adr/0010-households.md, prototype
 * `design/prototype/households.html`): a Household's name ("Mikey & Sarah", or the name someone
 * gave it), whose turn a seat is, and the Members list's rows.
 *
 * A Household's turns are held under its lead (an engine word that never shows). These helpers
 * map a seat back to everyone who shares it, so Home, the schedule, Activity and notifications
 * show it as all of theirs. With no Households (or a Job whose turns go to each person) every
 * helper behaves exactly as for one person.
 *
 * Pure TypeScript: no React, Supabase or clock reads; unit-tested under Node.
 */
import { householdMembers, householdOf, sharers, turnHolder } from '../engine/households';
import type { GroupState, HouseholdId, Member, MemberId, ResponsibilityId } from '../engine/types';

/** "Sam" for "Sam Lee". */
function first(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** "Mikey & Sarah", "Mikey, Sarah & Ben" (first names). */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

/** The generated name: its Members' first names in the Group's order. */
export function generatedHouseholdName(members: Pick<Member, 'name'>[]): string {
  return joinNames(members.map((m) => first(m.name)));
}

/** A Household's name: the one someone gave it, else its Members' first names. */
export function householdName(state: GroupState, householdId: HouseholdId): string {
  const given = state.households.find((h) => h.id === householdId)?.name?.trim();
  if (given) return given;
  return generatedHouseholdName(householdMembers(state, householdId));
}

/** A seat shared by a Household: its name and its Members (Group order). */
export type SeatHousehold = { id: HouseholdId; name: string; members: Member[] };

/**
 * The Household that shares a seat of this Job held by `holderId`, or null when it is one
 * person's (on their own, or the Job's turns go to each person).
 */
export function seatHousehold(
  state: GroupState,
  holderId: MemberId | null,
  responsibilityId: ResponsibilityId,
): SeatHousehold | null {
  if (holderId === null) return null;
  if (sharers(state, holderId, responsibilityId).length < 2) return null;
  const id = householdOf(state, holderId);
  if (id === null) return null;
  return { id, name: householdName(state, id), members: householdMembers(state, id) };
}

/** Whether the viewer shares a seat of this Job held by `holderId` (their own turn, or their household's). */
export function sharesSeat(
  state: GroupState,
  holderId: MemberId | null,
  responsibilityId: ResponsibilityId,
  me: MemberId | null,
): boolean {
  if (holderId === null || me === null) return false;
  if (holderId === me) return true;
  return sharers(state, holderId, responsibilityId).includes(me);
}

/** The id the viewer's turns of this Job are held under (themselves, or their household's lead). */
export function myHolder(state: GroupState, me: MemberId | null, responsibilityId: ResponsibilityId): MemberId | null {
  if (me === null) return null;
  return turnHolder(state, me, responsibilityId);
}

/** Everyone a seat of this Job held by `holderId` belongs to (at least the holder). */
export function seatPeople(state: GroupState, holderId: MemberId, responsibilityId: ResponsibilityId): MemberId[] {
  return sharers(state, holderId, responsibilityId);
}

// ---------------------------------------------------------------------------
// The Members list

export type MemberRowPerson = { id: MemberId; name: string; isMe: boolean; isStandIn: boolean };

export type MembersListRow =
  | ({ kind: 'person' } & MemberRowPerson)
  | { kind: 'household'; id: HouseholdId; name: string; people: MemberRowPerson[]; hasMe: boolean };

/**
 * The Members list (prototype `membersList`): in join order, a Household is one row of grouped
 * names where its first Member stands; everyone else is their own row.
 */
export function membersListRows(state: GroupState, me: MemberId | null): MembersListRow[] {
  const rows: MembersListRow[] = [];
  const seen = new Set<HouseholdId>();
  for (const m of state.members) {
    if (m.leftAt !== null) continue;
    const person: MemberRowPerson = { id: m.id, name: m.name, isMe: m.id === me, isStandIn: m.accountId === null };
    const h = householdOf(state, m.id);
    if (h === null) {
      rows.push({ kind: 'person', ...person });
      continue;
    }
    if (seen.has(h)) continue;
    seen.add(h);
    const people = householdMembers(state, h).map((x) => ({
      id: x.id,
      name: x.name,
      isMe: x.id === me,
      isStandIn: x.accountId === null,
    }));
    rows.push({ kind: 'household', id: h, name: householdName(state, h), people, hasMe: people.some((p) => p.isMe) });
  }
  return rows;
}

/** "Household · Mikey (you), Sarah, Grandma (stand-in)": the household row's second line. */
export function householdRowDetail(people: MemberRowPerson[]): string {
  const names = people.map((p) => `${first(p.name)}${p.isMe ? ' (you)' : ''}${p.isStandIn ? ' (stand-in)' : ''}`);
  return `Household · ${names.join(', ')}`;
}

/** Whether "Add a household" shows: two or more people, and someone still on their own. */
export function canAddHousehold(state: GroupState): boolean {
  const active = state.members.filter((m) => m.leftAt === null);
  return active.length > 1 && active.some((m) => householdOf(state, m.id) === null);
}

// ---------------------------------------------------------------------------
// The household picker ("Add a household", "Same household as…", "Add someone")

export type PickOption =
  | { kind: 'person'; id: MemberId; name: string; isMe: boolean; isStandIn: boolean }
  | { kind: 'household'; id: HouseholdId; name: string; memberNames: string[] };

export type PickMode =
  /** "Add a household" under the Members list: pick two or more. */
  | { kind: 'new' }
  /** "Same household as…" on a person's sheet. */
  | { kind: 'same'; memberId: MemberId }
  /** "Add someone" on a Household's sheet. */
  | { kind: 'add'; householdId: HouseholdId };

/**
 * Who the picker lists (prototype `hhpick`): people on their own and, except when adding to a
 * Household, the Households as single rows. Join order.
 */
export function pickOptions(state: GroupState, mode: PickMode, me: MemberId | null): PickOption[] {
  const out: PickOption[] = [];
  for (const row of membersListRows(state, me)) {
    if (row.kind === 'person') {
      if (mode.kind === 'same' && row.id === mode.memberId) continue;
      out.push({ kind: 'person', id: row.id, name: row.name, isMe: row.isMe, isStandIn: row.isStandIn });
    } else if (mode.kind !== 'add') {
      out.push({ kind: 'household', id: row.id, name: row.name, memberNames: row.people.map((p) => p.name) });
    }
  }
  return out;
}

/** Ticking a row: people toggle; only one Household can be picked (it takes the others in). */
export function togglePick(state: GroupState, picked: string[], id: string): string[] {
  if (picked.includes(id)) return picked.filter((x) => x !== id);
  const isHousehold = (x: string) => state.households.some((h) => h.id === x);
  return [...(isHousehold(id) ? picked.filter((x) => !isHousehold(x)) : picked), id];
}

export type PickResult = {
  /** The command Save sends, or null while the pick isn't enough (Save is off). */
  command:
    | { type: 'makeHousehold'; memberIds: MemberId[] }
    | { type: 'addToHousehold'; householdId: HouseholdId; memberIds: MemberId[] }
    | null;
  /** Who will share one turn, in the Group's order. */
  people: Member[];
  /** "Mikey & Sarah" (or the Household's given name when adding to it). */
  name: string;
  /** Whether this makes the Group's first Household (then the app asks about the Jobs). */
  first: boolean;
};

/** What Save would do with this pick (prototype `hhResult` / `hh-save`). */
export function pickResult(state: GroupState, mode: PickMode, picked: string[]): PickResult {
  const household =
    mode.kind === 'add' ? mode.householdId : (picked.find((x) => state.households.some((h) => h.id === x)) ?? null);
  const people = new Set<MemberId>(household ? householdMembers(state, household).map((m) => m.id) : []);
  if (mode.kind === 'same') people.add(mode.memberId);
  const added: MemberId[] = [];
  for (const id of picked) {
    if (state.households.some((h) => h.id === id)) continue;
    people.add(id);
    added.push(id);
  }
  if (mode.kind === 'same' && household) added.unshift(mode.memberId);
  const ordered = state.members.filter((m) => m.leftAt === null && people.has(m.id));
  const given = household ? state.households.find((h) => h.id === household)?.name?.trim() : '';
  const name = given || generatedHouseholdName(ordered);
  const enough = household ? added.length > 0 : ordered.length >= 2;
  const memberIdsInOrder = (ids: MemberId[]) => state.members.filter((m) => ids.includes(m.id)).map((m) => m.id);
  const command: PickResult['command'] = !enough
    ? null
    : household
      ? { type: 'addToHousehold', householdId: household, memberIds: memberIdsInOrder(added) }
      : { type: 'makeHousehold', memberIds: ordered.map((m) => m.id) };
  return { command, people: ordered, name, first: !household && state.households.length === 0 };
}

/**
 * The Jobs the one-time "Should [Job] take turns by household?" question asks about: when the
 * Group's first Household is made, its take-turns Jobs still going to each person.
 */
export function jobsToAsk(state: GroupState): { id: ResponsibilityId; name: string }[] {
  return state.responsibilities
    .filter((r) => r.removedAt === null && r.kind === 'turns' && r.turnsGoTo !== 'household')
    .map((r) => ({ id: r.id, name: r.name }));
}
