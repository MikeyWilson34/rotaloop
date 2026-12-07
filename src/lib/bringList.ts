/**
 * The app side of Bring lists (docs/adr/0011-bring-list.md): reading a Group's items,
 * households and Bring list Jobs through RLS (`bring_list_rows`), keeping them live, and
 * sending changes through `group-command` (`action: 'bringList'`).
 *
 * Reading never fails a screen: before the server has Bring lists (or households), the
 * Group simply has none, and every Job looks as it does today.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  bringDataByGroup,
  EMPTY_BRING_DATA,
  type BringCommand,
  type BringData,
  type BringListRows,
} from '../db/bringList';
import { invokeGroupCommand } from './groupCommand';
import { groupCommandMessage } from './groupErrors';
import { useRealtimeChanges } from './realtime';
import { supabase } from './supabase';

export type { BringCommand, BringData } from '../db/bringList';

/** Every Group's Bring list data (Groups with none are left out: use EMPTY_BRING_DATA). */
export async function fetchBringData(groupIds: string[]): Promise<Map<string, BringData>> {
  if (groupIds.length === 0) return new Map();
  try {
    const { data, error } = await supabase.rpc('bring_list_rows' as never, { p_group_ids: groupIds } as never);
    if (error) return new Map();
    return bringDataByGroup(data as unknown as BringListRows);
  } catch {
    return new Map();
  }
}

/**
 * One Group's Bring list data, reloaded with the Group (`stateVersion`), when the screen comes
 * back into focus (the Job's switch may have changed in settings), on Realtime changes to its
 * items, and after `reload()`.
 */
export function useBringData(groupId: string | undefined, stateVersion?: number): { data: BringData; reload: () => Promise<void> } {
  const [data, setData] = useState<BringData>(EMPTY_BRING_DATA);
  const run = useRef(0);
  const reload = useCallback(async () => {
    if (!groupId) return;
    const id = ++run.current;
    const next = (await fetchBringData([groupId])).get(groupId) ?? EMPTY_BRING_DATA;
    if (id === run.current) setData(next);
  }, [groupId]);
  useEffect(() => {
    void reload();
  }, [reload, stateVersion]);
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  useRealtimeChanges(
    'bring-items',
    groupId ? [{ event: '*', schema: 'public', table: 'bring_items', filter: `group_id=eq.${groupId}` }] : null,
    () => void reload(),
  );
  return { data, reload };
}

/** Sends a Bring list command. Resolves to a plain-language error, or null when it worked. */
export async function runBringCommand(groupId: string, command: BringCommand): Promise<string | null> {
  const result = await invokeGroupCommand({ action: 'bringList', groupId, command });
  return result.ok ? null : groupCommandMessage(result.reason, 'bringList');
}

/**
 * Whether any of the person's Groups has a Job with a Bring list on (Me shows "Bring list
 * reminder" only then). RLS keeps the query to their Groups; any error (a server without Bring
 * lists) counts as none. Checked again whenever the screen comes into focus.
 */
export function useHasBringList(userId: string | null): boolean {
  const [has, setHas] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let live = true;
      const query = supabase.from('responsibilities').select('id').is('removed_at', null) as unknown as {
        eq(column: string, value: boolean): { limit(n: number): PromiseLike<{ data: unknown[] | null; error: unknown }> };
      };
      query
        .eq('bring_list', true)
        .limit(1)
        .then(
          ({ data, error }) => {
            if (live) setHas(!error && (data?.length ?? 0) > 0);
          },
          () => undefined,
        );
      return () => {
        live = false;
      };
    }, [userId]),
  );
  return has;
}
