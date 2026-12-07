/**
 * Bring lists (docs/adr/0011-bring-list.md): the items the hosts of one date hand out
 * ("Salad", "Rolls"), each given to a household, to one person on their own, or to Anyone.
 *
 * Pure TypeScript shared by the app and the `group-command` Edge Function (synced into
 * supabase/functions/_shared/db): who brings what, the chips to pick from, "Start from last
 * time", and `planBringCommand`, which checks a command and says which rows to write. The
 * function stores the plan with `apply_bring_list_change` (20261128000000_bring_list.sql).
 *
 * Bring lists are not engine state: they never change who has a Turn, so they don't go
 * through `applyCommand` or `groups.state_version`. Each item has its own `version` for
 * "first tap wins" on "I'll bring it".
 */
import { sharers } from '../engine/households';
import type { Assignment, GroupState, Instant, MemberId } from '../engine/types';

// ---------------------------------------------------------------------------
// Data

/** One line on a Bring list. Engine-style camelCase; the table is `public.bring_items`. */
export type BringItem = {
  id: string;
  eventId: string;
  responsibilityId: string;
  /** Order on the list. */
  position: number;
  text: string;
  /** Given to a household (`public.households.id`). */
  toHouseholdId: string | null;
  /** Given to one person on their own (a Member id). Never set together with `toHouseholdId`. */
  toMemberId: string | null;
  /** Bumped by every change: the optimistic lock for "first tap wins". */
  version: number;
  createdBy: MemberId | null;
  createdAt: Instant;
  updatedBy: MemberId | null;
  updatedAt: Instant;
};

/** A household of the Group (ticket 02's `public.households`). `name` null: generated from first names. */
export type BringHousehold = { id: string; name: string | null };

/** Everything about a Group's Bring lists that isn't engine state. */
export type BringData = {
  items: BringItem[];
  households: BringHousehold[];
  /** Member id → household id, for Members in a household (`members.household_id`). */
  memberHousehold: Record<MemberId, string>;
  /** Jobs (Responsibility ids) with "Bring list" on. */
  bringListJobIds: string[];
};

export const EMPTY_BRING_DATA: BringData = { items: [], households: [], memberHousehold: {}, bringListJobIds: [] };

/** Item text limit, also checked by the table. */
export const MAX_ITEM_TEXT = 80;
/** Items per date (a sanity limit). */
export const MAX_ITEMS_PER_DATE = 50;

// ---------------------------------------------------------------------------
// Who brings it: households, and people on their own

/**
 * Who an item can go to: a household, or a person not in one (the app never calls them a
 * household). `key` is `h:<householdId>` or `m:<memberId>`.
 */
export type BringUnit = {
  key: string;
  householdId: string | null;
  memberId: string | null;
  /** The active Members in it. */
  memberIds: MemberId[];
  /** "The Wilsons", "Mikey & Sarah", or the person's full name. */
  name: string;
  /** For chips: the household's name, or the person's first name. */
  shortName: string;
};

/** "To Anyone", a household or a person: the wire form of who brings an item. */
export type BringTo = { householdId: string } | { memberId: string } | null;

export const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] || name;

/** "Mikey & Sarah", "Mikey, Sarah & Ben": a household without a name of its own. */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

function activeMembers(state: GroupState) {
  return state.members.filter((m) => m.leftAt === null);
}

/**
 * The households and the people on their own, in the order their first member joined
 * (the prototype's `bringUnits`). A household with no active members is left out. With no
 * households in the Group, this is simply everyone.
 */
