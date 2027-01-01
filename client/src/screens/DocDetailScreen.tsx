import { Fragment, useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScalePressable } from '../components/Motion';
import { getPackTables } from '../data/campusData';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { useHeaderTopPad } from '../navigation/useScreenSafeArea';
import { colors, font, layout, radius, shadows, space } from '../theme/tokens';

const SERIF_FONT = Platform.select({
  web: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif',
  ios: 'Songti SC',
  android: 'serif',
  default: 'serif',
});

function renderHighlightedText(text: string, keyword: string) {
  if (!keyword) {
    return text;
  }
  const parts = text.split(keyword);
  if (parts.length <= 1) {
    return text;
  }
  return parts.map((part, idx) => (
    <Fragment key={idx}>
      {part}
      {idx < parts.length - 1 ? <Text style={styles.highlight}>{keyword}</Text> : null}
    </Fragment>
  ));
}

export function DocDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'library_doc'>>();
  const { docId, title, keyword } = route.params ?? {};
  const headerTopPad = useHeaderTopPad(12);

  const trimmedKeyword = (keyword ?? '').trim();

  const { doc, chunks } = useMemo(() => {
    const official = getPackTables().official;
    if (!docId) {
      return { doc: undefined, chunks: [] };
    }
    const targetId = String(docId);
    const matchedDoc = official.documents.find((d) => String(d.id) === targetId);
    const matchedChunks = official.doc_chunks.filter((c) => String(c.document_id) === targetId);
    return { doc: matchedDoc, chunks: matchedChunks };
  }, [docId]);

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('MainTabs');
    }
  };

  const displayTitle = doc?.title ?? title ?? '制度详情';
  const docMeta = doc ? [doc.issuer, doc.published].filter(Boolean).join(' · ') : '';

  return (
    <View testID="screen-doc-detail" style={styles.outer}>
      <View style={styles.column}>
        <View style={[styles.header, { paddingTop: headerTopPad }]}>
          <ScalePressable
            testID="doc-detail-back"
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
          <Text style={styles.headerTitle}>制度详情</Text>
          <View style={styles.headerRightSpacer} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            <Text style={styles.docTitle}>{displayTitle}</Text>
            {docMeta ? <Text style={styles.docMeta}>{docMeta}</Text> : null}
            {trimmedKeyword.length > 0 ? (
              <Text testID="doc-detail-keyword" style={styles.keywordHint}>
                {`搜索关键词：${trimmedKeyword}`}
              </Text>
            ) : null}
          </View>

          <View style={styles.chunksCard}>
            {chunks.length === 0 ? (
              <Text testID="doc-detail-empty" style={styles.emptyText}>
                未找到该制度正文
              </Text>
            ) : (
              chunks.map((chunk, idx) => {
                const articleNo = chunk.article_no ? String(chunk.article_no).trim() : '';
                const chapter = chunk.chapter ? String(chunk.chapter).trim() : '';
                const hasHeading = articleNo.length > 0 || chapter.length > 0;
                return (
                  <View
                    key={String(chunk.id)}
                    style={[
                      styles.chunkRow,
                      idx < chunks.length - 1 && styles.rowDivider,
                    ]}
                  >
                    {hasHeading ? (
                      <View style={styles.chunkHeading}>
                        {articleNo.length > 0 ? (
                          <Text style={styles.articleNo}>{articleNo}</Text>
                        ) : null}
                        {chapter.length > 0 ? (
                          <Text style={styles.chapter}>{chapter}</Text>
                        ) : null}
                      </View>
                    ) : null}
                    <Text selectable style={styles.chunkText}>
                      {renderHighlightedText(chunk.text, trimmedKeyword)}
                    </Text>
                  </View>
                );
              })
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
    gap: space[2],
    ...shadows.card,
  },
  docTitle: {
    ...font.pageTitle,
    fontFamily: SERIF_FONT,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  docMeta: {
    ...font.caption,
    color: colors.textSecondary,
  },
  keywordHint: {
    ...font.caption,
    color: colors.brandSeal,
    fontWeight: '600',
    paddingTop: space[1],
  },
  chunksCard: {
    backgroundColor: colors.bgSurface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    paddingHorizontal: space[4],
    ...shadows.card,
  },
  chunkRow: {
    paddingVertical: space[3],
    gap: space[1],
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderHairline,
  },
  chunkHeading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: space[2],
  },
  articleNo: {
    ...font.caption,
    fontWeight: '700',
    color: colors.brandSeal,
  },
  chapter: {
    ...font.caption,
    color: colors.textSecondary,
  },
  chunkText: {
    ...font.cite,
    lineHeight: 24,
    color: colors.textPrimary,
  },
  highlight: {
    backgroundColor: '#FBF3E1',
    color: colors.brandSeal,
  },
  emptyText: {
    ...font.body,
    color: colors.textSecondary,
    paddingVertical: space[4],
  },
  pressed: {
    opacity: 0.85,
  },
});
