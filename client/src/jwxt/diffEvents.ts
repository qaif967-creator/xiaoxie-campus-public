/**
 * 本地 Diff 事件、逐表 UPSERT 保 id 与智能刷新门禁（T-011 / R-05，PRD 05 §6.5.2/§6.5.4 + 06 RISK-03/04/05）。
 *
 * 纯函数：对比旧/新行快照生成 sync_diff_events（未变化 0 条；首次基线不轰炸）；
 * UPSERT 命中旧行沿用 id（禁 INSERT OR REPLACE 防 id 变化误删子行）；刷新门禁内零非预期教务请求。
 * summary_cn 与通知栏绝不写成绩分数数字（分数仅本机 entity_json 详情页用）。
 */

export const AUTO_MIN_INTERVAL_MS = 120 * 60000;   // RISK-03 120min
export const MANUAL_COOLDOWN_MS = 180 * 1000;      // RISK-04 180s
export const PRE_ASK_MIN_INTERVAL_MS = 600 * 1000; // RISK-05 600s
export const PRE_ASK_MODULES = ['grades', 'timetable', 'exams'] as const;

export interface GradeRow {
  id?: number;
  term: string;
  code: string | null;
  name: string;
  credits: number;
  score: number | null;
  score_text?: string | null;
  gpa?: number | null;
  module?: string | null;
  exam_type?: string | null;
}

/** grades 业务键：(term, COALESCE(code,''), name, COALESCE(exam_type,'初修'))。 */
export function gradeBusinessKey(r: GradeRow): string {
  return `${r.term}|${r.code ?? ''}|${r.name}|${r.exam_type ?? '初修'}`;
}

export type ChangeType = 'added' | 'updated' | 'removed' | 'status_changed';

export interface DiffEvent {
  change_type: ChangeType;
  entity_key: string;
  summary_cn: string;
  entity_json?: Record<string, unknown>;
}

const GRADE_COMPARE_FIELDS: Array<keyof GradeRow> = ['credits', 'score', 'score_text', 'gpa', 'module'];

function gradeChanged(a: GradeRow, b: GradeRow): boolean {
  return GRADE_COMPARE_FIELDS.some((f) => (a[f] ?? null) !== (b[f] ?? null));
}

/**
 * 成绩增量 diff。firstBaselineDone=false 时不写任何 diff（首次基线不轰炸，02 F-06）。
 * allowRemoved=false（解析不完整/真空学期）时绝不产生 removed。
 */
export function diffGrades(
  oldRows: GradeRow[],
  newRows: GradeRow[],
  opts: { firstBaselineDone: boolean; allowRemoved?: boolean } = { firstBaselineDone: true }
): DiffEvent[] {
  if (!opts.firstBaselineDone) return [];
  const oldMap = new Map(oldRows.map((r) => [gradeBusinessKey(r), r]));
  const newMap = new Map(newRows.map((r) => [gradeBusinessKey(r), r]));
  const events: DiffEvent[] = [];

  for (const [key, row] of newMap) {
    const before = oldMap.get(key);
    const entityKey = `grades:${row.term}:${row.code ?? ''}:${row.name}`;
    if (!before) {
      events.push({
        change_type: 'added',
        entity_key: entityKey,
        summary_cn: `新出成绩：${row.name}（${row.term}）`,
        entity_json: { name: row.name, term: row.term, score: row.score },
      });
    } else if (gradeChanged(before, row)) {
      events.push({
        change_type: 'updated',
        entity_key: entityKey,
        summary_cn: `成绩已更新：${row.name}`,
        entity_json: { changed_fields: GRADE_COMPARE_FIELDS.filter((f) => (before[f] ?? null) !== (row[f] ?? null)) },
      });
    }
  }

  if (opts.allowRemoved) {
    for (const [key, row] of oldMap) {
      if (!newMap.has(key)) {
        events.push({
          change_type: 'removed',
          entity_key: `grades:${row.term}:${row.code ?? ''}:${row.name}`,
          summary_cn: `记录已移除：${row.name}`,
          entity_json: { id: row.id, name: row.name, term: row.term },
        });
      }
    }
  }
  return events;
}

export interface UpsertResult {
  merged: GradeRow[];
  matchedCount: number;
  preservedIdCount: number;
  idPreservationRate: number;
  addedCount: number;
}

/**
 * UPSERT 保 id：命中旧业务键沿用旧 id（UPDATE），新键分配新 id（INSERT）。
 * 未变行与更新行都保留旧 id，id 保持率 = preserved/matched。
 */
export function upsertGrades(oldRows: GradeRow[], newRows: GradeRow[], startId = 1000): UpsertResult {
  const oldMap = new Map(oldRows.map((r) => [gradeBusinessKey(r), r]));
  let nextId = startId;
  let matchedCount = 0;
  let preservedIdCount = 0;
  let addedCount = 0;
  const merged: GradeRow[] = newRows.map((row) => {
    const before = oldMap.get(gradeBusinessKey(row));
    if (before && before.id !== undefined) {
      matchedCount += 1;
      preservedIdCount += 1;
      return { ...row, id: before.id };
    }
    addedCount += 1;
    return { ...row, id: nextId++ };
  });
  return {
    merged, matchedCount, preservedIdCount, addedCount,
    idPreservationRate: matchedCount === 0 ? 1 : preservedIdCount / matchedCount,
  };
}

export type RefreshTrigger = 'app_open' | 'background' | 'manual' | 'pre_ask' | 'first_baseline' | 'resume_after_login';

export interface RefreshGateState {
  lastFullSuccessAt: number | null;
  lastManualStartAt: number | null;
  moduleLastSuccess: Record<string, number | null>;
}

export interface RefreshGateDecision {
  allowed: boolean;
  reason: string;
  modules: string[];
}

/**
 * 智能刷新门禁（RISK-03/04/05）。门禁内返回 allowed=false（调度器据此发 0 教务请求）。
 * app_open/background 受 120min 全量间隔；manual 受 180s 手动冷却；pre_ask 按模块 600s 独立判断。
 */
export function checkRefreshGate(
  trigger: RefreshTrigger,
  nowMs: number,
  state: RefreshGateState
): RefreshGateDecision {
  if (trigger === 'first_baseline' || trigger === 'resume_after_login') {
    return { allowed: true, reason: '', modules: [...PRE_ASK_MODULES] };
  }
  if (trigger === 'app_open' || trigger === 'background') {
    if (state.lastFullSuccessAt !== null && nowMs - state.lastFullSuccessAt < AUTO_MIN_INTERVAL_MS) {
      return { allowed: false, reason: 'RISK-03', modules: [] };
    }
    return { allowed: true, reason: '', modules: [...PRE_ASK_MODULES] };
  }
  if (trigger === 'manual') {
    if (state.lastManualStartAt !== null && nowMs - state.lastManualStartAt < MANUAL_COOLDOWN_MS) {
      return { allowed: false, reason: 'RISK-04', modules: [] };
    }
    return { allowed: true, reason: '', modules: [...PRE_ASK_MODULES] };
  }
  // pre_ask：只刷距上次成功 >= 600s 的相关模块
  const modules = PRE_ASK_MODULES.filter((m) => {
    const last = state.moduleLastSuccess[m];
    return last === null || last === undefined || nowMs - last >= PRE_ASK_MIN_INTERVAL_MS;
  });
  if (modules.length === 0) return { allowed: false, reason: 'RISK-05', modules: [] };
  return { allowed: true, reason: '', modules };
}