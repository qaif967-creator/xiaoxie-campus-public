import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

import {
  applyJwxtEmptyRoomsSnapshot,
  applyJwxtTimetableSnapshot,
  getAvailableEmptyRoomBuildings,
  getEmptyRooms,
  getTodayOverview,
  isSessionInWeek,
  resetJwxtSnapshotsForTests,
} from '../src/data/campusData';
import { buildReadonlyEmptyRoomsFetchScript } from '../src/jwxt/webLoginScripts';
import { buildPreClassReminders } from '../src/notifications/dailyNotifier';
import { cleanExtractedLines, parseZipCentralDirectory } from '../src/study/fileParsers';
import { createMemoryStudyStore } from '../src/study/studyBackend';
import {
  chunkAndExtract,
  gradeChoiceQuiz,
  makeChoiceQuiz,
  parseOriginalChoiceQuestions,
} from '../src/study/studyEngine';

afterEach(() => {
  resetJwxtSnapshotsForTests();
});

describe('v2.2.0 核心能力单元测试（周次过滤 / 多选题 / 去噪 / 流式 ZIP / 全校区空教室 / 原文详情）', () => {
  it('isSessionInWeek 与 getTodayOverview 在第 18 周过滤 1-17 周已结课课程', () => {
    expect(isSessionInWeek('1-17周', 18)).toBe(false);
    expect(isSessionInWeek('1-18周', 18)).toBe(true);
    expect(isSessionInWeek('1-18周(双)', 18)).toBe(true);
    expect(isSessionInWeek('1-18周(单)', 18)).toBe(false);

    applyJwxtTimetableSnapshot(
      [
        { name: '已结课课程', weekday: '3', sections: '1-2', weeks: '1-17周', room: '3201' },
        { name: '在修课程', weekday: '3', sections: '3-4', weeks: '1-18周', room: '3202' },
      ],
      '2026-12-30T08:00:00Z',
    );
    // 2026-12-30 为周三，相对 2026-08-31 开学为第 18 周
    const overview = getTodayOverview('2026-12-30');
    expect(overview.weekNo).toBe(18);
    expect(overview.sessions.map((s) => s.name)).toEqual(['在修课程']);

    const reminders = buildPreClassReminders(
      [
        {
          weekday: 3,
          weekdayText: '周三',
          period_start: 1,
          period_end: 2,
          periodText: '1-2节',
          name: '已结课课程',
          teacher: '',
          room: '3201',
          weeks: '1-17周',
          campus: '',
          courseCode: 'c1',
        },
        {
          weekday: 3,
          weekdayText: '周三',
          period_start: 3,
          period_end: 4,
          periodText: '3-4节',
          name: '在修课程',
          teacher: '',
          room: '3202',
          weeks: '1-18周',
          campus: '',
          courseCode: 'c2',
        },
      ],
      new Date(2026, 11, 30, 7, 0),
      15,
      1,
    );
    expect(reminders).toHaveLength(1);
    expect(reminders[0].body).toContain('在修课程');
  });

  it('parseOriginalChoiceQuestions 与 gradeChoiceQuiz 支持多选题（ABC / 漏选 / 错选 / 全对）', () => {
    const raw = `
1.（多选）以下哪些属于央行货币政策工具？
A. 公开市场业务
B. 再贴现政策
C. 法定存款准备金率
D. 个人所得税
E. 财政转移支付
答案：ABC
解析：三大常规货币政策工具为 A、B、C。
`;
    const parsed = parseOriginalChoiceQuestions(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].isMulti).toBe(true);
    expect(parsed[0].options).toHaveLength(5);
    expect(parsed[0].answerKeys).toEqual(['A', 'B', 'C']);

    const drafts = chunkAndExtract(raw);
    const quiz = makeChoiceQuiz(drafts[0], drafts);
    expect(quiz.isMulti).toBe(true);
    expect(quiz.correctKeys).toEqual(['A', 'B', 'C']);
    expect(quiz.correctText).toBe('ABC');

    expect(gradeChoiceQuiz(['A', 'B', 'C'], ['A', 'B', 'C']).status).toBe('correct');
    const partial = gradeChoiceQuiz(['A', 'B', 'C'], ['A', 'C']);
    expect(partial.status).toBe('partial');
    expect(partial.missingKeys).toEqual(['B']);
    const wrong = gradeChoiceQuiz(['A', 'B', 'C'], ['A', 'D']);
    expect(wrong.status).toBe('wrong');
    expect(wrong.extraKeys).toEqual(['D']);
  });

  it('cleanExtractedLines 清洗 PPT 符号、版权页脚、邮箱电话与目录页', () => {
    const slideNoise = `
目录
* 什么是金融工程 *
©Chen Zhiying, 2020-2021
zychen@swupl.edu.cn | 152-1329-9866
`;
    expect(cleanExtractedLines(slideNoise, true)).toEqual([]);

    const content = `
• 金融工程的含义 | 广义定义
* 指将工程思维引入金融领域
©Chen Zhiying, 2020-2021
10/12/2021
zychen@swupl.edu.cn
12
`;
    const cleaned = cleanExtractedLines(content, true);
    expect(cleaned.join(' ')).not.toContain('©');
    expect(cleaned.join(' ')).not.toContain('swupl.edu.cn');
    expect(cleaned.join(' ')).not.toContain('*');
    expect(cleaned.join(' ')).not.toContain('|');
    expect(cleaned.join(' ')).toContain('金融工程的含义');
  });

  it('parseZipCentralDirectory 仅提取文字 XML 条目并跳过 ppt/media 图片', () => {
    const makeCdEntry = (name: string): Uint8Array => {
      const nameBytes = new TextEncoder().encode(name);
      const buf = new Uint8Array(46 + nameBytes.length);
      const v = new DataView(buf.buffer);
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(10, 8, true);
      v.setUint32(20, 120, true);
      v.setUint32(24, 300, true);
      v.setUint16(28, nameBytes.length, true);
      v.setUint32(42, 0, true);
      buf.set(nameBytes, 46);
      return buf;
    };
    const e1 = makeCdEntry('ppt/slides/slide1.xml');
    const e2 = makeCdEntry('ppt/media/image1.png');
    const e3 = makeCdEntry('ppt/slides/slide2.xml');
    const cd = new Uint8Array(e1.length + e2.length + e3.length);
    cd.set(e1, 0);
    cd.set(e2, e1.length);
    cd.set(e3, e1.length + e2.length);

    const matched = parseZipCentralDirectory(cd, /^ppt\/slides\/slide\d+\.xml$/i);
    expect(matched.map((e) => e.name)).toEqual([
      'ppt/slides/slide1.xml',
      'ppt/slides/slide2.xml',
    ]);
  });

  it('buildReadonlyEmptyRoomsFetchScript 提取全校区 xqh_id 并拉取周一至周日，动态楼名可查', () => {
    const script = buildReadonlyEmptyRoomsFetchScript(5, 18);
    expect(script).toContain('extractAllSelectVals');
    expect(script).toContain('var days = [5,6,1,2,3,4,7];');
    expect(script).toContain('queryModel.showCount=500');
    expect(script).toContain('concurrency = 3');

    applyJwxtEmptyRoomsSnapshot(
      [
        {
          roomNo: '博学楼 301',
          roomPrefix: '博学楼',
          canonicalName: '博学楼',
          campus: '渝北校区',
          weekday: 5,
          periodStart: 7,
          periodEnd: 8,
        },
        {
          roomNo: '3205',
          roomPrefix: '3',
          canonicalName: '毓秀楼',
          campus: '两江校区',
          weekday: 5,
          periodStart: 7,
          periodEnd: 8,
        },
      ],
      '2026-12-30T09:00:00Z',
    );
    const buildings = getAvailableEmptyRoomBuildings();
    expect(buildings.map((b) => b.canonicalName)).toContain('博学楼');
    expect(buildings.map((b) => b.canonicalName)).toContain('毓秀楼');

    const res = getEmptyRooms({
      building: '博学楼',
      weekday: 5,
      periodStart: 7,
      periodEnd: 8,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.rooms).toEqual(['博学楼 301']);
    }
  });

  it('createMemoryStudyStore.getDocDetail 返回分页标注的清洗后原文', () => {
    const store = createMemoryStudyStore();
    const imp = store.importDoc({
      title: '金融工程讲义',
      sourceType: 'pptx',
      text: '金融工程是以工程思维解决金融问题的学科。\n\n远期价格是合约约定交割价格。',
      pages: [
        { pageRef: '第1张幻灯片', text: '金融工程是以工程思维解决金融问题的学科。' },
        { pageRef: '第2张幻灯片', text: '远期价格是合约约定交割价格。' },
      ],
    });
    const detail = store.getDocDetail(imp.docId);
    expect(detail).not.toBeNull();
    expect(detail?.rawText).toContain('【第1张幻灯片】');
    expect(detail?.rawText).toContain('【第2张幻灯片】');
    expect(detail?.rawText).toContain('金融工程');
  });
});
