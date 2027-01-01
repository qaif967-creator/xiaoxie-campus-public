import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

import { answerLocal } from '../src/assistant/localAnswer';
import { buildRichSystemPrompt } from '../src/assistant/assistantBrain';
import {
  applyJwxtEmptyRoomsSnapshot,
  applyJwxtExamSnapshot,
  applyJwxtTextbookFeeSnapshot,
  getEmptyRooms,
  getExams,
  getTextbookFeeSummary,
  resetJwxtSnapshotsForTests,
} from '../src/data/campusData';
import {
  READONLY_EMPTY_ROOMS_INDEX_URL,
  READONLY_EXAM_URL,
  READONLY_TEXTBOOK_FEE_URL,
  buildReadonlyEmptyRoomsFetchScript,
  buildReadonlyExamFetchScript,
  buildReadonlyNoticesFetchScript,
  buildReadonlyTextbookFeeFetchScript,
  parseExamResponse,
  parseTextbookFeeResponse,
} from '../src/jwxt/webLoginScripts';

afterEach(() => {
  resetJwxtSnapshotsForTests();
});

describe('v2.5.1 西政正方教务三项实测正式修复', () => {
  it('Fix 1: 空教室 N2155 使用真实页 cdjy_cxKxcdlb.html、提取隐藏 xnm/xqm 与 dm_cx 并透传座位数/教室类型', () => {
    expect(READONLY_EMPTY_ROOMS_INDEX_URL).toBe('/jwglxt/cdjy/cdjy_cxKxcdlb.html?gnmkdm=N2155');

    const script = buildReadonlyEmptyRoomsFetchScript(4, 18);
    expect(script).toContain('/jwglxt/cdjy/cdjy_cxKxcdlb.html?gnmkdm=N2155');
    expect(script).toContain('extractInputVal');
    expect(script).toContain("extractSelectVal(html, 'dm_cx')");
    expect(script).toContain("['2', '1']");
    expect(script).toContain('seats:');
    expect(script).toContain('roomType: String(it.cdlbmc');
    expect(script).toContain('floor: String(it.lch');
    expect(script).not.toContain('.filter(');

    applyJwxtEmptyRoomsSnapshot(
      [
        {
          roomNo: '博学楼301',
          roomPrefix: '博学楼',
          canonicalName: '博学楼',
          campus: '两江校区',
          weekday: 4,
          periodStart: 1,
          periodEnd: 2,
          seats: 60,
          roomType: '智慧教室',
          floor: '3',
        },
        {
          roomNo: '博学楼302',
          roomPrefix: '博学楼',
          canonicalName: '博学楼',
          campus: '两江校区',
          weekday: 4,
          periodStart: 1,
          periodEnd: 2,
          seats: 120,
          roomType: '多媒体教室',
          floor: '3',
        },
      ],
      '2026-12-31T08:00:00Z',
    );

    const res = getEmptyRooms({
      building: '博学楼',
      weekday: 4,
      periodStart: 1,
      periodEnd: 2,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.rooms).toEqual(['博学楼301', '博学楼302']);
      expect(res.roomDetails).toEqual([
        { roomNo: '博学楼301', seats: 60, roomType: '智慧教室', floor: '3' },
        { roomNo: '博学楼302', seats: 120, roomType: '多媒体教室', floor: '3' },
      ]);
    }
  });

  it('Fix 2: 考试 N358105 使用真实查询接口、携带 jqGrid 分页参数并解析西政真实字段', () => {
    expect(READONLY_EXAM_URL).toBe(
      '/jwglxt/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105',
    );
    const script = buildReadonlyExamFetchScript();
    expect(script).toContain(READONLY_EXAM_URL.replace(/&/g, '\\u0026'));
    expect(script).toContain('queryModel.showCount=100');
    expect(script).toContain('queryModel.currentPage=1');
    expect(script).not.toContain('.filter(');

    const samplePayload = JSON.stringify({
      totalResult: 2,
      items: [
        {
          kcmc: '民法总论',
          ksmc: '期末考试',
          kssj: '2027-01-06(09:00-11:00)',
          cdmc: '博学楼305',
          cdxqmc: '两江校区',
          jxdd: '305教室',
        },
        {
          kcmc: '刑法学',
          ksmc: '补考',
          kssj: '2027-01-08(14:00-16:00)',
          cdmc: '',
          jxdd: '毓秀楼201',
          xqmc: '沙坪坝校区',
        },
      ],
    });
    const parsed = parseExamResponse(samplePayload);
    expect(parsed).toEqual([
      {
        courseName: '民法总论',
        timeText: '2027-01-06(09:00-11:00)',
        room: '博学楼305',
        examKind: '期末考试',
        campus: '两江校区',
      },
      {
        courseName: '刑法学',
        timeText: '2027-01-08(14:00-16:00)',
        room: '毓秀楼201',
        examKind: '补考',
        campus: '沙坪坝校区',
      },
    ]);

    applyJwxtExamSnapshot(parsed, '2026-12-31T08:00:00Z', '2026-12-31');
    const exams = getExams('2026-12-31');
    expect(exams[0].kind).toBe('期末考试');
    expect(exams[0].room).toBe('博学楼305（两江校区）');
    expect(exams[1].kind).toBe('补考');
    expect(exams[1].room).toBe('毓秀楼201（沙坪坝校区）');
  });

  it('Fix 3a: 教材费 N759025 解析、快照与助手问答（未同步诚实提示，已同步精确报数）', () => {
    expect(READONLY_TEXTBOOK_FEE_URL).toBe(
      '/jwglxt/jcfycx/jcfycx_cxJcfycxIndex.html?doType=query&gnmkdm=N759025',
    );
    const feeScript = buildReadonlyTextbookFeeFetchScript();
    expect(feeScript).toContain(READONLY_TEXTBOOK_FEE_URL.replace(/&/g, '\\u0026'));
    expect(feeScript).toContain('jwxt_textbook_fee_raw');
    expect(feeScript).not.toContain('.filter(');

    const unsynced = answerLocal('查一下我的教材费余额');
    expect(unsynced.handled).toBe(true);
    expect(unsynced.text).toContain('暂未同步到教材费信息');

    const fee = parseTextbookFeeResponse(
      JSON.stringify({
        totalResult: 1,
        items: [{ lnyjfy: '1600', bqjcf: '120', dqye: '350.5', lnjsje: '1249.5' }],
      }),
    );
    expect(fee).toEqual({
      prepaid: '1600',
      currentFee: '120',
      balance: '350.5',
      settled: '1249.5',
    });
    expect(parseTextbookFeeResponse('invalid')).toBeNull();
    expect(parseTextbookFeeResponse(JSON.stringify({ items: [{}] }))).toBeNull();

    applyJwxtTextbookFeeSnapshot(fee, '2026-12-31T08:00:00Z');
    expect(getTextbookFeeSummary()?.balance).toBe('350.5');

    const synced = answerLocal('查一下我的教材费余额');
    expect(synced.handled).toBe(true);
    expect(synced.text).toContain('1600 元');
    expect(synced.text).toContain('120 元');
    expect(synced.text).toContain('1249.5 元');
    expect(synced.text).toContain('350.5 元');

    const prompt = buildRichSystemPrompt('我的教材费还剩多少？');
    expect(prompt).toContain('【教材费摘要】');
    expect(prompt).toContain('350.5');
  });

  it('Fix 3b: 教务首页通知与常用模板抓取脚本提取真实 DOM/列表链接且禁用 .filter(', () => {
    const noticeScript = buildReadonlyNoticesFetchScript();
    expect(noticeScript).toContain('xwck_ckXw.html');
    expect(noticeScript).toContain('/jwglxt/xtgl/xwck_cxMoreXwList.html');
    expect(noticeScript).toContain('/jwglxt/xtgl/xwck_cxMoreWjList.html');
    expect(noticeScript).toContain('常用模板');
    expect(noticeScript).not.toContain('.filter(');
    expect(noticeScript).not.toContain('index_cxYhxxIndex.html');
  });
});
