import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  InteractionManager,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { useIsFocused, type NavigatorScreenParams } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AssistantScreen } from '../screens/AssistantScreen';
import { CreditDetailScreen } from '../screens/CreditDetailScreen';
import { DocDetailScreen } from '../screens/DocDetailScreen';
import { EmptyRoomsScreen } from '../screens/EmptyRoomsScreen';
import { JwxtLoginScreen } from '../screens/JwxtLoginScreen';
import { LibraryScreen } from '../screens/LibraryScreen';
import { NoticeDetailScreen } from '../screens/NoticeDetailScreen';
import { OfficialLinkScreen } from '../screens/PlaceholderScreens';
import { ScheduleScreen } from '../screens/ScheduleScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { useAppSession } from '../state/AppSessionContext';
import { colors, tabIcons } from '../theme/tokens';
import {
  BACK_BEHAVIOR,
  BOTTOM_TABS,
  INITIAL_ROUTE_NAME,
  UNMOUNT_ON_BLUR,
  type TabRouteName,
} from './navConfig';
import { LibrarySectionProvider } from './swipeSectionContext';
import { useScreenSafeArea } from './useScreenSafeArea';

export type MainTabParamList = {
  assistant: { autoPrompt?: string; nonce?: number } | undefined;
  schedule: undefined;
  library: undefined;
};

export type RootStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  settings: undefined;
  credit_detail: undefined;
  empty_rooms: undefined;
  jwxt_login: undefined;
  official_link: undefined;
  library_doc: { docId?: string; title?: string; keyword?: string } | undefined;
  notice_detail: { noticeId: string };
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

type TabSceneAnim = {
  opacity: Animated.Value;
  translateX: Animated.Value;
};

type TabTransitionContextValue = {
  anims: Record<TabRouteName, TabSceneAnim>;
  triggerTabTransition: (targetIdx: number, prevIdx: number) => void;
};

const TabTransitionContext = createContext<TabTransitionContextValue | null>(null);

const TAB_SLIDE_DURATION_MS = 240;
const TAB_SCENE_TRANSITION_MS = 200;

