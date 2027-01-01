import { afterEach, describe, expect, it } from 'vitest';
import {
  applyJwxtExamSnapshot,
  applyJwxtTimetableSnapshot,
  getExams,
  getJwxtSyncMeta,
  getWeekTimetable,
  hydrateJwxtSnapshotsFromStore,
  resetJwxtSnapshotsForTests,
  subscribeCampusData,
} from '../../src/data/campusData';

afterEach(() => {
  resetJwxtSnapshotsForTests();
});

describe('教务同步快照运行时回流（PRD 1.7.0 / R-32）', () => {
  it('写入课表与考试快照后立即更新 getWeekTimetable / getExams 并通知订阅方', () => {
    let notified = 0;
    const unsub = subscribeCampusData(() => {
      notified += 1;
    });

    const kbCount = applyJwxtTimetableSnapshot(
      [
        {
          name: '公司金融实务',
          teacher: '张老师',
          room: '3308',
          weeks: '1-16周',
          weekday: '星期三',
          sections: '3-4节',
          campus: '渝北校区',
        },
      ],
      '2026-12-29T06:30:00Z',
    );
    const examCount = applyJwxtExamSnapshot(
      [
        {
          courseName: '公司金融实务期末',
          timeText: '2027-01-12 09:00-11:00',
          room: '毓秀楼3308',
        },
      ],
      '2026-12-29T06:30:00Z',
      '2026-12-29',
    );

    expect(kbCount).toBe(1);
    expect(examCount).toBe(1);
    expect(notified).toBe(2);

    const meta = getJwxtSyncMeta();
    expect(meta.hasSyncedData).toBe(true);
    expect(meta.timetableCount).toBe(1);
    expect(meta.examsCount).toBe(1);

    const week = getWeekTimetable();
    expect(week).toHaveLength(1);
    expect(week[0].name).toBe('公司金融实务');
    expect(week[0].weekday).toBe(3);
    expect(week[0].periodText).toBe('3-4节');

    const exams = getExams('2026-12-29');
    expect(exams).toHaveLength(1);
    expect(exams[0].courseName).toBe('公司金融实务期末');
    expect(exams[0].room).toBe('毓秀楼3308');
    expect(exams[0].daysLeft).toBe(14);

    unsub();
  });

  it('启动时可从 SecureStore 恢复教务快照，清空后回退内置数据', async () => {
    const map = new Map<string, string>([
      [
        'campus_jwxt_snapshot',
        JSON.stringify({
          fetchedAt: '2026-12-29T07:00:00Z',
          courses: [
            {
              name: '衍生品定价',
              weekday: '1',
              sections: '1-2',
              room: '3201',
              teacher: '李老师',
            },
          ],
        }),
      ],
    ]);
    await hydrateJwxtSnapshotsFromStore({
      getItemAsync: async (k) => map.get(k) ?? null,
    });
    expect(getWeekTimetable()[0].name).toBe('衍生品定价');

    resetJwxtSnapshotsForTests();
    expect(getJwxtSyncMeta().hasSyncedData).toBe(false);
    expect(getWeekTimetable().length).toBeGreaterThan(0);
  });
});
