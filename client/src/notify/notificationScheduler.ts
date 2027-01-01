/**
 * 本地通知排程器（T-014 / R-18、AC-18，PRD 05 §6.5.5）。
 *
 * 纯函数 buildReminderPlan + 差量调和 reconcileNotifications（注入 expo-notifications 端口，可 vitest 假端口测试）。
 * 幂等：连续重排 N 次已排通知 ID 集合完全一致；锁屏文案脱敏（不含分数数字/本人姓名）；
 * 时间窗口三临界点状态判定；夜间 23:00~07:30 不弹新动态通知；过期提醒不补发。
 */
import { scrubText } from '../privacy/piiScrub';

export interface ReminderItem {
  reminder_key: string;
  triggerAtMs: number;
  title: string;
  body: string;
}

export interface SanitizeCtx {
  studentName?: string | null;
  studentNo?: string | null;
}

/** 锁屏文案脱敏兜底：本人姓名→同学；分数表述→成绩更新；手机号/学号→占位符。 */
export function sanitizeNotificationText(text: string, ctx: SanitizeCtx = {}): string {
  let t = text;
  if (ctx.studentName && ctx.studentName.length >= 2) {
    t = t.split(ctx.studentName).join('同学');
  }
  t = t.replace(/\d{1,3}(?:\.\d+)?\s*分(?![钟])/g, '成绩更新');
  t = t.replace(/成绩[:：]?\s*\d+(?:\.\d+)?/g, '成绩更新');
  t = scrubText(t, { name: ctx.studentName, studentNo: ctx.studentNo });
  return t;
}

export type WindowStatus = 'upcoming' | 'active' | 'ended';

/** 时间窗口三临界毫秒点判定：now<start upcoming；start<=now<=end active；now>end ended。 */
export function timeWindowStatus(startMs: number | null, endMs: number | null, nowMs: number): WindowStatus {
  if (startMs !== null && nowMs < startMs) return 'upcoming';
  if (endMs !== null && nowMs > endMs) return 'ended';
  return 'active';
}

export interface ExamInput { id: number; course_name: string; exam_at: string }
export interface DdlInput { id: number; title: string; due_at: string; status: string }
export interface WindowInput { window_id: string; title: string; start_at: string | null; end_at: string | null }

export interface PlanInput {
  nowMs: number;
  exams: ExamInput[];
  ddls: DdlInput[];
  windows: WindowInput[];
  unreadDiffCount: number;
  ctx?: SanitizeCtx;
}

function parseMs(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : NaN;
}

