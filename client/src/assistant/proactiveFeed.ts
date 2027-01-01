/**
 * 小獬主动推送简报聚合器（纯函数，无副作用）。
 * 归集三类每日推送：
 * 1. upcoming（马上要做）：今日课程节次 / 最近待考倒计时；
 * 2. todos（今日待办）：用户自定义待办 + 今日课程提示；
 * 3. newMessages（新消息）：最新校园通知，并与已读标题对比标注红点。
 */
import { getExams, getNotices, getTodayOverview } from '../data/campusData';
import type { UserTodoItem } from './todoStore';

export interface ProactiveUpcomingItem {
  id: string;
  badge: string;
  title: string;
  meta: string;
  prompt: string;
}

export interface ProactiveNoticeItem {
  id: string;
  title: string;
  meta: string;
  summary: string;
  isNew: boolean;
  prompt: string;
}

export interface ProactiveBriefing {
  dateText: string;
  upcoming: ProactiveUpcomingItem[];
  todos: UserTodoItem[];
  todayClassCount: number;
  newMessages: ProactiveNoticeItem[];
  unreadCount: number;
}

const READ_NOTICES_KEY = 'campus_read_notices_v1';

export function buildProactiveBriefing(
  userTodos: UserTodoItem[],
  readNoticeTitles: string[] = [],
  todayIso?: string,
): ProactiveBriefing {
  const overview = getTodayOverview(todayIso);
  const exams = getExams(todayIso);
  const notices = getNotices(3);
  const readSet = new Set(readNoticeTitles.map((s) => s.trim()).filter(Boolean));

  const upcoming: ProactiveUpcomingItem[] = [];

  for (let i = 0; i < Math.min(2, overview.sessions.length); i += 1) {
    const s = overview.sessions[i];
    upcoming.push({
      id: `class-${s.courseCode}-${i}`,
      badge: '今日课程',
      title: `${s.periodText} · ${s.name}`,
      meta: [s.room, s.teacher].filter(Boolean).join(' · ') || '教室以教务为准',
      prompt: `今天「${s.name}」的上课时间和教室是什么？`,
    });
  }

  const nextExam = exams.find((e) => e.daysLeft >= 0) ?? null;
  if (nextExam) {
    const dayTag =
      nextExam.daysLeft < 0
        ? '已结束'
        : nextExam.daysLeft === 0
          ? '今天考'
          : `${nextExam.daysLeft} 天后`;
    upcoming.push({
      id: `exam-${nextExam.courseName}`,
      badge: nextExam.daysLeft <= 3 && nextExam.daysLeft >= 0 ? '即将考试' : '近期考试',
      title: nextExam.courseName,
      meta: [nextExam.timeText, nextExam.room, dayTag].filter(Boolean).join(' · '),
      prompt: `帮我汇总「${nextExam.courseName}」的考试安排与复习重点`,
    });
  }

  const sortedTodos = [...userTodos].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    return b.createdAtIso.localeCompare(a.createdAtIso);
  });

  const newMessages: ProactiveNoticeItem[] = notices.map((n, idx) => ({
    id: `notice-${idx}-${n.title}`,
    title: n.title,
    meta: [n.source, n.published].filter(Boolean).join(' · '),
    summary: n.summary || '',
    isNew: !readSet.has(n.title.trim()),
    prompt: n.summary
      ? `请结合以下内容帮我解读这条校园通知：\n标题：${n.title}\n摘要：${n.summary}`
      : `帮我解读这条通知：${n.title}`,
  }));

  const unreadCount = newMessages.filter((m) => m.isNew).length;

  return {
    dateText: overview.dateText,
    upcoming: upcoming.slice(0, 3),
    todos: sortedTodos,
    todayClassCount: overview.sessions.length,
    newMessages,
    unreadCount,
  };
}

export async function loadReadNoticeTitles(store: {
  getItemAsync: (key: string) => Promise<string | null>;
}): Promise<string[]> {
  try {
    const raw = await store.getItemAsync(READ_NOTICES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

export async function markBriefingNoticesRead(
  store: { setItemAsync: (key: string, value: string) => Promise<void> },
  titles: string[],
): Promise<void> {
  try {
    const unique = Array.from(new Set(titles.map((t) => t.trim()).filter(Boolean))).slice(0, 20);
    await store.setItemAsync(READ_NOTICES_KEY, JSON.stringify(unique));
  } catch {
    // 忽略本地已读状态写入异常
  }
}
