import { StyleSheet, Text, View } from 'react-native';
import { SyncCapsule } from './SyncCapsule';
import { BRAND_TITLE } from '../navigation/navConfig';
import { useScreenSafeArea } from '../navigation/useScreenSafeArea';
import { colors, fontFamilies, radius } from '../theme/tokens';

export interface UnifiedTopBarProps {
  onPressSettings: () => void;
  title?: string;
}

const CONTENT_HEIGHT = 52;

/**
 * 三页共用统一顶栏：固定内容高度 52dp + 安全区，不展示日期/时间，
 * 保证「小獬 / 今日 / 资料库」切换时顶栏像素级对齐不跳动。
 */
export function UnifiedTopBar({ onPressSettings, title = BRAND_TITLE }: UnifiedTopBarProps) {
  const { topPad } = useScreenSafeArea();

  return (
    <View
      testID="unified-top-bar"
      style={[
        styles.bar,
        {
          paddingTop: topPad,
          height: topPad + CONTENT_HEIGHT,
        },
      ]}
    >
      <View style={styles.inner}>
        <View style={styles.left}>
          <View style={styles.sealBox} accessibilityLabel="政字朱砂印">
            <Text style={styles.sealChar}>政</Text>
          </View>
          <Text numberOfLines={1} style={styles.brandText}>
            {title}
          </Text>
        </View>
        <SyncCapsule onPress={onPressSettings} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    width: '100%',
    backgroundColor: colors.bgPage,
    justifyContent: 'flex-end',
  },
  inner: {
    height: CONTENT_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    gap: 12,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flexShrink: 1,
  },
  sealBox: {
    width: 22,
    height: 22,
    borderRadius: radius.seal,
    backgroundColor: colors.brandSeal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealChar: {
    fontFamily: fontFamilies.serif,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
    color: colors.textInverse,
  },
  brandText: {
    fontFamily: fontFamilies.serif,
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: colors.textPrimary,
    flexShrink: 1,
  },
});
