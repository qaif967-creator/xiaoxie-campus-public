/**
 * 教务同步本地 Diff 引擎（纯函数，无副作用）。
 * 首次建基线（prev 为空）不产生变动提醒，避免刷屏。
 */
import type { JwxtGrade } from './webLoginScripts';
import type { TimetableSession } from '../data/campusData';

export interface GradeDiffResult {
  isBaseline: boolean;
  added: JwxtGrade[];
  updated: Array<{ course: string; term: string; oldGrade: string; newGrade: string }>;
  summary: string;
}

export interface TimetableDiffResult {
  isBaseline: boolean;
  added: TimetableSession[];
  removed: TimetableSession[];
  changed: Array<{ name: string; oldSlot: string; newSlot: string }>;
  summary: string;
}

export interface SyncDiffRecord {
  updatedAt: string;
  gradeSummary: string;
  timetableSummary: string;
  newGradeCount: number;
  timetableChangeCount: number;
}

function gradeKey(g: JwxtGrade): string {
  return `${(g.term || '').trim()}::${(g.course || '').trim()}`;
}

export function diffGrades(prev: JwxtGrade[], next: JwxtGrade[]): GradeDiffResult {
  if (!Array.isArray(prev) || prev.length === 0) {
    return { isBaseline: true, added: [], updated: [], summary: '' };
  }
  const prevMap = new Map<string, JwxtGrade>();
  for (const g of prev) {
    prevMap.set(gradeKey(g), g);
  }
  const added: JwxtGrade[] = [];
  const updated: Array<{ course: string; term: string; oldGrade: string; newGrade: string }> = [];
  for (const g of next) {
    const k = gradeKey(g);
    const old = prevMap.get(k);
    if (!old) {
      added.push(g);
    } else if ((old.grade || '').trim() !== (g.grade || '').trim()) {
      updated.push({
        course: g.course,
        term: g.term,
        oldGrade: (old.grade || '').trim(),
        newGrade: (g.grade || '').trim(),
      });
    }
  }
  const parts: string[] = [];
  if (added.length > 0) {
    const preview = added
      .slice(0, 3)
      .map((a) => (a.grade ? `${a.course} ${a.grade}` : a.course))
      .join('、');
    parts.push(`新出 ${added.length} 门成绩：${preview}${added.length > 3 ? '等' : ''}`);
  }
  if (updated.length > 0) {
    const preview = updated
      .slice(0, 2)
      .map((u) => `${u.course} ${u.oldGrade}→${u.newGrade}`)
      .join('、');
    parts.push(`成绩更新 ${updated.length} 门：${preview}`);
  }
  return {
    isBaseline: false,
    added,
    updated,
    summary: parts.join('；'),
  };
}

function sessionSignature(s: TimetableSession): string {
  return `${s.weekdayText} ${s.periodText}${s.room ? ` ${s.room}` : ''}`;
}

export function diffTimetable(
  prev: TimetableSession[],
  next: TimetableSession[],
): TimetableDiffResult {
  if (!Array.isArray(prev) || prev.length === 0) {
    return { isBaseline: true, added: [], removed: [], changed: [], summary: '' };
  }
  const prevByName = new Map<string, TimetableSession[]>();
  const nextByName = new Map<string, TimetableSession[]>();
  for (const s of prev) {
    const key = s.name.trim();
    if (!key) continue;
    const arr = prevByName.get(key) ?? [];
    arr.push(s);
    prevByName.set(key, arr);
  }
  for (const s of next) {
    const key = s.name.trim();
    if (!key) continue;
    const arr = nextByName.get(key) ?? [];
    arr.push(s);
    nextByName.set(key, arr);
  }
  const added: TimetableSession[] = [];
  const removed: TimetableSession[] = [];
  const changed: Array<{ name: string; oldSlot: string; newSlot: string }> = [];

  for (const [name, nextList] of nextByName.entries()) {
    const prevList = prevByName.get(name);
    if (!prevList) {
      added.push(...nextList);
      continue;
    }
    const oldSet = prevList.map(sessionSignature).sort().join(' | ');
    const newSet = nextList.map(sessionSignature).sort().join(' | ');
    if (oldSet !== newSet) {
      changed.push({ name, oldSlot: oldSet, newSlot: newSet });
    }
  }
  for (const [name, prevList] of prevByName.entries()) {
    if (!nextByName.has(name)) {
      removed.push(...prevList);
    }
  }

  const parts: string[] = [];
  if (changed.length > 0) {
    const preview = changed
      .slice(0, 2)
      .map((c) => `${c.name} 改为 ${c.newSlot}`)
      .join('；');
    parts.push(`检测到调课变动：${preview}`);
  }
  if (added.length > 0) {
    parts.push(`新增课程 ${added.length} 节`);
  }
  if (removed.length > 0) {
    parts.push(`移除课程 ${removed.length} 节`);
  }
  return {
    isBaseline: false,
    added,
    removed,
    changed,
    summary: parts.join('；'),
  };
}