export function bringUnits(state: GroupState, data: Pick<BringData, 'households' | 'memberHousehold'>): BringUnit[] {
  // The engine state has the households (ADR 0010) when it was loaded whole; Home's lighter
  // schedule load doesn't, so `bring_list_rows` brings them too.
  const fromState = state.households.length > 0;
  const households = new Map((fromState ? state.households : data.households).map((h) => [h.id, h]));
  const members = activeMembers(state);
  const out: BringUnit[] = [];
  const seen = new Map<string, BringUnit>();
  for (const m of members) {
    const hid = fromState ? m.householdId : data.memberHousehold[m.id];
    const household = hid ? households.get(hid) : undefined;
    if (household) {
      const key = `h:${household.id}`;
      let unit = seen.get(key);
      if (!unit) {
        unit = { key, householdId: household.id, memberId: null, memberIds: [], name: '', shortName: '' };
        seen.set(key, unit);
        out.push(unit);
      }
      unit.memberIds.push(m.id);
    } else {
      const unit: BringUnit = {
        key: `m:${m.id}`,
        householdId: null,
        memberId: m.id,
        memberIds: [m.id],
        name: m.name,
        shortName: firstNameOf(m.name),
      };
      seen.set(unit.key, unit);
      out.push(unit);
    }
  }
  const byId = new Map(members.map((m) => [m.id, m]));
  for (const unit of out) {
    if (!unit.householdId) continue;
    const own = households.get(unit.householdId)?.name?.trim();
    unit.name = own || joinNames(unit.memberIds.map((id) => firstNameOf(byId.get(id)?.name ?? '')));
    unit.shortName = unit.name;
  }
  return out;
}

/** The unit a Member brings things as: their household, or themselves. */
export function unitOfMember(units: BringUnit[], memberId: MemberId | null): BringUnit | null {
  if (!memberId) return null;
  return units.find((u) => u.memberIds.includes(memberId)) ?? null;
}

/**
 * Who brings the item now, or null for Anyone. A household that is gone (or has nobody
 * left) and a person who left count as Anyone. A person who has since joined a household
 * brings it with their household.
 */
export function itemUnit(item: Pick<BringItem, 'toHouseholdId' | 'toMemberId'>, units: BringUnit[]): BringUnit | null {
  if (item.toHouseholdId) return units.find((u) => u.householdId === item.toHouseholdId) ?? null;
  if (item.toMemberId) return unitOfMember(units, item.toMemberId);
  return null;
}

/** The stored columns for a unit (or Anyone). */
export function toColumns(unit: BringUnit | null): Pick<BringItem, 'toHouseholdId' | 'toMemberId'> {
  if (!unit) return { toHouseholdId: null, toMemberId: null };
  return unit.householdId ? { toHouseholdId: unit.householdId, toMemberId: null } : { toHouseholdId: null, toMemberId: unit.memberId };
}

export function bringToOf(unit: BringUnit | null): BringTo {
  if (!unit) return null;
  return unit.householdId ? { householdId: unit.householdId } : { memberId: unit.memberId! };
}

/** Finds the unit a `BringTo` names (null: Anyone; undefined: no such household or person). */
export function resolveBringTo(to: BringTo, units: BringUnit[]): BringUnit | null | undefined {
  if (to === null) return null;
  if ('householdId' in to) return units.find((u) => u.householdId === to.householdId);
  return unitOfMember(units, to.memberId);
}

/** Chip labels: the household's name, a first name, or "You" for the viewer on their own. */
export function chipLabel(unit: BringUnit, viewer: BringUnit | null): string {
  if (!unit.householdId && viewer && unit.key === viewer.key) return 'You';
  return unit.shortName;
}

// ---------------------------------------------------------------------------
// Dates and hosts

export function hasBringList(data: Pick<BringData, 'bringListJobIds'>, responsibilityId: string): boolean {
  return data.bringListJobIds.includes(responsibilityId);
}

/** The Member doing a seat right now, or null while it needs cover or is covered from outside. */
export function seatHolder(assignment: Assignment): MemberId | null {
  const request = assignment.coverageRequest;
  if (request && !request.cover) return null;
  if (request?.cover?.kind === 'guest') return null;
  return assignment.memberId;
}

/**
 * The hosts of one date of a Job: everyone who shares its turn (`sharers`, ADR 0010). That is a
 * whole household when the Job's turns go to households, else the one person (even if they are
 * in a household). Empty: nobody yet.
 */
