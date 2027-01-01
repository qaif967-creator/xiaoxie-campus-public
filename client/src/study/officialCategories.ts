export const CATEGORY_ORDER = [
  '学籍管理',
  '学位授予',
  '考试与成绩',
  '奖惩与纪律',
  '奖助推荐',
  '教学培养',
  '其他',
] as const;

export type OfficialCategory = (typeof CATEGORY_ORDER)[number];

const CATEGORY_RULES: ReadonlyArray<{
  category: OfficialCategory;
  pattern: RegExp;
}> = [
  { category: '奖惩与纪律', pattern: /(违规|处分|作假)/ },
  { category: '学位授予', pattern: /(学位|学士|毕业论文|学位论文)/ },
  { category: '学籍管理', pattern: /(学籍|转学|转专业|辅修|微专业)/ },
  { category: '考试与成绩', pattern: /(考试|成绩|以考代修)/ },
  { category: '奖助推荐', pattern: /(推荐优秀|免试|奖助|奖学金)/ },
  {
    category: '教学培养',
    pattern: /(选课|教材|实习|实验|专业建设|课程|教学|听课|文化素质|第二课堂|交流学习|一流本科)/,
  },
];

/** 按标题关键词优先级将官方制度归类；未命中时归入「其他」 */
export function categorizeOfficialDoc(title: string): OfficialCategory {
  const normalized = typeof title === 'string' ? title.trim() : '';
  if (!normalized) {
    return '其他';
  }
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(normalized)) {
      return rule.category;
    }
  }
  return '其他';
}

/** 按 CATEGORY_ORDER 顺序分组，仅返回非空分组并保留组内原顺序 */
export function groupOfficialDocs<T extends { id: number | string; title: string }>(
  docs: T[],
): Array<{ category: OfficialCategory; docs: T[] }> {
  const buckets = new Map<OfficialCategory, T[]>();
  for (const category of CATEGORY_ORDER) {
    buckets.set(category, []);
  }
  for (const doc of docs) {
    const category = categorizeOfficialDoc(doc.title);
    const list = buckets.get(category);
    if (list) {
      list.push(doc);
    }
  }
  const groups: Array<{ category: OfficialCategory; docs: T[] }> = [];
  for (const category of CATEGORY_ORDER) {
    const list = buckets.get(category) ?? [];
    if (list.length > 0) {
      groups.push({ category, docs: list });
    }
  }
  return groups;
}
