import { History, Plus, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, TextInput, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';

import { Button, FieldLabel, Notice, Sheet, Text } from '@/components/ui';
import type { BringTo } from '@/db/bringList';
import { MAX_ITEM_TEXT } from '@/db/bringList';
import { chipKey, type BringChip, type BringItemView, type BringSectionView } from '@/lib/bringView';
import { useTheme } from '@/theme';

/** The add field's text and chip, kept by the screen so it survives the Edit item sheet. */
export type BringDraft = { text: string; to: BringTo };
export const EMPTY_DRAFT: BringDraft = { text: '', to: null };

/** A small outlined button for a list row (40px visual, 48px hit area). */
function RowButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const { colors, fonts, radii } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => ({
        minHeight: 40,
        paddingHorizontal: 14,
        borderRadius: radii.md,
        borderWidth: 1.5,
        borderColor: colors.borderStrong,
        backgroundColor: colors.surface,
        justifyContent: 'center',
        opacity: disabled ? 0.4 : 1,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}>
      <Text style={{ fontFamily: fonts.bold, fontSize: 14, lineHeight: 20 }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Who brings it (prototype `whoChips`): one sideways-scrolling row, "Anyone" first. The chosen
 * chip is scrolled into view, so after each add you can see it's back on "Anyone".
 */
export function WhoChips({ chips, value, onChange }: { chips: BringChip[]; value: BringTo; onChange: (to: BringTo) => void }) {
  const { colors, fonts, radii, space } = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  const offsets = useRef<Record<string, number>>({});
  const selected = chipKey(value);
  useEffect(() => {
    const x = offsets.current[selected];
    if (x !== undefined) scroll.current?.scrollTo({ x: Math.max(0, x - 8), animated: true });
  }, [selected]);
  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      accessibilityRole="radiogroup"
      accessibilityLabel="Who's bringing it?"
      contentContainerStyle={{ gap: space.sm, paddingVertical: 4 }}>
      {chips.map((chip) => {
        const on = chip.key === selected;
        return (
          <Pressable
            key={chip.key}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            aria-checked={on}
            accessibilityLabel={chip.label}
            onLayout={(e) => {
              offsets.current[chip.key] = e.nativeEvent.layout.x;
            }}
            // Keep the item field focused on the web (the prototype's `keepfocus`).
            onPointerDown={(e) => e.preventDefault?.()}
            onPress={() => onChange(chip.to)}
            style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.98 : 1 }] })}>
            <View
              style={{
                minHeight: 40,
                paddingHorizontal: 14,
                borderRadius: radii.pill,
                borderWidth: 1,
                borderColor: on ? colors.chipOn : colors.borderStrong,
                backgroundColor: on ? colors.chipOn : colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: 14, lineHeight: 20, color: on ? colors.onChipOn : colors.text }}>
                {chip.label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function ItemRow({
  item,
  first,
  busy,
  onEdit,
  onClaim,
  onGiveBack,
}: {
  item: BringItemView;
  first: boolean;
  busy: boolean;
  onEdit: () => void;
  onClaim: () => void;
  onGiveBack: () => void;
}) {
  const { colors, fonts } = useTheme();
  const whoColor = item.tone === 'open' ? colors.warningText : item.tone === 'mine' ? colors.primary : colors.textSecondary;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 60,
        paddingVertical: 6,
        paddingLeft: 4,
        paddingRight: 10,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.border,
      }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.text}, ${item.who}. Edit`}
        onPress={onEdit}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          minHeight: 48,
          justifyContent: 'center',
          paddingVertical: 4,
          paddingHorizontal: 12,
          borderRadius: 10,
          backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
        })}>
        <Text style={{ fontFamily: fonts.extrabold, fontSize: 15, lineHeight: 21 }}>{item.text}</Text>
        <Text style={{ fontFamily: item.tone === 'other' ? fonts.semibold : fonts.extrabold, fontSize: 13, lineHeight: 18, color: whoColor }}>
          {item.who}
        </Text>
      </Pressable>
      {item.action === 'claim' ? <RowButton label="I'll bring it" onPress={onClaim} disabled={busy} /> : null}
      {item.action === 'giveBack' ? <RowButton label="Can't bring it" onPress={onGiveBack} disabled={busy} /> : null}
    </View>
  );
}

export type BringListSectionProps = {
  view: BringSectionView;
  draft: BringDraft;
  onDraft: (draft: BringDraft) => void;
  busy: boolean;
  error: string | null;
  /** A short line under the add field after an item went to someone ("Carol gets a notification now."). */
  note?: string | null;
  /** Focus the item field when the section appears (opened to hand out the list). */
  autoFocus?: boolean;
  onAdd: () => Promise<boolean>;
  onStartFromLastTime: () => void;
  onClaim: (itemId: string) => void;
  onGiveBack: (itemId: string) => void;
  onEdit: (item: BringItemView) => void;
};

/**
 * A date's Bring list (prototype `bringSection`): the items, who brings each, and the add
 * field. Hosts (or anyone, while nobody is hosting) see the field straight away; others get
 * "+ Add an item". Type, tap a chip, Enter: the item is added, the field stays focused and the
 * chip goes back to "Anyone".
 */
export function BringListSection({
  view,
  draft,
  onDraft,
  busy,
  error,
  note,
  autoFocus,
  onAdd,
  onStartFromLastTime,
  onClaim,
  onGiveBack,
  onEdit,
}: BringListSectionProps) {
  const { colors, fonts, radii, space, typography } = useTheme();
  const [adding, setAdding] = useState(false);
  const input = useRef<TextInputInstance>(null);
  const open = view.addOpen || adding;

  const focus = () => setTimeout(() => input.current?.focus(), 0);

  async function add() {
    if (!draft.text.trim()) {
      focus();
      return;
    }
    await onAdd();
    focus();
  }

  return (
    <View style={{ gap: space.sm, marginTop: space.sm }}>
      <View style={{ gap: 2 }}>
        <Text accessibilityRole="header" style={{ fontFamily: fonts.extrabold, fontSize: 17, lineHeight: 24 }}>
          Contributions
        </Text>
        {view.handingOut ? (
          <Text variant="subhead" color="textSecondary">
            {view.handingOut}
          </Text>
        ) : null}
      </View>

      {view.items.length === 0 ? (
        view.lastTime ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Start from last time: ${view.lastTime.join(', ')}`}
            onPress={onStartFromLastTime}
            disabled={busy}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              minHeight: 64,
              padding: 12,
              borderRadius: radii.lg,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
              opacity: busy ? 0.6 : 1,
            })}>
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' }}>
              <History size={20} color={colors.primary} strokeWidth={1.75} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, lineHeight: 21 }}>Start from last time</Text>
              <Text variant="subhead" color="textSecondary" numberOfLines={1}>
                {view.lastTime.join(' · ')}
              </Text>
            </View>
          </Pressable>
        ) : (
          <Text variant="subhead" color="textSecondary">
            Nothing asked for yet.
          </Text>
        )
      ) : (
        <View style={{ borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' }}>
          {view.items.map((item, i) => (
            <ItemRow
              key={item.id}
              item={item}
              first={i === 0}
              busy={busy}
              onEdit={() => onEdit(item)}
              onClaim={() => onClaim(item.id)}
              onGiveBack={() => onGiveBack(item.id)}
            />
          ))}
        </View>
      )}

      {open ? (
        <View style={{ padding: 12, borderRadius: radii.lg, backgroundColor: colors.surfaceAlt, gap: 10 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              ref={input}
              value={draft.text}
              onChangeText={(text) => onDraft({ ...draft, text })}
              onSubmitEditing={() => void add()}
              submitBehavior="submit"
              autoFocus={autoFocus || adding}
              maxLength={MAX_ITEM_TEXT}
              enterKeyHint="enter"
              autoComplete="off"
              autoCapitalize="sentences"
              accessibilityLabel="Something to bring"
              placeholder={view.items.length ? 'Add something else' : 'Add something to bring, e.g. Salad'}
              placeholderTextColor={colors.textTertiary}
              allowFontScaling
              style={[
                typography.body,
                {
                  flex: 1,
                  minWidth: 0,
                  minHeight: 50,
                  paddingHorizontal: 14,
                  borderRadius: radii.md,
                  borderWidth: 1.5,
                  borderColor: colors.borderStrong,
                  backgroundColor: colors.surface,
                  color: colors.text,
                },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add it"
              onPointerDown={(e) => e.preventDefault?.()}
              onPress={() => void add()}
              disabled={busy}
              style={({ pressed }) => ({
                width: 50,
                height: 50,
                borderRadius: 12,
                borderWidth: 1.5,
                borderColor: colors.borderStrong,
                backgroundColor: colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: busy ? 0.5 : 1,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              })}>
              <Plus size={22} color={colors.primary} strokeWidth={2.25} />
            </Pressable>
          </View>
          <WhoChips
            chips={view.chips}
            value={draft.to}
            onChange={(to) => {
              onDraft({ ...draft, to });
              if (draft.text.trim()) focus();
            }}
          />
          {note ? (
            <Text variant="subhead" color="successText" accessibilityLiveRegion="polite" style={{ fontFamily: fonts.bold }}>
              {note}
            </Text>
          ) : null}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAdding(true)}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, alignSelf: 'flex-start', opacity: pressed ? 0.6 : 1 })}>
          <Plus size={18} color={colors.primary} strokeWidth={2} />
          <Text style={{ fontFamily: fonts.extrabold, fontSize: 15, color: colors.primary }}>Add something to bring</Text>
        </Pressable>
      )}
      {error ? <Notice>{error}</Notice> : null}
    </View>
  );
}

