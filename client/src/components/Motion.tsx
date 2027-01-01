import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  UIManager,
  View,
  type LayoutChangeEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { colors, radius, shadows } from '../theme/tokens';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  try {
    UIManager.setLayoutAnimationEnabledExperimental(true);
  } catch {
    // 忽略新架构下无需显式开启的提示
  }
}

/** 触发一次平滑的布局展开/收起过渡（用于分类折叠、粘贴区展开等）。 */
export function configureSmoothLayout(): void {
  if (Platform.OS === 'web') {
    return;
  }
  try {
    LayoutAnimation.configureNext({
      duration: 240,
      create: {
        type: LayoutAnimation.Types.easeInEaseOut,
        property: LayoutAnimation.Properties.opacity,
      },
      update: {
        type: LayoutAnimation.Types.easeInEaseOut,
      },
      delete: {
        type: LayoutAnimation.Types.easeInEaseOut,
        property: LayoutAnimation.Properties.opacity,
      },
    });
  } catch {
    // 低版本或异常环境静默降级
  }
}

export interface ScalePressableProps extends Omit<PressableProps, 'style' | 'children'> {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  pressedStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
  containerStyle?: StyleProp<ViewStyle>;
}

/**
 * 带弹簧按压缩放与轻透明度反馈的按钮封装（v1.8.0 修复版）：
 * 将 Pressable 放到最外层承接 hitSlop / style / ripple，避免外层 Animated.View 在 Android 裁切点击热区。
 */
export function ScalePressable({
  children,
  style,
  contentStyle,
  pressedStyle,
  containerStyle,
  scaleTo = 0.95,
  disabled,
  onPressIn,
  onPressOut,
  ...rest
}: ScalePressableProps) {
  const scaleAnim = useRef(new Animated.Value(1)).current;

  const animateTo = (toValue: number) => {
    Animated.spring(scaleAnim, {
      toValue,
      useNativeDriver: true,
      speed: 45,
      bounciness: 6,
    }).start();
  };

  return (
    <Pressable
      {...rest}
      disabled={disabled}
      onPressIn={(e) => {
        if (!disabled) {
          animateTo(scaleTo);
        }
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        animateTo(1);
        onPressOut?.(e);
      }}
      style={({ pressed }) => [
        containerStyle,
        style,
        pressed && !disabled && styles.defaultPressed,
        pressed && !disabled && pressedStyle,
      ]}
    >
      <Animated.View style={[styles.scaleInner, contentStyle, { transform: [{ scale: scaleAnim }] }]}>
        {children}
      </Animated.View>
    </Pressable>
  );
}

let lastFocusedTabIndex = 0;

/** 底部 Tab 切换按方向平滑滑入过渡容器：每次切入时执行 ±24px 位移 + 淡入（240ms）。 */
export function TabTransitionView({
  children,
  tabIndex = 0,
  style,
}: {
  children: ReactNode;
  tabIndex?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const isFocused = useIsFocused();
  const opacity = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const hasMountedRef = useRef(false);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      if (isFocused) {
        lastFocusedTabIndex = tabIndex;
      }
      return;
    }
    if (!isFocused) {
      return;
    }
    const direction = tabIndex >= lastFocusedTabIndex ? 1 : -1;
    lastFocusedTabIndex = tabIndex;
    opacity.setValue(0.35);
    translateX.setValue(24 * direction);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateX, {
        toValue: 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [isFocused, opacity, tabIndex, translateX]);

  return (
    <Animated.View style={[styles.flex1, style, { opacity, transform: [{ translateX }] }]}>
      {children}
    </Animated.View>
  );
}

/** 柔和淡入上浮入场动效（新消息气泡、顶部导入提示白卡、展开面板）。 */
export function FadeSlideIn({
  children,
  style,
  offsetY = 8,
  duration = 220,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  offsetY?: number;
  duration?: number;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(offsetY)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [duration, opacity, translateY]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

/** 弹簧旋转折叠箭头（0deg 收起 → 90deg 展开）。 */
export function RotatingChevron({
  expanded,
  color = colors.textSecondary,
  size = 16,
}: {
  expanded: boolean;
  color?: string;
  size?: number;
}) {
  const progress = useRef(new Animated.Value(expanded ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(progress, {
      toValue: expanded ? 1 : 0,
      useNativeDriver: true,
      speed: 24,
      bounciness: 6,
    }).start();
  }, [expanded, progress]);

  const rotate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '90deg'],
  });

  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Ionicons name="chevron-forward" size={size} color={color} />
    </Animated.View>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  testID: string;
}