export function hostUnits(state: GroupState, units: BringUnit[], eventId: string, responsibilityId: string): BringUnit[] {
  const out: BringUnit[] = [];
  for (const a of state.assignments) {
    if (a.eventId !== eventId || a.responsibilityId !== responsibilityId) continue;
    const holder = seatHolder(a);
    if (!holder) continue;
    const people = sharers(state, holder, responsibilityId);
    const unit = unitOfMember(units, holder);
    if (!unit) continue;
    // The whole household, or just this person of it.
    const host: BringUnit =
      people.length === unit.memberIds.length
        ? unit
        : (() => {
            const name = state.members.find((m) => m.id === holder)?.name ?? '';
            return { key: `m:${holder}`, householdId: null, memberId: holder, memberIds: [holder], name, shortName: firstNameOf(name) };
          })();
    if (!out.some((u) => u.key === host.key)) out.push(host);
  }
  return out;
}

/** Whether a Member is one of the hosts. */
export function isHost(hosts: BringUnit[], memberId: MemberId | null): boolean {
  return !!memberId && hosts.some((h) => h.memberIds.includes(memberId));
}

/** "Mikey & Sarah are hosting", "Carol is hosting", or "No one hosting yet". */
export function hostLine(hosts: BringUnit[], names: 'name' | 'shortName' = 'shortName'): string {
  if (hosts.length === 0) return 'No one hosting yet';
  const plural = hosts.length > 1 || hosts[0].memberIds.length > 1;
  return `${joinNames(hosts.map((h) => (names === 'name' ? h.name : h.shortName)))} ${plural ? 'are' : 'is'} hosting`;
}

/** One date's items, in list order. */
export function itemsOf(items: BringItem[], eventId: string, responsibilityId: string): BringItem[] {
  return items
    .filter((i) => i.eventId === eventId && i.responsibilityId === responsibilityId)
    .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
}

/**
 * "Start from last time": the items of the latest earlier date of the same Job that had a
 * list, or null when there is none.
 */
export function lastTimeItems(state: GroupState, items: BringItem[], eventId: string, responsibilityId: string): BringItem[] | null {
  const event = state.events.find((e) => e.id === eventId);
  if (!event) return null;
  const at = Date.parse(event.startsAt);
  const startsAt = new Map(state.events.map((e) => [e.id, Date.parse(e.startsAt)]));
  let best: { eventId: string; at: number } | null = null;
  for (const item of items) {
    if (item.responsibilityId !== responsibilityId || item.eventId === eventId) continue;
    const when = startsAt.get(item.eventId);
    if (when === undefined || when >= at) continue;
    if (!best || when > best.at) best = { eventId: item.eventId, at: when };
  }
  return best ? itemsOf(items, best.eventId, responsibilityId) : null;
}

/** "4 contributions · 1 still needed", "1 contribution", or "Nothing asked for yet". */
export function bringSummary(items: BringItem[], units: BringUnit[]): string {
  if (items.length === 0) return 'Nothing asked for yet';
  const open = items.filter((i) => !itemUnit(i, units)).length;
  return `${items.length} ${items.length === 1 ? 'contribution' : 'contributions'}${open ? ` · ${open} still needed` : ''}`;
}

// ---------------------------------------------------------------------------
// Commands

export type BringCommand =
  /** Add one item to a date's list, given to a unit or to Anyone. */
  | { type: 'addItem'; eventId: string; responsibilityId: string; text: string; to: BringTo }
  /** Change an item's text and/or who brings it. */
  | { type: 'editItem'; itemId: string; text?: string; to?: BringTo }
  | { type: 'removeItem'; itemId: string }
  /** "I'll bring it": an open item goes to the caller's household (or the caller). First tap wins. */
  | { type: 'claimItem'; itemId: string }
  /** "Can't bring it": the item is open for Anyone again. */
  | { type: 'giveBackItem'; itemId: string }
  /** Copies the last list of this Job onto this empty date, all to Anyone. */
  | { type: 'startFromLastTime'; eventId: string; responsibilityId: string }
  /** The Job's "Bring list" switch (Edit job → More options). */
  | { type: 'setBringList'; responsibilityId: string; on: boolean };

export type BringCommandType = BringCommand['type'];

/**
 * What happened to an item, for the people it concerns (ticket 05 sends the pushes):
 * - `given`: it was given to `to` (add, edit, or "Start from last time" never does this).
 * - `claimed`: someone said "I'll bring it" for `to` (their household hears; the hosts don't).
 * - `givenBack`: `from` can't bring it; it is open again (the hosts hear).
 * - `taken`: an edit moved it away from `from`, or deleted it (a quiet Activity line, no push).
 */