/** Edit an item (prototype `SHEETS.item`): its text, who brings it, or delete it. */
export function EditItemSheet({
  item,
  chips,
  busy,
  error,
  onSave,
  onDelete,
  onClose,
}: {
  item: BringItemView;
  chips: BringChip[];
  busy: boolean;
  error: string | null;
  onSave: (text: string, to: BringTo) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { colors, radii, typography, space } = useTheme();
  const [text, setText] = useState(item.text);
  const [to, setTo] = useState<BringTo>(item.to);
  return (
    <Sheet
      visible
      busy={busy}
      onClose={onClose}
      title="Edit contribution"
      footer={
        <>
          <Button label="Save" size="lg" loading={busy} disabled={!text.trim()} onPress={() => onSave(text, to)} />
          <Button label="Cancel" variant="quiet" disabled={busy} onPress={onClose} />
        </>
      }>
      <TextInput
        value={text}
        onChangeText={setText}
        maxLength={MAX_ITEM_TEXT}
        accessibilityLabel="Item"
        onSubmitEditing={() => text.trim() && onSave(text, to)}
        allowFontScaling
        style={[
          typography.body,
          {
            minHeight: 52,
            paddingHorizontal: 14,
            borderRadius: radii.md,
            borderWidth: 1.5,
            borderColor: colors.borderStrong,
            backgroundColor: colors.surfaceAlt,
            color: colors.text,
          },
        ]}
      />
      <View style={{ gap: space.sm, marginTop: space.xs }}>
        <FieldLabel>{"Who's bringing it?"}</FieldLabel>
        <WhoChips chips={chips} value={to} onChange={setTo} />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Delete item"
        onPress={onDelete}
        disabled={busy}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, alignSelf: 'flex-start', opacity: pressed ? 0.6 : 1 })}>
        <Trash2 size={18} color={colors.dangerText} strokeWidth={1.75} />
        <Text color="dangerText" style={{ fontWeight: '800', fontSize: 15 }}>
          Delete item
        </Text>
      </Pressable>
      {error ? <Notice>{error}</Notice> : null}
    </Sheet>
  );
}