function AnimatedTabBar({ state, navigation }: BottomTabBarProps) {
  const session = useAppSession();
  const isMainTabsFocused = useIsFocused();
  const tabTransition = useContext(TabTransitionContext);
  const { bottomPad } = useScreenSafeArea();
  const safeBottomPad = bottomPad > 0 ? bottomPad : 4;
  const [barWidth, setBarWidth] = useState(0);
  const indicatorX = useRef(new Animated.Value(0)).current;
  const pillX = useRef(new Animated.Value(0)).current;
  const initializedRef = useRef(false);
  const lastAnimatedIndexRef = useRef(state.index);
  const scales = useRef(
    BOTTOM_TABS.map((_, i) => new Animated.Value(i === state.index ? 1 : 0.96)),
  ).current;
  const labelOpacities = useRef(
    BOTTOM_TABS.map((_, i) => new Animated.Value(i === state.index ? 1 : 0.72)),
  ).current;

  const shouldHide = session.state.keyboardVisible || !isMainTabsFocused;
  const tabCount = BOTTOM_TABS.length;
  const tabWidth = barWidth > 0 ? barWidth / tabCount : 0;
  const indicatorWidth = 32;
  const pillWidth = tabWidth > 0 ? Math.min(58, Math.max(44, tabWidth * 0.56)) : 52;

  const animateToIndex = useCallback(
    (targetIdx: number, immediate = false) => {
      if (tabWidth <= 0) return;
      const targetIndicatorX = targetIdx * tabWidth + (tabWidth - indicatorWidth) / 2;
      const targetPillX = targetIdx * tabWidth + (tabWidth - pillWidth) / 2;
      const prevIdx = lastAnimatedIndexRef.current;
      lastAnimatedIndexRef.current = targetIdx;

      if (immediate) {
        indicatorX.setValue(targetIndicatorX);
        pillX.setValue(targetPillX);
        return;
      }

      // 同步原生驱动平滑滑行（240ms cubic-out），保证零延迟触发同时肉眼清晰可见滑行轨迹
      Animated.timing(indicatorX, {
        toValue: targetIndicatorX,
        duration: TAB_SLIDE_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();

      Animated.timing(pillX, {
        toValue: targetPillX,
        duration: TAB_SLIDE_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();

      if (prevIdx !== targetIdx) {
        tabTransition?.triggerTabTransition(targetIdx, prevIdx);
      }

      BOTTOM_TABS.forEach((_, idx) => {
        const isFocused = idx === targetIdx;
        Animated.timing(labelOpacities[idx], {
          toValue: isFocused ? 1 : 0.72,
          duration: 200,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();

        if (isFocused && prevIdx !== targetIdx) {
          scales[idx].setValue(0.92);
          Animated.timing(scales[idx], {
            toValue: 1,
            duration: 220,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }).start();
        } else if (!isFocused) {
          Animated.timing(scales[idx], {
            toValue: 0.96,
            duration: 180,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }).start();
        }
      });
    },
    [indicatorX, indicatorWidth, labelOpacities, pillWidth, pillX, scales, tabTransition, tabWidth],
  );

  useEffect(() => {
    if (tabWidth <= 0) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      animateToIndex(state.index, true);
      return;
    }
    // 若已在 onPress 同步触发过动画，则跳过避免二次重启动画
    if (lastAnimatedIndexRef.current !== state.index) {
      animateToIndex(state.index, false);
    }
  }, [animateToIndex, state.index, tabWidth]);

  // 隐藏时仅用 display: 'none' 收起，不卸载 TabBar，避免返回时 barWidth 归零引发指示器闪跳
  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - barWidth) > 0.5) {
      setBarWidth(w);
    }
  };

  return (
    <View
      pointerEvents={shouldHide ? 'none' : 'auto'}
      accessibilityElementsHidden={shouldHide}
      importantForAccessibility={shouldHide ? 'no-hide-descendants' : 'auto'}
      onLayout={handleLayout}
      style={[
        styles.tabBar,
        {
          paddingBottom: safeBottomPad,
        },
        shouldHide && styles.tabBarHidden,
      ]}
    >
      {tabWidth > 0 ? (
        <>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.tabActivePill,
              {
                width: pillWidth,
                transform: [{ translateX: pillX }],
              },
            ]}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.tabActiveIndicator,
              {
                width: indicatorWidth,
                transform: [{ translateX: indicatorX }],
              },
            ]}
          />
        </>
      ) : null}

      {state.routes.map((route, idx) => {
        const meta = BOTTOM_TABS.find((t) => t.name === route.name) ?? BOTTOM_TABS[idx];
        const iconPair = tabIcons[meta.name];
        const isFocused = state.index === idx;
        const scaleAnim = scales[idx];
        const labelOpacity = labelOpacities[idx];
        const color = isFocused ? colors.brandInk : colors.tabInactive;

        const onPressIn = () => {
          Animated.spring(scaleAnim, {
            toValue: 0.9,
            useNativeDriver: true,
            speed: 50,
            bounciness: 0,
          }).start();
          // 按下即立刻滑动指示器，零等待 React 重渲染 commit
          if (!isFocused && tabWidth > 0 && lastAnimatedIndexRef.current !== idx) {
            animateToIndex(idx, false);
          }
        };

        const onPressOut = () => {
          Animated.spring(scaleAnim, {
            toValue: state.index === idx || lastAnimatedIndexRef.current === idx ? 1 : 0.96,
            useNativeDriver: true,
            speed: 40,
            bounciness: 5,
          }).start();
        };

        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!event.defaultPrevented) {
            if (lastAnimatedIndexRef.current !== idx) {
              animateToIndex(idx, false);
            }
            navigation.navigate(route.name as TabRouteName);
            if (session.state.activeTab !== meta.name) {
              InteractionManager.runAfterInteractions(() => {
                session.dispatch({ type: 'SET_ACTIVE_TAB', tab: meta.name });
              });
            }
          }
        };

        return (
          <Pressable
            key={route.key}
            testID={meta.testID}
            accessibilityRole="tab"
            accessibilityLabel={meta.label}
            accessibilityState={{ selected: isFocused }}
            aria-selected={isFocused}
            unstable_pressDelay={0}
            hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
            onPress={onPress}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
            android_ripple={{ color: colors.brandInkSoft, borderless: false }}
            style={({ pressed }) => [
              styles.tabBarButtonBase,
              Platform.OS !== 'android' && pressed && styles.tabBarButtonPressed,
            ]}
          >
            <Animated.View
              style={[styles.tabBarButtonInner, { transform: [{ scale: scaleAnim }] }]}
            >
              <Ionicons
                name={isFocused ? iconPair.active : iconPair.inactive}
                size={21}
                color={color}
              />
            </Animated.View>
            <Animated.Text
              numberOfLines={1}
              style={[styles.tabBarLabel, { color, opacity: labelOpacity }]}
            >
              {meta.label}
            </Animated.Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function createTabSceneWrapper(routeName: TabRouteName, ScreenComp: () => JSX.Element) {
  function TabSceneWrapper() {
    const ctx = useContext(TabTransitionContext);
    const anim = ctx?.anims[routeName];
    if (!anim) {
      return <ScreenComp />;
    }
    return (
      <Animated.View
        style={[
          styles.tabSceneContainer,
          {
            opacity: anim.opacity,
            transform: [{ translateX: anim.translateX }],
          },
        ]}
      >
        <ScreenComp />
      </Animated.View>
    );
  }
  TabSceneWrapper.displayName = `TabScene_${routeName}`;
  return TabSceneWrapper;
}

const TAB_SCREEN_COMPONENTS: Record<TabRouteName, () => JSX.Element> = {
  assistant: createTabSceneWrapper('assistant', AssistantScreen),
  schedule: createTabSceneWrapper('schedule', ScheduleScreen),
  library: createTabSceneWrapper('library', LibraryScreen),
};

function MainTabNavigator() {
  const animsRef = useRef<Record<TabRouteName, TabSceneAnim>>({
    assistant: {
      opacity: new Animated.Value(1),
      translateX: new Animated.Value(0),
    },
    schedule: {
      opacity: new Animated.Value(1),
      translateX: new Animated.Value(0),
    },
    library: {
      opacity: new Animated.Value(1),
      translateX: new Animated.Value(0),
    },
  });

  const triggerTabTransition = useCallback((targetIdx: number, prevIdx: number) => {
    const targetTab = BOTTOM_TABS[targetIdx]?.name;
    if (!targetTab) return;
    const anim = animsRef.current[targetTab];
    const dir = targetIdx > prevIdx ? 1 : -1;
    anim.opacity.stopAnimation();
    anim.translateX.stopAnimation();
    anim.opacity.setValue(0.88);
    anim.translateX.setValue(dir * 14);
    Animated.parallel([
      Animated.timing(anim.opacity, {
        toValue: 1,
        duration: TAB_SCENE_TRANSITION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(anim.translateX, {
        toValue: 0,
        duration: TAB_SCENE_TRANSITION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, []);

  const contextValue = useRef<TabTransitionContextValue>({
    anims: animsRef.current,
    triggerTabTransition,
  }).current;

  return (
    <LibrarySectionProvider>
      <TabTransitionContext.Provider value={contextValue}>
        <Tab.Navigator
          id={undefined}
          initialRouteName={INITIAL_ROUTE_NAME}
          backBehavior={BACK_BEHAVIOR}
          detachInactiveScreens={false}
          tabBar={(props) => <AnimatedTabBar {...props} />}
          screenOptions={{
            headerShown: false,
            popToTopOnBlur: UNMOUNT_ON_BLUR,
            freezeOnBlur: false,
            animation: 'none',
            sceneStyle: { backgroundColor: colors.bgPage },
          }}
        >
          {BOTTOM_TABS.map((tab) => (
            <Tab.Screen
              key={tab.name}
              name={tab.name}
              component={TAB_SCREEN_COMPONENTS[tab.name]}
              options={{
                title: tab.title,
                tabBarLabel: tab.label,
              }}
            />
          ))}
        </Tab.Navigator>
      </TabTransitionContext.Provider>
    </LibrarySectionProvider>
  );
}

export function RootNavigator() {
  const { dispatch } = useAppSession();

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      dispatch({ type: 'SET_KEYBOARD_VISIBLE', visible: true });
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      dispatch({ type: 'SET_KEYBOARD_VISIBLE', visible: false });
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [dispatch]);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      return;
    }

    const win = globalThis as unknown as {
      visualViewport?: {
        height: number;
        addEventListener: (type: string, listener: () => void) => void;
        removeEventListener: (type: string, listener: () => void) => void;
      };
    };

    const vv = win.visualViewport;
    if (!vv) {
      return;
    }

    const initialHeight = vv.height;
    const onResize = () => {
      const shrink = initialHeight - vv.height;
      dispatch({ type: 'SET_KEYBOARD_VISIBLE', visible: shrink > 150 });
    };

    vv.addEventListener('resize', onResize);
    return () => {
      vv.removeEventListener('resize', onResize);
    };
  }, [dispatch]);

  return (
    <Stack.Navigator
      id={undefined}
      initialRouteName="MainTabs"
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        freezeOnBlur: false,
        contentStyle: { backgroundColor: colors.bgPage },
      }}
    >
      <Stack.Screen name="MainTabs" component={MainTabNavigator} />
      <Stack.Screen name="settings" component={SettingsScreen} />
      <Stack.Screen name="credit_detail" component={CreditDetailScreen} />
      <Stack.Screen name="empty_rooms" component={EmptyRoomsScreen} />
      <Stack.Screen name="jwxt_login" component={JwxtLoginScreen} />
      <Stack.Screen name="official_link" component={OfficialLinkScreen} />
      <Stack.Screen name="library_doc" component={DocDetailScreen} />
      <Stack.Screen name="notice_detail" component={NoticeDetailScreen} />
    </Stack.Navigator>
  );
}

const styles = StyleSheet.create({
  tabSceneContainer: {
    flex: 1,
    backgroundColor: colors.bgPage,
  },
  tabBar: {
    position: 'relative',
    flexDirection: 'row',
    backgroundColor: colors.bgSurface,
    borderTopColor: '#E5E7E1',
    borderTopWidth: 1,
    paddingTop: 4,
    elevation: 0,
  },
  tabBarButtonBase: {
    flex: 1,
    minHeight: 54,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    backgroundColor: 'transparent',
  },
  tabBarButtonInner: {
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBarLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    includeFontPadding: false,
    flexShrink: 0,
  },
  tabActivePill: {
    position: 'absolute',
    top: 8,
    left: 0,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.brandInkSoft,
  },
  tabActiveIndicator: {
    position: 'absolute',
    top: 0,
    left: 0,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: colors.brandInk,
  },
  tabBarButtonPressed: {
    backgroundColor: colors.brandInkSoft,
  },
  tabBarHidden: {
    display: 'none',
    height: 0,
    overflow: 'hidden',
    elevation: 0,
    shadowOpacity: 0,
  },
});
