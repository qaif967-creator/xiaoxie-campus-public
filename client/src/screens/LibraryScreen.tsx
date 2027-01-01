import { useMemo, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RotatingChevron } from '../components/Motion';
import { UnifiedTopBar } from '../components/UnifiedTopBar';
import { getPackTables } from '../data/campusData';
import { SETTINGS_ROUTE_NAME } from '../navigation/navConfig';
import type { MainTabParamList, RootStackParamList } from '../navigation/RootNavigator';
import { groupOfficialDocs, type OfficialCategory } from '../study/officialCategories';
import { colors, font, layout, radius, shadows, space } from '../theme/tokens';

type LibraryNavProp = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'library'>,
  NativeStackNavigationProp<RootStackParamList>
>;

export function LibraryScreen() {
  const navigation = useNavigation<LibraryNavProp>();
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const [servicesExpanded, setServicesExpanded] = useState(false);

  const official = useMemo(() => getPackTables().official, []);
  const kbDocs = official.documents;
  const kbServices = official.campus_services;
  const docGroups = useMemo(() => groupOfficialDocs(kbDocs), [kbDocs]);

  const toggleCategory = (category: OfficialCategory) => {
    setExpandedCategories((prev) => ({
      ...prev,
      [category]: !prev[category],
    }));
  };

  const handleOpenServiceUrl = (rawUrl?: string | null) => {
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return;
    void Linking.openURL(rawUrl).catch(() => {
      // 忽略系统无法打开链接的情况
    });
  };

  return (
    <View testID="screen-library" style={styles.outer}>
      <View style={styles.column}>
        <UnifiedTopBar onPressSettings={() => navigation.navigate(SETTINGS_ROUTE_NAME)} />

        <ScrollView
          testID="library-public-scroll"
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          removeClippedSubviews={false}
          overScrollMode="never"
        >
          <View testID="library-section-services">
            <View style={styles.sectionHeaderRow}>
              <View style={styles.secTitleRow}>
                <View style={styles.secDot} />
                <Text style={styles.sectionHeaderText}>校园服务</Text>
              </View>
            </View>

            <View style={styles.groupCard}>
              <Pressable
                testID="kb-group-services"
                accessibilityRole="button"
                accessibilityLabel={`校园服务 · ${kbServices.length} 个`}
                accessibilityState={{ expanded: servicesExpanded }}
                onPress={() => setServicesExpanded((v) => !v)}
                style={({ pressed }) => [
                  styles.groupHeader,
                  servicesExpanded && styles.rowDivider,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.groupHeaderLeft}>
                  <View style={styles.groupSealDot} />
                  <Text style={styles.groupTitle}>常用办事与官方入口</Text>
                </View>
                <View style={styles.groupHeaderRight}>
                  <Text style={styles.groupCount}>{`${kbServices.length} 个`}</Text>
                  <RotatingChevron expanded={servicesExpanded} />
                </View>
              </Pressable>
              {servicesExpanded ? (
                <View style={styles.groupBody}>
                  {kbServices.map((svc, idx) => (
                    <Pressable
                      key={String(svc.id)}
                      testID={`kb-service-${idx}`}
                      accessibilityRole={svc.entry_url ? 'link' : 'text'}
                      onPress={() => handleOpenServiceUrl(svc.entry_url)}
                      style={({ pressed }) => [
                        styles.kbRow,
                        idx < kbServices.length - 1 && styles.rowDivider,
                        pressed && svc.entry_url ? styles.pressed : undefined,
                      ]}
                    >
                      <View style={styles.kbRowTop}>
                        <Text style={[styles.kbRowTitle, styles.flex1]}>{svc.name}</Text>
                        {svc.category ? (
                          <Text style={styles.kbServiceCategory}>{svc.category}</Text>
                        ) : null}
                      </View>
                      {svc.description ? (
                        <Text style={styles.kbSnippet}>{svc.description}</Text>
                      ) : null}
                      {svc.entry_url ? (
                        <Text selectable style={styles.kbServiceUrl}>
                          {svc.entry_url}
                        </Text>
                      ) : null}
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          </View>

          <View testID="library-section-categories" style={styles.categoriesBlock}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.secTitleRow}>
                <View style={styles.secDot} />
                <Text style={styles.sectionHeaderText}>制度分类</Text>
              </View>
              <Text style={styles.sectionCount}>
                {`${docGroups.length} 类 · 共 ${kbDocs.length} 篇`}
              </Text>
            </View>

            {docGroups.map((group) => {
              const isExpanded = Boolean(expandedCategories[group.category]);
              return (
                <View key={group.category} style={styles.groupCard}>
                  <Pressable
                    testID={`kb-group-${group.category}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${group.category} · ${group.docs.length} 篇`}
                    accessibilityState={{ expanded: isExpanded }}
                    onPress={() => toggleCategory(group.category)}
                    style={({ pressed }) => [
                      styles.groupHeader,
                      isExpanded && styles.rowDivider,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.groupHeaderLeft}>
                      <View style={styles.groupSealDot} />
                      <Text style={styles.groupTitle}>{group.category}</Text>
                    </View>
                    <View style={styles.groupHeaderRight}>
                      <Text style={styles.groupCount}>{`${group.docs.length} 篇`}</Text>
                      <RotatingChevron expanded={isExpanded} />
                    </View>
                  </Pressable>
                  {isExpanded ? (
                    <View style={styles.groupBody}>
                      {group.docs.map((doc, idx) => {
                        const meta = [doc.issuer, doc.published].filter(Boolean).join(' · ');
                        return (
                          <Pressable
                            key={String(doc.id)}
                            testID={`kb-doc-${doc.id}`}
                            accessibilityRole="button"
                            accessibilityLabel={doc.title}
                            onPress={() =>
                              navigation.navigate('library_doc', {
                                docId: String(doc.id),
                                title: doc.title,
                              })
                            }
                            style={({ pressed }) => [
                              styles.kbRow,
                              idx < group.docs.length - 1 && styles.rowDivider,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={styles.kbRowTitle}>{doc.title}</Text>
                            {meta ? <Text style={styles.kbMeta}>{meta}</Text> : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              );
            })}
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
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    backgroundColor: colors.bgPage,
  },
  searchWrapper: {
    paddingHorizontal: space[4],
    paddingTop: space[3],
    paddingBottom: space[2],
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radius.control,
    paddingHorizontal: space[3],
    minHeight: 44,
    ...shadows.card,
  },
  searchInput: {
    flex: 1,
    ...font.body,
    color: colors.textPrimary,
    paddingVertical: 10,
  },
  clearBtn: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: space[4],
    paddingTop: space[2],
    paddingBottom: space[6],
    gap: space[3],
  },
  searchResultsBlock: {
    gap: space[2],
  },
  subResultSection: {
    marginTop: space[2],
    gap: space[2],
  },
  subSectionLabel: {
    ...font.caption,
    fontWeight: '600',
    color: colors.textSecondary,
    paddingLeft: 2,
  },
  synonymHint: {
    ...font.caption,
    color: colors.brandSeal,
    paddingLeft: 2,
  },
  emptyCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radius.card,
    paddingVertical: space[5],
    paddingHorizontal: space[4],
    alignItems: 'center',
    ...shadows.card,
  },
  emptyText: {
    ...font.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  categoriesBlock: {
    marginTop: space[2],
    gap: space[2],
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: space[1],
  },
  secTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  secDot: {
    width: 6,
    height: 14,
    borderRadius: radius.dot,
    backgroundColor: colors.brandSeal,
  },
  sectionHeaderText: {
    ...font.sectionTitle,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  sectionCount: {
    ...font.caption,
    color: colors.textMuted,
  },
  groupCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radius.card,
    overflow: 'hidden',
    ...shadows.card,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space[4],
    minHeight: 50,
  },
  groupHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    flex: 1,
  },
  groupSealDot: {
    width: 6,
    height: 6,
    borderRadius: radius.dot,
    backgroundColor: colors.brandSeal,
  },
  groupTitle: {
    ...font.body,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  groupHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
  },
  groupCount: {
    ...font.caption,
    color: colors.textMuted,
  },
  groupBody: {
    paddingHorizontal: 0,
  },
  kbRow: {
    paddingVertical: space[3],
    paddingHorizontal: space[4],
    gap: 4,
  },
  kbRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[2],
  },
  flex1: {
    flex: 1,
  },
  kbRowTitle: {
    ...font.body,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  kbMeta: {
    ...font.caption,
    color: colors.textMuted,
  },
  kbSnippet: {
    ...font.caption,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  kbServiceCategory: {
    ...font.caption,
    color: colors.brandInk,
    fontWeight: '600',
  },
  kbServiceUrl: {
    ...font.caption,
    color: colors.textMuted,
  },
  hitArticleNo: {
    ...font.caption,
    fontWeight: '700',
    color: colors.brandSeal,
  },
  matchBadge: {
    backgroundColor: colors.brandInkSoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.badge,
  },
  matchBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.brandInk,
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderHairline,
  },
  vectorFooter: {
    ...font.caption,
    color: colors.textMuted,
    textAlign: 'center',
    paddingTop: space[2],
  },
  pressed: {
    opacity: 0.72,
  },
});