export type BringLogKind = 'given' | 'claimed' | 'givenBack' | 'taken';

export type BringLogEntry = {
  kind: BringLogKind;
  itemId: string;
  eventId: string;
  responsibilityId: string;
  /** The item's text at the time, as typed. */
  text: string;
  to: Pick<BringItem, 'toHouseholdId' | 'toMemberId'> | null;
  from: Pick<BringItem, 'toHouseholdId' | 'toMemberId'> | null;
  actorId: MemberId;
  at: Instant;
};

/** Rows to write: new and changed items (with the version they were read at), deletions, and the log. */
export type BringPlan = {
  /** `expectedVersion` 0 inserts; otherwise the row must still be at that version. */
  upserts: { item: BringItem; expectedVersion: number }[];
  deletes: { id: string; expectedVersion: number }[];
  log: BringLogEntry[];
  /** The Job's new "Bring list" setting. */
  setBringList?: { responsibilityId: string; on: boolean };
};

export type BringRejection = {
  ok: false;
  reason: 'notFound' | 'invalid' | 'notPermitted' | 'eventHasPassed' | 'alreadyTaken';
  message: string;
};

export type BringPlanResult = ({ ok: true } & BringPlan) | BringRejection;

export type BringPlanInput = {
  state: GroupState;
  data: BringData;
  /** The caller's Member id (an active Member: the handler checks). */
  actorId: MemberId;
  command: BringCommand;
  now: Instant;
  newId: () => string;
};

const reject = (reason: BringRejection['reason'], message: string): BringRejection => ({ ok: false, reason, message });

function cleanText(text: string): string | null {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length === 0 || t.length > MAX_ITEM_TEXT ? null : t;
}

/** Checks that the date exists, is for this Job, has a Bring list and hasn't started. */
function checkDate(input: BringPlanInput, eventId: string, responsibilityId: string): BringRejection | null {
  const { state, data, now } = input;
  const event = state.events.find((e) => e.id === eventId);
  const job = state.responsibilities.find((r) => r.id === responsibilityId);
  if (!event || !job || job.removedAt !== null) return reject('notFound', 'That date or job is not on the schedule');
  if (!hasBringList(data, responsibilityId) || job.kind !== 'turns') return reject('invalid', 'This job has no bring list');
  const needs = event.responsibilityIds ?? state.eventSeries.find((s) => s.id === event.seriesId)?.responsibilityIds ?? [];
  if (!needs.includes(responsibilityId)) return reject('invalid', 'That date does not have this job');
  if (Date.parse(event.startsAt) <= Date.parse(now)) return reject('eventHasPassed', 'That date has already started');
  return null;
}

function same(a: Pick<BringItem, 'toHouseholdId' | 'toMemberId'> | null, b: Pick<BringItem, 'toHouseholdId' | 'toMemberId'> | null) {
  return (a?.toHouseholdId ?? null) === (b?.toHouseholdId ?? null) && (a?.toMemberId ?? null) === (b?.toMemberId ?? null);
}

