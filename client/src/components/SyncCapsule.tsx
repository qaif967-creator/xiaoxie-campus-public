import { StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ScalePressable } from './Motion';
import { CAPSULE_LABEL } from '../navigation/navConfig';
import { colors, radius, shadows, space, tabIcons } from '../theme/tokens';

export interface SyncCapsuleProps {
  onPress: () => void;
}

export function SyncCapsule({ onPress }: SyncCapsuleProps) {
  return (
    <ScalePressable
      testID="sync-capsule"
      accessibilityRole="button"
      accessibilityLabel={CAPSULE_LABEL}
      hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
      scaleTo={0.94}
      onPress={onPress}
      android_ripple={{ color: colors.brandInkSoft, borderless: false }}
      style={styles.capsule}
      pressedStyle={styles.capsulePressed}
    >
      <Ionicons name={tabIcons.capsuleIcon} size={15} color={colors.brandInk} />
      <Text style={styles.label}>{CAPSULE_LABEL}</Text>
    </ScalePressable>
  );
}

const styles = StyleSheet.create({
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[1],
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.pill,
    paddingHorizontal: 13,
    paddingVertical: 8,
    minHeight: 40,
    ...shadows.card,
  },
  capsulePressed: {
    backgroundColor: colors.brandInkSoft,
    borderColor: colors.brandTintBorder,
  },
  label: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '600',
    color: colors.brandInk,
  },
});
