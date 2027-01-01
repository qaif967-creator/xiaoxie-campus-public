import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useHeaderTopPad } from '../navigation/useScreenSafeArea';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, layout, radius, space } from '../theme/tokens';

interface PlaceholderLayoutProps {
  testID: string;
  title: string;
  description: string;
}

function PlaceholderLayout({ testID, title, description }: PlaceholderLayoutProps) {
  const navigation = useNavigation();
  const headerTopPad = useHeaderTopPad(16);

  return (
    <View testID={testID} style={styles.outer}>
      <View style={styles.column}>
        <View style={[styles.header, { paddingTop: headerTopPad }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回"
            onPress={() => navigation.goBack()}
            style={({ pressed }) => [styles.backButton, pressed && styles.backPressed]}
          >
            <Ionicons name="chevron-back" size={18} color={colors.brandInk} />
            <Text style={styles.backText}>返回</Text>
          </Pressable>
          <Text style={styles.pageTitle}>{title}</Text>
        </View>

        <View style={styles.body}>
          <Text style={styles.description}>{description}</Text>
        </View>
      </View>
    </View>
  );
}

export function OfficialLinkScreen() {
  return (
    <PlaceholderLayout
      testID="screen-official-link"
      title="原文链接"
      description="请使用系统浏览器打开学校官网查看原文。"
    />
  );
}

export function LibraryDocScreen() {
  return (
    <PlaceholderLayout
      testID="screen-library-doc"
      title="文档详情"
      description="请从资料库进入制度正文查看详细内容。"
    />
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
    gap: space[3],
    paddingHorizontal: space[4],
    paddingTop: 16,
    paddingBottom: space[3],
    borderBottomWidth: 1,
    borderBottomColor: colors.borderHairline,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: space[2],
    paddingVertical: 6,
    borderRadius: radius.control,
    minHeight: 40,
  },
  backPressed: {
    backgroundColor: colors.bgSubtle,
  },
  backText: {
    ...font.button,
    color: colors.brandInk,
  },
  pageTitle: {
    ...font.pageTitle,
    color: colors.textPrimary,
  },
  body: {
    paddingHorizontal: space[4],
    paddingTop: space[5],
  },
  description: {
    ...font.body,
    color: colors.textSecondary,
  },
});
