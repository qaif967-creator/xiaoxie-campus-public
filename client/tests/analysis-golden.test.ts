import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  creditsByModule, ddlList, examsUpcoming, failedCourses, gpaSummary, graduationCheck,
  inProgressCredits, latestEffectiveGrades, allGrades, sessionsInWeek, scoreToGpa, type Conn,
} from '../src/engine/analysis';
import { pyRound } from '../src/engine/pyRound';

type SqliteDb = { exec(sql: string): void; prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown }; close(): void };
const nodeRequire = createRequire(__filename);
const { DatabaseSync } = nodeRequire('node:sqlite') as { DatabaseSync: new (p: string) => SqliteDb };

const REPO = path.resolve(__dirname, '../..');
const GOLDEN = JSON.parse(fs.readFileSync(path.join(REPO, 'tests/fixtures/analysis_golden.json'), 'utf8'));
const SCHEMA = fs.readFileSync(path.join(REPO, 'app/schema.sql'), 'utf8');
const ON = '2026-12-28';
const TABLE_ORDER = ['students', 'terms', 'courses', 'sessions', 'grades', 'grad_requirements',
  'plan_courses', 'student_facts', 'exams', 'ddl_items'];

function makeConn(extraRows?: Record<string, Record<string, unknown>[]>): Conn {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  const insert = (t: string, row: Record<string, unknown>, orReplace: boolean) => {
    const cols = Object.keys(row);
    const ph = cols.map(() => '?').join(',');
    db.prepare(`INSERT ${orReplace ? 'OR REPLACE ' : ''}INTO ${t} (${cols.join(',')}) VALUES (${ph})`).run(...cols.map((c) => row[c]));
  };
  for (const t of TABLE_ORDER) for (const row of GOLDEN.tables[t] ?? []) insert(t, row, false);
  if (extraRows) for (const t of TABLE_ORDER) for (const row of extraRows[t] ?? []) insert(t, row, true);
  return { all: (sql, params = []) => db.prepare(sql).all(...params) as Record<string, any>[] };
}

function dispatch(group: string, conn: Conn, args: Record<string, any>): unknown {
  const sid = args.student_id;
  switch (group) {
    case 'gpa_summary': return gpaSummary(conn, sid);
    case 'latest_effective_grades': return latestEffectiveGrades(allGrades(conn, sid));
    case 'credits_by_module': return creditsByModule(conn, sid);
    case 'in_progress_credits': return inProgressCredits(conn, sid, args.term ?? null, ON);
    case 'graduation_check': return graduationCheck(conn, sid, ON);
    case 'plan_todos': return (graduationCheck(conn, sid, ON) as any).plan_todos ?? [];
    case 'ddl_list': return ddlList(conn, sid, args.include_done, args.now);
    case 'exams_upcoming': return examsUpcoming(conn, sid, args.now);
    case 'sessions_in_week': return sessionsInWeek(conn, sid, args.term, args.week);
    case 'failed_courses': return failedCourses(conn, sid);
    default: throw new Error('unknown group ' + group);
  }
}

let assertions = 0;
let mismatches = 0;
const mismatchDetail: string[] = [];

function deepCompare(a: unknown, b: unknown, pathStr: string, tol: number): void {
  assertions += 1;
  if (a === null || b === null || a === undefined || b === undefined) {
    if (a !== b && !(a == null && b == null)) { mismatches += 1; mismatchDetail.push(`${pathStr}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); }
    return;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    if (!(Math.abs(a - b) <= tol || (a === 0 && b === 0))) { mismatches += 1; mismatchDetail.push(`${pathStr}: ${a} != ${b}`); }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) { mismatches += 1; mismatchDetail.push(`${pathStr}: len ${a.length} != ${b.length}`); return; }
    for (let i = 0; i < a.length; i += 1) deepCompare(a[i], b[i], `${pathStr}[${i}]`, tol);
    return;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object).sort();
    const kb = Object.keys(b as object).sort();
    if (ka.join(',') !== kb.join(',')) { mismatches += 1; mismatchDetail.push(`${pathStr}: keys ${ka} != ${kb}`); return; }
    for (const k of ka) deepCompare((a as any)[k], (b as any)[k], `${pathStr}.${k}`, tol);
    return;
  }
  if (a !== b) { mismatches += 1; mismatchDetail.push(`${pathStr}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); }
}

describe('TS 引擎与 Python 黄金基准跨语言一致（AC-12 / R-24）', () => {
  it('TS 引擎与 Python 黄金基准深度相等且差异数为 0', () => {
    const groups = Object.keys(GOLDEN.cases);
    expect(groups.length).toBe(10);
    let totalCases = 0;
    for (const g of groups) {
      for (const entry of GOLDEN.cases[g]) {
        totalCases += 1;
        const conn = makeConn(entry.extra_rows);
        const actual = dispatch(g, conn, entry.args);
        deepCompare(actual, entry.expected, `${g}/${entry.case_id}`, 1e-9);
      }
    }
    expect(totalCases).toBeGreaterThanOrEqual(40);

    // rounding_cases：py_round 半偶严格相等（含 -0 归一），score_to_gpa 严格
    for (const rc of GOLDEN.rounding_cases.py_round) {
      const got = pyRound(rc.x, rc.n);
      assertions += 1;
      if (!(got === rc.expected || (got === 0 && rc.expected === 0))) {
        mismatches += 1; mismatchDetail.push(`pyRound(${rc.x},${rc.n})=${got} != ${rc.expected}`);
      }
    }
    for (const sc of GOLDEN.rounding_cases.score_to_gpa) {
      const got = scoreToGpa(sc.score);
      assertions += 1;
      if (got !== sc.expected) { mismatches += 1; mismatchDetail.push(`scoreToGpa(${sc.score})=${got} != ${sc.expected}`); }
    }

    expect(assertions).toBeGreaterThan(0);
    if (mismatches > 0) {
      // 输出前 20 条差异便于定位
      throw new Error(`差异数 ${mismatches}：\n` + mismatchDetail.slice(0, 20).join('\n'));
    }
    expect(mismatches).toBe(0);
  });
});