import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

import {
  JWXT_PERIOD_TIMES_KEY,
  buildReadonlyFetchScript,
  parsePeriodTimesFromText,
  parsePeriodTimesPayload,
} from '../../src/jwxt/webLoginScripts';
import {
  applyJwxtPeriodTimesSnapshot,
  getPeriodStartTime,
  getPeriodTimeRange,
  getRuntimePeriodTimes,
  hydrateJwxtSnapshotsFromStore,
  resetJwxtSnapshotsForTests,
} from '../../src/data/campusData';
import {
  SWUPL_PERIOD_START_TIME,
  buildPreClassReminders,
} from '../../src/notifications/dailyNotifier';

// 2026-12-28 是周一，08:00 便于验证第 1 节（08:30 开始）的课前 15 分钟提醒。
const NOW = new Date(2026, 11, 28, 8, 0, 0);

function periodOneSession() {
  return {
    weekday: 1,
    weekdayText: '周一',
    period_start: 1,
    period_end: 1,
    periodText: '第1节',
    name: '民法总论',
    teacher: '李老师',
    room: '博学楼301',
    weeks: '',
    campus: '渝北校区',
    courseCode: 'test-period-1',
  };
}

function firstReminderFireTime() {
  const reminders = buildPreClassReminders([periodOneSession()], NOW, 15, 1);
  expect(reminders).toHaveLength(1);
  return reminders[0].fireAt;
}

