import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RotatingChevron, ScalePressable } from '../components/Motion';
import {
  getAvailableEmptyRoomBuildings,
  getCampusDataVersion,
  getEmptyRoomImportStatus,
  getEmptyRooms,
  getJwxtEmptyRoomsSyncError,
  getPeriodTimeRange,
  subscribeCampusData,
  type EmptyRoomDetailItem,
} from '../data/campusData';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { useHeaderTopPad } from '../navigation/useScreenSafeArea';
import { colors, fontFamilies, radius, shadows, space } from '../theme/tokens';
import { groupEmptyRoomsByFloor } from './emptyRoomsLayout';

const WEEKDAYS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' },
] as const;

const PERIOD_SLOTS = [
  { id: '1-2', label: '1-2节', start: 1, end: 2 },
  { id: '3-4', label: '3-4节', start: 3, end: 4 },
  { id: '5-6', label: '5-6节', start: 5, end: 6 },
  { id: '6-7', label: '6-7节', start: 6, end: 7 },
  { id: '7-8', label: '7-8节', start: 7, end: 8 },
  { id: '9-10', label: '9-10节', start: 9, end: 10 },
  { id: 'all', label: '全天', start: 1, end: 12 },
] as const;

export function EmptyRoomsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const headerTopPad = useHeaderTopPad(12);
  const [, setSyncTick] = useState(() => getCampusDataVersion());
  const syncTick = getCampusDataVersion();
  useEffect(() => subscribeCampusData(() => setSyncTick(getCampusDataVersion())), []);

  const allBuildings = useMemo(() => {
    void syncTick;
    return getAvailableEmptyRoomBuildings();
  }, [syncTick]);

  const campuses = useMemo(() => {
    const unique: string[] = [];
    for (const b of allBuildings) {
      const c = (b.campus || '').trim();
      if (c && !unique.includes(c)) unique.push(c);
    }
    return unique;
  }, [allBuildings]);

  const [selectedCampus, setSelectedCampus] = useState<string>(() => campuses[0] ?? '');

  useEffect(() => {
    if (campuses.length > 0 && (!selectedCampus || !campuses.includes(selectedCampus))) {
      setSelectedCampus(campuses[0]);
    }
  }, [campuses, selectedCampus]);

  const buildings = useMemo(() => {
    if (campuses.length < 2 || !selectedCampus) return allBuildings;
    const filtered = allBuildings.filter((b) => (b.campus || '').trim() === selectedCampus);
    return filtered.length > 0 ? filtered : allBuildings;
  }, [allBuildings, campuses.length, selectedCampus]);

  const todayWeekday = useMemo(() => {
    const js = new Date().getDay();
    return js === 0 ? 7 : js;
  }, []);

  const [selectedBuilding, setSelectedBuilding] = useState(
    () => buildings[0]?.canonicalName ?? '',
  );
  const [selectedWeekday, setSelectedWeekday] = useState(todayWeekday);
  const [selectedSlotId, setSelectedSlotId] = useState<(typeof PERIOD_SLOTS)[number]['id']>('1-2');
  const [selectedType, setSelectedType] = useState<string>('全部');
  const [expandedFloors, setExpandedFloors] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (
      buildings.length > 0 &&
      !buildings.some((b) => b.canonicalName === selectedBuilding)
    ) {
      setSelectedBuilding(buildings[0].canonicalName);
    }
  }, [buildings, selectedBuilding]);

  const slot = PERIOD_SLOTS.find((s) => s.id === selectedSlotId) ?? PERIOD_SLOTS[0];
  const importStatus = getEmptyRoomImportStatus();
  const syncError = getJwxtEmptyRoomsSyncError();
  const result = getEmptyRooms({
    building: selectedBuilding,
    weekday: selectedWeekday,
    periodStart: slot.start,
    periodEnd: slot.end,
  });

  const rawDetails: EmptyRoomDetailItem[] = useMemo(() => {
    if (!result.ok) return [];
    if (result.roomDetails && result.roomDetails.length > 0) return result.roomDetails;
    return result.rooms.map((roomNo) => ({ roomNo }));
  }, [result]);

  const roomTypes = useMemo(() => {
    const set = new Set<string>();
    for (const d of rawDetails) {
      if (d.roomType && d.roomType.trim()) set.add(d.roomType.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [rawDetails]);

  useEffect(() => {
    if (selectedType !== '全部' && !roomTypes.includes(selectedType)) {
      setSelectedType('全部');
    }
  }, [roomTypes, selectedType]);

  const filteredDetails = useMemo(() => {
    if (selectedType === '全部') return rawDetails;
    return rawDetails.filter((d) => (d.roomType || '').trim() === selectedType);
  }, [rawDetails, selectedType]);

  const floorGroups = useMemo(
    () => groupEmptyRoomsByFloor(filteredDetails, selectedBuilding),
    [filteredDetails, selectedBuilding],
  );

  // 教室总数超过 30 间时默认只展开前 2 层，防止满屏难以查看
  const defaultExpandMap = useMemo(() => {
    const collapseExcess = filteredDetails.length > 30;
    const map: Record<string, boolean> = {};
    floorGroups.forEach((g, idx) => {
      map[g.floorKey] = collapseExcess ? idx < 2 : true;
    });
    return map;
  }, [filteredDetails.length, floorGroups]);

  useEffect(() => {
    setExpandedFloors({});
  }, [selectedBuilding, selectedWeekday, selectedSlotId, selectedType]);

  const toggleFloor = (floorKey: string) => {
    setExpandedFloors((prev) => {
      const current = prev[floorKey] !== undefined ? prev[floorKey] : Boolean(defaultExpandMap[floorKey]);
      return { ...prev, [floorKey]: !current };
    });
  };

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('MainTabs', { screen: 'schedule' });
    }
  };

  return (
    <View testID="screen-empty-rooms" style={styles.outer}>
      <View style={styles.column}>
        <View style={[styles.header, { paddingTop: headerTopPad }]}>
          <ScalePressable
            testID="empty-rooms-back"
            accessibilityRole="button"
            accessibilityLabel="返回"
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={handleBack}
            style={styles.backBtn}
            pressedStyle={styles.backBtnPressed}
          >
            <Ionicons name="chevron-back" size={22} color={colors.brandSeal} />
          </ScalePressable>
          <Text style={styles.headerTitle}>自习空教室</Text>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.filterCard}>
            {campuses.length >= 2 ? (
              <>
                <Text style={styles.filterLabel}>校区</Text>
                <View style={styles.slotGrid}>
                  {campuses.map((campus) => {
                    const active = selectedCampus === campus;
                    return (
                      <ScalePressable
                        key={campus}
                        testID={`empty-room-campus-${campus}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setSelectedCampus(campus)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {campus}
                        </Text>
                      </ScalePressable>
                    );
                  })}
                </View>
              </>
            ) : null}

            <Text style={styles.filterLabel}>教学楼</Text>
            {buildings.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {buildings.map((b) => {
                  const active = selectedBuilding === b.canonicalName;
                  const label =
                    campuses.length >= 2 ? b.canonicalName : b.displayLabel;
                  return (
                    <ScalePressable
                      key={`${b.campus}-${b.roomPrefix}-${b.canonicalName}`}
                      testID={`empty-room-building-${b.roomPrefix}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setSelectedBuilding(b.canonicalName)}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {label}
                      </Text>
                    </ScalePressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text style={styles.emptySub}>同步教务后自动显示学校真实教学楼</Text>
            )}

            <Text style={styles.filterLabel}>星期</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {WEEKDAYS.map((w) => {
                const active = selectedWeekday === w.value;
                return (
                  <ScalePressable
                    key={w.value}
                    testID={`empty-room-day-${w.value}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setSelectedWeekday(w.value)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {w.label}
                    </Text>
                  </ScalePressable>
                );
              })}
            </ScrollView>

            <Text style={styles.filterLabel}>节次</Text>
            <View style={styles.slotGrid}>
              {PERIOD_SLOTS.map((s) => {
                const active = selectedSlotId === s.id;
                const startRange = s.id !== 'all' ? getPeriodTimeRange(s.start) : null;
                const endRange = s.id !== 'all' ? getPeriodTimeRange(s.end) : null;
                const timeHint =
                  startRange && endRange ? `${startRange.start}-${endRange.end}` : '';
                return (
                  <ScalePressable
                    key={s.id}
                    testID={`empty-room-slot-${s.id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setSelectedSlotId(s.id)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {s.label}
                    </Text>
                    {timeHint ? (
                      <Text style={[styles.chipSubText, active && styles.chipSubTextActive]}>
                        {timeHint}
                      </Text>
                    ) : null}
                  </ScalePressable>
                );
              })}
            </View>

            {roomTypes.length > 1 ? (
              <>
                <Text style={styles.filterLabel}>教室类型</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipRow}
                >
                  {['全部', ...roomTypes].map((rt) => {
                    const active = selectedType === rt;
                    return (
                      <ScalePressable
                        key={rt}
                        testID={`empty-room-type-${rt}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setSelectedType(rt)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {rt}
                        </Text>
                      </ScalePressable>
                    );
                  })}
                </ScrollView>
              </>
            ) : null}
          </View>

          <View testID="empty-rooms-result" style={styles.resultCard}>
            <View style={styles.resultHeader}>
              <Text style={styles.resultTitle}>
                {[selectedBuilding, WEEKDAYS[selectedWeekday - 1]?.label ?? '', slot.label]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {filteredDetails.length > 0 ? (
                <Text style={styles.syncStamp}>{`${filteredDetails.length} 间空房`}</Text>
              ) : importStatus.lastImportAt ? (
                <Text style={styles.syncStamp}>
                  {`${importStatus.lastImportAt.slice(5, 16).replace('T', ' ')}`}
                </Text>
              ) : null}
            </View>

            {!importStatus.imported || (result.ok && result.status === 'not_imported') ? (
              <View style={styles.emptyBox}>
                <Ionicons name="business-outline" size={24} color={colors.brandSeal} />
                <Text style={styles.emptyTitle}>暂未同步空教室</Text>
                <Text style={styles.emptySub}>
                  {syncError ? syncError : '登录教务后自动获取空闲教室'}
                </Text>
                <ScalePressable
                  testID="empty-rooms-go-sync"
                  accessibilityRole="button"
                  accessibilityLabel="去登录同步"
                  onPress={() => navigation.navigate('jwxt_login')}
                  style={styles.syncBtn}
                >
                  <Text style={styles.syncBtnText}>去登录同步</Text>
                </ScalePressable>
              </View>
            ) : floorGroups.length > 0 ? (
              <View style={styles.floorList}>
                {floorGroups.map((group) => {
                  const isExpanded =
                    expandedFloors[group.floorKey] !== undefined
                      ? expandedFloors[group.floorKey]
                      : Boolean(defaultExpandMap[group.floorKey]);
                  return (
                    <View
                      key={group.floorKey}
                      testID={`empty-room-floor-${group.floorKey}`}
                      style={styles.floorSection}
                    >
                      <ScalePressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isExpanded }}
                        onPress={() => toggleFloor(group.floorKey)}
                        style={styles.floorHeader}
                        contentStyle={styles.floorHeaderInner}
                      >
                        <View style={styles.floorTitleRow}>
                          <View style={styles.floorDot} />
                          <Text style={styles.floorTitle}>{group.floorKey}</Text>
                        </View>
                        <View style={styles.floorHeaderRight}>
                          <Text style={styles.floorCount}>{`${group.rooms.length} 间`}</Text>
                          <RotatingChevron expanded={isExpanded} size={15} />
                        </View>
                      </ScalePressable>
                      {isExpanded ? (
                        <View style={styles.roomGrid}>
                          {group.rooms.map((item) => {
                            const subParts: string[] = [];
                            if (typeof item.seats === 'number' && item.seats > 0) {
                              subParts.push(`${item.seats}座`);
                            }
                            if (selectedType === '全部' && item.roomType) {
                              const shortType = item.roomType.replace(/教室$/, '');
                              if (shortType) subParts.push(shortType);
                            }
                            const subText = subParts.join('·');
                            return (
                              <View key={item.roomNo} style={styles.roomTile}>
                                <Text numberOfLines={1} style={styles.roomTileTitle}>
                                  {item.shortLabel}
                                </Text>
                                {subText ? (
                                  <Text numberOfLines={1} style={styles.roomTileMeta}>
                                    {subText}
                                  </Text>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : (
              <Text style={styles.noneText}>当前筛选时段暂无空教室，可切换其他节次或教学楼看看。</Text>
            )}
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space[3],
    paddingBottom: space[3],
    backgroundColor: colors.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderHairline,
    gap: space[2],
  },
  backBtn: {
    width: 40,
    height: 40,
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
  scrollContent: {
    paddingHorizontal: space[4],
    paddingTop: space[4],
    paddingBottom: 40,
    gap: space[3],
  },
  filterCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    padding: space[4],
    gap: 10,
    ...shadows.card,
  },
  filterLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: 2,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  slotGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.bgPage,
    borderWidth: 1,
    borderColor: '#E5E7E1',
  },
  chipActive: {
    backgroundColor: colors.brandSeal,
    borderColor: colors.brandSeal,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  chipTextActive: {
    color: colors.textInverse,
  },
  chipSubText: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '500',
    color: colors.textMuted,
    marginTop: 1,
  },
  chipSubTextActive: {
    color: colors.textInverse,
    opacity: 0.85,
  },
  resultCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    padding: space[4],
    gap: 12,
    ...shadows.card,
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  resultTitle: {
    flex: 1,
    fontFamily: fontFamilies.serif,
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  syncStamp: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.brandSeal,
    flexShrink: 0,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 8,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  emptySub: {
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  syncBtn: {
    marginTop: 4,
    backgroundColor: colors.brandSeal,
    borderRadius: radius.control,
    paddingHorizontal: 20,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textInverse,
  },
  floorList: {
    gap: 10,
  },
  floorSection: {
    borderWidth: 1,
    borderColor: '#ECEEE9',
    borderRadius: radius.control,
    backgroundColor: colors.bgPage,
    overflow: 'hidden',
  },
  floorHeader: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  floorHeaderInner: {
    width: '100%',
    justifyContent: 'space-between',
  },
  floorTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  floorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.brandSeal,
  },
  floorTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  floorHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  floorCount: {
    fontSize: 12.5,
    color: colors.textMuted,
  },
  roomGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 10,
    paddingBottom: 10,
    paddingTop: 2,
  },
  roomTile: {
    width: '31%',
    minWidth: 88,
    flexGrow: 1,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.brandTintBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomTileTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.brandSeal,
  },
  roomTileMeta: {
    fontSize: 10.5,
    color: colors.textMuted,
    marginTop: 2,
  },
  noneText: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.textMuted,
  },
});
