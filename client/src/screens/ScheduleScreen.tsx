import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { FadeSlideIn, ScalePressable } from '../components/Motion';
import { UnifiedTopBar } from '../components/UnifiedTopBar';
import {
  getCampusDataVersion,
  getExams,
  getLatestSyncDiff,
  getNotices,
  getStudentProfile,
  getTodayOverview,
  getWeekTimetable,
  isSessionInWeek,
  subscribeCampusData,
  type TimetableSession,
} from '../data/campusData';
import { SETTINGS_ROUTE_NAME } from '../navigation/navConfig';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors, font, fontFamilies, radius, shadows } from '../theme/tokens';

const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

function SecTitle({ title, meta }: { title: string; meta?: string }) {
  return (
    <View style={styles.secHeader}>
      <View style={styles.secSquare} />
      <Text style={styles.secTitle}>{title}</Text>
      {meta ? <Text style={styles.secMeta}>{meta}</Text> : null}
    </View>
  );
}

function formatPeriodLabel(session: TimetableSession): string {
  if (session.periodText) {
    return session.periodText.startsWith('第')
      ? session.periodText
      : `第${session.periodText}`;
  }
  if (session.period_start === session.period_end) {
    return `第${session.period_start}节`;
  }
  return `第${session.period_start}-${session.period_end}节`;
}

function formatExamCountdown(daysLeft: number): {
  text: string;
  isUrgent: boolean;
  isEnded: boolean;
} {
  if (daysLeft < 0) {
    return { text: '已结束', isUrgent: false, isEnded: true };
  }
  if (daysLeft === 0) {
    return { text: '今天', isUrgent: true, isEnded: false };
  }
  return { text: `${daysLeft} 天后`, isUrgent: daysLeft <= 3, isEnded: false };
}

function renderHeroTitle(title: string) {
  const match = title.match(/^(今天有\s*)(\d+)(\s*节课)$/);
  if (!match) return title;
  return (
    <>
      {match[1]}
      <Text style={styles.heroTitleNum}>{match[2]}</Text>
      {match[3]}
    </>
  );
}

