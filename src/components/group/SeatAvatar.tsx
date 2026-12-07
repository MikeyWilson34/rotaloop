import { View } from 'react-native';

import { useTheme } from '@/theme';

import { PersonAvatar } from './PersonAvatar';

/**
 * A turn's avatar: one person's initials, or a household's first two people overlapping
 * (prototype `.avs`). With no household names it is exactly `PersonAvatar`.
 */
export function SeatAvatar({
  name,
  householdNames,
  dashed,
  size = 40,
  onTint,
}: {
  name: string;
  /** A household's people, in the group's order: the first two show. */
  householdNames?: string[] | null;
  dashed?: boolean;
  size?: number;
  onTint?: boolean;
}) {
  const { colors } = useTheme();
  if (!householdNames || householdNames.length < 2) {
    return <PersonAvatar name={name} dashed={dashed} size={size} onTint={onTint} />;
  }
  const ring = onTint ? colors.primaryTint : colors.surface;
  return (
    <View aria-hidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', alignItems: 'center' }}>
      <PersonAvatar name={householdNames[0]} size={size} onTint={onTint} />
      <View style={{ marginLeft: -Math.round(size * 0.18) - 2, marginVertical: -2, borderRadius: size / 2 + 2, borderWidth: 2, borderColor: ring }}>
        <PersonAvatar name={householdNames[1]} size={size} onTint={onTint} />
      </View>
    </View>
  );
}
