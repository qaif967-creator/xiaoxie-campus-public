/**
 * 小獬本地系统通知调度器（基于已安装的 expo-notifications）。
 * - Web 环境安全 no-op（不抛错）；
 * - Android 原生配置高优先级渠道 `campus-daily`，支持早间简报、考试提醒、待办到期与新消息通知；
 * - 全部数据本地计算、本地调度，绝不经云端推送个人学业内容。
 */
import { Platform } from 'react-native';
import type { ProactiveBriefing } from '../assistant/proactiveFeed';
import {
  getCurrentWeekNo,
  getPeriodStartTime,
  getWeekTimetable,
  isSessionInWeek,
  type TimetableSession,
} from '../data/campusData';

export const PUSH_PREFS_KEY = 'campus_push_prefs_v1';
const CHANNEL_ID = 'campus-daily';

/** 西南政法大学标准节次开课时间表（用于课前 15 分钟提醒）。 */
export const SWUPL_PERIOD_START_TIME: Record<number, { hour: number; minute: number }> = {
  1: { hour: 8, minute: 30 },
  2: { hour: 9, minute: 20 },
  3: { hour: 10, minute: 25 },
  4: { hour: 11, minute: 15 },
  5: { hour: 14, minute: 0 },
  6: { hour: 14, minute: 50 },
  7: { hour: 15, minute: 55 },
  8: { hour: 16, minute: 45 },
  9: { hour: 19, minute: 0 },
  10: { hour: 19, minute: 50 },
  11: { hour: 20, minute: 40 },
  12: { hour: 21, minute: 30 },
};

export interface PreClassReminder {
  id: string;
  fireAt: Date;
  title: string;
  body: string;
}

export interface PushPrefs {
  enabled: boolean;
  morningHour: number;
  morningMinute: number;
  preClassEnabled: boolean;
  preClassMinutes: number;
}

export const DEFAULT_PUSH_PREFS: PushPrefs = {
  enabled: true,
  morningHour: 8,
  morningMinute: 0,
  preClassEnabled: true,
  preClassMinutes: 15,
};

