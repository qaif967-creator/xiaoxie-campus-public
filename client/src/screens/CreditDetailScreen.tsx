import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScalePressable } from '../components/Motion';
import {
  getCampusDataVersion,
  getCreditSummary,
  getGradesList,
  getLatestSyncDiff,
  getStudentProfile,
  subscribeCampusData,
} from '../data/campusData';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { useHeaderTopPad } from '../navigation/useScreenSafeArea';
import { colors, fontFamilies, radius, space } from '../theme/tokens';

function SecTitle({ title, meta }: { title: string; meta?: string }) {
  return (
    <View style={styles.secHeader}>
      <View style={styles.secTitleLeft}>
        <View style={styles.secSquare} />
        <Text style={styles.secTitle}>{title}</Text>
      </View>
      {meta ? <Text style={styles.secMeta}>{meta}</Text> : null}
    </View>
  );
}

type ModuleItem = ReturnType<typeof getCreditSummary>['modules'][number];
type GradeItem = ReturnType<typeof getGradesList>[number];

const ModuleRow = memo(function ModuleRow({
  item,
  showDivider,
}: {
  item: ModuleItem;
  showDivider: boolean;
}) {
  const hasGap = item.gap > 0;
  const pct =
    item.required > 0
      ? Math.min(100, Math.max(0, Math.round((item.earned / item.required) * 100)))
      : 100;
  return (
    <View style={[styles.moduleRowWrap, showDivider && styles.rowDivider]}>
      <View style={styles.moduleRowTop}>
        <Text style={styles.moduleName}>{item.module}</Text>
        <View style={styles.moduleRight}>
          <Text style={styles.moduleProgress}>
            已获得 {item.earned} / 要求 {item.required}
          </Text>
          <Text style={hasGap ? styles.moduleGap : styles.moduleDone}>
            {hasGap ? `还差 ${item.gap} 学分` : '已达标'}
          </Text>
        </View>
      </View>
      <View style={styles.moduleBarTrack}>
        <View
          style={[
            styles.moduleBarFill,
            hasGap ? styles.moduleBarFillGap : styles.moduleBarFillOk,
            { width: `${pct}%` },
          ]}
        />
      </View>
    </View>
  );
});

