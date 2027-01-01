import { describe, expect, it } from 'vitest';
import {
  AUTO_MIN_INTERVAL_MS,
  MANUAL_COOLDOWN_MS,
  PRE_ASK_MIN_INTERVAL_MS,
  checkRefreshGate,
  diffGrades,
  upsertGrades,
  type GradeRow,
  type RefreshGateState,
} from '../../src/jwxt/diffEvents';

const NOW = new Date(2026, 11, 28, 10, 0, 0).getTime();

function grade(name: string, score: number | null, over: Partial<GradeRow> = {}): GradeRow {
  return { term: '2026-2027-1', code: null, name, credits: 4, score, exam_type: '初修', ...over };
}

describe('本地 Diff 事件与刷新门禁（AC-05）', () => {
  it('新增 1 门与修改 1 门成绩识别为 1 added 与 1 updated', () => {
    const oldRows = [grade('高等数学', 80, { id: 1 }), grade('大学英语', 70, { id: 2 })];
    const newRows = [grade('高等数学', 88), grade('大学英语', 70), grade('线性代数', 90)];
    const events = diffGrades(oldRows, newRows, { firstBaselineDone: true });

    const added = events.filter((e) => e.change_type === 'added');
    const updated = events.filter((e) => e.change_type === 'updated');
    expect(added.length).toBe(1);
    expect(updated.length).toBe(1);
    expect(added[0].summary_cn).toContain('线性代数');
    expect(updated[0].summary_cn).toContain('高等数学');
    // 未变的大学英语 0 条 diff
    expect(events.some((e) => e.summary_cn.includes('大学英语'))).toBe(false);
    // summary_cn 绝不写分数数字
    for (const e of events) expect(e.summary_cn).not.toMatch(/\d+\s*分/);
    expect(events.some((e) => e.change_type === 'removed')).toBe(false);

    // 首次基线不轰炸：firstBaselineDone=false 时 0 条 diff
    expect(diffGrades([], newRows, { firstBaselineDone: false })).toEqual([]);
  });

  it('未变行主键 id 保持率 100%', () => {
    const oldRows = [grade('高等数学', 80, { id: 1 }), grade('大学英语', 70, { id: 2 }), grade('体育', 60, { id: 3 })];
    const newRows = [grade('高等数学', 88), grade('大学英语', 70), grade('体育', 60), grade('线性代数', 90)];
    const res = upsertGrades(oldRows, newRows, 1000);

    expect(res.matchedCount).toBe(3);
    expect(res.preservedIdCount).toBe(3);
    expect(res.idPreservationRate).toBe(1); // 100%
    expect(res.addedCount).toBe(1);
    // 命中旧键沿用旧 id（更新行与未变行都保留）
    expect(res.merged.find((r) => r.name === '高等数学')?.id).toBe(1);
    expect(res.merged.find((r) => r.name === '大学英语')?.id).toBe(2);
    expect(res.merged.find((r) => r.name === '体育')?.id).toBe(3);
    // 新增行分配新 id
    expect(res.merged.find((r) => r.name === '线性代数')?.id).toBe(1000);
  });

  it('RISK-03/04/05 门禁内零非预期教务请求', () => {
    let requestsSent = 0;
    const tryRefresh = (trigger: Parameters<typeof checkRefreshGate>[0], state: RefreshGateState) => {
      const gate = checkRefreshGate(trigger, NOW, state);
      if (gate.allowed) requestsSent += gate.modules.length || 1;
      return gate;
    };

    const fresh: RefreshGateState = {
      lastFullSuccessAt: NOW - 60 * 60000,           // 1h 前全量成功（< 120min）
      lastManualStartAt: NOW - 60 * 1000,            // 60s 前手动（< 180s）
      moduleLastSuccess: { grades: NOW - 300000, timetable: NOW - 300000, exams: NOW - 300000 }, // 5min（< 600s）
    };

    // 门禁内：app_open / manual / pre_ask 全部拒绝，0 教务请求
    expect(tryRefresh('app_open', fresh).allowed).toBe(false);
    expect(tryRefresh('app_open', fresh).reason).toBe('RISK-03');
    expect(tryRefresh('manual', fresh).allowed).toBe(false);
    expect(tryRefresh('manual', fresh).reason).toBe('RISK-04');
    expect(tryRefresh('pre_ask', fresh).allowed).toBe(false);
    expect(tryRefresh('pre_ask', fresh).reason).toBe('RISK-05');
    expect(requestsSent).toBe(0);

    // 超过间隔后放行
    const stale: RefreshGateState = {
      lastFullSuccessAt: NOW - AUTO_MIN_INTERVAL_MS - 60000,
      lastManualStartAt: NOW - MANUAL_COOLDOWN_MS - 1000,
      moduleLastSuccess: { grades: NOW - PRE_ASK_MIN_INTERVAL_MS - 1000, timetable: NOW - 300000, exams: NOW - 300000 },
    };
    expect(checkRefreshGate('app_open', NOW, stale).allowed).toBe(true);
    expect(checkRefreshGate('manual', NOW, stale).allowed).toBe(true);
    const preAsk = checkRefreshGate('pre_ask', NOW, stale);
    expect(preAsk.allowed).toBe(true);
    expect(preAsk.modules).toEqual(['grades']); // 只刷距上次成功 >= 600s 的 grades

    // 用户主动首次基线/重登续跑豁免间隔门禁
    expect(checkRefreshGate('first_baseline', NOW, fresh).allowed).toBe(true);
    expect(checkRefreshGate('resume_after_login', NOW, fresh).allowed).toBe(true);
  });
});