/** Checks a Bring list command and plans its writes. Any active Member may run any of them (ADR 0006). */
export function planBringCommand(input: BringPlanInput): BringPlanResult {
  const { state, data, actorId, command, now } = input;
  const units = bringUnits(state, data);
  const log = (
    kind: BringLogKind,
    item: BringItem,
    to: BringUnit | null,
    from: BringUnit | null,
  ): BringLogEntry => ({
    kind,
    itemId: item.id,
    eventId: item.eventId,
    responsibilityId: item.responsibilityId,
    text: item.text,
    to: to ? toColumns(to) : null,
    from: from ? toColumns(from) : null,
    actorId,
    at: now,
  });
  const changed = (item: BringItem, patch: Partial<BringItem>): BringItem => ({
    ...item,
    ...patch,
    version: item.version + 1,
    updatedBy: actorId,
    updatedAt: now,
  });
  const findItem = (id: string) => data.items.find((i) => i.id === id);

  switch (command.type) {
    case 'setBringList': {
      const job = state.responsibilities.find((r) => r.id === command.responsibilityId);
      if (!job || job.removedAt !== null) return reject('notFound', 'That job is not in the group');
      if (command.on && job.kind !== 'turns') return reject('invalid', 'Only jobs that take turns can have a bring list');
      return { ok: true, upserts: [], deletes: [], log: [], setBringList: { responsibilityId: job.id, on: command.on } };
    }

    case 'addItem': {
      const bad = checkDate(input, command.eventId, command.responsibilityId);
      if (bad) return bad;
      const text = cleanText(command.text);
      if (!text) return reject('invalid', `Item text must be 1-${MAX_ITEM_TEXT} characters`);
      const to = resolveBringTo(command.to, units);
      if (to === undefined) return reject('notFound', 'That household or person is not in the group');
      const list = itemsOf(data.items, command.eventId, command.responsibilityId);
      if (list.length >= MAX_ITEMS_PER_DATE) return reject('invalid', 'That list is full');
      const item: BringItem = {
        id: input.newId(),
        eventId: command.eventId,
        responsibilityId: command.responsibilityId,
        position: list.reduce((max, i) => Math.max(max, i.position), -1) + 1,
        text,
        ...toColumns(to),
        version: 1,
        createdBy: actorId,
        createdAt: now,
        updatedBy: actorId,
        updatedAt: now,
      };
      return { ok: true, upserts: [{ item, expectedVersion: 0 }], deletes: [], log: to ? [log('given', item, to, null)] : [] };
    }

    case 'startFromLastTime': {
      const bad = checkDate(input, command.eventId, command.responsibilityId);
      if (bad) return bad;
      if (itemsOf(data.items, command.eventId, command.responsibilityId).length > 0) {
        return reject('invalid', 'This list already has items');
      }
      const last = lastTimeItems(state, data.items, command.eventId, command.responsibilityId);
      if (!last || last.length === 0) return reject('notFound', 'There is no earlier list to start from');
      const upserts = last.slice(0, MAX_ITEMS_PER_DATE).map((from, position) => ({
        item: {
          id: input.newId(),
          eventId: command.eventId,
          responsibilityId: command.responsibilityId,
          position,
          text: from.text,
          toHouseholdId: null,
          toMemberId: null,
          version: 1,
          createdBy: actorId,
          createdAt: now,
          updatedBy: actorId,
          updatedAt: now,
        },
        expectedVersion: 0,
      }));
      return { ok: true, upserts, deletes: [], log: [] };
    }

    case 'editItem':
    case 'removeItem':
    case 'claimItem':
    case 'giveBackItem': {
      const item = findItem(command.itemId);
      if (!item) return reject('notFound', 'That item is not on the list anymore');
      const bad = checkDate(input, item.eventId, item.responsibilityId);
      if (bad) return bad;
      const current = itemUnit(item, units);

      if (command.type === 'removeItem') {
        return {
          ok: true,
          upserts: [],
          deletes: [{ id: item.id, expectedVersion: item.version }],
          log: current ? [log('taken', item, null, current)] : [],
        };
      }

      if (command.type === 'claimItem') {
        if (current) return reject('alreadyTaken', 'Someone is already bringing that');
        const mine = unitOfMember(units, actorId);
        if (!mine) return reject('notPermitted', 'Only people in the group can bring things');
        const next = changed(item, toColumns(mine));
        return { ok: true, upserts: [{ item: next, expectedVersion: item.version }], deletes: [], log: [log('claimed', next, mine, null)] };
      }

      if (command.type === 'giveBackItem') {
        if (!current) return reject('invalid', 'That item is already open for anyone');
        const next = changed(item, toColumns(null));
        return {
          ok: true,
          upserts: [{ item: next, expectedVersion: item.version }],
          deletes: [],
          log: [log('givenBack', next, null, current)],
        };
      }

      // editItem
      let text = item.text;
      if (command.text !== undefined) {
        const clean = cleanText(command.text);
        if (!clean) return reject('invalid', `Item text must be 1-${MAX_ITEM_TEXT} characters`);
        text = clean;
      }
      let to = current;
      if (command.to !== undefined) {
        const resolved = resolveBringTo(command.to, units);
        if (resolved === undefined) return reject('notFound', 'That household or person is not in the group');
        to = resolved;
      }
      const columns = toColumns(to);
      const moved = (current?.key ?? null) !== (to?.key ?? null);
      if (text === item.text && !moved && same(item, columns)) return { ok: true, upserts: [], deletes: [], log: [] };
      const next = changed(item, { text, ...columns });
      const entries: BringLogEntry[] = [];
      if (moved && current) entries.push(log('taken', next, null, current));
      if (moved && to) entries.push(log('given', next, to, null));
      return { ok: true, upserts: [{ item: next, expectedVersion: item.version }], deletes: [], log: entries };
    }
  }
}