/** 带弹簧滑动白底高亮块的分段控制器（传入 scrollX + pageWidth 时由原生 UI 线程 60fps 零延迟跟手驱动）。 */
export function SlidingSegmentControl<T extends string>({
  options,
  value,
  onChange,
  scrollProgress,
  scrollX,
  pageWidth,
}: {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (next: T) => void;
  scrollProgress?: Animated.Value;
  scrollX?: Animated.Value;
  pageWidth?: number;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const thumbX = useRef(new Animated.Value(0)).current;
  const padding = 3;
  const count = Math.max(1, options.length);
  const innerWidth = Math.max(0, trackWidth - padding * 2);
  const thumbWidth = innerWidth / count;
  const isNativeScrollDriven = Boolean(scrollX && pageWidth && pageWidth > 0 && count > 1);

  useEffect(() => {
    if (scrollProgress || isNativeScrollDriven) return;
    if (thumbWidth <= 0) return;
    Animated.spring(thumbX, {
      toValue: activeIndex * thumbWidth,
      useNativeDriver: true,
      speed: 26,
      bounciness: 5,
    }).start();
  }, [activeIndex, isNativeScrollDriven, scrollProgress, thumbWidth, thumbX]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const nextW = e.nativeEvent.layout.width;
    if (nextW > 0 && Math.abs(nextW - trackWidth) > 0.5) {
      setTrackWidth(nextW);
    }
  };

  const liveTranslateX =
    isNativeScrollDriven && scrollX && pageWidth && thumbWidth > 0
      ? scrollX.interpolate({
          inputRange: [0, (count - 1) * pageWidth],
          outputRange: [0, (count - 1) * thumbWidth],
          extrapolate: 'clamp',
        })
      : scrollProgress && thumbWidth > 0 && count > 1
        ? scrollProgress.interpolate({
            inputRange: [0, count - 1],
            outputRange: [0, (count - 1) * thumbWidth],
            extrapolate: 'clamp',
          })
        : thumbX;

  return (
    <View style={styles.segmentTrack} onLayout={handleLayout}>
      {thumbWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.segmentThumb,
            {
              width: thumbWidth,
              transform: [{ translateX: liveTranslateX }],
            },
          ]}
        />
      ) : null}
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            testID={opt.testID}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected }}
            aria-selected={selected}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            onPress={() => onChange(opt.value)}
            style={({ pressed }) => [
              styles.segmentItem,
              pressed && styles.segmentPressed,
            ]}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextActive]}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** AI 思考与流式等待态三点呼吸微动效（支持可选文案如「小獬正在思考…」）。 */
export function TypingPulse({
  color = colors.brandInk,
  label,
}: {
  color?: string;
  label?: string;
}) {
  const d1 = useRef(new Animated.Value(0.35)).current;
  const d2 = useRef(new Animated.Value(0.35)).current;
  const d3 = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const createLoop = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, {
            toValue: 1,
            duration: 380,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: 0.3,
            duration: 380,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );

    const a1 = createLoop(d1, 0);
    const a2 = createLoop(d2, 140);
    const a3 = createLoop(d3, 280);
    a1.start();
    a2.start();
    a3.start();
    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
    };
  }, [d1, d2, d3]);

  return (
    <View style={styles.pulseWrap} accessibilityLabel={label || '正在生成回复'}>
      <View style={styles.pulseRow}>
        {[d1, d2, d3].map((anim, i) => (
          <Animated.View
            key={i}
            style={[
              styles.pulseDot,
              { backgroundColor: color, opacity: anim },
            ]}
          />
        ))}
      </View>
      {label ? <Text style={styles.pulseLabel}>{label}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  scaleInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  defaultPressed: {
    opacity: 0.88,
  },
  segmentTrack: {
    position: 'relative',
    flexDirection: 'row',
    backgroundColor: colors.bgSubtle,
    borderWidth: 1,
    borderColor: '#E3E5DF',
    borderRadius: radius.control,
    padding: 3,
    minHeight: 44,
    alignItems: 'center',
  },
  segmentThumb: {
    position: 'absolute',
    left: 3,
    top: 3,
    bottom: 3,
    backgroundColor: colors.bgSurface,
    borderRadius: Math.max(8, radius.control - 2),
    ...shadows.card,
  },
  segmentItem: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Math.max(8, radius.control - 2),
  },
  segmentPressed: {
    opacity: 0.72,
  },
  segmentText: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  segmentTextActive: {
    color: colors.brandInk,
    fontWeight: '700',
  },
  pulseWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  pulseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  pulseLabel: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textMuted,
  },
});