export function ScheduleScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [, setSyncTick] = useState(() => getCampusDataVersion());
  const [timetableMode, setTimetableMode] = useState<'today' | 'week'>('today');
  useEffect(() => subscribeCampusData(() => setSyncTick(getCampusDataVersion())), []);

  const overview = getTodayOverview();
  const profile = getStudentProfile();
  const allExams = getExams();
  const weekSessions = getWeekTimetable();
  const latestDiff = getLatestSyncDiff();
  const hasDiffDot = Boolean(latestDiff && (latestDiff.newGradeCount > 0 || latestDiff.timetableChangeCount > 0));
  const exams = allExams;
  const todayLabel = WEEKDAY_LABELS[overview.weekday - 1] ?? '';
  const currentWeekNo = overview.weekNo;
  const todaySessions = overview.sessions;
  const weekVisibleSessions = weekSessions.filter((s) => isSessionInWeek(s.weeks, currentWeekNo));
  const notices = getNotices(5);
  const heroHasClass = todaySessions.length > 0;
  const heroTitleText = overview.heroTitle;
  const heroSubText = overview.heroSub;

  return (
    <View testID="screen-schedule" style={styles.outer}>
      <View style={styles.column}>
        <UnifiedTopBar onPressSettings={() => navigation.navigate(SETTINGS_ROUTE_NAME)} />

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <ScalePressable
            testID="today-student-line"
            accessibilityRole="button"
            accessibilityLabel={profile.collegeMajorGradeText}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
            onPress={() => navigation.navigate('jwxt_login')}
            style={styles.studentLine}
            pressedStyle={styles.studentLinePressed}
          >
            <Text style={styles.studentLineText}>{profile.collegeMajorGradeText}</Text>
          </ScalePressable>

          <FadeSlideIn offsetY={6} duration={200}>
            <View style={styles.hero}>
            <Text style={styles.heroTitle}>{renderHeroTitle(heroTitleText)}</Text>
            <Text style={styles.heroSub}>{heroSubText}</Text>
            {heroHasClass ? (
              <View style={styles.sessionList}>
                {todaySessions.map((session, idx) => (
                  <View
                    key={`${session.courseCode}-${session.period_start}-${idx}`}
                    style={[styles.sessionRow, idx > 0 && styles.rowDividerTop]}
                  >
                    <Text style={styles.sessionLine}>
                      <Text style={styles.sessionPeriod}>{session.periodText}</Text>
                      <Text style={styles.sessionMeta}> · </Text>
                      <Text style={styles.sessionName}>{session.name}</Text>
                      {session.room ? (
                        <Text style={styles.sessionMeta}> · {session.room}</Text>
                      ) : null}
                      {session.teacher ? (
                        <Text style={styles.sessionMeta}> · {session.teacher}</Text>
                      ) : null}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
            </View>
          </FadeSlideIn>

          <View style={styles.quickEntryRow}>
            <ScalePressable
              testID="today-grades-entry"
              accessibilityRole="button"
              accessibilityLabel="成绩与学分"
              onPress={() => navigation.navigate('credit_detail')}
              containerStyle={styles.quickEntryFlex}
              style={styles.quickEntryBtn}
              contentStyle={styles.quickEntryContent}
              pressedStyle={styles.quickEntryPressed}
            >
              <View style={styles.quickEntryInner}>
                <Text numberOfLines={1} style={styles.quickEntryTitle}>
                  成绩与学分
                </Text>
                {hasDiffDot ? <View style={styles.diffDot} /> : null}
              </View>
              <Text numberOfLines={1} style={styles.quickEntrySub}>
                明细与毕业缺口
              </Text>
            </ScalePressable>
            <ScalePressable
              testID="today-empty-room-entry"
              accessibilityRole="button"
              accessibilityLabel="自习空教室"
              onPress={() => navigation.navigate('empty_rooms')}
              containerStyle={styles.quickEntryFlex}
              style={styles.quickEntryBtn}
              contentStyle={styles.quickEntryContent}
              pressedStyle={styles.quickEntryPressed}
            >
              <Text numberOfLines={1} style={styles.quickEntryTitle}>
                自习空教室
              </Text>
              <Text numberOfLines={1} style={styles.quickEntrySub}>
                按教学楼节次查
              </Text>
            </ScalePressable>
          </View>

          <View style={styles.section}>
            <View style={styles.secHeaderWithToggle}>
              <View style={styles.secHeaderLeft}>
                <View style={styles.secSquare} />
                <Text style={styles.secTitle}>课程表</Text>
                <Text style={styles.secMetaInline}>{`${todayLabel} · 第 ${currentWeekNo} 周`}</Text>
              </View>
              <View style={styles.modeSwitch}>
                <ScalePressable
                  testID="timetable-mode-today"
                  accessibilityRole="tab"
                  accessibilityState={{ selected: timetableMode === 'today' }}
                  onPress={() => setTimetableMode('today')}
                  style={[styles.modePill, timetableMode === 'today' && styles.modePillActive]}
                >
                  <Text
                    style={[
                      styles.modePillText,
                      timetableMode === 'today' && styles.modePillTextActive,
                    ]}
                  >
                    今日
                  </Text>
                </ScalePressable>
                <ScalePressable
                  testID="timetable-mode-week"
                  accessibilityRole="tab"
                  accessibilityState={{ selected: timetableMode === 'week' }}
                  onPress={() => setTimetableMode('week')}
                  style={[styles.modePill, timetableMode === 'week' && styles.modePillActive]}
                >
                  <Text
                    style={[
                      styles.modePillText,
                      timetableMode === 'week' && styles.modePillTextActive,
                    ]}
                  >
                    本周
                  </Text>
                </ScalePressable>
              </View>
            </View>
            <View testID="today-timetable-card" style={styles.card}>
              {timetableMode === 'today' ? (
                todaySessions.length === 0 ? (
                  <Text style={styles.timetableEmpty}>今天没有课</Text>
                ) : (
                  <View style={styles.timetableSessions}>
                    {todaySessions.map((session, sIdx) => {
                      const metaText = [session.room, session.teacher, session.weeks]
                        .map((part) => part.trim())
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <View
                          key={`${session.courseCode}-${session.period_start}-${session.period_end}-${sIdx}`}
                          style={sIdx > 0 ? styles.timetableSessionDivider : undefined}
                        >
                          <Text style={styles.timetableSessionTitle}>
                            <Text style={styles.timetablePeriod}>{formatPeriodLabel(session)}</Text>
                            {' '}
                            <Text style={styles.timetableCourseName}>{session.name}</Text>
                          </Text>
                          {metaText ? (
                            <Text style={styles.timetableSessionMeta}>{metaText}</Text>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                )
              ) : (
                <View testID="week-timetable-view" style={styles.weekGroups}>
                  {weekVisibleSessions.length === 0 ? (
                    <Text style={styles.timetableEmpty}>本周无课</Text>
                  ) : (
                    WEEKDAY_LABELS.map((label, idx) => {
                      const dayNum = idx + 1;
                      const daySessions = weekVisibleSessions.filter((s) => s.weekday === dayNum);
                      const isToday = dayNum === overview.weekday;
                      return (
                        <View
                          key={label}
                          style={[styles.weekDayBlock, idx > 0 && styles.timetableSessionDivider]}
                        >
                          <View style={styles.weekDayHeader}>
                            <Text style={[styles.weekDayLabel, isToday && styles.weekDayLabelToday]}>
                              {label}
                            </Text>
                            {isToday ? (
                              <View style={styles.todayBadge}>
                                <Text style={styles.todayBadgeText}>今天</Text>
                              </View>
                            ) : null}
                          </View>
                          {daySessions.length === 0 ? (
                            <Text style={styles.weekDayEmpty}>无排课</Text>
                          ) : (
                            daySessions.map((session, sIdx) => {
                              const roomText = (session.room ?? '').trim();
                              return (
                                <View
                                  key={`${dayNum}-${session.courseCode}-${session.period_start}-${sIdx}`}
                                  style={sIdx > 0 ? styles.weekSessionGap : undefined}
                                >
                                  <View style={styles.weekCompactRow}>
                                    <Text style={styles.weekCompactPeriod} numberOfLines={1}>
                                      {formatPeriodLabel(session)}
                                    </Text>
                                    <Text
                                      style={styles.weekCompactCourse}
                                      numberOfLines={1}
                                      ellipsizeMode="tail"
                                    >
                                      {session.name}
                                    </Text>
                                    {roomText ? (
                                      <Text
                                        style={styles.weekCompactRoom}
                                        numberOfLines={1}
                                        ellipsizeMode="tail"
                                      >
                                        {roomText}
                                      </Text>
                                    ) : null}
                                  </View>
                                </View>
                              );
                            })
                          )}
                        </View>
                      );
                    })
                  )}
                </View>
              )}
            </View>
          </View>

          <View style={styles.section}>
            <SecTitle title="近期考试" meta="待考" />
            <View style={styles.card}>
              {exams.length === 0 ? (
                <Text style={styles.emptyCardText}>近期暂无待考安排</Text>
              ) : (
                <View>
                  {exams.map((exam, idx) => {
                    const countdown = formatExamCountdown(exam.daysLeft);
                    const isFirst = idx === 0;
                    const isLast = idx === exams.length - 1;
                    return (
                      <View
                        key={`${exam.courseName}-${exam.timeText}-${idx}`}
                        style={[
                          styles.examRow,
                          isFirst && styles.listRowFirst,
                          isLast && styles.listRowLast,
                          !isFirst && styles.rowDividerTop,
                        ]}
                      >
                        <View style={styles.examTopLine}>
                          <Text style={styles.examCourse}>{exam.courseName}</Text>
                          <Text style={styles.examTime}>{exam.timeText}</Text>
                        </View>
                        <View style={styles.examBottomLine}>
                          <Text style={styles.examRoom}>{exam.room || '教室待定'}</Text>
                          <Text
                            style={[
                              styles.examCountdown,
                              countdown.isUrgent && styles.examCountdownUrgent,
                              countdown.isEnded && styles.examCountdownEnded,
                            ]}
                          >
                            {countdown.text}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </View>

          <View testID="today-notices-section" style={styles.section}>
            <SecTitle title="校园通知" meta={`${notices.length} 条`} />
            <View style={styles.card}>
              {notices.length === 0 ? (
                <Text style={styles.emptyCardText}>暂无最新通知</Text>
              ) : (
                <View>
                  {notices.map((notice, idx) => {
                    const isFirst = idx === 0;
                    const isLast = idx === notices.length - 1;
                    const meta = [notice.source, notice.published].filter(Boolean).join(' · ');
                    return (
                      <ScalePressable
                        key={notice.id}
                        testID={`today-notice-${idx}`}
                        accessibilityRole="button"
                        accessibilityLabel={notice.title}
                        onPress={() =>
                          navigation.navigate('notice_detail', { noticeId: notice.id })
                        }
                        style={[
                          styles.noticeRow,
                          isFirst && styles.listRowFirst,
                          isLast && styles.listRowLast,
                          !isFirst && styles.rowDividerTop,
                        ]}
                        contentStyle={styles.noticeRowInner}
                      >
                        <View style={styles.noticeTextCol}>
                          <Text numberOfLines={2} style={styles.noticeTitle}>
                            {notice.title}
                          </Text>
                          {meta ? <Text style={styles.noticeMeta}>{meta}</Text> : null}
                        </View>
                        <Ionicons
                          name="chevron-forward"
                          size={16}
                          color={colors.textMuted}
                        />
                      </ScalePressable>
                    );
                  })}
                </View>
              )}
            </View>
          </View>
        </ScrollView>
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingTop: 16,
    paddingHorizontal: 18,
    paddingBottom: 8,
    gap: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  sealBox: {
    width: 22,
    height: 22,
    borderRadius: 2,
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
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 0.18,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  topBarRight: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    flexShrink: 0,
  },
  dateText: {
    fontSize: 12,
    letterSpacing: 0.24,
    color: colors.textMuted,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 2,
    paddingBottom: 88,
  },
  studentLine: {
    paddingTop: 4,
    paddingBottom: 2,
    alignSelf: 'flex-start',
  },
  studentLinePressed: {
    opacity: 0.7,
  },
  studentLineText: {
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
  },
  hero: {
    paddingTop: 10,
    paddingBottom: 4,
    marginBottom: 0,
  },
  heroTitle: {
    fontFamily: fontFamilies.serif,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: colors.textPrimary,
  },
  heroTitleNum: {
    color: colors.brandSeal,
  },
  heroSub: {
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textSecondary,
    marginTop: 6,
  },
  sessionList: {
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  sessionRow: {
    paddingVertical: 9,
  },
  sessionLine: {
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textPrimary,
  },
  sessionPeriod: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.brandInk,
  },
  sessionName: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  sessionMeta: {
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
  },
  rowDividerTop: {
    borderTopWidth: 1,
    borderTopColor: '#E9EBE6',
  },
  listRowFirst: {
    paddingTop: 0,
  },
  listRowLast: {
    paddingBottom: 0,
  },
  section: {
    marginTop: 0,
  },
  secHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 22,
    marginBottom: 10,
  },
  secSquare: {
    width: 6,
    height: 6,
    borderRadius: radius.dot,
    backgroundColor: colors.brandSeal,
    transform: [{ translateY: -1 }],
  },
  secTitle: {
    ...font.serifSection,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  secMeta: {
    marginLeft: 'auto',
    fontSize: 12,
    color: colors.textMuted,
  },
  card: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    padding: 16,
    ...shadows.card,
  },
  timetableSessions: {
    gap: 10,
  },
  timetableSessionDivider: {
    borderTopWidth: 1,
    borderTopColor: '#E9EBE6',
    paddingTop: 10,
  },
  timetableSessionTitle: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textPrimary,
  },
  timetablePeriod: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.brandInk,
  },
  timetableCourseName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  timetableSessionMeta: {
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
    marginTop: 2,
  },
  timetableEmpty: {
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.textMuted,
  },
  emptyCardText: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.textMuted,
  },
  examRow: {
    paddingVertical: 10,
  },
  examTopLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  examCourse: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 21,
    color: colors.textPrimary,
  },
  examTime: {
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  examBottomLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 4,
  },
  examRoom: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
  },
  examCountdown: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '400',
    color: colors.textMuted,
    flexShrink: 0,
  },
  examCountdownUrgent: {
    color: colors.brandSeal,
    fontWeight: '600',
  },
  examCountdownEnded: {
    color: colors.textMuted,
    fontWeight: '400',
  },
  quickEntryRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  quickEntryFlex: {
    flex: 1,
  },
  quickEntryBtn: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    ...shadows.card,
  },
  quickEntryContent: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 3,
    width: '100%',
  },
  quickEntryPressed: {
    backgroundColor: colors.bgSubtle,
  },
  quickEntryInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickEntryTitle: {
    fontFamily: fontFamilies.serif,
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  quickEntrySub: {
    fontSize: 12,
    color: colors.textMuted,
  },
  diffDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.brandSeal,
  },
  secHeaderWithToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 22,
    marginBottom: 10,
  },
  secHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    flexShrink: 1,
  },
  secMetaInline: {
    fontSize: 12,
    color: colors.textMuted,
  },
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: colors.bgSubtle,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.pill,
    padding: 2,
    gap: 2,
  },
  modePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  modePillActive: {
    backgroundColor: colors.brandSeal,
  },
  modePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  modePillTextActive: {
    color: colors.textInverse,
  },
  weekGroups: {
    gap: 8,
  },
  weekDayBlock: {
    gap: 4,
  },
  weekDayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  weekDayLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  weekDayLabelToday: {
    color: colors.brandSeal,
  },
  todayBadge: {
    backgroundColor: colors.brandInkSoft,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
  },
  todayBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.brandSeal,
  },
  weekDayEmpty: {
    fontSize: 12,
    color: colors.textMuted,
  },
  weekCompactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 3,
  },
  weekCompactPeriod: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    color: colors.textSecondary,
    flexShrink: 0,
  },
  weekCompactCourse: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    color: colors.textPrimary,
  },
  weekCompactRoom: {
    fontSize: 11.5,
    color: colors.textSecondary,
    flexShrink: 0,
    maxWidth: 110,
    textAlign: 'right',
  },
  weekSessionGap: {
    marginTop: 6,
  },
  noticeRow: {
    paddingVertical: 11,
  },
  noticeRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  noticeTextCol: {
    flex: 1,
    gap: 3,
  },
  noticeTitle: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  noticeMeta: {
    fontSize: 12,
    color: colors.textMuted,
  },
});
