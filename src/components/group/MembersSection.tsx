import { ChevronRight, House, type LucideIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Badge, Button, ChoiceSheet, ConfirmSheet, Notice, SettingsList, Sheet, showToast, Text, TextField } from '@/components/ui';
import type { HouseholdId } from '@/engine/types';
import { NAME_MAX } from '@/lib/groupSetup';
import { firstName, memberItems, type MemberItem } from '@/lib/groupPage';
import type { GroupDetails } from '@/lib/groups';
import { fetchClaimToken } from '@/lib/inviteLinks';
import { removeMemberConfirm } from '@/lib/removeMember';
import {
  canAddHousehold,
  householdRowDetail,
  jobsToAsk,
  membersListRows,
  type MembersListRow,
  type PickMode,
} from '@/schedule/households';
import { useTheme } from '@/theme';

import { HouseholdPickSheet, HouseholdSheet, PersonSheet, RenameHouseholdSheet, TurnsByHouseholdSheet } from './HouseholdSheets';
import { InviteCard } from './InviteCard';
import { InviteSheet } from './InviteSheet';
import { PersonAvatar } from './PersonAvatar';
import type { RunCommand } from './runCommand';
import { SeatAvatar } from './SeatAvatar';

const FIRST = 6;

/** Which household sheet is open (one at a time; "back" returns to the household's sheet). */
type HouseholdFlow =
  | { kind: 'person'; person: MemberItem }
  | { kind: 'household'; id: HouseholdId }
  | { kind: 'pick'; mode: PickMode; jobs: { id: string; name: string }[] }
  | { kind: 'rename'; id: HouseholdId }
  | { kind: 'ask'; jobs: { id: string; name: string }[]; who: string };

/**
 * The group's members (prototype `PAGES.group` → Members), in join order. A household (family
 * dinner ticket 03, prototype `membersList`) is one row of grouped names ("Mikey & Sarah") that
 * opens its sheet. Tapping a person (you too) opens their sheet: "Same household as…", and for a
 * stand-in (dashed avatar, "Stand-in" pill) their own invite link and "This is someone in the
 * group" (feedback-2 ticket 05). "Add a household" is the last row while anyone is on their own;
 * "Add a stand-in" sits under the list.
 */
