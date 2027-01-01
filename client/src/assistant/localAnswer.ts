import {
  getCreditSummary,
  getEmptyRooms,
  getExams,
  getNotices,
  getPackTables,
  getSessionsForWeekday,
  getTextbookFeeSummary,
  getTodayOverview,
  getWeekTimetable,
  normalizeBuildingQuery,
  resolveBuilding,
  searchOfficialDocs,
  type CreditSummary,
  type ExamItem,
  type NoticeItem,
  type OfficialDocHit,
} from '../data/campusData';

export interface TimetableCardItem {
  weekdayText: string;
  periodText: string;
  name: string;
  teacher: string;
  room: string;
}

export type AssistantCard =
  | { type: 'credit'; summary: CreditSummary }
  | { type: 'timetable'; dayLabel: string; items: TimetableCardItem[] }
  | { type: 'exam'; items: ExamItem[] }
  | {
      type: 'empty_room';
      building: string;
      roomPrefix?: string;
      status?: 'not_imported';
      weekday: number;
      periodText: string;
      rooms: string[];
      lastImportAt: string | null;
    }
  | { type: 'notice'; items: NoticeItem[] }
  | { type: 'kb'; hits: OfficialDocHit[] }
  | { type: 'text'; content?: string };

export interface LocalAnswer {
  handled: boolean;
  text: string;
  card?: AssistantCard;
}

const WEEKDAY_LABELS: Record<number, string> = {
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
  7: '周日',
};

const WEEKDAY_TOKENS: Array<{ pattern: RegExp; day: number }> = [
  { pattern: /(?:周|星期|礼拜)一/, day: 1 },
  { pattern: /(?:周|星期|礼拜)二/, day: 2 },
  { pattern: /(?:周|星期|礼拜)三/, day: 3 },
  { pattern: /(?:周|星期|礼拜)四/, day: 4 },
  { pattern: /(?:周|星期|礼拜)五/, day: 5 },
  { pattern: /(?:周|星期|礼拜)六/, day: 6 },
  { pattern: /(?:周|星期|礼拜)(?:日|天)/, day: 7 },
];

const KB_CORE_TOPICS = ['转专业', '奖学金', '学籍', '选课'];

function shiftWeekday(baseWeekday: number, offsetDays: number): number {
  return (((baseWeekday - 1 + offsetDays) % 7) + 7) % 7 + 1;
}

function parseWeekday(question: string, todayWeekday: number): {
  weekday: number;
  dayLabel: string;
  matched: boolean;
} {
  if (question.includes('后天')) {
    const weekday = shiftWeekday(todayWeekday, 2);
    return { weekday, dayLabel: '后天', matched: true };
  }
  if (question.includes('明天')) {
    const weekday = shiftWeekday(todayWeekday, 1);
    return { weekday, dayLabel: '明天', matched: true };
  }
  if (question.includes('今天')) {
    return { weekday: todayWeekday, dayLabel: '今天', matched: true };
  }
  for (const token of WEEKDAY_TOKENS) {
    if (token.pattern.test(question)) {
      return {
        weekday: token.day,
        dayLabel: WEEKDAY_LABELS[token.day] ?? `周${token.day}`,
        matched: true,
      };
    }
  }
  return {
    weekday: todayWeekday,
    dayLabel: WEEKDAY_LABELS[todayWeekday] ?? '今天',
    matched: false,
  };
}

