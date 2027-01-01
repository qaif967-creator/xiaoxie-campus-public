import { describe, expect, it } from 'vitest';
import {
  buildReminderPlan,
  reconcileNotifications,
  sanitizeNotificationText,
  timeWindowStatus,
  type NotificationsPort,
} from '../../src/notify/notificationScheduler';
import {
  B_GROUP_EXTRA_LINKS,
  B_GROUP_ITEM_KEYS,
  allBGroupExtraEntries,
  bGroupAutoFetchDecision,
  buildBGroupUrl,
} from '../../src/jwxt/bGroupExtraLinks';

const NOW = new Date(2026, 11, 28, 10, 0, 0).getTime();

/** 内存假通知端口：identifier 自增，按 reminder_key 调和。 */
function fakePort() {
  const map = new Map<string, { identifier: string; content: { title: string; body: string; data: { reminder_key?: string } }; trigger: { date?: Date | number } }>();
  let seq = 0;
  const port: NotificationsPort = {
    async getAllScheduledNotificationsAsync() {
      return [...map.values()];
    },
    async scheduleNotificationAsync(req) {
      seq += 1;
      const id = `notif-${seq}`;
      map.set(id, { identifier: id, content: req.content, trigger: req.trigger });
      return id;
    },
    async cancelScheduledNotificationAsync(id) {
      map.delete(id);
    },
  };
  return { port, ids: () => [...map.keys()].sort() };
}

describe('本地通知排程与 B 组只读守卫（AC-18 / AC-17）', () => {
  it('重复重排后已排通知 ID 集合完全一致', async () => {
    const plan = buildReminderPlan({
      nowMs: NOW,
      exams: [{ id: 1, course_name: '高等数学', exam_at: '2026-12-30T09:00:00' }],
      ddls: [{ id: 2, title: '提交论文', due_at: '2026-12-30T12:00:00', status: 'open' }],
      windows: [{ window_id: 'w1', title: '选课窗口', start_at: '2026-12-29T08:00:00', end_at: '2026-12-31T18:00:00' }],
      unreadDiffCount: 3,
      ctx: { studentName: '廖某某', studentNo: '2023107023' },
    });
    expect(plan.length).toBeGreaterThan(0);

    const { port, ids } = fakePort();
    await reconcileNotifications(plan, port);
    const ids1 = ids();
    await reconcileNotifications(plan, port);
    const ids2 = ids();
    await reconcileNotifications(plan, port);
    const ids3 = ids();

    // 连续重排 ID 集合严格深相等，长度差 0
    expect(ids2).toEqual(ids1);
    expect(ids3).toEqual(ids1);
    expect(ids2.length - ids1.length).toBe(0);
    expect(ids1.length).toBe(plan.length);

    // 锁屏文案不含本人姓名与分数数字
    for (const item of plan) {
      expect(item.title).not.toContain('廖某某');
      expect(item.body).not.toContain('廖某某');
      expect(item.body).not.toMatch(/\d{1,3}(?:\.\d+)?\s*分/);
    }
    expect(sanitizeNotificationText('廖某某考了 88 分', { studentName: '廖某某' })).not.toContain('88 分');
    expect(sanitizeNotificationText('廖某某考了 88 分', { studentName: '廖某某' })).toContain('同学');
  });

  it('时间窗口三临界毫秒点状态判定正确', () => {
    const start = new Date(2026, 11, 29, 8, 0, 0).getTime();
    const end = new Date(2026, 11, 31, 18, 0, 0).getTime();
    // 开始前 1ms → upcoming
    expect(timeWindowStatus(start, end, start - 1)).toBe('upcoming');
    // 恰好开始 → active
    expect(timeWindowStatus(start, end, start)).toBe('active');
    // 恰好结束 → active
    expect(timeWindowStatus(start, end, end)).toBe('active');
    // 结束后 1ms → ended
    expect(timeWindowStatus(start, end, end + 1)).toBe('ended');
    // 无 start → 视为进行中；无 end → 永不结束
    expect(timeWindowStatus(null, end, start - 1000)).toBe('active');
    expect(timeWindowStatus(start, null, end + 100000)).toBe('active');
  });

  it('B 组官方页面自动 POST 数为 0', () => {
    let autoPostCount = 0;
    const tryAutoPost = (itemKey: string) => {
      const decision = bGroupAutoFetchDecision(itemKey);
      if (decision.allowed) autoPostCount += 1; // 永远进不来
      return decision;
    };

    // 8 个 B 组主入口全部硬拒绝
    expect(B_GROUP_ITEM_KEYS.length).toBe(8);
    for (const key of B_GROUP_ITEM_KEYS) {
      const d = tryAutoPost(key);
      expect(d.allowed).toBe(false);
      expect(d.reason).toBe('denied_hard');
      expect(B_GROUP_EXTRA_LINKS[key]).toBeDefined(); // 查表永不 undefined
    }
    // 5 个补充入口同样只读
    const extras = allBGroupExtraEntries();
    expect(extras.length).toBe(5);
    for (const e of extras) {
      expect(bGroupAutoFetchDecision(e.gnmkdm).allowed).toBe(false);
      expect(buildBGroupUrl(e)).toContain('https://njwxt.swupl.edu.cn/jwglxt');
      expect(buildBGroupUrl(e)).toContain(`gnmkdm=${e.gnmkdm}`);
    }
    expect(autoPostCount).toBe(0); // 自动 POST 数恒 0
  });
});