export function MembersSection({
  group,
  myMemberId,
  run,
  showInviteCard = true,
}: {
  group: GroupDetails;
  myMemberId: string | null;
  run: RunCommand;
  /** False when the group page already shows the invite card higher up. */
  showInviteCard?: boolean;
}) {
  const { space, colors, fonts } = useTheme();
  const { state } = group;
  const members = useMemo(() => memberItems(state, myMemberId), [state, myMemberId]);
  const rows = useMemo(() => membersListRows(state, myMemberId), [state, myMemberId]);
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [claimFor, setClaimFor] = useState<MemberItem | null>(null);
  const [mergeFor, setMergeFor] = useState<MemberItem | null>(null);
  const [removeFor, setRemoveFor] = useState<MemberItem | null>(null);
  const [flow, setFlow] = useState<HouseholdFlow | null>(null);
  const shown = showAll ? rows : rows.slice(0, FIRST);
  const onApp = members.filter((m) => !m.isStandIn);

  /** Opens the picker; the jobs to ask about are read now, before the first household exists. */
  const pick = (mode: PickMode) => setFlow({ kind: 'pick', mode, jobs: state.households.length === 0 ? jobsToAsk(state) : [] });

  return (
    <View style={{ gap: space.md }}>
      <SettingsList>
        {shown.map((r) =>
          r.kind === 'household' ? (
            <HouseholdRow key={r.id} row={r} onPress={() => setFlow({ kind: 'household', id: r.id })} />
          ) : (
            <MemberRow
              key={r.id}
              member={r}
              onPress={() => setFlow({ kind: 'person', person: r })}
              onInvite={r.isStandIn ? () => setClaimFor(r) : undefined}
            />
          ),
        )}
        {rows.length > FIRST && !showAll ? <AddRow label={`Show all ${members.length}`} onPress={() => setShowAll(true)} /> : null}
        {canAddHousehold(state) ? <AddRow label="Add a household" icon={House} onPress={() => pick({ kind: 'new' })} /> : null}
      </SettingsList>
      {showInviteCard ? <InviteCard group={group} /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add a stand-in"
        onPress={() => setAdding(true)}
        style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
        <Text variant="subhead" color="textSecondary">
          {'Not on the app? '}
          <Text variant="subhead" style={{ fontFamily: fonts.bold, color: colors.primary, textDecorationLine: 'underline' }}>
            Add a stand-in
          </Text>
        </Text>
      </Pressable>
      {adding ? (
        <AddStandInSheet
          groupName={group.name}
          jobIds={state.responsibilities.filter((r) => r.removedAt === null).map((r) => r.id)}
          run={run}
          onClose={() => setAdding(false)}
        />
      ) : null}
      <InviteSheet
        visible={claimFor !== null}
        onClose={() => setClaimFor(null)}
        groupName={group.name}
        title={`Invite ${claimFor?.name ?? ''}`}
        message={`This link is just for ${claimFor?.name ?? 'them'}. Joining with it keeps their place and their turns. It works once.`}
        loadToken={() => fetchClaimToken(group.id, claimFor?.id ?? '')}
        shareMessage={`${claimFor?.name ?? ''}, join ${group.name}:`}
        dangerAction={{
          label: 'Remove from group',
          onPress: () => {
            setRemoveFor(claimFor);
            setClaimFor(null);
          },
        }}
        moreAction={
          onApp.length > 0
            ? {
                label: 'This is someone in the group',
                hint: 'Gives their turns to someone already on the app',
                onPress: () => {
                  setMergeFor(claimFor);
                  setClaimFor(null);
                },
              }
            : undefined
        }
      />
      {flow?.kind === 'person' ? (
        <PersonSheet
          state={state}
          person={flow.person}
          canMerge={onApp.length > 0}
          onClose={() => setFlow(null)}
          onSameHousehold={() => pick({ kind: 'same', memberId: flow.person.id })}
          onOpenHousehold={(id) => setFlow({ kind: 'household', id })}
          onInvite={() => {
            setClaimFor(flow.person);
            setFlow(null);
          }}
          onMerge={() => {
            setMergeFor(flow.person);
            setFlow(null);
          }}
          onRemove={() => {
            setRemoveFor(flow.person);
            setFlow(null);
          }}
        />
      ) : null}
      {flow?.kind === 'household' && state.households.some((h) => h.id === flow.id) ? (
        <HouseholdSheet
          state={state}
          householdId={flow.id}
          me={myMemberId}
          run={run}
          onClose={() => setFlow(null)}
          onAdd={() => pick({ kind: 'add', householdId: flow.id })}
          onRename={() => setFlow({ kind: 'rename', id: flow.id })}
        />
      ) : null}
      {flow?.kind === 'pick' ? (
        <HouseholdPickSheet
          state={state}
          mode={flow.mode}
          me={myMemberId}
          run={run}
          onClose={() => setFlow(flow.mode.kind === 'add' ? { kind: 'household', id: flow.mode.householdId } : null)}
          onSaved={({ first, name }) => {
            if (flow.mode.kind === 'add') {
              setFlow({ kind: 'household', id: flow.mode.householdId });
              showToast(`${name} share one turn now`);
            } else if (first && flow.jobs.length > 0) {
              setFlow({ kind: 'ask', jobs: flow.jobs, who: name });
            } else {
              setFlow(null);
              showToast(`${name} share one turn now`);
            }
          }}
        />
      ) : null}
      {flow?.kind === 'rename' ? (
        <RenameHouseholdSheet
          state={state}
          householdId={flow.id}
          run={run}
          onClose={() => setFlow({ kind: 'household', id: flow.id })}
        />
      ) : null}
      {flow?.kind === 'ask' ? <TurnsByHouseholdSheet jobs={flow.jobs} who={flow.who} run={run} onClose={() => setFlow(null)} /> : null}
      {removeFor ? <RemoveMemberSheet person={removeFor} run={run} onClose={() => setRemoveFor(null)} /> : null}
      {mergeFor ? <MergeStandInSheets standIn={mergeFor} people={onApp} run={run} onClose={() => setMergeFor(null)} /> : null}
    </View>
  );
}

const rowStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: 12,
  paddingHorizontal: 16,
  paddingVertical: 12,
  minHeight: 64,
} as const;