/** 仅识别「第N节」「N-M节」「上午/下午/晚上」等明确节次表达，避免把房号 301-305 或 3-4点 当节次 */
function parsePeriodRange(question: string): {
  periodStart: number;
  periodEnd: number;
  periodText: string;
} {
  const rangeMatch = question.match(/(\d{1,2})\s*[-~至到—]\s*(\d{1,2})\s*节/);
  if (rangeMatch && rangeMatch.index !== undefined) {
    const prev = rangeMatch.index > 0 ? question[rangeMatch.index - 1] : '';
    const next = question[rangeMatch.index + rangeMatch[0].length] ?? '';
    if (!/[0-9０-９]/.test(prev) && !/[0-9０-９]/.test(next)) {
      const rawStart = Math.max(1, Math.min(12, Number(rangeMatch[1])));
      const rawEnd = Math.max(1, Math.min(12, Number(rangeMatch[2])));
      const periodStart = Math.min(rawStart, rawEnd);
      const periodEnd = Math.max(rawStart, rawEnd);
      const periodText =
        periodStart === periodEnd ? `第${periodStart}节` : `${periodStart}-${periodEnd}节`;
      return { periodStart, periodEnd, periodText };
    }
  }

  const singleMatch = question.match(/(?:^|[^\d０-９])第?\s*(\d{1,2})\s*节/);
  if (singleMatch) {
    const p = Math.max(1, Math.min(12, Number(singleMatch[1])));
    return { periodStart: p, periodEnd: p, periodText: `第${p}节` };
  }

  if (question.includes('上午')) {
    return { periodStart: 1, periodEnd: 4, periodText: '上午（1-4节）' };
  }
  if (question.includes('下午')) {
    return { periodStart: 5, periodEnd: 8, periodText: '下午（5-8节）' };
  }
  if (question.includes('晚上') || question.includes('晚间')) {
    return { periodStart: 9, periodEnd: 12, periodText: '晚上（9-12节）' };
  }

  return { periodStart: 1, periodEnd: 12, periodText: '全天（1-12节）' };
}

function formatRecognizedBuilding(
  question: string,
  resolved: { canonicalName: string; roomPrefix: string },
): string {
  const q = normalizeBuildingQuery(question);
  const canonicalLower = normalizeBuildingQuery(resolved.canonicalName);
  const aliases = getPackTables()
    .official.building_aliases.filter(
      (row) => normalizeBuildingQuery(String(row.canonical_name ?? '')) === canonicalLower,
    )
    .map((row) => normalizeBuildingQuery(String(row.alias ?? '')))
    .filter((alias) => alias && alias !== canonicalLower && q.includes(alias))
    .sort((a, b) => b.length - a.length);
  return aliases.length > 0
    ? `${resolved.canonicalName}（${aliases[0]}）`
    : resolved.canonicalName;
}

function formatKnownBuildingAliases(): string {
  const grouped = new Map<string, Set<string>>();
  for (const row of getPackTables().official.building_aliases) {
    const canonical = String(row.canonical_name ?? '').trim();
    const alias = String(row.alias ?? '').trim();
    if (!canonical) continue;
    let set = grouped.get(canonical);
    if (!set) {
      set = new Set<string>();
      grouped.set(canonical, set);
    }
    if (alias && alias !== canonical) {
      set.add(alias);
    }
  }

  const parts: string[] = [];
  for (const [canonical, aliasSet] of grouped.entries()) {
    const aliasList = Array.from(aliasSet).slice(0, 3);
    parts.push(aliasList.length > 0 ? `${canonical}（${aliasList.join('/')}）` : canonical);
  }
  return parts.join('、');
}

function extractKbKeyword(question: string): string {
  const stripped = question
    .replace(
      /(西南政法大学|西政|我们学校|学校|请问|想问|查询|查一下|告诉我|有哪些|有什么|是什么|怎么|如何|关于|相关的|相关|规定|办法|制度|细则|政策|吗|呢|的|了|啊)/g,
      '',
    )
    .replace(/[？?。，,！!；;：:\s]/g, '')
    .trim();
  return stripped;
}

function formatDaysLeftText(daysLeft: number): string {
  if (daysLeft > 0) return `还有 ${daysLeft} 天`;
  if (daysLeft === 0) return '就在今天';
  return `已过去 ${Math.abs(daysLeft)} 天`;
}

