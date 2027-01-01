import { Platform, type TextStyle } from 'react-native';

export const colors = {
  bgPage: '#F3F4F1',
  bgSurface: '#FFFFFF',
  bgSubtle: '#E9EBE6',
  textPrimary: '#16202A',
  textSecondary: '#46525E',
  textMuted: '#7E8A96',
  textInverse: '#FFFFFF',
  borderHairline: '#DCDFD9',
  borderSubtle: '#E9EBE6',
  brandInk: '#B23A2E',
  brandInkDeep: '#8F2D22',
  brandInkSoft: '#FAECE9',
  brandSeal: '#B23A2E',
  brandSealDeep: '#8F2D22',
  brandSealSoft: '#FAECE9',
  brandTint: '#FAECE9',
  brandTintBorder: '#E7CFC9',
  brandGold: '#8A6217',
  stateOk: '#2E6B51',
  stateOkSoft: '#E8F1EC',
  stateWarn: '#8A6217',
  stateWarnBg: '#FBF3E1',
  stateWarnSoft: '#FBF3E1',
  warnText: '#8A6217',
  stateError: '#B23A2E',
  overlay: 'rgba(22, 32, 42, 0.38)',
  maskBackdrop: 'rgba(22,32,42,0.36)',
  tabActive: '#B23A2E',
  tabInactive: '#7E8A96',
  accent: '#B23A2E',
  accentSoft: '#FAECE9',
} as const;

export const fontFamilies = {
  serif:
    Platform.select({
      ios: 'Songti SC',
      android: 'serif',
      web: '"Songti SC","STSong","Noto Serif SC","SimSun",serif',
      default: 'serif',
    }) ?? 'serif',
  sans:
    Platform.select({
      ios: 'System',
      android: 'sans-serif',
      web: 'system-ui,-apple-system,"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",sans-serif',
      default: 'sans-serif',
    }) ?? 'sans-serif',
  fang:
    Platform.select({
      ios: 'FangSong',
      android: 'serif',
      web: '"FangSong","STFangsong","仿宋",serif',
      default: 'serif',
    }) ?? 'serif',
  mono:
    Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      web: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      default: 'monospace',
    }) ?? 'monospace',
} as const;

const tabularNums: TextStyle['fontVariant'] = ['tabular-nums'];

export const font = {
  heroTitle: {
    fontFamily: fontFamilies.serif,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '700' as const,
    letterSpacing: 0.3,
  },
  pageTitle: {
    fontFamily: fontFamilies.serif,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700' as const,
    letterSpacing: 0.22,
  },
  serifSection: {
    fontFamily: fontFamilies.serif,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700' as const,
    letterSpacing: 0.32,
  },
  sectionTitle: {
    fontFamily: fontFamilies.sans,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  brand: {
    fontFamily: fontFamilies.serif,
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '700' as const,
    letterSpacing: 0.18,
  },
  body: {
    fontFamily: fontFamilies.sans,
    fontSize: 15,
    lineHeight: 24,
    fontWeight: '400' as const,
  },
  bodyStrong: {
    fontFamily: fontFamilies.sans,
    fontSize: 15,
    lineHeight: 24,
    fontWeight: '600' as const,
  },
  bodySmall: {
    fontFamily: fontFamilies.sans,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '400' as const,
  },
  sub: {
    fontFamily: fontFamilies.sans,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '400' as const,
  },
  meta: {
    fontFamily: fontFamilies.sans,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '400' as const,
  },
  caption: {
    fontFamily: fontFamilies.sans,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '400' as const,
  },
  button: {
    fontFamily: fontFamilies.sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600' as const,
  },
  metric: {
    fontFamily: fontFamilies.serif,
    fontSize: 34,
    lineHeight: 44,
    fontWeight: '700' as const,
    fontVariant: tabularNums,
  },
  metricInline: {
    fontFamily: fontFamilies.sans,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '400' as const,
  },
  cite: {
    fontFamily: fontFamilies.fang,
    fontSize: 13.5,
    lineHeight: 23,
    fontWeight: '400' as const,
  },
  quote: {
    fontFamily: fontFamilies.fang,
    fontSize: 14.5,
    lineHeight: 25,
    fontWeight: '400' as const,
  },
  empty: {
    fontFamily: fontFamilies.sans,
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '400' as const,
  },
};

export const space = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  7: 28,
  8: 32,
  10: 40,
  12: 48,
} as const;

export const radius = {
  none: 0,
  card: 16,
  control: 12,
  badge: 8,
  seal: 6,
  inputBar: 20,
  dot: 3,
  chip: 14,
  bubbleUser: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 4,
  },
  bubbleAssistant: {
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 14,
  },
  sheet: 18,
  pill: 999,
} as const;

export const shadows = {
  card: {
    shadowColor: '#16202A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 1,
  },
  soft: {
    shadowColor: '#16202A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.07,
    shadowRadius: 12,
    elevation: 2,
  },
  none: {
    shadowOpacity: 0,
    elevation: 0,
  },
} as const;

export const layout = {
  maxWidth: 680,
  maxContentWidth: 680,
  narrowMaxWidth: 480,
  pagePaddingX: 18,
  pagePaddingTop: 16,
  cardPadding: 14,
  sectionGap: 22,
  sectionHeaderGap: 10,
  tabBarHeight: 56,
  minTouchTarget: 44,
  fabSize: 50,
  sealSize: 22,
  topbarHeight: 50,
  spineWidth: 2,
  capsuleIconSize: 14,
  tabIconSize: 22,
  tailIconSize: 20,
  bubbleUserMaxWidthRatio: 0.82,
  bubbleAssistantMaxWidthRatio: 0.86,
} as const;

export const tabIcons = {
  assistant: {
    active: 'chatbox-ellipses',
    inactive: 'chatbox-ellipses-outline',
  },
  schedule: {
    active: 'calendar',
    inactive: 'calendar-outline',
  },
  library: {
    active: 'book',
    inactive: 'book-outline',
  },
  capsuleIcon: 'sync-outline',
} as const;

export const replyLayout = {
  assistantBubble: false,
  assistantMaxWidthRatio: 1,
  userBubbleColor: colors.brandInk,
  redPenNumberColor: colors.brandSeal,
  bubbleMaxWidth: '92%',
  userRadius: 6,
  assistantRadius: 4,
  assistantPaddingX: 12,
  assistantPaddingY: 10,
  userPaddingX: 11,
  userPaddingY: 8,
  gap: 10,
  citeBorderColor: colors.borderHairline,
  citePaddingTop: 6,
  citeMarginTop: 8,
} as const;

export const tabPill = {
  background: colors.bgSurface,
  activeBackground: 'transparent',
  activeColor: colors.brandInk,
  inactiveColor: colors.tabInactive,
  borderRadius: 0,
  indicatorHeight: 2,
  indicatorColor: colors.brandInk,
  borderColor: colors.borderHairline,
  height: layout.tabBarHeight,
  fontSize: 13.5,
  radius: 0,
} as const;

export const tokens = {
  colors,
  fontFamilies,
  font,
  space,
  radius,
  shadows,
  layout,
  tabIcons,
  replyLayout,
  tabPill,
} as const;

export default tokens;