function MemberRow({ member, onPress, onInvite }: { member: MemberItem; onPress: () => void; onInvite?: () => void }) {
  const { colors, fonts } = useTheme();
  const label = `${member.name}${member.isMe ? ' (you)' : ''}${member.isStandIn ? ', stand-in' : ''}`;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint="Opens options for them"
        onPress={onPress}
        style={({ pressed }) => [rowStyle, { opacity: pressed ? 0.85 : 1 }]}>
        <PersonAvatar name={member.name} dashed={member.isStandIn} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.bold }}>
            {member.name}
            {member.isMe ? (
              <Text color="textSecondary" style={{ fontFamily: fonts.regular }}>
                {' (you)'}
              </Text>
            ) : null}
          </Text>
        </View>
        {member.isStandIn ? <Badge label="Stand-in" /> : null}
        <ChevronRight size={18} color={colors.textTertiary} strokeWidth={1.75} />
      </Pressable>
      {onInvite ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Invite ${firstName(member.name)}`}
          onPress={onInvite}
          style={({ pressed }) => ({
            marginLeft: 68,
            marginTop: -8,
            marginBottom: 4,
            minHeight: 44,
            justifyContent: 'center',
            alignSelf: 'flex-start',
            opacity: pressed ? 0.7 : 1,
          })}>
          <Text variant="subhead" style={{ fontFamily: fonts.extrabold, color: colors.primary }}>
            {`Invite ${firstName(member.name)}`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A household: one row of grouped names, "Household · Mikey (you), Sarah" under it. */
function HouseholdRow({ row, onPress }: { row: Extract<MembersListRow, { kind: 'household' }>; onPress: () => void }) {
  const { colors, fonts } = useTheme();
  const detail = householdRowDetail(row.people);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.name}, household. ${detail.replace('Household · ', '')}`}
      accessibilityHint="Opens the household"
      onPress={onPress}
      style={({ pressed }) => [rowStyle, { opacity: pressed ? 0.85 : 1 }]}>
      <SeatAvatar name={row.name} householdNames={row.people.map((p) => p.name)} />
      <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.bold }}>
          {row.name}
        </Text>
        <Text variant="caption" color="textSecondary" numberOfLines={1}>
          {detail}
        </Text>
      </View>
      <ChevronRight size={18} color={colors.textTertiary} strokeWidth={1.75} />
    </Pressable>
  );
}

