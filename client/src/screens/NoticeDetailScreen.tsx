import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScalePressable } from '../components/Motion';
import { getNoticeById } from '../data/campusData';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { useHeaderTopPad } from '../navigation/useScreenSafeArea';
import { extractReadableNoticeTextFromHtml } from '../study/docPresentation';
import { colors, font, layout, radius, shadows, space } from '../theme/tokens';

const SERIF_FONT = Platform.select({
  web: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif',
  ios: 'Songti SC',
  android: 'serif',
  default: 'serif',
});

const fetchedNoticeContentCache = new Map<string, string>();

function isSectionHeading(paragraph: string): boolean {
  return (
    paragraph.length <= 28 &&
    /^(?:[一二三四五六七八九十]+、|第[一二三四五六七八九十]+[章节条款])/.test(paragraph)
  );
}

export function NoticeDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'notice_detail'>>();
  const { noticeId } = route.params ?? { noticeId: '' };
  const headerTopPad = useHeaderTopPad(12);

  const notice = useMemo(() => getNoticeById(noticeId), [noticeId]);
  const [fetchedBody, setFetchedBody] = useState<string>('');
  const [fetchingBody, setFetchingBody] = useState<boolean>(false);

  useEffect(() => {
    const url = notice?.url ?? '';
    const localBody = (notice?.content || notice?.summary || '').trim();
    if (!url || !/^https?:\/\//i.test(url) || localBody.length >= 160) {
      setFetchedBody('');
      setFetchingBody(false);
      return;
    }
    const cached = fetchedNoticeContentCache.get(url);
    if (cached) {
      setFetchedBody(cached);
      setFetchingBody(false);
      return;
    }
    let cancelled = false;
    setFetchingBody(true);
    fetch(url)
      .then((res) => (res.ok ? res.text() : ''))
      .then((html) => {
        if (cancelled) return;
        const extracted = extractReadableNoticeTextFromHtml(html);
        if (extracted.length > localBody.length) {
          fetchedNoticeContentCache.set(url, extracted);
          setFetchedBody(extracted);
        }
      })
      .catch(() => {
        // 离线或校内网不可达时保留本地摘要/正文
      })
      .finally(() => {
        if (!cancelled) setFetchingBody(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notice]);

  const effectiveContent = fetchedBody || notice?.content || notice?.summary || '';

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('MainTabs', { screen: 'schedule' });
    }
  };

  const handleAskAssistant = () => {
    if (!notice) return;
    const body = effectiveContent.trim();
    const prompt = body
      ? `请结合以下原文帮我简明解读这条校园通知，不要使用星号或井号等 Markdown 符号：\n标题：${notice.title}\n内容：${body}`
      : `请简明解读这条校园通知：${notice.title}`;
    navigation.navigate('MainTabs', {
      screen: 'assistant',
      params: { autoPrompt: prompt, nonce: Date.now() },
    });
  };

  const handleOpenUrl = () => {
    if (!notice?.url || !/^https?:\/\//i.test(notice.url)) return;
    void Linking.openURL(notice.url).catch(() => {
      // 忽略系统无法打开链接的情况
    });
  };

  const paragraphs = useMemo(() => {
    const raw = effectiveContent.trim();
    if (!raw) return [];
    return raw.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  }, [effectiveContent]);

  const metaParts = notice
    ? [notice.source, notice.published, notice.category].filter(Boolean)
    : [];

  return (
    <View testID="screen-notice-detail" style={styles.outer}>
      <View style={styles.column}>
        <View style={[styles.header, { paddingTop: headerTopPad }]}>
          <ScalePressable
            testID="notice-detail-back"
            accessibilityRole="button"
            accessibilityLabel="返回"
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={handleBack}
            style={styles.backBtn}
            pressedStyle={styles.pressed}
          >
            <Ionicons name="chevron-back" size={20} color={colors.brandInk} />
            <Text style={styles.backText}>返回</Text>
          </ScalePressable>
          <Text style={styles.headerTitle}>通知详情</Text>
          <View style={styles.headerRightSpacer} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {!notice ? (
            <View style={styles.card}>
              <Text style={styles.emptyText}>未找到该通知内容</Text>
            </View>
          ) : (
            <>
              <View style={styles.card}>
                <Text selectable style={styles.docTitle}>
                  {notice.title}
                </Text>
                <View style={styles.metaRow}>
                  {metaParts.length > 0 ? (
                    <Text style={styles.docMeta}>{metaParts.join(' · ')}</Text>
                  ) : null}
                  {notice.isDemo ? (
                    <View style={styles.demoBadge}>
                      <Text style={styles.demoBadgeText}>摘要示例</Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <View style={styles.bodyCard}>
                {fetchingBody ? (
                  <View style={styles.fetchingRow}>
                    <ActivityIndicator size="small" color={colors.brandSeal} />
                    <Text style={styles.fetchingText}>正在拉取原文正文…</Text>
                  </View>
                ) : null}
                {paragraphs.length === 0 ? (
                  <Text style={styles.emptyText}>暂无正文内容</Text>
                ) : (
                  paragraphs.map((p, idx) => (
                    <Text
                      key={idx}
                      selectable
                      style={[
                        isSectionHeading(p) ? styles.sectionHeading : styles.bodyText,
                        idx > 0 && styles.paragraphGap,
                      ]}
                    >
                      {p}
                    </Text>
                  ))
                )}
              </View>

              <View style={styles.actionRow}>
                <ScalePressable
                  testID="notice-detail-ask"
                  accessibilityRole="button"
                  accessibilityLabel="让小獬解读"
                  onPress={handleAskAssistant}
                  containerStyle={styles.flex1}
                  style={styles.primaryBtn}
                >
                  <Text style={styles.primaryBtnText}>让小獬解读</Text>
                </ScalePressable>
                {notice.url ? (
                  <ScalePressable
                    testID="notice-detail-open-url"
                    accessibilityRole="link"
                    accessibilityLabel="打开原文链接"
                    onPress={handleOpenUrl}
                    containerStyle={styles.flex1}
                    style={styles.secondaryBtn}
                  >
                    <Text style={styles.secondaryBtnText}>打开原文链接</Text>
                  </ScalePressable>
                ) : null}
              </View>
            </>
          )}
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space[3],
    paddingTop: 12,
    paddingBottom: space[2],
    borderBottomWidth: 1,
    borderBottomColor: colors.borderHairline,
    backgroundColor: colors.bgSurface,
  },
  backBtn: {
    minWidth: 64,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: space[1],
  },
  backText: {
    ...font.button,
    color: colors.brandInk,
  },
  headerTitle: {
    ...font.sectionTitle,
    fontFamily: SERIF_FONT,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  headerRightSpacer: {
    minWidth: 64,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: space[4],
    paddingTop: space[3],
    paddingBottom: space[6],
    gap: space[3],
  },
  card: {
    backgroundColor: colors.bgSurface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    padding: space[4],
    gap: 8,
    ...shadows.card,
  },
  docTitle: {
    fontFamily: SERIF_FONT,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  docMeta: {
    fontSize: 12.5,
    color: colors.textMuted,
  },
  demoBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSubtle,
    borderWidth: 1,
    borderColor: '#E5E7E1',
  },
  demoBadgeText: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  fetchingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  fetchingText: {
    fontSize: 12.5,
    color: colors.textMuted,
  },
  sectionHeading: {
    fontFamily: SERIF_FONT,
    fontSize: 15.5,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.brandInk,
  },
  bodyCard: {
    backgroundColor: colors.bgSurface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    padding: space[4],
    ...shadows.card,
  },
  bodyText: {
    fontSize: 15,
    lineHeight: 25,
    color: colors.textPrimary,
  },
  paragraphGap: {
    marginTop: 12,
  },
  emptyText: {
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
    paddingVertical: 16,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flex1: {
    flex: 1,
  },
  primaryBtn: {
    minHeight: 44,
    borderRadius: radius.control,
    backgroundColor: colors.brandSeal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textInverse,
  },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: radius.control,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.brandInk,
  },
  pressed: {
    opacity: 0.72,
  },
});