// ---------------------------------------------------------------------------
// Rows (public.bring_items)

export type BringItemRow = {
  id: string;
  group_id?: string;
  event_id: string;
  responsibility_id: string;
  position: number;
  text: string;
  to_household_id: string | null;
  to_member_id: string | null;
  version: number;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
};

const iso = (value: string) => new Date(Date.parse(value)).toISOString();

export function itemFromRow(row: BringItemRow): BringItem {
  return {
    id: row.id,
    eventId: row.event_id,
    responsibilityId: row.responsibility_id,
    position: row.position,
    text: row.text,
    toHouseholdId: row.to_household_id,
    toMemberId: row.to_member_id,
    version: Number(row.version),
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    updatedBy: row.updated_by,
    updatedAt: iso(row.updated_at),
  };
}

export function rowFromItem(item: BringItem): BringItemRow {
  return {
    id: item.id,
    event_id: item.eventId,
    responsibility_id: item.responsibilityId,
    position: item.position,
    text: item.text,
    to_household_id: item.toHouseholdId,
    to_member_id: item.toMemberId,
    version: item.version,
    created_by: item.createdBy,
    created_at: item.createdAt,
    updated_by: item.updatedBy,
    updated_at: item.updatedAt,
  };
}

/** The `apply_bring_list_change` arguments for a plan. */
export function bringPayload(plan: BringPlan) {
  return {
    upserts: plan.upserts.map((u) => ({ ...rowFromItem(u.item), expected_version: u.expectedVersion })),
    deletes: plan.deletes.map((d) => ({ id: d.id, expected_version: d.expectedVersion })),
    log: plan.log.map((l) => ({
      kind: l.kind,
      item_id: l.itemId,
      event_id: l.eventId,
      responsibility_id: l.responsibilityId,
      item_text: l.text,
      to_household_id: l.to?.toHouseholdId ?? null,
      to_member_id: l.to?.toMemberId ?? null,
      from_household_id: l.from?.toHouseholdId ?? null,
      from_member_id: l.from?.toMemberId ?? null,
      actor_id: l.actorId,
      at: l.at,
    })),
    job: plan.setBringList ? { responsibility_id: plan.setBringList.responsibilityId, bring_list: plan.setBringList.on } : null,
  };
}

/** What `bring_list_rows(group ids)` returns. */
export type BringListRows = {
  items: (BringItemRow & { group_id: string })[];
  households: { id: string; group_id: string; name: string | null }[];
  members: { group_id: string; id: string; household_id: string }[];
  jobs: { group_id: string; id: string }[];
};

/** Splits `bring_list_rows` by Group. Groups with nothing in them are missing: use EMPTY_BRING_DATA. */
export function bringDataByGroup(rows: BringListRows | null | undefined): Map<string, BringData> {
  const out = new Map<string, BringData>();
  const of = (groupId: string) => {
    let d = out.get(groupId);
    if (!d) {
      d = { items: [], households: [], memberHousehold: {}, bringListJobIds: [] };
      out.set(groupId, d);
    }
    return d;
  };
  for (const r of rows?.items ?? []) of(r.group_id).items.push(itemFromRow(r));
  for (const h of rows?.households ?? []) of(h.group_id).households.push({ id: h.id, name: h.name });
  for (const m of rows?.members ?? []) of(m.group_id).memberHousehold[m.id] = m.household_id;
  for (const j of rows?.jobs ?? []) of(j.group_id).bringListJobIds.push(j.id);
  return out;
}