function AddRow({ label, icon: Icon, onPress }: { label: string; icon?: LucideIcon; onPress: () => void }) {
  const { colors, fonts } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        minHeight: 56,
        opacity: pressed ? 0.7 : 1,
      })}>
      {Icon ? <Icon size={22} color={colors.primary} strokeWidth={1.75} /> : null}
      <Text style={{ fontFamily: fonts.extrabold, color: colors.primary, fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
}

/** "Remove from group" (feedback-2 ticket 09): any member may remove another, a stand-in too. */
export function RemoveMemberSheet({ person, run, onClose }: { person: MemberItem; run: RunCommand; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const words = removeMemberConfirm(person.name, person.isStandIn);

  async function remove() {
    setBusy(true);
    setError(null);
    const failed = await run({ type: 'removeMember', memberId: person.id }, 'removeMember');
    setBusy(false);
    if (failed) {
      setError(failed);
      return;
    }
    onClose();
    showToast(words.toast);
  }

  return (
    <ConfirmSheet
      visible
      title={words.title}
      message={words.message}
      confirmLabel="Remove"
      tone="destructive"
      loading={busy}
      error={error}
      onConfirm={remove}
      onCancel={onClose}
    />
  );
}

/** "Add stand-in": a name; they're in every job's turns like anyone else. */
function AddStandInSheet({
  groupName,
  jobIds,
  run,
  onClose,
}: {
  groupName: string;
  /** Everyone does every job, stand-ins too. */
  jobIds: string[];
  run: RunCommand;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      setError('Type their name.');
      return;
    }
    setBusy(true);
    setError(null);
    const failed = await run({ type: 'addMember', member: { name: trimmed }, qualifiedFor: jobIds }, 'addPlaceholder');
    setBusy(false);
    if (failed) {
      setError(failed);
      return;
    }
    onClose();
    showToast(`${trimmed} is in. Their turns are on the schedule.`);
  }

  return (
    <Sheet
      visible
      busy={busy}
      onClose={onClose}
      overline={groupName}
      title="Add stand-in"
      message="Someone who isn't on the app. They take turns like anyone else, and you keep track for them."
      footer={
        <>
          <Button label="Add" size="lg" loading={busy} onPress={add} />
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
        placeholder="e.g. Pat Morgan"
        maxLength={NAME_MAX}
        autoCapitalize="words"
        autoFocus
        returnKeyType="done"
        onSubmitEditing={add}
      />
      {error ? <Notice>{error}</Notice> : null}
    </Sheet>
  );
}

/**
 * "This is someone in the group": pick who the stand-in really is (someone on the app), then
 * confirm. Their turns from now on go to that person and the stand-in is removed.
 */
export function MergeStandInSheets({
  standIn,
  people,
  run,
  onClose,
  initialPick = null,
}: {
  standIn: MemberItem;
  /** Members on the app, in join order. */
  people: MemberItem[];
  run: RunCommand;
  onClose: () => void;
  /** Opens straight on the confirm sheet (screenshots). */
  initialPick?: MemberItem | null;
}) {
  const [into, setInto] = useState<MemberItem | null>(initialPick);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const standInName = standIn.name;
  const real = into ? (into.isMe ? 'you' : into.name) : '';

  async function merge() {
    if (!into) return;
    setBusy(true);
    setError(null);
    const failed = await run({ type: 'mergeStandIn', standInId: standIn.id, intoMemberId: into.id }, 'mergeStandIn');
    setBusy(false);
    if (failed) {
      setError(failed);
      return;
    }
    onClose();
    showToast(`${standInName}'s turns now belong to ${real}.`);
  }

  return (
    <>
      <ChoiceSheet
        visible={into === null}
        title={`Who is ${standInName}?`}
        message={`Pick ${standInName} from the people on the app. Their turns from now on go to that person.`}
        options={people.map((m) => ({ value: m.id, label: m.isMe ? `${m.name} (you)` : m.name }))}
        value=""
        onPick={(id) => setInto(people.find((m) => m.id === id) ?? null)}
        onClose={onClose}
      />
      <ConfirmSheet
        visible={into !== null}
        title={into?.isMe ? `Is ${standInName} you?` : `Is ${standInName} really ${real}?`}
        message={`${standInName}'s turns from now on go to ${into?.isMe ? 'you' : `${real} (on the app)`}. Past turns keep the name ${standInName}. The stand-in is removed.`}
        confirmLabel="Yes, same person"
        cancelLabel="Back"
        loading={busy}
        error={error}
        onConfirm={merge}
        onCancel={() => {
          setError(null);
          setInto(null);
        }}
      />
    </>
  );
}
