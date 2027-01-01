import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));
import {
  applyJwxtEmptyRoomsSnapshot,
  getEmptyRoomImportStatus,
  getEmptyRooms,
  getGradesList,
  getOfficialBuildings,
  resetJwxtSnapshotsForTests,
  type TimetableSession,
} from '../src/data/campusData';
import { diffGrades, diffTimetable } from '../src/jwxt/syncDiff';
import { parseEmptyRoomsResponse } from '../src/jwxt/webLoginScripts';
import { buildPreClassReminders } from '../src/notifications/dailyNotifier';

afterEach(() => {
  resetJwxtSnapshotsForTests();
});

describe('v2.0.0 新功能单元测试（Diff 通知 / 成绩列表 / 空教室 / 课前提醒）', () => {
  it('diffGrades 与 diffTimetable：首次建基线不误报，后续准确识别新成绩与调课', () => {
    const baseGrade = { course: '金融工程学', grade: '88', credit: '3', gpa: '3.7', term: '2025-2026-1' };
    expect(diffGrades([], [baseGrade]).isBaseline).toBe(true);
    expect(diffGrades([], [baseGrade]).summary).toBe('');

    const nextGrade = { course: '公司法', grade: '91', credit: '2', gpa: '4.0', term: '2025-2026-1' };
    const gd = diffGrades([baseGrade], [baseGrade, nextGrade]);
    expect(gd.isBaseline).toBe(false);
    expect(gd.added).toHaveLength(1);
    expect(gd.summary).toContain('新出 1 门成绩');
    expect(gd.summary).toContain('公司法 91');

    const baseSession: TimetableSession = {
      weekday: 3,
      weekdayText: '周三',
      period_start: 6,
      period_end: 7,
      periodText: '6-7节',
      name: '金融工程学',
      teacher: '张老师',
      room: '3319',
      weeks: '1-16周',
      campus: '两江校区',
      courseCode: 'c1',
    };
    expect(diffTimetable([], [baseSession]).isBaseline).toBe(true);

    const movedSession: TimetableSession = { ...baseSession, room: '3402' };
    const td = diffTimetable([baseSession], [movedSession]);
    expect(td.isBaseline).toBe(false);
    expect(td.changed).toHaveLength(1);
    expect(td.summary).toContain('金融工程学');
    expect(td.summary).toContain('3402');
  });

  it('buildPreClassReminders 按西政标准节次提前 15 分钟生成提醒且剔除过去时间', () => {
    const sessions: TimetableSession[] = [
      {
        weekday: 3,
        weekdayText: '周三',
        period_start: 3,
        period_end: 4,
        periodText: '3-4节',
        name: '形势与政策',
        teacher: '李老师',
        room: '3424',
        weeks: '1-18周',
        campus: '两江校区',
        courseCode: 'c2',
      },
    ];
    // 2026-12-30 是周三，第 3 节 10:25 开课，提前 15 分钟应为 10:10
    const nowBefore = new Date(2026, 11, 30, 8, 0, 0);
    const list = buildPreClassReminders(sessions, nowBefore, 15, 7);
    expect(list).toHaveLength(1);
    expect(list[0].fireAt.getHours()).toBe(10);
    expect(list[0].fireAt.getMinutes()).toBe(10);
    expect(list[0].body).toContain('15分钟后上课：形势与政策');
    expect(list[0].body).toContain('3424');

    const nowAfter = new Date(2026, 11, 30, 10, 15, 0);
    expect(buildPreClassReminders(sessions, nowAfter, 15, 7)).toHaveLength(0);
  });

  it('getGradesList 默认读取内置 80 条真实成绩基线并按学期倒序排序', () => {
    const grades = getGradesList();
    expect(grades.length).toBe(80);
    expect(grades[0].term.localeCompare(grades[grades.length - 1].term)).toBeGreaterThanOrEqual(0);
  });

  it('空教室默认 not_imported 不虚构；导入真实快照后按楼号前缀与时段精确过滤', () => {
    expect(getOfficialBuildings().some((b) => b.canonicalName === '毓秀楼')).toBe(true);
    expect(getEmptyRoomImportStatus()).toEqual({ imported: false, lastImportAt: null });
    expect(getEmptyRooms({ building: '毓秀楼', weekday: 3 })).toMatchObject({
      ok: true,
      status: 'not_imported',
      rooms: [],
    });

    const parsed = parseEmptyRoomsResponse(
      JSON.stringify({
        items: [
          { cdmc: '3108', xqmc: '两江校区', jxlmc: '毓秀楼' },
          { cdmc: '4201', xqmc: '两江校区', jxlmc: '四教' },
        ],
      }),
    );
    expect(parsed).toHaveLength(2);

    applyJwxtEmptyRoomsSnapshot(
      [
        {
          roomNo: '3108',
          roomPrefix: '3',
          canonicalName: '毓秀楼',
          campus: '两江校区',
          weekday: 3,
          periodStart: 1,
          periodEnd: 4,
        },
        {
          roomNo: '4201',
          roomPrefix: '4',
          canonicalName: '四教',
          campus: '两江校区',
          weekday: 3,
          periodStart: 1,
          periodEnd: 12,
        },
      ],
      '2026-12-29T16:00:00Z',
    );

    expect(getEmptyRoomImportStatus().imported).toBe(true);
    const hit = getEmptyRooms({ building: '三教', weekday: 3, periodStart: 1, periodEnd: 2 });
    expect(hit.ok).toBe(true);
    expect(hit.rooms).toEqual(['3108']);
  });
});