/** 计算未来几天内每节课前 leadMinutes 分钟的提醒计划（纯函数，最多取 20 条）。 */
export function buildPreClassReminders(
  sessions: TimetableSession[],
  now: Date = new Date(),
  leadMinutes = 15,
  daysAhead = 7,
): PreClassReminder[] {
  if (!Array.isArray(sessions) || sessions.length === 0) return [];
  const leadMs = Math.max(1, Math.min(120, Math.round(leadMinutes))) * 60_000;
  const minFireMs = now.getTime() + 10_000;
  const seen = new Set<string>();
  const reminders: PreClassReminder[] = [];

  for (let dayOffset = 0; dayOffset < daysAhead; dayOffset += 1) {
    const dayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
    const jsDay = dayDate.getDay();
    const weekday = jsDay === 0 ? 7 : jsDay;
    const dayIso = `${dayDate.getFullYear()}-${String(dayDate.getMonth() + 1).padStart(2, '0')}-${String(dayDate.getDate()).padStart(2, '0')}`;
    const weekNo = getCurrentWeekNo(dayIso);

    for (const s of sessions) {
      if (s.weekday !== weekday) continue;
      if (!isSessionInWeek(s.weeks, weekNo)) continue;
      const startTime = getPeriodStartTime(s.period_start) ?? SWUPL_PERIOD_START_TIME[s.period_start];
      if (!startTime) continue;
      const classStart = new Date(
        dayDate.getFullYear(),
        dayDate.getMonth(),
        dayDate.getDate(),
        startTime.hour,
        startTime.minute,
        0,
        0,
      );
      const fireMs = classStart.getTime() - leadMs;
      if (fireMs <= minFireMs) continue;
      const dedupeKey = `${fireMs}::${s.name}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const detail = [s.room, s.periodText].filter(Boolean).join(' · ');
      reminders.push({
        id: `preclass-${dedupeKey}`,
        fireAt: new Date(fireMs),
        title: '小獬 · 上课提醒',
        body: `${Math.round(leadMs / 60_000)}分钟后上课：${s.name}${detail ? `（${detail}）` : ''}`,
      });
    }
  }

  return reminders.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime()).slice(0, 20);
}

type NotificationsModule = typeof import('expo-notifications');

let handlerConfigured = false;

function loadNotifications(): NotificationsModule | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('expo-notifications') as NotificationsModule;
    if (!handlerConfigured && typeof mod.setNotificationHandler === 'function') {
      handlerConfigured = true;
      mod.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowAlert: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      });
    }
    return mod;
  } catch {
    return null;
  }
}

export async function loadPushPrefs(store: {
  getItemAsync: (key: string) => Promise<string | null>;
}): Promise<PushPrefs> {
  try {
    const raw = await store.getItemAsync(PUSH_PREFS_KEY);
    if (!raw) return DEFAULT_PUSH_PREFS;
    const parsed = JSON.parse(raw) as Partial<PushPrefs>;
    return {
      enabled: parsed.enabled !== false,
      morningHour:
        typeof parsed.morningHour === 'number' && parsed.morningHour >= 0 && parsed.morningHour <= 23
          ? parsed.morningHour
          : DEFAULT_PUSH_PREFS.morningHour,
      morningMinute:
        typeof parsed.morningMinute === 'number' && parsed.morningMinute >= 0 && parsed.morningMinute <= 59
          ? parsed.morningMinute
          : DEFAULT_PUSH_PREFS.morningMinute,
      preClassEnabled: parsed.preClassEnabled !== false,
      preClassMinutes:
        typeof parsed.preClassMinutes === 'number' && parsed.preClassMinutes >= 5 && parsed.preClassMinutes <= 60
          ? parsed.preClassMinutes
          : DEFAULT_PUSH_PREFS.preClassMinutes,
    };
  } catch {
    return DEFAULT_PUSH_PREFS;
  }
}

export async function savePushPrefs(
  store: { setItemAsync: (key: string, value: string) => Promise<void> },
  prefs: PushPrefs,
): Promise<void> {
  await store.setItemAsync(PUSH_PREFS_KEY, JSON.stringify(prefs));
}

export async function ensureNotificationPermission(): Promise<boolean> {
  const Notifications = loadNotifications();
  if (!Notifications) return false;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: '小獬每日提醒',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 200, 120, 200],
        lightColor: '#B23A2E',
      });
    }
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status === 'granted') return true;
    const asked = await Notifications.requestPermissionsAsync();
    return asked.status === 'granted';
  } catch {
    return false;
  }
}

/** 幂等清理旧定时任务并重新注册每日简报与待办到期通知。 */
export async function syncScheduledNotifications(
  briefing: ProactiveBriefing,
  prefs: PushPrefs,
): Promise<boolean> {
  const Notifications = loadNotifications();
  if (!Notifications) return false;
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (!prefs.enabled) return true;

    const granted = await ensureNotificationPermission();
    if (!granted) return false;

    const pendingTodoCount = briefing.todos.filter((t) => !t.done).length;
    const summaryParts: string[] = [];
    if (briefing.todayClassCount > 0) {
      summaryParts.push(`今天 ${briefing.todayClassCount} 节课`);
    }
    if (pendingTodoCount > 0) {
      summaryParts.push(`${pendingTodoCount} 项待办`);
    }
    if (briefing.unreadCount > 0) {
      summaryParts.push(`${briefing.unreadCount} 条新通知`);
    }
    const body =
      summaryParts.length > 0
        ? summaryParts.join(' · ') + '，点开看看小獬为你整理的安排。'
        : '今天安排清爽，随时可以问小獬查课表、制度或记待办。';

    await Notifications.scheduleNotificationAsync({
      content: {
        title: '小獬 · 今日简报',
        body,
        sound: true,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: prefs.morningHour,
        minute: prefs.morningMinute,
        channelId: CHANNEL_ID,
      },
    });

    const nowMs = Date.now();
    for (const todo of briefing.todos) {
      if (todo.done || !todo.dueAtIso) continue;
      const dueMs = Date.parse(todo.dueAtIso);
      if (Number.isNaN(dueMs) || dueMs <= nowMs + 10_000) continue;
      const fireAt = new Date(dueMs);
      await Notifications.scheduleNotificationAsync({
        content: {
          title: '小獬 · 待办提醒',
          body: todo.dueText ? `${todo.title}（${todo.dueText}）` : todo.title,
          sound: true,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: fireAt,
          channelId: CHANNEL_ID,
        },
      });
    }

    if (prefs.preClassEnabled) {
      const preClassReminders = buildPreClassReminders(
        getWeekTimetable(),
        new Date(nowMs),
        prefs.preClassMinutes,
        7,
      );
      for (const r of preClassReminders) {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: r.title,
            body: r.body,
            sound: true,
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: r.fireAt,
            channelId: CHANNEL_ID,
          },
        });
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** 立即发送一条本地通知（测试推送 / 教务同步新消息 / 新建待办回执）。 */
export async function sendImmediateLocalNotice(title: string, body: string): Promise<boolean> {
  const Notifications = loadNotifications();
  if (!Notifications) return false;
  try {
    const granted = await ensureNotificationPermission();
    if (!granted) return false;
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: true },
      trigger: null,
    });
    return true;
  } catch {
    return false;
  }
}