function atLocalMs(baseMs: number, hour: number, minute: number): number {
  const d = new Date(baseMs);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

function isNight(nowMs: number): boolean {
  const d = new Date(nowMs);
  const mins = d.getHours() * 60 + d.getMinutes();
  return mins >= 23 * 60 || mins < 7 * 60 + 30; // 23:00 ~ 次日 07:30
}

/** 生成期望提醒数组（固定 reminder_key 模板，触发时刻 < now 一律不排，按 key 字典序排序，上限 64）。 */
export function buildReminderPlan(input: PlanInput): ReminderItem[] {
  const { nowMs, ctx } = input;
  const plan: ReminderItem[] = [];
  const push = (key: string, triggerAtMs: number, title: string, body: string) => {
    if (!Number.isFinite(triggerAtMs) || triggerAtMs < nowMs) return; // 禁止补发过期提醒
    plan.push({
      reminder_key: key,
      triggerAtMs,
      title: sanitizeNotificationText(title, ctx),
      body: sanitizeNotificationText(body, ctx),
    });
  };

  for (const ex of input.exams) {
    const examMs = parseMs(ex.exam_at);
    if (!Number.isFinite(examMs)) continue;
    const dayMorning = atLocalMs(examMs, 7, 30);
    const pre1d = atLocalMs(examMs - 24 * 3600 * 1000, 18, 0);
    push(`campus_exam_${ex.id}_pre1d`, pre1d, '明天有考试安排', `课程「${ex.course_name}」明天开考，请提前确认考场与携带证件。`);
    push(`campus_exam_${ex.id}_day`, dayMorning, '今天有考试', `今天有「${ex.course_name}」考试，请核对考试时间与地点。`);
  }

  for (const ddl of input.ddls) {
    if (ddl.status !== 'open') continue;
    const dueMs = parseMs(ddl.due_at);
    if (!Number.isFinite(dueMs)) continue;
    push(`campus_ddl_${ddl.id}`, dueMs - 24 * 3600 * 1000, '待办事项临近截止', `你有一项待办「${ddl.title}」将在 24 小时内截止，请合理安排。`);
  }

  for (const w of input.windows) {
    if (!w.start_at) continue;
    const startMs = parseMs(w.start_at);
    if (!Number.isFinite(startMs) || startMs < nowMs) continue;
    push(`campus_win_${w.window_id}`, atLocalMs(startMs, 9, 0), '办事时间窗口提醒', `「${w.title}」即将开始或正在进行，点击查看官方时间与办理入口。`);
  }

  if (input.unreadDiffCount > 0 && !isNight(nowMs)) {
    const d = new Date(nowMs);
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const n = Math.min(input.unreadDiffCount, 50);
    push(`campus_diff_${ymd}`, nowMs, '学业信息有新变化', `本次教务同步发现 ${n} 项成绩、考试或课程动态，打开 App 查看详情。`);
  }

  plan.sort((a, b) => (a.reminder_key < b.reminder_key ? -1 : a.reminder_key > b.reminder_key ? 1 : 0));
  return plan.slice(0, 64);
}

/** expo-notifications 端口（生产用真实 API，测试注入假端口）。 */
export interface NotificationsPort {
  getAllScheduledNotificationsAsync(): Promise<Array<{ identifier: string; content: { title: string; body: string; data: { reminder_key?: string } }; trigger: { date?: Date | number } }>>;
  scheduleNotificationAsync(req: { content: { title: string; body: string; data: { reminder_key: string; sound: boolean } }; trigger: { type: string; date: Date } }): Promise<string>;
  cancelScheduledNotificationAsync(id: string): Promise<void>;
}

function triggerMs(t: { date?: Date | number }): number {
  if (t.date instanceof Date) return t.date.getTime();
  if (typeof t.date === 'number') return t.date;
  return NaN;
}

/**
 * 差量调和：现有不在 plan 的 cancel；plan 新增的 schedule；两边都有但触发时刻/标题/正文不同的 cancel 旧再 schedule 新。
 * 连续重排后系统通知与 plan 一一对应，ID 集合稳定（AC-18 幂等）。
 */
export async function reconcileNotifications(plan: ReminderItem[], port: NotificationsPort): Promise<void> {
  const existing = await port.getAllScheduledNotificationsAsync();
  const byKey = new Map<string, typeof existing[number]>();
  for (const n of existing) {
    const key = n.content.data.reminder_key;
    if (!key) {
      await port.cancelScheduledNotificationAsync(n.identifier);
      continue;
    }
    if (byKey.has(key)) {
      await port.cancelScheduledNotificationAsync(n.identifier); // 同 key 残留多条保留最早一条
    } else {
      byKey.set(key, n);
    }
  }
  const planKeys = new Set(plan.map((p) => p.reminder_key));
  for (const [key, n] of byKey) {
    if (!planKeys.has(key)) await port.cancelScheduledNotificationAsync(n.identifier);
  }
  for (const item of plan) {
    const cur = byKey.get(item.reminder_key);
    const same = cur && triggerMs(cur.trigger) === item.triggerAtMs && cur.content.title === item.title && cur.content.body === item.body;
    if (same) continue;
    if (cur) await port.cancelScheduledNotificationAsync(cur.identifier);
    await port.scheduleNotificationAsync({
      content: { title: item.title, body: item.body, data: { reminder_key: item.reminder_key, sound: true } },
      trigger: { type: 'date', date: new Date(item.triggerAtMs) },
    });
  }
}