describe('教务节次时间抓取与运行时覆盖', () => {
  beforeEach(() => {
    resetJwxtSnapshotsForTests();
  });

  it('parsePeriodTimesFromText 解析常见正方节次时间格式', () => {
    expect(parsePeriodTimesFromText('第1节 08:30-09:15')).toEqual({
      1: { start: '08:30', end: '09:15' },
    });
    expect(parsePeriodTimesFromText('1节 08:30-09:15')).toEqual({
      1: { start: '08:30', end: '09:15' },
    });
    expect(parsePeriodTimesFromText('1 08:30-09:15')).toEqual({
      1: { start: '08:30', end: '09:15' },
    });
    expect(parsePeriodTimesFromText('1) 08:30~09:15')).toEqual({
      1: { start: '08:30', end: '09:15' },
    });
    expect(parsePeriodTimesFromText('2 09:20–10:05')).toEqual({
      2: { start: '09:20', end: '10:05' },
    });
    expect(parsePeriodTimesFromText('3节 10:25—11:10')).toEqual({
      3: { start: '10:25', end: '11:10' },
    });
    expect(parsePeriodTimesFromText('第3节 10：25-11：10')).toEqual({
      3: { start: '10:25', end: '11:10' },
    });
    expect(
      parsePeriodTimesFromText('第1节 08:30-09:15\n第2节 09:20-10:05\n4 8:30-9:05'),
    ).toEqual({
      1: { start: '08:30', end: '09:15' },
      2: { start: '09:20', end: '10:05' },
      4: { start: '08:30', end: '09:05' },
    });
  });

  it('parsePeriodTimesFromText 规避日期、多节连排、非法时间与倒序区间', () => {
    expect(parsePeriodTimesFromText('2026-12-30 08:30-09:15')).toEqual({});
    expect(parsePeriodTimesFromText('2026年12月30日 08:30-09:15')).toEqual({});
    expect(parsePeriodTimesFromText('2026/12/30 08:30-09:15')).toEqual({});

    const multiPeriod = parsePeriodTimesFromText('1-2节 08:30-10:05');
    expect(multiPeriod[2]).toBeUndefined();
    expect(multiPeriod).toEqual({});

    expect(parsePeriodTimesFromText('第1节 25:00-26:00')).toEqual({});
    expect(parsePeriodTimesFromText('第1节 10:00-09:00')).toEqual({});
    expect(parsePeriodTimesFromText('17节 08:30-09:15')).toEqual({});
    expect(parsePeriodTimesFromText('第1节 08:60-09:15')).toEqual({});
  });

  it('parsePeriodTimesFromText 对空文本与无时间文本返回 {}', () => {
    expect(parsePeriodTimesFromText('')).toEqual({});
    expect(parsePeriodTimesFromText('课表查询')).toEqual({});
    expect(parsePeriodTimesFromText('第1节 博学楼301')).toEqual({});
    expect(parsePeriodTimesFromText('2026-12-30 第1节 08:30')).toEqual({});
  });

  it('parsePeriodTimesPayload 校验并归一化有效条目，拒绝非法输入', () => {
    expect(
      parsePeriodTimesPayload({
        '1': { start: '08:30', end: '09:15' },
        '2': { start: '9:20', end: '10:05' },
      }),
    ).toEqual({
      1: { start: '08:30', end: '09:15' },
      2: { start: '09:20', end: '10:05' },
    });

    expect(parsePeriodTimesPayload(null)).toEqual({});
    expect(parsePeriodTimesPayload(undefined)).toEqual({});
    expect(parsePeriodTimesPayload('bad')).toEqual({});
    expect(parsePeriodTimesPayload([])).toEqual({});
    expect(parsePeriodTimesPayload(42)).toEqual({});

    expect(
      parsePeriodTimesPayload({
        '0': { start: '08:30', end: '09:15' },
        '17': { start: '08:30', end: '09:15' },
        x: { start: '08:30', end: '09:15' },
        '1': { start: '25:00', end: '26:00' },
        '2': { start: '10:00', end: '09:00' },
        '3': { start: '8:5', end: '09:15' },
        '4': 'not-object',
        '5': { start: '08:30', end: '09:15' },
      }),
    ).toEqual({
      5: { start: '08:30', end: '09:15' },
    });
  });

  it('applyJwxtPeriodTimesSnapshot 校验条目且空结果不覆盖已有值', () => {
    expect(applyJwxtPeriodTimesSnapshot(null)).toBe(0);
    expect(applyJwxtPeriodTimesSnapshot(undefined)).toBe(0);
    expect(
      applyJwxtPeriodTimesSnapshot({
        0: { start: '08:30', end: '09:15' },
        17: { start: '08:30', end: '09:15' },
        1: { start: '10:00', end: '09:00' },
      }),
    ).toBe(0);
    expect(getRuntimePeriodTimes()).toBeNull();
    expect(getPeriodTimeRange(1)).toBeNull();
    expect(getPeriodStartTime(1)).toBeNull();

    expect(
      applyJwxtPeriodTimesSnapshot(
        {
          1: { start: '09:00', end: '09:45' },
          2: { start: '9:50', end: '10:35' },
          3: { start: '25:00', end: '26:00' },
        },
        '2026-12-28T00:00:00.000Z',
      ),
    ).toBe(2);
    expect(getPeriodTimeRange(1)).toEqual({ start: '09:00', end: '09:45' });
    expect(getPeriodTimeRange(2)).toEqual({ start: '09:50', end: '10:35' });
    expect(getPeriodTimeRange(3)).toBeNull();
    expect(getPeriodStartTime(1)).toEqual({ hour: 9, minute: 0 });
    expect(getRuntimePeriodTimes()).toEqual({
      1: { start: '09:00', end: '09:45' },
      2: { start: '09:50', end: '10:35' },
    });

    expect(applyJwxtPeriodTimesSnapshot({})).toBe(0);
    expect(applyJwxtPeriodTimesSnapshot({ 1: { start: '10:00', end: '09:00' } })).toBe(0);
    expect(getPeriodTimeRange(1)).toEqual({ start: '09:00', end: '09:45' });
  });

  it('buildPreClassReminders 无覆盖时回退内置节次时间', () => {
    const fireAt = firstReminderFireTime();
    expect(fireAt.getHours()).toBe(8);
    expect(fireAt.getMinutes()).toBe(15);
    expect(SWUPL_PERIOD_START_TIME[1]).toEqual({ hour: 8, minute: 30 });
  });

  it('buildPreClassReminders 使用运行时覆盖时间并在 reset 后回退', () => {
    expect(
      applyJwxtPeriodTimesSnapshot({ 1: { start: '09:00', end: '09:45' } }, '2026-12-28T00:00:00.000Z'),
    ).toBe(1);
    const fireAt = firstReminderFireTime();
    expect(fireAt.getHours()).toBe(8);
    expect(fireAt.getMinutes()).toBe(45);

    resetJwxtSnapshotsForTests();
    expect(getRuntimePeriodTimes()).toBeNull();
    const fallback = firstReminderFireTime();
    expect(fallback.getHours()).toBe(8);
    expect(fallback.getMinutes()).toBe(15);
  });

  it('hydrateJwxtSnapshotsFromStore 恢复节次时间覆盖，reset 后回退', async () => {
    const store = {
      async getItemAsync(key: string): Promise<string | null> {
        if (key === JWXT_PERIOD_TIMES_KEY) {
          return JSON.stringify({
            fetchedAt: '2026-12-28T00:00:00.000Z',
            periodTimes: { '1': { start: '10:10', end: '10:55' } },
          });
        }
        return null;
      },
    };
    await hydrateJwxtSnapshotsFromStore(store);
    expect(getPeriodTimeRange(1)).toEqual({ start: '10:10', end: '10:55' });
    expect(getPeriodStartTime(1)).toEqual({ hour: 10, minute: 10 });
    const fireAt = firstReminderFireTime();
    expect(fireAt.getHours()).toBe(9);
    expect(fireAt.getMinutes()).toBe(55);

    resetJwxtSnapshotsForTests();
    const fallback = firstReminderFireTime();
    expect(fallback.getHours()).toBe(8);
    expect(fallback.getMinutes()).toBe(15);
  });

  it('buildReadonlyFetchScript 携带 jwxt_timetable_raw 与 periodTimes 且不使用 filter', () => {
    const script = buildReadonlyFetchScript();
    expect(script).toContain('jwxt_timetable_raw');
    expect(script).toContain('periodTimes');
    expect(script).toContain('periodTimes: periodTimes');
    expect(script).not.toContain('.filter(');
    expect(() => new Function(script)).not.toThrow();
  });

  it('buildReadonlyFetchScript 从 DOM 提取节次时间并随课表回传，过滤日期与多节连排', async () => {
    const script = buildReadonlyFetchScript();
    const posted: unknown[] = [];
    const fakeNodes: Record<string, Array<{ textContent: string }>> = {
      '.jc, td.jc, th.jc, [class*="jc"]': [{ textContent: '第1节 08:30-09:15' }],
      'table tr, footer, .note, .tips, .bz, p, div': [
        { textContent: '2026-12-30 08:30-09:15' },
        { textContent: '1-2节 08:30-10:05' },
        { textContent: '第2节 09:20-10:05' },
      ],
    };
    const fakeWindow = {
      ReactNativeWebView: {
        postMessage: (raw: string) => posted.push(JSON.parse(raw)),
      },
    };
    const fakeDocument = {
      querySelectorAll: (selector: string) => fakeNodes[selector] ?? [],
    };
    const fakeFetch = () =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve('{"kbList":[]}'),
      });
    const runner = new Function('window', 'document', 'fetch', script);
    runner(fakeWindow, fakeDocument, fakeFetch);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(posted).toEqual([
      {
        type: 'jwxt_timetable_raw',
        text: '{"kbList":[]}',
        periodTimes: {
          1: { start: '08:30', end: '09:15' },
          2: { start: '09:20', end: '10:05' },
        },
      },
    ]);
  });
});
