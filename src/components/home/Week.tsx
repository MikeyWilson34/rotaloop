import { router } from 'expo-router';
import { Check, ChevronRight, CircleAlert, CircleCheck, Repeat } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { GroupTile } from '@/components/group/GroupTile';
import { Text } from '@/components/ui';
import type { BringLineView, GroupCardView, TurnView } from '@/home/home';
import { dayOfMonth, monthAbbrev } from '@/schedule/format';
import { useTheme } from '@/theme';

/** A white list card (prototype `.list`). */
function ListCard({ children }: { children: React.ReactNode }) {
  const { colors, radii, shadows } = useTheme();
  return (
    <View style={{ borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, boxShadow: shadows.shadow1, overflow: 'hidden' }}>
      {children}
    </View>
  );
}

function DateBox({ date }: { date: string }) {
  const { colors, fonts } = useTheme();
  return (
    <View style={{ width: 48, borderRadius: 12, backgroundColor: colors.surfaceAlt, paddingVertical: 5, alignItems: 'center' }}>
      <Text style={{ fontFamily: fonts.extrabold, fontSize: 11, lineHeight: 14, letterSpacing: 0.66, color: colors.textSecondary }}>
        {monthAbbrev(date).toUpperCase()}
      </Text>
      <Text style={{ fontFamily: fonts.extrabold, fontSize: 20, lineHeight: 24 }}>{String(dayOfMonth(date))}</Text>
    </View>
  );
}

/** A headcount date's pill (prototype `pillFor`): "You're coming", "Not coming" or "Coming?". */
function headcountPill(turn: TurnView): string | null {
  if (!turn.headcount) return null;
  const a = turn.headcount.answer;
  return a === 'yes' ? "You're coming" : a === 'no' ? 'Not coming' : 'Coming?';
}

function HeadcountPill({ turn }: { turn: TurnView }) {
  const { colors, fonts, radii } = useTheme();
  const a = turn.headcount?.answer ?? null;
  const bg = a === 'yes' ? colors.successTint : a === 'no' ? colors.surfaceAlt : colors.warningTint;
  const fg = a === 'yes' ? colors.successText : a === 'no' ? colors.textSecondary : colors.warningText;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 24, paddingHorizontal: 8, borderRadius: radii.pill, backgroundColor: bg }}>
      {a === 'yes' ? <Check size={14} color={fg} strokeWidth={2.5} /> : null}
      <Text style={{ fontFamily: fonts.bold, fontSize: 12, lineHeight: 16, color: fg }}>{headcountPill(turn)}</Text>
    </View>
  );
}

function TurnPill({ turn }: { turn: TurnView }) {
  const { colors, fonts, radii } = useTheme();
  if (turn.headcount) return <HeadcountPill turn={turn} />;
  if (!turn.needsCover && !turn.covering) return null;
  const bad = turn.needsCover;
  const fg = bad ? colors.dangerText : colors.primary;
  const Icon = bad ? CircleAlert : Repeat;
  const label = bad ? 'Needs cover' : 'Covering';
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        minHeight: 24,
        paddingHorizontal: 8,
        borderRadius: radii.pill,
        backgroundColor: bad ? colors.dangerTint : colors.primaryTint,
      }}>
      <Icon size={14} color={fg} strokeWidth={2.25} />
      <Text style={{ fontFamily: fonts.bold, fontSize: 12, lineHeight: 16, color: fg }}>{label}</Text>
    </View>
  );
}

function OpenPill({ count }: { count: number }) {
  const { colors, fonts, radii } = useTheme();
  return (
    <View style={{ minHeight: 24, paddingHorizontal: 8, borderRadius: radii.pill, backgroundColor: colors.warningTint, justifyContent: 'center' }}>
      <Text style={{ fontFamily: fonts.bold, fontSize: 12, lineHeight: 16, color: colors.warningText }}>{`${count} open`}</Text>
    </View>
  );
}