const GradeRow = memo(function GradeRow({
  item,
  showDivider,
}: {
  item: GradeItem;
  showDivider: boolean;
}) {
  const numeric = Number(item.scoreText);
  const isHigh = Number.isFinite(numeric) && numeric >= 90;
  return (
    <View style={[styles.gradeRow, showDivider && styles.rowDivider]}>
      <View style={styles.gradeLeft}>
        <Text style={styles.gradeCourse}>{item.course}</Text>
        <Text style={styles.gradeMeta}>
          {[item.term, `${item.credits} 学分`, item.gpa ? `绩点 ${item.gpa}` : '']
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      <Text
        style={[
          styles.gradeScore,
          isHigh && styles.gradeScoreHigh,
          !item.passed && styles.gradeScoreFail,
        ]}
      >
        {item.scoreText}
      </Text>
    </View>
  );
});

const CREDIT_TAB_SLIDE_MS = 240;
const GRADES_TERM_FADE_MS = 180;

const TermChip = memo(function TermChip({
  term,
  active,
  onSelect,
  onMeasure,
}: {
  term: string;
  active: boolean;
  onSelect: (t: string) => void;
  onMeasure: (t: string, x: number, width: number) => void;
}) {
  const pressScale = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    Animated.timing(pressScale, {
      toValue: 0.94,
      duration: 90,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  };

  const handlePressOut = () => {
    Animated.timing(pressScale, {
      toValue: 1,
      duration: 160,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  };

  return (
    <View
      onLayout={(e) => {
        const { x, width } = e.nativeEvent.layout;
        onMeasure(term, x, width);
      }}
    >
      <Pressable
        testID={`grades-term-${term}`}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        unstable_pressDelay={0}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={() => onSelect(term)}
        style={({ pressed }) => [
          styles.termChip,
          active && styles.termChipActive,
          pressed && !active && styles.termChipPressed,
        ]}
      >
        <Animated.Text
          style={[
            styles.termChipText,
            active && styles.termChipTextActive,
            { transform: [{ scale: pressScale }] },
          ]}
        >
          {term}
        </Animated.Text>
      </Pressable>
    </View>
  );
});

export function CreditDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { width: windowWidth } = useWindowDimensions();
  const [, setSyncTick] = useState(() => getCampusDataVersion());
  useEffect(() => subscribeCampusData(() => setSyncTick(getCampusDataVersion())), []);

  const credit = getCreditSummary();
  const profile = getStudentProfile();
  const allGrades = getGradesList();
  const latestDiff = getLatestSyncDiff();
  const headerTopPad = useHeaderTopPad(12);

  const terms = useMemo(() => {
    const unique = Array.from(new Set(allGrades.map((g) => g.term).filter(Boolean)));
    return unique.sort((a, b) => b.localeCompare(a));
  }, [allGrades]);

  const [selectedTerm, setSelectedTerm] = useState<string>(() => terms[0] ?? '');
  const [activeTab, setActiveTab] = useState<'overview' | 'grades'>('overview');
  const [tabBarWidth, setTabBarWidth] = useState(() => Math.min(windowWidth, 680));
  const termChipBarWidthRef = useRef(0);
  const tabBarWidthRef = useRef(tabBarWidth);
  tabBarWidthRef.current = tabBarWidth;
  const activeTabRef = useRef<'overview' | 'grades'>('overview');
  activeTabRef.current = activeTab;

  // 单一归一化进度值（0=学分总览, 1=成绩明细），红条与双面板严格 1:1 绑定，彻底消除飘移
  const pagerProgress = useRef(new Animated.Value(0)).current;
  const gradesFadeOpacity = useRef(new Animated.Value(1)).current;
  const tabIndicatorInitRef = useRef(false);
  const lastAnimatedTabRef = useRef<'overview' | 'grades'>('overview');
  const gestureStartProgressRef = useRef(0);
  const chipTouchingRef = useRef(false);

  const scrollRef = useRef<ScrollView>(null);
  const gradesScrollRef = useRef<ScrollView>(null);
  const termChipsScrollRef = useRef<ScrollView>(null);
  const termChipRectsRef = useRef<Record<string, { x: number; width: number }>>({});

  useEffect(() => {
    if (terms.length > 0 && (!selectedTerm || !terms.includes(selectedTerm))) {
      setSelectedTerm(terms[0]);
    }
  }, [terms, selectedTerm]);

  const animateTabIndicator = useCallback(
    (nextTab: 'overview' | 'grades', immediate = false) => {
      const targetProgress = nextTab === 'overview' ? 0 : 1;
      lastAnimatedTabRef.current = nextTab;
      pagerProgress.stopAnimation();
      if (immediate) {
        pagerProgress.setValue(targetProgress);
        return;
      }
      Animated.timing(pagerProgress, {
        toValue: targetProgress,
        duration: CREDIT_TAB_SLIDE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    },
    [pagerProgress],
  );

  useEffect(() => {
    if (tabBarWidth <= 0) return;
    if (!tabIndicatorInitRef.current) {
      tabIndicatorInitRef.current = true;
      animateTabIndicator(activeTab, true);
      return;
    }
    if (lastAnimatedTabRef.current !== activeTab) {
      animateTabIndicator(activeTab, false);
    }
  }, [activeTab, animateTabIndicator, tabBarWidth]);

  const handleTabChange = useCallback(
    (nextTab: 'overview' | 'grades') => {
      if (lastAnimatedTabRef.current !== nextTab) {
        animateTabIndicator(nextTab, false);
      }
      if (nextTab === activeTabRef.current) return;
      activeTabRef.current = nextTab;
      setActiveTab(nextTab);
    },
    [animateTabIndicator],
  );

  // 严格横竖方向锁：仅当横向位移 > 纵向位移*1.5 且 > 16px 时拦截，纵向列表滚动完全放行
  const pagerPanResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gesture) => {
        if (chipTouchingRef.current) return false;
        const absDx = Math.abs(gesture.dx);
        const absDy = Math.abs(gesture.dy);
        if (absDx <= 16 || absDx <= absDy * 1.5) return false;
        // 边界方向不强行拦截（已在首页向右滑 / 已在末页向左滑）
        const cur = lastAnimatedTabRef.current;
        if (cur === 'overview' && gesture.dx > 0) return false;
        if (cur === 'grades' && gesture.dx < 0) return false;
        return true;
      },
      onPanResponderGrant: () => {
        pagerProgress.stopAnimation();
        gestureStartProgressRef.current = lastAnimatedTabRef.current === 'overview' ? 0 : 1;
      },
      onPanResponderMove: (_evt, gesture) => {
        const w = tabBarWidthRef.current;
        if (w <= 0) return;
        const raw = gestureStartProgressRef.current - gesture.dx / w;
        const clamped = Math.max(0, Math.min(1, raw));
        pagerProgress.setValue(clamped);
      },
      onPanResponderRelease: (_evt, gesture) => {
        const w = tabBarWidthRef.current || 1;
        const start = gestureStartProgressRef.current;
        let nextTab: 'overview' | 'grades' = start < 0.5 ? 'overview' : 'grades';
        if (gesture.dx < -w * 0.22 || gesture.vx < -0.35) {
          nextTab = 'grades';
        } else if (gesture.dx > w * 0.22 || gesture.vx > 0.35) {
          nextTab = 'overview';
        }
        animateTabIndicator(nextTab, false);
        if (nextTab !== activeTabRef.current) {
          activeTabRef.current = nextTab;
          setActiveTab(nextTab);
        }
      },
      onPanResponderTerminate: () => {
        const backTab: 'overview' | 'grades' =
          gestureStartProgressRef.current < 0.5 ? 'overview' : 'grades';
        animateTabIndicator(backTab, false);
      },
      onPanResponderTerminationRequest: () => false,
    }),
  ).current;

  const handleMeasureTermChip = useCallback((term: string, x: number, width: number) => {
    termChipRectsRef.current[term] = { x, width };
  }, []);

  const selectTerm = useCallback(
    (nextTerm: string) => {
      setSelectedTerm((prev) => {
        if (prev === nextTerm) return prev;
        gradesScrollRef.current?.scrollTo({ y: 0, animated: false });
        gradesFadeOpacity.stopAnimation();
        gradesFadeOpacity.setValue(0.72);
        Animated.timing(gradesFadeOpacity, {
          toValue: 1,
          duration: GRADES_TERM_FADE_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
        return nextTerm;
      });
    },
    [gradesFadeOpacity],
  );

  const tabIndicatorX = useMemo(
    () =>
      pagerProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [0, tabBarWidth > 0 ? tabBarWidth / 2 : 0],
        extrapolate: 'clamp',
      }),
    [pagerProgress, tabBarWidth],
  );

  const trackTranslateX = useMemo(
    () =>
      pagerProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [0, tabBarWidth > 0 ? -tabBarWidth : 0],
        extrapolate: 'clamp',
      }),
    [pagerProgress, tabBarWidth],
  );

  const gradesByTerm = useMemo(() => {
    const map = new Map<string, typeof allGrades>();
    for (const t of terms) map.set(t, []);
    for (const g of allGrades) {
      const list = map.get(g.term);
      if (list) list.push(g);
    }
    return map;
  }, [allGrades, terms]);

  const visibleGrades = useMemo(
    () => (selectedTerm ? gradesByTerm.get(selectedTerm) ?? [] : allGrades),
    [allGrades, gradesByTerm, selectedTerm],
  );

  const visibleCreditsTotal = useMemo(
    () => Math.round(visibleGrades.reduce((sum, g) => sum + (Number(g.credits) || 0), 0) * 100) / 100,
    [visibleGrades],
  );

  const progressPct =
    credit.required > 0
      ? Math.min(100, Math.max(0, Math.round((credit.earned / credit.required) * 10000) / 100))
      : 0;

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('MainTabs', { screen: 'schedule' });
    }
  };

  return (
    <View testID="screen-credit-detail" style={styles.outer}>
      <View style={styles.column}>
        <View style={[styles.header, { paddingTop: headerTopPad }]}>
          <Pressable
            testID="credit-detail-back"
            accessibilityRole="button"
            accessibilityLabel="返回"
            unstable_pressDelay={0}
            onPress={handleBack}
            style={({ pressed }) => [styles.backBtn, pressed && styles.backBtnPressed]}
          >
            <Ionicons name="chevron-back" size={20} color={colors.textPrimary} />
          </Pressable>
          <Text style={styles.headerTitle}>成绩与学分</Text>
          <ScalePressable
            testID="credit-go-sync"
            accessibilityRole="button"
            accessibilityLabel="去同步教务"
            onPress={() => navigation.navigate('jwxt_login')}
            style={styles.syncLinkBtn}
          >
            <Text style={styles.syncLinkText}>去同步</Text>
          </ScalePressable>
        </View>

        <View
          style={styles.tabBar}
          accessibilityRole="tablist"
          onLayout={(e: LayoutChangeEvent) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - tabBarWidth) > 0.5) {
              setTabBarWidth(w);
            }
          }}
        >
          <Pressable
            testID="credit-tab-overview"
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'overview' }}
            unstable_pressDelay={0}
            onPressIn={() => handleTabChange('overview')}
            onPress={() => handleTabChange('overview')}
            style={({ pressed }) => [styles.tabItem, pressed && styles.tabPressed]}
          >
            <Text style={[styles.tabText, activeTab === 'overview' && styles.tabTextActive]}>
              学分总览
            </Text>
          </Pressable>
          <Pressable
            testID="credit-tab-grades"
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'grades' }}
            unstable_pressDelay={0}
            onPressIn={() => handleTabChange('grades')}
            onPress={() => handleTabChange('grades')}
            style={({ pressed }) => [styles.tabItem, pressed && styles.tabPressed]}
          >
            <Text style={[styles.tabText, activeTab === 'grades' && styles.tabTextActive]}>
              成绩明细
            </Text>
          </Pressable>
          {tabBarWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.tabSliderIndicator,
                {
                  width: tabBarWidth / 2,
                  transform: [{ translateX: tabIndicatorX }],
                },
              ]}
            />
          ) : null}
        </View>

        <View
          style={styles.pagerViewport}
          {...pagerPanResponder.panHandlers}
        >
          <Animated.View
            style={[
              styles.pagerTrack,
              {
                width: tabBarWidth > 0 ? tabBarWidth * 2 : '200%',
                transform: [{ translateX: trackTranslateX }],
              },
            ]}
          >
          <ScrollView
            ref={scrollRef}
            style={[styles.scroll, tabBarWidth > 0 && { width: tabBarWidth }]}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {latestDiff?.gradeSummary ? (
              <View testID="credit-diff-banner" style={styles.diffBanner}>
                <Ionicons name="notifications-outline" size={16} color={colors.brandSeal} />
                <Text style={styles.diffBannerText}>{latestDiff.gradeSummary}</Text>
              </View>
            ) : null}

            <View style={styles.card}>
              <Text style={styles.profileText}>{profile.collegeMajorGradeText}</Text>
              <Text style={styles.creditValue}>
                {credit.earned} / {credit.required} 学分
              </Text>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
              </View>
              <Text
                style={[
                  styles.gapSummary,
                  credit.gapByModule === 0 && styles.gapSummaryDone,
                ]}
              >
                还差 {credit.gapByModule} 学分（按模块逐项缺口合计）
              </Text>
              <Text style={styles.netDiffNote}>
                净差额 {credit.netDiff} 学分：总要求 {credit.required} − 已获得 {credit.earned}
                ；超修模块多出的学分不能抵扣必修或其它模块缺口
              </Text>
              <Text style={styles.statMeta}>
                官方 GPA {credit.officialGpa || '--'}
              </Text>
            </View>

            <View style={styles.section}>
              <SecTitle title="各模块学分明细" meta={`${credit.modules.length} 个模块`} />
              <View style={styles.moduleCard}>
                {credit.modules.length === 0 ? (
                  <Text style={styles.emptyText}>暂无培养方案模块数据</Text>
                ) : (
                  credit.modules.map((m, idx) => (
                    <ModuleRow
                      key={`${m.module}-${idx}`}
                      item={m}
                      showDivider={idx < credit.modules.length - 1}
                    />
                  ))
                )}
              </View>
            </View>
          </ScrollView>

          <View
            testID="credit-grades-section"
            style={[styles.scroll, tabBarWidth > 0 && { width: tabBarWidth }]}
          >
            <View style={styles.gradesHeaderBlock}>
              <SecTitle
                title="成绩明细"
                meta={`${visibleGrades.length} 门 · 共 ${visibleCreditsTotal} 学分`}
              />
              {terms.length > 0 ? (
                <ScrollView
                  ref={termChipsScrollRef}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  onTouchStart={() => {
                    chipTouchingRef.current = true;
                  }}
                  onTouchEnd={() => {
                    chipTouchingRef.current = false;
                  }}
                  onTouchCancel={() => {
                    chipTouchingRef.current = false;
                  }}
                  onScrollEndDrag={() => {
                    chipTouchingRef.current = false;
                  }}
                  onLayout={(e) => {
                    termChipBarWidthRef.current = e.nativeEvent.layout.width;
                  }}
                  contentContainerStyle={styles.termChipsRow}
                >
                  {terms.map((t) => (
                    <TermChip
                      key={t}
                      term={t}
                      active={selectedTerm === t}
                      onSelect={selectTerm}
                      onMeasure={handleMeasureTermChip}
                    />
                  ))}
                </ScrollView>
              ) : null}
            </View>

            <ScrollView
              ref={gradesScrollRef}
              style={styles.scroll}
              contentContainerStyle={styles.termPageContent}
              keyboardShouldPersistTaps="handled"
            >
              <Animated.View style={[styles.moduleCard, { opacity: gradesFadeOpacity }]}>
                {visibleGrades.length === 0 ? (
                  <Text style={styles.emptyText}>当前学期暂无成绩记录</Text>
                ) : (
                  visibleGrades.map((g, idx) => (
                    <GradeRow
                      key={g.id}
                      item={g}
                      showDivider={idx < visibleGrades.length - 1}
                    />
                  ))
                )}
              </Animated.View>
            </ScrollView>
          </View>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    backgroundColor: colors.bgSubtle,
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    backgroundColor: colors.bgPage,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space[3],
    paddingTop: 12,
    paddingBottom: space[3],
    backgroundColor: colors.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderHairline,
    gap: space[2],
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnPressed: {
    backgroundColor: colors.bgSubtle,
  },
  headerTitle: {
    fontFamily: fontFamilies.serif,
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  scroll: {
    flex: 1,
  },
  contentArea: {
    flex: 1,
  },
  paneHidden: {
    display: 'none',
  },
  pagerViewport: {
    flex: 1,
    overflow: 'hidden',
  },
  pagerTrack: {
    flex: 1,
    flexDirection: 'row',
  },
  tabSliderIndicator: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2,
    backgroundColor: colors.brandSeal,
  },
  scrollContent: {
    paddingHorizontal: space[4],
    paddingTop: space[4],
    paddingBottom: 40,
  },
  gradesHeaderBlock: {
    paddingHorizontal: space[4],
    paddingTop: space[4],
    paddingBottom: space[2],
  },
  termPageContent: {
    paddingHorizontal: space[4],
    paddingTop: 2,
    paddingBottom: 40,
  },
  card: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radius.card,
    padding: space[4],
    marginBottom: space[4],
  },
  profileText: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: space[1],
  },
  creditValue: {
    fontFamily: fontFamilies.serif,
    fontSize: 28,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: space[3],
  },
  progressTrack: {
    height: 2,
    width: '100%',
    backgroundColor: '#E9EBE6',
    marginBottom: space[3],
  },
  progressFill: {
    height: 2,
    backgroundColor: colors.brandSeal,
  },
  gapSummary: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.brandSeal,
    marginBottom: space[2],
  },
  gapSummaryDone: {
    color: colors.stateOk,
  },
  netDiffNote: {
    fontSize: 12,
    lineHeight: 19,
    color: colors.textSecondary,
    marginBottom: space[2],
  },
  statMeta: {
    fontSize: 12,
    color: colors.textMuted,
  },
  section: {
    marginBottom: space[3],
  },
  secHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: space[2],
  },
  secTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  secSquare: {
    width: 6,
    height: 6,
    backgroundColor: colors.brandSeal,
  },
  secTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  secMeta: {
    fontSize: 12,
    color: colors.textMuted,
  },
  moduleCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radius.card,
    paddingHorizontal: space[4],
  },
  emptyText: {
    fontSize: 13,
    color: colors.textMuted,
    paddingVertical: space[4],
  },
  moduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space[3],
    gap: space[3],
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderHairline,
  },
  moduleName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    lineHeight: 20,
  },
  moduleRight: {
    alignItems: 'flex-end',
    flexShrink: 0,
    gap: 3,
  },
  moduleProgress: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  moduleGap: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brandSeal,
  },
  moduleDone: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.stateOk,
  },
  footerHint: {
    fontSize: 12,
    lineHeight: 19,
    color: colors.textMuted,
    paddingHorizontal: space[1],
  },
  syncLinkBtn: {
    marginLeft: 'auto',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.control,
    backgroundColor: colors.brandInkSoft,
  },
  syncLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.brandSeal,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderHairline,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    marginBottom: -1,
  },
  tabItemActive: {
    borderBottomColor: colors.brandSeal,
  },
  tabPressed: {
    opacity: 0.7,
  },
  tabText: {
    fontSize: 13.5,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  tabTextActive: {
    fontWeight: '700',
    color: colors.brandSeal,
  },
  diffBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.brandInkSoft,
    borderWidth: 1,
    borderColor: colors.brandTintBorder,
    borderRadius: radius.card,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: space[3],
  },
  diffBannerText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.brandSeal,
  },
  moduleRowWrap: {
    paddingVertical: space[3],
    gap: 8,
  },
  moduleRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[3],
  },
  moduleBarTrack: {
    height: 4,
    width: '100%',
    backgroundColor: '#E9EBE6',
    borderRadius: 2,
    overflow: 'hidden',
  },
  moduleBarFill: {
    height: 4,
    borderRadius: 2,
  },
  moduleBarFillGap: {
    backgroundColor: colors.brandSeal,
  },
  moduleBarFillOk: {
    backgroundColor: colors.stateOk,
  },
  termChipsRow: {
    position: 'relative',
    flexDirection: 'row',
    gap: 8,
    marginBottom: space[2],
    paddingTop: 2,
    paddingBottom: 8,
  },
  termLiveIndicator: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    width: 28,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.brandSeal,
  },
  termChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
  },
  termChipActive: {
    backgroundColor: colors.brandSeal,
    borderColor: colors.brandSeal,
  },
  termChipPressed: {
    backgroundColor: colors.brandInkSoft,
    borderColor: colors.brandTintBorder,
  },
  termChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  termChipTextActive: {
    color: colors.textInverse,
  },
  gradeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space[3],
    gap: space[3],
  },
  gradeLeft: {
    flex: 1,
    gap: 3,
  },
  gradeCourse: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  gradeMeta: {
    fontSize: 12,
    color: colors.textMuted,
  },
  gradeScore: {
    fontFamily: fontFamilies.serif,
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    flexShrink: 0,
  },
  gradeScoreHigh: {
    color: colors.brandSeal,
  },
  gradeScoreFail: {
    color: '#B42318',
  },
});
