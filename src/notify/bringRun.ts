/**
 * The notify function's Bring list work (family dinner ticket 05), free of Deno and Supabase like
 * run.ts: load what the planner (bring.ts) needs, deliver through `deliver` (the notification
 * log's dedupe keys make every push go out once), and mark `bring_item_log` rows notified.
 *
 * - `notifyBringLog`: unsent item changes. group-command asks for it right after a Bring list
 *   command (`{ action: "bringList", groupId }`); the 15-minute job runs it for every Group as a
 *   backstop. Both may see the same row: the log's dedupe key sends it once.
 * - `scheduledBringPrompts` / `bringPromptsAfterCommand`: the host prompts (bring.ts).
 */
import { stateFromRows } from '../db/groupRows';
import { EMPTY_BRING_DATA, type BringData } from '../db/bringList';
import type { GroupState, HistoryEntry, Instant } from '../engine/types';
import type { BringLogRecord } from '../schedule/history';
import {
  hostChangedDates,
  planBringItemNotifications,
  planBringPrompts,
  planBringPromptsAfterCommand,
  type BringNotifyGroup,
  type BringPromptPlan,
} from './bring';
import type { NotificationItem, NotifyGroup, NotifyProfile, ProfileLookup } from './plan';
import { deliver, type DeliveryReport, type NotifyDeps } from './run';

/** Database access for Bring lists (service role). */
export interface BringStore {
  /** `bring_list_rows` for these Groups (Groups with nothing are missing). */
  loadBring(groupIds: string[]): Promise<Map<string, BringData>>;
  /** Unsent `bring_item_log` rows (`notified_at is null`), oldest first; all Groups when null. */
  unsentBringLog(groupId: string | null): Promise<(BringLogRecord & { groupId: string })[]>;
  /** Sets `notified_at` on these rows. */
  markBringLogNotified(ids: string[], at: Instant): Promise<void>;
}

export type BringDeps = NotifyDeps & { bring: BringStore };

const nameOf = (rows: { group: unknown }) => (rows.group as { name?: string }).name ?? 'Your group';

function accountsOf(state: GroupState): string[] {
  return [...new Set(state.members.flatMap((m) => (m.accountId && m.leftAt === null ? [m.accountId] : [])))];
}

/** Records prompts that must never go out later (see BringPromptPlan), without sending them. */
async function recordSilently(deps: NotifyDeps, items: NotificationItem[]): Promise<void> {
  if (items.length) await deps.store.claim(items);
}

export type BringLogReport = DeliveryReport & { rows: number };

/** Sends the unsent item changes of one Group (or all), then marks them notified. */
export async function notifyBringLog(deps: BringDeps, input: { groupId?: string | null; now: Instant }): Promise<BringLogReport> {
  const rows = await deps.bring.unsentBringLog(input.groupId ?? null);
  const byGroup = new Map<string, BringLogRecord[]>();
  for (const row of rows) {
    const list = byGroup.get(row.groupId) ?? [];
    list.push(row);
    byGroup.set(row.groupId, list);
  }
  const items: NotificationItem[] = [];
  const bring = byGroup.size ? await deps.bring.loadBring([...byGroup.keys()]) : new Map<string, BringData>();
  for (const [groupId, log] of byGroup) {
    const loaded = await deps.store.load(groupId);
    if (!loaded) continue; // a deleted Group: nothing to send, the rows are marked below
    const state = stateFromRows(loaded.rows);
    const accounts = accountsOf(state);
    const profiles = new Map((accounts.length ? await deps.store.profiles(accounts) : []).map((p) => [p.accountId, p]));
    const group: BringNotifyGroup = { id: groupId, name: nameOf(loaded.rows), state, bring: bring.get(groupId) ?? EMPTY_BRING_DATA };
    items.push(...planBringItemNotifications({ group, log, profiles, now: input.now }));
  }
  const report = await deliver(deps, items, input.now);
  if (rows.length) await deps.bring.markBringLogNotified(rows.map((r) => r.id), input.now);
  return { ...report, rows: rows.length };
}

/** The 15-minute job's host prompts for the loaded Groups: items to send (silent ones are recorded here). */
export async function scheduledBringPrompts(
  deps: BringDeps,
  groups: NotifyGroup[],
  profiles: ProfileLookup,
  now: Instant,
): Promise<NotificationItem[]> {
  if (groups.length === 0) return [];
  const bring = await deps.bring.loadBring(groups.map((g) => g.id));
  const withBring = groups.flatMap((g) => {
    const data = bring.get(g.id);
    return data && data.bringListJobIds.length ? [{ ...g, bring: data }] : [];
  });
  const plan: BringPromptPlan = planBringPrompts({ groups: withBring, profiles, now });
  await recordSilently(deps, plan.silent);
  return plan.send;
}

/** After an engine command: prompts for new hosts of Bring list dates (silent ones are recorded here). */
export async function bringPromptsAfterCommand(
  deps: BringDeps,
  group: NotifyGroup,
  history: HistoryEntry[],
  profiles: Map<string, NotifyProfile>,
  now: Instant,
): Promise<NotificationItem[]> {
  // Only a cover, swap or reassignment can make new hosts: skip the load otherwise.
  if (hostChangedDates(history).size === 0) return [];
  const data = (await deps.bring.loadBring([group.id])).get(group.id);
  if (!data || data.bringListJobIds.length === 0) return [];
  const plan = planBringPromptsAfterCommand({ group: { ...group, bring: data }, history, profiles, now });
  await recordSilently(deps, plan.silent);
  return plan.send;
}

/** Whether the deps carry a Bring list store (the function's do; older tests' don't). */
export function hasBringStore(deps: NotifyDeps): deps is BringDeps {
  return !!(deps as Partial<BringDeps>).bring;
}
