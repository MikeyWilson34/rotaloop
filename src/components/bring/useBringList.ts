import { useState } from 'react';

import { showToast } from '@/components/ui';
import type { BringCommand, BringData, BringTo } from '@/db/bringList';
import type { GroupState } from '@/engine/types';
import { runBringCommand } from '@/lib/bringList';
import { addedNote, bringSectionView, type BringItemView } from '@/lib/bringView';

import { EMPTY_DRAFT, type BringDraft } from './BringList';

/**
 * Pushes go out for given items only once ticket 05 ships; until then the add field doesn't
 * promise "Carol gets a notification now."
 */
export const BRING_PUSHES_LIVE = false;

/** The state and actions behind one date's Bring list section and its Edit item sheet. */
export function useBringList({
  groupId,
  state,
  data,
  reload,
  eventId,
  responsibilityId,
  myMemberId,
}: {
  groupId: string;
  state: GroupState;
  data: BringData;
  reload: () => Promise<void>;
  eventId: string;
  responsibilityId: string;
  myMemberId: string | null;
}) {
  const [draft, setDraft] = useState<BringDraft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<BringItemView | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const view = bringSectionView(state, data, eventId, responsibilityId, myMemberId);

  async function send(command: BringCommand, onError: (message: string) => void): Promise<boolean> {
    setBusy(true);
    const failed = await runBringCommand(groupId, command);
    if (!failed) await reload();
    setBusy(false);
    if (failed) onError(failed);
    return !failed;
  }

  return {
    view,
    draft,
    setDraft: (next: BringDraft) => {
      setDraft(next);
      setError(null);
      if (next.text) setNote(null);
    },
    busy,
    error,
    note,
    editing,
    editError,
    /** Adds the draft; on success the field empties and the chip goes back to Anyone. */
    async add(): Promise<boolean> {
      const text = draft.text.trim();
      if (!text || busy) return false;
      const to = draft.to;
      setError(null);
      const ok = await send({ type: 'addItem', eventId, responsibilityId, text, to }, setError);
      if (ok) {
        setDraft(EMPTY_DRAFT);
        setNote(BRING_PUSHES_LIVE ? addedNote(state, data, to, myMemberId) || null : null);
      }
      return ok;
    },
    startFromLastTime() {
      setError(null);
      void send({ type: 'startFromLastTime', eventId, responsibilityId }, setError);
    },
    claim(itemId: string) {
      const text = view?.items.find((i) => i.id === itemId)?.text ?? 'it';
      setError(null);
      void send({ type: 'claimItem', itemId }, setError).then((ok) => ok && showToast(`Thanks! You're bringing ${text}.`));
    },
    giveBack(itemId: string) {
      const text = view?.items.find((i) => i.id === itemId)?.text ?? 'That';
      setError(null);
      void send({ type: 'giveBackItem', itemId }, setError).then((ok) => ok && showToast(`${text} is open for anyone now.`));
    },
    edit(item: BringItemView | null) {
      setEditError(null);
      setEditing(item);
    },
    saveEdit(text: string, to: BringTo) {
      if (!editing) return;
      const sameTo = JSON.stringify(to) === JSON.stringify(editing.to);
      const command: BringCommand = { type: 'editItem', itemId: editing.id, text: text.trim(), ...(sameTo ? {} : { to }) };
      void send(command, setEditError).then((ok) => ok && setEditing(null));
    },
    deleteEdit() {
      if (!editing) return;
      void send({ type: 'removeItem', itemId: editing.id }, setEditError).then((ok) => ok && setEditing(null));
    },
  };
}

export type BringListController = ReturnType<typeof useBringList>;
