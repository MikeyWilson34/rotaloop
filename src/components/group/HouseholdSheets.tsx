import { Check, House, Link, UserPlus, Users, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  ActionRow,
  Button,
  InfoNote,
  Notice,
  SegmentedControl,
  SettingsList,
  Sheet,
  showToast,
  Text,
  TextField,
  ValueRow,
} from '@/components/ui';
import type { GroupState, HouseholdId, MemberId } from '@/engine/types';
import { MAX_HOUSEHOLD_NAME } from '@/engine';
import { firstName } from '@/lib/groupPage';
import {
  generatedHouseholdName,
  householdName,
  pickOptions,
  pickResult,
  togglePick,
  type PickMode,
} from '@/schedule/households';
import { householdMembers, householdOf } from '@/engine/households';
import { useTheme } from '@/theme';

import { PersonAvatar } from './PersonAvatar';
import type { RunCommand } from './runCommand';
import { SeatAvatar } from './SeatAvatar';

/**
 * Households in the Members list (family dinner ticket 03, prototype
 * `design/prototype/households.html`: `person`, `hh`, `hhpick`, `byhh`). A household is a few
 * people in the group who share one turn, like a couple or a family. There is no setup screen:
 * "Same household as…" on a person's sheet, or "Add a household" under the list.
 */

type Person = { id: MemberId; name: string; isMe: boolean; isStandIn: boolean };

/**
 * A person's sheet (prototype `person`): "Same household as…" (or their household), and for a
 * stand-in their invite link and "This is someone in the group". Your own row opens it too,
 * without "Remove from group".
 */
export function PersonSheet({
  state,
  person,
  canMerge,
  onClose,
  onSameHousehold,
  onOpenHousehold,
  onInvite,
  onMerge,
  onRemove,
}: {
  state: GroupState;
  person: Person;
  /** Someone else is on the app, so "This is someone in the group" can be offered. */
  canMerge: boolean;
  onClose: () => void;
  onSameHousehold: () => void;
  onOpenHousehold: (id: HouseholdId) => void;
  onInvite: () => void;
  onMerge: () => void;
  onRemove: () => void;
}) {
  const { space } = useTheme();
  const household = householdOf(state, person.id);
  return (
    <Sheet
      visible
      onClose={onClose}
      title={`${person.name}${person.isMe ? ' (you)' : ''}`}
      message={person.isStandIn ? 'Not on the app. Anyone in the group can answer for them.' : undefined}
      footer={
        <>
          {person.isMe ? null : <Button label="Remove from group" variant="quietDanger" onPress={onRemove} />}
          <Button label="Close" variant="quiet" onPress={onClose} />
        </>
      }>
      <View style={{ gap: space.md }}>
        <SettingsList>
          {household ? (
            <ValueRow
              icon={House}
              label="Household"
              value={householdName(state, household)}
              onPress={() => onOpenHousehold(household)}
            />
          ) : (
            <ValueRow
              icon={House}
              label="Same household as…"
              description="Share one turn, like a couple or a family"
              onPress={onSameHousehold}
            />
          )}
          {person.isStandIn ? <ActionRow icon={Link} label={`Invite ${firstName(person.name)}`} onPress={onInvite} /> : null}
          {person.isStandIn && canMerge ? (
            <ActionRow
              icon={Users}
              label="This is someone in the group"
              description="Gives their turns to someone already on the app"
              onPress={onMerge}
            />
          ) : null}
        </SettingsList>
      </View>
    </Sheet>
  );
}

/**
 * A household's sheet (prototype `hh`): its people, each with an × to take them out ("Not in
 * this household"), then "Add someone" and the optional "Rename". When only one person would be
 * left, the household ends.
 */