/** A "Bring: Salad, Rolls" or "Still needed: Ice" row (family dinner ticket 04). */
function BringRow({ line, first, onOpen }: { line: BringLineView; first: boolean; onOpen: () => void }) {
  const { colors, fonts } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${line.title}. ${line.sub}.${line.openCount ? ` ${line.openCount} open.` : ''}`}
      onPress={onOpen}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 64,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
      })}>
      <DateBox date={line.date} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: 15, lineHeight: 21 }}>
          {line.title}
        </Text>
        <Text numberOfLines={1} variant="caption" color="textSecondary" style={{ fontSize: 13, lineHeight: 18 }}>
          {line.sub}
        </Text>
      </View>
      {line.openCount ? <OpenPill count={line.openCount} /> : null}
    </Pressable>
  );
}

/**
 * "This week": the viewer's other turns in the next 7 days (prototype `.list` of `.li`), and
 * their bring lines, by date.
 */
export function ThisWeekList({
  turns,
  bringLines = [],
  onOpen,
  onOpenBring,
}: {
  turns: TurnView[];
  bringLines?: BringLineView[];
  onOpen: (turn: TurnView) => void;
  onOpenBring?: (line: BringLineView) => void;
}) {
  const { colors, fonts } = useTheme();
  const rows = [
    ...turns.map((t) => ({ startsAt: t.startsAt, turn: t, line: null as BringLineView | null })),
    ...bringLines.map((l) => ({ startsAt: l.startsAt, turn: null as TurnView | null, line: l })),
  ].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return (
    <ListCard>
      {rows.map(({ turn: t, line }, i) =>
        line ? (
          <BringRow key={line.key} line={line} first={i === 0} onOpen={() => onOpenBring?.(line)} />
        ) : t ? (
          <Pressable
            key={t.key}
            accessibilityRole="button"
            accessibilityLabel={`${t.responsibilityName}, ${t.groupName}. ${t.dayLabel}, ${t.timeLabel}.${t.headcount ? ` ${headcountPill(t)}` : t.needsCover ? ' Needs cover.' : t.covering ? ' Covering.' : ''}`}
            onPress={() => onOpen(t)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              minHeight: 64,
              paddingVertical: 12,
              paddingHorizontal: 16,
              borderTopWidth: i === 0 ? 0 : 1,
              borderTopColor: colors.border,
              backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
            })}>
            <DateBox date={t.date} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: 15, lineHeight: 21 }}>
                {t.responsibilityName}
              </Text>
              <Text numberOfLines={1} variant="caption" color="textSecondary" style={{ fontSize: 13, lineHeight: 18 }}>
                {t.headcount ? `${t.groupName} · ${t.timeLabel} · ${t.headcount.summary}` : `${t.groupName} · ${t.timeLabel}`}
              </Text>
            </View>
            <TurnPill turn={t} />
          </Pressable>
        ) : null,
      )}
    </ListCard>
  );
}

/**
 * Nothing due in the next 7 days (prototype `.calm`): names the next turn. "You're all set"
 * instead when the week only has dates already answered (headcounts).
 */
export function NothingThisWeek({ nextTurn, allSet = false }: { nextTurn: string | null; allSet?: boolean }) {
  const { colors, fonts, radii, shadows } = useTheme();
  const title = allSet ? "You're all set" : 'Nothing this week';
  return (
    <View
      accessible
      accessibilityLabel={`${title}. ${nextTurn ? `Your next turn: ${nextTurn}.` : 'No turns coming up.'}`}
      style={{
        paddingVertical: 28,
        paddingHorizontal: 20,
        borderRadius: radii.lg,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
        boxShadow: shadows.shadow1,
        alignItems: 'center',
      }}>
      <View style={{ width: 48, height: 48, borderRadius: 16, marginBottom: 12, backgroundColor: colors.successTint, alignItems: 'center', justifyContent: 'center' }}>
        <CircleCheck size={24} color={colors.successText} strokeWidth={1.75} />
      </View>
      <Text style={{ fontFamily: fonts.bold, fontSize: 16, lineHeight: 22, textAlign: 'center' }}>{title}</Text>
      <Text variant="subhead" color="textSecondary" style={{ textAlign: 'center', marginTop: 2 }}>
        {nextTurn ? `Your next turn: ${nextTurn}` : 'No turns coming up.'}
      </Text>
    </View>
  );
}

/** "Your groups": one tappable card per group, with the viewer's next turn there. */
export function HomeGroupCard({ card }: { card: GroupCardView }) {
  const { colors, fonts, radii, shadows } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.name}. ${card.line}.`}
      accessibilityHint="Opens the group"
      onPress={() => router.push({ pathname: '/group/[groupId]', params: { groupId: card.groupId } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 72,
        padding: 14,
        borderRadius: radii.lg,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
        boxShadow: shadows.shadow1,
        transform: [{ scale: pressed ? 0.99 : 1 }],
      })}>
      <GroupTile groupId={card.groupId} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: 15, lineHeight: 21 }}>
          {card.name}
        </Text>
        <Text variant="caption" color="textSecondary" numberOfLines={1} style={{ fontSize: 13, lineHeight: 18 }}>
          {card.line}
        </Text>
      </View>
      <ChevronRight size={20} color={colors.textTertiary} strokeWidth={1.75} />
    </Pressable>
  );
}