/** 本地优先问答：所有数据均直接取自 campusData 同源已对账函数 */
export function answerLocal(question: string, todayIso?: string): LocalAnswer {
  const q = typeof question === 'string' ? question.trim() : '';
  if (!q) {
    return { handled: false, text: '' };
  }

  // a) 空教室查询（只由助手对话回答，无独立页面；未导入时绝不报出教室号）
  if (/空教室|空闲教室|没课的教室|自习教室/.test(q)) {
    const todayWeekday = getTodayOverview(todayIso).weekday;
    const { weekday } = parseWeekday(q, todayWeekday);
    const weekdayText = WEEKDAY_LABELS[weekday] ?? `周${weekday}`;
    const { periodStart, periodEnd, periodText } = parsePeriodRange(q);

    const resolved = resolveBuilding(q);
    if (!resolved) {
      const known = formatKnownBuildingAliases();
      return {
        handled: true,
        text: `暂未识别教学楼名称，可以说「三教/毓秀楼」等简称。当前已知楼栋与别名：${known}。`,
      };
    }

    const res = getEmptyRooms({
      building: resolved.canonicalName,
      weekday,
      periodStart,
      periodEnd,
    });

    if (!res.ok) {
      const known = formatKnownBuildingAliases();
      return {
        handled: true,
        text: `暂未识别教学楼名称，可以说「三教/毓秀楼」等简称。当前已知楼栋与别名：${known}。`,
      };
    }

    if (res.rooms.length === 0 && res.lastImportAt === null) {
      const recognized = formatRecognizedBuilding(q, resolved);
      return {
        handled: true,
        text: `已识别 ${recognized}（${weekdayText} ${periodText}）。本机尚未导入教务空教室数据，需先登录教务并完成同步后才能查询，暂时无法提供教室名单。`,
        card: {
          type: 'empty_room',
          building: res.building,
          roomPrefix: res.roomPrefix,
          status: 'not_imported',
          weekday: res.weekday,
          periodText,
          rooms: [],
          lastImportAt: null,
        },
      };
    }

    const text =
      res.rooms.length > 0
        ? `${res.building}（${weekdayText} ${periodText}）空教室：${res.rooms.join('、')}（数据更新于 ${res.lastImportAt}）。`
        : `${res.building}（${weekdayText} ${periodText}）暂无空教室记录（数据更新于 ${res.lastImportAt}）。`;

    return {
      handled: true,
      text,
      card: {
        type: 'empty_room',
        building: res.building,
        weekday: res.weekday,
        periodText,
        rooms: res.rooms,
        lastImportAt: res.lastImportAt,
      },
    };
  }

  // b) 课表查询
  if (
    q.includes('课表') ||
    q.includes('有哪些课') ||
    q.includes('有课吗') ||
    q.includes('几节课') ||
    (q.includes('课') &&
      /(今天|明天|后天|这周|本周|下周|周[一二三四五六日天]|星期[一二三四五六日天]|周几)/.test(
        q,
      ))
  ) {
    const isWholeWeek =
      q.includes('这周') ||
      q.includes('本周') ||
      q.includes('下周') ||
      q.includes('整周') ||
      q.includes('全部');
    const todayWeekday = getTodayOverview(todayIso).weekday;
    const dayInfo = parseWeekday(q, todayWeekday);

    if (!isWholeWeek && dayInfo.matched) {
      const sessions = getSessionsForWeekday(dayInfo.weekday);
      const items: TimetableCardItem[] = sessions.map((s) => ({
        weekdayText: s.weekdayText,
        periodText: s.periodText,
        name: s.name,
        teacher: s.teacher,
        room: s.room,
      }));

      if (items.length === 0) {
        return {
          handled: true,
          text: dayInfo.dayLabel === '今天' ? '今天没有课。' : `${dayInfo.dayLabel}没有课。`,
          card: { type: 'timetable', dayLabel: dayInfo.dayLabel, items: [] },
        };
      }

      const lines = items.map(
        (it) => `- ${it.periodText}：${it.name}（${it.room}${it.teacher ? `，${it.teacher}` : ''}）`,
      );
      return {
        handled: true,
        text: `${dayInfo.dayLabel}共 ${items.length} 节课：\n${lines.join('\n')}`,
        card: { type: 'timetable', dayLabel: dayInfo.dayLabel, items },
      };
    }

    const dayLabel = q.includes('下周') ? '下周' : '本周';
    const weekSessions = getWeekTimetable();
    const items: TimetableCardItem[] = weekSessions.map((s) => ({
      weekdayText: s.weekdayText,
      periodText: s.periodText,
      name: s.name,
      teacher: s.teacher,
      room: s.room,
    }));

    if (items.length === 0) {
      return {
        handled: true,
        text: `${dayLabel}暂无排课。`,
        card: { type: 'timetable', dayLabel, items: [] },
      };
    }

    const lines = items.map(
      (it) =>
        `- ${it.weekdayText} ${it.periodText}：${it.name}（${it.room}${it.teacher ? `，${it.teacher}` : ''}）`,
    );
    return {
      handled: true,
      text: `${dayLabel}共 ${items.length} 节课：\n${lines.join('\n')}`,
      card: { type: 'timetable', dayLabel, items },
    };
  }

  // c) 学分 / 毕业 / GPA
  if (q.includes('学分') || q.includes('毕业') || /gpa/i.test(q) || q.includes('绩点')) {
    const summary = getCreditSummary();
    const statTimeText =
      summary.statTime.length >= 16 ? summary.statTime.slice(0, 16) : summary.statTime;
    const text = `官方已获 ${summary.earned} / ${summary.required} 学分，按模块逐项缺口合计还差 ${summary.gapByModule} 学分（净差额 ${summary.netDiff} 学分，超修学分不抵其它模块缺口），官方 GPA ${summary.officialGpa}（数据截至 ${statTimeText}）。`;

    return {
      handled: true,
      text,
      card: { type: 'credit', summary },
    };
  }

  // d) 考试
  if (q.includes('考试')) {
    const items = getExams(todayIso);
    if (items.length === 0) {
      return {
        handled: true,
        text: '暂未查到考试安排。',
        card: { type: 'exam', items: [] },
      };
    }
    const lines = items.map(
      (e) =>
        `- ${e.courseName}：${e.timeText}，地点 ${e.room}（${formatDaysLeftText(e.daysLeft)}）`,
    );
    return {
      handled: true,
      text: `近期考试安排（共 ${items.length} 门）：\n${lines.join('\n')}`,
      card: { type: 'exam', items },
    };
  }

  // e) 教材费查询（N759025，未同步绝不编造金额）
  if (/(教材费|教材余额|书费|预交教材)/.test(q)) {
    const fee = getTextbookFeeSummary();
    if (!fee) {
      return {
        handled: true,
        text: '本机暂未同步到教材费信息，请先在「同步 / 设置 → 登录教务」完成同步后再查询。',
      };
    }
    const stamp = fee.fetchedAt ? `（同步于 ${fee.fetchedAt.slice(0, 16).replace('T', ' ')}）` : '';
    const parts: string[] = [];
    if (fee.prepaid) parts.push(`历年预交费用：${fee.prepaid} 元`);
    if (fee.currentFee) parts.push(`本期教材费：${fee.currentFee} 元`);
    if (fee.settled) parts.push(`历年结算金额：${fee.settled} 元`);
    if (fee.balance) parts.push(`当前余额：${fee.balance} 元`);
    return {
      handled: true,
      text: `教材费信息${stamp}：\n${parts.map((p) => `- ${p}`).join('\n')}`,
    };
  }

  // f) 通知
  if (q.includes('通知')) {
    const items = getNotices(3);
    if (items.length === 0) {
      return {
        handled: true,
        text: '暂无最新通知。',
        card: { type: 'notice', items: [] },
      };
    }
    const lines = items.map((n) => `- ${n.title}（${n.source} ${n.published}）`);
    return {
      handled: true,
      text: `最新校园通知：\n${lines.join('\n')}`,
      card: { type: 'notice', items },
    };
  }

  // f) 官方制度混合检索（v2.5.0：覆盖口语化提问，直接传入完整问题走向量+同义词 BM25）
  if (
    /(制度|规定|办法|细则|政策|学籍|转专业|转学|奖学金|选课|退课|挂科|不及格|退学|警示|预警|降级|留级|保研|推免|免试|四六级|学位|授位|缓考|旷考|补考|重修|作弊|违纪|处分|休学|复学|请假|辅修|微专业|双学位|论文|查重|答辩|体测|体育保健|第二课堂|二课|实习|交换|交流学习|学分认定|以考代修|改学籍)/.test(
      q,
    )
  ) {
    let hits = searchOfficialDocs(q, 5);
    if (hits.length === 0) {
      const keyword = extractKbKeyword(q);
      hits = keyword ? searchOfficialDocs(keyword, 5) : [];
    }
    if (hits.length === 0) {
      const coreTopic = KB_CORE_TOPICS.find((topic) => q.includes(topic));
      if (coreTopic) {
        hits = searchOfficialDocs(coreTopic, 5);
      }
    }

    if (hits.length === 0) {
      return { handled: false, text: '' };
    }

    const first = hits[0];
    const snippet = first.text.length > 140 ? `${first.text.slice(0, 140)}…` : first.text;
    const articlePart = first.articleNo ? ` ${first.articleNo}` : '';
    const text = `在《${first.title}》${articlePart}中找到相关条文：${snippet}（共命中 ${hits.length} 条，建议展开详情查看完整条款。）`;

    return {
      handled: true,
      text,
      card: { type: 'kb', hits },
    };
  }

  return { handled: false, text: '' };
}