export function HouseholdSheet({
  state,
  householdId,
  me,
  run,
  onClose,
  onAdd,
  onRename,
}: {
  state: GroupState;
  householdId: HouseholdId;
  me: MemberId | null;
  run: RunCommand;
  onClose: () => void;
  onAdd: () => void;
  onRename: () => void;
}) {
  const { colors, fonts, space, radii } = useTheme();
  const [busy, setBusy] = useState<MemberId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const given = state.households.find((h) => h.id === householdId)?.name?.trim() || null;
  const people = householdMembers(state, householdId);
  const name = householdName(state, householdId);
  const byHousehold = state.responsibilities.some((r) => r.removedAt === null && r.kind === 'turns' && r.turnsGoTo === 'household');
  const canAdd = state.members.some((m) => m.leftAt === null && householdOf(state, m.id) === null);

  async function takeOut(id: MemberId, personName: string) {
    const ends = people.length <= 2;
    setBusy(id);
    setError(null);
    const failed = await run({ type: 'removeFromHousehold', memberId: id }, 'household');
    setBusy(null);
    if (failed) {
      setError(failed);
      return;
    }
    if (ends) {
      onClose();
      showToast(`${name.replace(' & ', ' and ')} take turns on their own now`);
    } else {
      showToast(`${firstName(personName)} takes turns on their own now`);
    }
  }

  return (
    <Sheet
      visible
      busy={busy !== null}
      onClose={onClose}
      title={name}
      message={`They share one turn${byHousehold ? '' : ' when a job takes turns by household'}.`}
      footer={<Button label="Close" variant="quiet" disabled={busy !== null} onPress={onClose} />}>
      <View>
        {people.map((p, i) => {
          const isMe = p.id === me;
          return (
            <View
              key={p.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 60,
                paddingVertical: 6,
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: colors.border,
              }}>
              <PersonAvatar name={p.name} dashed={p.accountId === null} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontFamily: fonts.bold }}>
                  {p.name}
                  {isMe ? (
                    <Text color="textSecondary" style={{ fontFamily: fonts.regular }}>
                      {' (you)'}
                    </Text>
                  ) : null}
                </Text>
                {p.accountId === null ? (
                  <Text variant="caption" color="textSecondary">
                    Stand-in
                  </Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Take ${firstName(p.name)} out of this household`}
                accessibilityHint="Not in this household"
                disabled={busy !== null}
                onPress={() => void takeOut(p.id, p.name)}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  borderRadius: radii.md,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
                  opacity: busy !== null && busy !== p.id ? 0.4 : 1,
                })}>
                <X size={20} color={colors.textTertiary} strokeWidth={2} />
              </Pressable>
            </View>
          );
        })}
      </View>
      <View style={{ marginTop: space.md }}>
        <SettingsList>
          {canAdd ? <ActionRow icon={UserPlus} label="Add someone" onPress={onAdd} /> : null}
          <ValueRow
            icon={House}
            label="Rename"
            description={given ? undefined : 'Optional, e.g. "The Wilsons"'}
            value={given ?? undefined}
            onPress={onRename}
          />
        </SettingsList>
      </View>
      {error ? (
        <View style={{ marginTop: space.md }}>
          <Notice>{error}</Notice>
        </View>
      ) : null}
    </Sheet>
  );
}

/**
 * Picking who shares a turn (prototype `hhpick`): "Add a household" (two or more), "Same
 * household as…" (one or more), or "Add someone" to a household. People on their own can be
 * ticked, and at most one household, which takes the others in.
 */
export function HouseholdPickSheet({
  state,
  mode,
  me,
  run,
  onClose,
  onSaved,
}: {
  state: GroupState;
  mode: PickMode;
  me: MemberId | null;
  run: RunCommand;
  onClose: () => void;
  /** After Save: whether this made the group's first household, and its name. */
  onSaved: (result: { first: boolean; name: string }) => void;
}) {
  const { colors, fonts, space, radii } = useTheme();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = pickOptions(state, mode, me);
  const result = pickResult(state, mode, picked);
  const subject = mode.kind === 'same' ? state.members.find((m) => m.id === mode.memberId) : undefined;
  const title = mode.kind === 'add' ? 'Add to household' : mode.kind === 'new' ? 'Add a household' : 'Same household as…';
  const lead =
    mode.kind === 'add'
      ? `Who else is in ${householdName(state, mode.householdId)}?`
      : mode.kind === 'new'
        ? 'Who lives together? Pick two or more.'
        : subject?.id === me
          ? 'Who do you share turns with? Pick one or more.'
          : `Who does ${firstName(subject?.name ?? 'this person')} share turns with? Pick one or more.`;

  async function save() {
    if (!result.command) return;
    setBusy(true);
    setError(null);
    const failed = await run(result.command, 'household');
    setBusy(false);
    if (failed) {
      setError(failed);
      return;
    }
    onSaved({ first: result.first, name: result.name });
  }

  return (
    <Sheet
      visible
      busy={busy}
      onClose={onClose}
      title={title}
      message={lead}
      footer={<Button label="Save" size="lg" loading={busy} disabled={!result.command} onPress={save} />}>
      {options.length === 0 ? (
        <Text color="textSecondary">Everyone is already in a household.</Text>
      ) : (
        <View style={{ gap: 2 }}>
          {options.map((o) => {
            const on = picked.includes(o.id);
            const label = o.kind === 'person' ? `${o.name}${o.isMe ? ' (you)' : ''}` : o.name;
            return (
              <Pressable
                key={o.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                aria-checked={on}
                accessibilityLabel={o.kind === 'household' ? `${label}, household` : label}
                onPress={() => setPicked((p) => togglePick(state, p, o.id))}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  minHeight: 56,
                  paddingHorizontal: space.sm,
                  borderRadius: radii.md,
                  backgroundColor: on ? colors.primaryTint : pressed ? colors.surfaceAlt : 'transparent',
                })}>
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 6,
                    borderWidth: 2,
                    borderColor: on ? colors.primary : colors.borderStrong,
                    backgroundColor: on ? colors.primary : 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  {on ? <Check size={14} color={colors.onPrimary} strokeWidth={3} /> : null}
                </View>
                <SeatAvatar
                  name={o.name}
                  householdNames={o.kind === 'household' ? o.memberNames : null}
                  dashed={o.kind === 'person' && o.isStandIn}
                  size={32}
                  onTint={on}
                />
                <Text numberOfLines={2} style={{ flex: 1, fontFamily: on ? fonts.bold : fonts.regular }}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {result.command ? (
        <View style={{ marginTop: space.md }}>
          <InfoNote icon={House}>
            <Text variant="subhead">
              <Text variant="subhead" style={{ fontFamily: fonts.bold }}>
                {result.name}
              </Text>
              {' will share one turn.'}
            </Text>
          </InfoNote>
        </View>
      ) : null}
      {error ? (
        <View style={{ marginTop: space.md }}>
          <Notice>{error}</Notice>
        </View>
      ) : null}
    </Sheet>
  );
}

/** "Rename" (prototype `hh-rename`): optional; empty shows their names again. */
export function RenameHouseholdSheet({
  state,
  householdId,
  run,
  onClose,
}: {
  state: GroupState;
  householdId: HouseholdId;
  run: RunCommand;
  onClose: () => void;
}) {
  const given = state.households.find((h) => h.id === householdId)?.name ?? '';
  const [name, setName] = useState(given);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generated = generatedHouseholdName(householdMembers(state, householdId));

  async function save() {
    const trimmed = name.trim().replace(/\s+/g, ' ');
    setBusy(true);
    setError(null);
    const failed = await run({ type: 'renameHousehold', householdId, name: trimmed || null }, 'household');
    setBusy(false);
    if (failed) {
      setError(failed);
      return;
    }
    onClose();
  }

  return (
    <Sheet
      visible
      busy={busy}
      onClose={onClose}
      title="Household name"
      footer={
        <>
          <Button label="Save" size="lg" loading={busy} onPress={save} />
          <Button label="Cancel" variant="quiet" disabled={busy} onPress={onClose} />
        </>
      }>
      <TextField
        label="Name"
        value={name}
        onChangeText={(t) => {
          setName(t);
          setError(null);
        }}
        placeholder={generated}
        hint="Leave it empty to show their names."
        maxLength={MAX_HOUSEHOLD_NAME}
        autoCapitalize="words"
        autoFocus
        returnKeyType="done"
        onSubmitEditing={save}
      />
      {error ? <Notice>{error}</Notice> : null}
    </Sheet>
  );
}

/**
 * The one-time question when the group's first household is made (prototype `byhh`): "Should
 * Family dinner take turns by household?" (Yes / No), or one Yes/No per job when there are
 * several. Existing jobs never change without it.
 */
export function TurnsByHouseholdSheet({
  jobs,
  who,
  run,
  onClose,
}: {
  jobs: { id: string; name: string }[];
  /** The new household's name. */
  who: string;
  run: RunCommand;
  onClose: () => void;
}) {
  const { fonts, space } = useTheme();
  const [answers, setAnswers] = useState<Record<string, 'household' | 'person'>>(() =>
    Object.fromEntries(jobs.map((j) => [j.id, 'household' as const])),
  );
  const [busy, setBusy] = useState<'household' | 'person' | 'done' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function apply(yes: string[], pressed: 'household' | 'person' | 'done') {
    setBusy(pressed);
    setError(null);
    for (const id of yes) {
      const failed = await run({ type: 'editResponsibility', responsibilityId: id, changes: { turnsGoTo: 'household' } }, 'saveResponsibility');
      if (failed) {
        setBusy(null);
        setError(failed);
        return;
      }
    }
    setBusy(null);
    onClose();
    if (jobs.length === 1) {
      showToast(yes.length ? `${jobs[0].name} now takes turns by household` : `${jobs[0].name} stays one person at a time`);
    } else showToast('Saved');
  }

  if (jobs.length === 1) {
    const job = jobs[0];
    return (
      <Sheet
        visible
        busy={busy !== null}
        onClose={() => void apply([], 'person')}
        title={`Should ${job.name} take turns by household?`}
        message={`${who} would share one turn instead of each taking their own. Anyone not in a household still takes turns on their own.`}
        footer={
          <>
            <Button label="Yes, by household" size="lg" loading={busy === 'household'} onPress={() => void apply([job.id], 'household')} />
            <Button label="No, each person" size="lg" variant="secondary" loading={busy === 'person'} onPress={() => void apply([], 'person')} />
          </>
        }>
        <Text variant="subhead" color="textSecondary">
          You can change this later under the job’s More options.
        </Text>
        {error ? <Notice>{error}</Notice> : null}
      </Sheet>
    );
  }

  return (
    <Sheet
      visible
      busy={busy !== null}
      onClose={() => void apply([], 'person')}
      title="Take turns by household?"
      message={`${who} can share one turn instead of each taking their own. Pick for each job.`}
      footer={
        <Button
          label="Done"
          size="lg"
          loading={busy === 'done'}
          onPress={() => void apply(jobs.filter((j) => answers[j.id] === 'household').map((j) => j.id), 'done')}
        />
      }>
      <View style={{ gap: space.md }}>
        {jobs.map((j) => (
          <View key={j.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Text numberOfLines={2} style={{ flex: 1, fontFamily: fonts.bold }}>
              {j.name}
            </Text>
            <View style={{ width: 140 }}>
              <SegmentedControl
                accessibilityLabel={j.name}
                options={[
                  { value: 'household', label: 'Yes' },
                  { value: 'person', label: 'No' },
                ]}
                value={answers[j.id]}
                onChange={(v) => setAnswers((a) => ({ ...a, [j.id]: v }))}
              />
            </View>
          </View>
        ))}
        <Text variant="subhead" color="textSecondary">
          You can change this later under each job’s More options.
        </Text>
        {error ? <Notice>{error}</Notice> : null}
      </View>
    </Sheet>
  );
}
