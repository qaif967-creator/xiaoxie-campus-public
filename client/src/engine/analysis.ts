/**
 * 学业计算引擎（T-012 / R-12、R-24，逐行复刻受保护 app/analysis.py，绝不修改源文件）。
 *
 * 只读数据库真实字段，不调模型不猜测。Python round → pyRound（半偶）；dict 插入序 → Map/Object；
 * Python 真值回退（0.0 假、'0' 字符串真）原样复刻；:g 分数格式化 → formatPyScoreG。
 * 黄金基准由真 Python 现场生成，本引擎逐值比对（rounding 严格、加权浮点 1e-9）。
 */
import { pyRound, round1, round2, formatPyScoreG } from './pyRound';
import { parseWeeks, weekOfDate, weekdayCn } from './weeks';

export interface Conn {
  all(sql: string, params?: unknown[]): Record<string, any>[];
}

const PASS_TEXTS = new Set(['优秀', '良好', '中等', '及格', '合格', '通过', '达到', '优', '良', '中']);

export function scoreToGpa(score: number | null): number | null {
  if (score === null || score === undefined) return null;
  if (score >= 90) return 4.0;
  if (score >= 85) return 3.7;
  if (score >= 82) return 3.3;
  if (score >= 78) return 3.0;
  if (score >= 75) return 2.7;
  if (score >= 72) return 2.3;
  if (score >= 68) return 2.0;
  if (score >= 64) return 1.5;
  if (score >= 60) return 1.0;
  return 0.0;
}

export function studentRow(conn: Conn, studentId?: number | null): Record<string, any> | null {
  if (studentId === null || studentId === undefined) {
    return conn.all('SELECT * FROM students ORDER BY is_demo ASC, id ASC LIMIT 1')[0] ?? null;
  }
  return conn.all('SELECT * FROM students WHERE id = ?', [studentId])[0] ?? null;
}

export function currentTerm(conn: Conn, today: string): Record<string, any> | null {
  return conn.all('SELECT * FROM terms WHERE start_date <= ? ORDER BY start_date DESC LIMIT 1', [today])[0] ?? null;
}

export function termWeek(conn: Conn, term: string | null, on: string): [string | null, number] {
  let row: Record<string, any> | undefined;
  if (term) row = conn.all('SELECT * FROM terms WHERE term = ?', [term])[0];
  else row = conn.all('SELECT * FROM terms WHERE start_date <= ? ORDER BY start_date DESC LIMIT 1', [on])[0];
  if (!row) return [term, 1];
  return [row.term, weekOfDate(row.start_date, on)];
}

export function sessionsInWeek(conn: Conn, studentId: number, term: string, week: number): Record<string, any>[] {
  const rows = conn.all(
    `SELECT s.*, c.name AS course_name, c.teacher, c.credits, c.category, c.module
     FROM sessions s JOIN courses c ON c.id = s.course_id
     WHERE c.student_id = ? AND c.term = ?`,
    [studentId, term]
  );
  const out: Record<string, any>[] = [];
  for (const r of rows) {
    if (parseWeeks(r.weeks).includes(week)) {
      out.push({
        session_id: r.id, course: r.course_name, teacher: r.teacher, credits: r.credits,
        category: r.category, module: r.module, weekday: r.weekday, weekday_cn: weekdayCn(r.weekday),
        period_start: r.period_start, period_end: r.period_end, room: r.room, campus: r.campus, weeks: r.weeks,
      });
    }
  }
  out.sort((a, b) => (a.weekday - b.weekday) || (a.period_start - b.period_start));
  return out;
}

export function allGrades(conn: Conn, studentId: number): Record<string, any>[] {
  return conn.all('SELECT * FROM grades WHERE student_id = ? ORDER BY term, id', [studentId]);
}

export function latestEffectiveGrades(rows: Record<string, any>[]): Record<string, any>[] {
  const latest = new Map<string, Record<string, any>>();
  for (const r of rows) {
    if (r.score === null && !String(r.score_text ?? '').trim()) continue;
    latest.set(r.name, r);
  }
  return [...latest.values()];
}

export function officialFacts(conn: Conn, studentId: number): Record<string, string> {
  const has = conn.all("SELECT name FROM sqlite_master WHERE type='table' AND name='student_facts'");
  if (has.length === 0) return {};
  const out: Record<string, string> = {};
  for (const r of conn.all('SELECT key, value FROM student_facts WHERE student_id = ?', [studentId])) {
    out[r.key] = r.value;
  }
  return out;
}

export function gpaSummary(conn: Conn, studentId: number): Record<string, any> {
  const rows = latestEffectiveGrades(allGrades(conn, studentId));
  let totalW = 0.0;
  let totalP = 0.0;
  const byTerm = new Map<string, { credits: number; points: number }>();
  for (const r of rows) {
    let g = r.gpa;
    if (g === null || g === undefined) g = scoreToGpa(r.score);
    if (g === null || g === undefined || r.exam_type === '考查') continue;
    const w = Number(r.credits || 0);
    totalW += w;
    totalP += w * Number(g);
    if (!byTerm.has(r.term)) byTerm.set(r.term, { credits: 0.0, points: 0.0 });
    const t = byTerm.get(r.term)!;
    t.credits += w;
    t.points += w * Number(g);
  }
  const terms = [...byTerm.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => ({
    term: k, gpa: v.credits ? round2(v.points / v.credits) : null, credits: round1(v.credits),
  }));
  const facts = officialFacts(conn, studentId);
  const offGpa = facts.official_gpa ? Number(facts.official_gpa) : null;
  return {
    gpa: totalW ? round2(totalP / totalW) : null,
    official_gpa: offGpa,
    graded_credits: round1(totalW),
    by_term: terms,
    scale: offGpa !== null
      ? '官方全程 GPA 取自教务「学生学业情况」，绩点分 ' + '来自成绩表；下方估算值为去掉重复修读记录后按学分加权的估算，与学校口径可能不同。'
      : '教务系统绩点口径（以系统显示为准）',
  };
}

export function failedCourses(conn: Conn, studentId: number): Record<string, any>[] {
  const rows = allGrades(conn, studentId);
  const latest = new Map<string, Record<string, any>>();
  for (const r of rows) latest.set(r.name, r);
  const out: Record<string, any>[] = [];
  for (const [name, r] of latest) {
    if (!r.is_passed) {
      const attempts: string[] = [];
      const sorted = [...rows].sort((a, b) => (a.term < b.term ? -1 : a.term > b.term ? 1 : 0) || (a.id - b.id));
      for (const x of sorted) {
        if (x.name === name) {
          const att = x.exam_type === '初修' ? '正常考试' : x.exam_type;
          const sc = x.score !== null && x.score !== undefined ? formatPyScoreG(x.score) : (x.score_text || '未出分');
          attempts.push(`${att} ${sc}`);
        }
      }
      out.push({ name, term: r.term, credits: r.credits, score: r.score, score_text: r.score_text, attempts: attempts.length ? attempts.join('；') : null });
    }
  }
  return out;
}

function passedRows(rows: Record<string, any>[]): Record<string, any>[] {
  return latestEffectiveGrades(rows).filter((r) => r.is_passed);
}

function sumByModule(rows: Record<string, any>[], modKey = 'module', crKey = 'credits'): Record<string, number> {
  const acc: Record<string, number> = {};
  for (const r of rows) {
    const mod = r[modKey] || '未分类';
    acc[mod] = (acc[mod] ?? 0.0) + Number(r[crKey] || 0);
  }
  const out: Record<string, number> = {};
  for (const k of Object.keys(acc)) out[k] = round2(acc[k]);
  return out;
}

export function hasPlanCourses(conn: Conn, studentId: number): boolean {
  const has = conn.all("SELECT name FROM sqlite_master WHERE type='table' AND name='plan_courses'");
  if (has.length === 0) return false;
  return conn.all('SELECT 1 FROM plan_courses WHERE student_id = ? LIMIT 1', [studentId]).length > 0;
}

export function creditsByModule(conn: Conn, studentId: number): Record<string, number> {
  if (hasPlanCourses(conn, studentId)) {
    const rows = conn.all("SELECT module, credits FROM plan_courses WHERE student_id = ? AND status = '已修'", [studentId]);
    return sumByModule(rows);
  }
  return sumByModule(passedRows(allGrades(conn, studentId)));
}

export function inProgressCredits(conn: Conn, studentId: number, term?: string | null, today?: string): Record<string, number> {
  if (hasPlanCourses(conn, studentId)) {
    const rows = conn.all("SELECT module, credits FROM plan_courses WHERE student_id = ? AND status = '在修'", [studentId]);
    return sumByModule(rows);
  }
  const t = term || (currentTerm(conn, today ?? '')?.term ?? null);
  if (!t) return {};
  const rows = conn.all('SELECT module, credits FROM courses WHERE student_id = ? AND term = ?', [studentId, t]);
  return sumByModule(rows);
}

export function graduationCheck(conn: Conn, studentId: number, today?: string): Record<string, any> {
  const st = studentRow(conn, studentId);
  if (!st) return { error: '没有学生记录' };
  const reqs = conn.all('SELECT * FROM grad_requirements WHERE grade = ? AND major = ? ORDER BY id', [st.grade, st.major]);
  const passed = creditsByModule(conn, studentId);
  const inprog = inProgressCredits(conn, studentId, null, today);

  const modules: Record<string, any>[] = [];
  let totalReq = 0.0, totalPassed = 0.0, totalInprog = 0.0;
  let officialEarnedTotal = 0.0, officialMissingTotal = 0.0;
  const facts = officialFacts(conn, studentId);
  for (const r of reqs) {
    const mod = r.module;
    const req = Number(r.required_credits);
    const p = Number(passed[mod] ?? 0.0);
    const ip = Number(inprog[mod] ?? 0.0);
    const gap = round2(Math.max(0.0, req - p));
    const projected = round2(p + ip);
    const status = gap <= 0.005 ? 'met' : (projected >= req - 0.005 ? 'projected' : 'gap');
    const offE = facts[`official_earned:${mod}`];
    const offEF = offE !== undefined && offE !== null ? Number(offE) : null;
    const offMissing = offEF !== null ? round2(Math.max(0.0, req - offEF)) : null;
    if (offEF !== null) {
      officialEarnedTotal += offEF;
      officialMissingTotal += offMissing as number;
    }
    modules.push({
      module: mod, required: round2(req), passed: round2(p), in_progress: round2(ip), gap,
      projected, status, official_earned: offEF, official_missing: offMissing,
      matches_official: offEF === null || Math.abs(offEF - p) < 0.01, note: r.note,
    });
    totalReq += req;
    totalPassed += p;
    totalInprog += ip;
  }

  const isDemoPlan = reqs.length ? Boolean(reqs[0].is_demo) : false;
  const otherPassed = round2(Number(passed['其他课程'] ?? 0.0));

  let otherCourses: Record<string, any>[] = [];
  if (conn.all("SELECT name FROM sqlite_master WHERE type='table' AND name='plan_courses'").length) {
    otherCourses = conn.all(
      "SELECT name, credits, score FROM plan_courses WHERE student_id = ? AND module = '其他课程' AND status = '已修' ORDER BY name",
      [studentId]
    );
  }

  let todos: Record<string, any>[] = [];
  if (conn.all("SELECT name FROM sqlite_master WHERE type='table' AND name='plan_courses'").length) {
    const order: Record<string, number> = { 未过: 0, 在修: 1, 未修: 2 };
    const rows = conn.all(
      "SELECT module, name, credits, status, score, suggested_year FROM plan_courses WHERE student_id = ? AND status IN ('未修','未过','在修')",
      [studentId]
    );
    todos = [...rows];
    todos.sort((a, b) => {
      const oa = order[a.status] ?? 9, ob = order[b.status] ?? 9;
      if (oa !== ob) return oa - ob;
      const ea = (a.module || '').includes('选修') ? 1 : 0;
      const eb = (b.module || '').includes('选修') ? 1 : 0;
      if (ea !== eb) return ea - eb;
      const sa = a.suggested_year || '', sb = b.suggested_year || '';
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    });
  }

  let official: Record<string, any> | null = null;
  const factsGpaTruthy = facts.official_gpa !== undefined && facts.official_gpa !== null && facts.official_gpa !== '';
  if (factsGpaTruthy || officialEarnedTotal) {
    official = {
      gpa: factsGpaTruthy ? Number(facts.official_gpa) : null,
      plan_courses_total: facts.plan_courses_total ?? null,
      plan_courses_passed: facts.plan_courses_passed ?? null,
      plan_courses_failed: facts.plan_courses_failed ?? null,
      plan_courses_untaken: facts.plan_courses_untaken ?? null,
      plan_courses_doing: facts.plan_courses_doing ?? null,
      outside_plan_passed: facts.outside_plan_passed ?? null,
      earned_in_plan: officialEarnedTotal ? round2(officialEarnedTotal) : round2(totalPassed),
      missing_by_module_sum: officialMissingTotal ? round2(officialMissingTotal) : round2(modules.reduce((s, m) => s + m.gap, 0)),
      net_diff: officialEarnedTotal ? round2(totalReq - officialEarnedTotal) : round2(totalReq - totalPassed),
      stat_time: facts.xsxy_stat_time ?? null,
    };
  }

  return {
    major: st.major, grade: st.grade, is_demo_plan: isDemoPlan, has_plan: reqs.length > 0,
    modules, total_required: round2(totalReq), total_passed: round2(totalPassed),
    total_gap: round2(modules.reduce((s, m) => s + m.gap, 0)),
    total_in_progress: round2(Object.values(inprog).reduce((s, v) => s + v, 0)),
    other_passed: otherPassed, other_courses: otherCourses, official, plan_todos: todos,
    note: isDemoPlan
      ? '演示培养方案，非学校官方数据；学分以教务处审核为准。'
      : '培养要求与修读状态来自教务「教学执行计划 / 学生学业情况」；「未获得学分」按模块逐项计算——选修课超修的学分不能抵扣必修模块缺口；其他课程（计划外）单独列出，是否可抵模块要求以学院认定为准。最终以教务处毕业审核为准。',
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function dateLabel(d: Date): string {
  return `${pad2(d.getMonth() + 1)}月${pad2(d.getDate())}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function ddlList(conn: Conn, studentId: number, includeDone: boolean, now: string): Record<string, any>[] {
  const nowMs = Date.parse(now);
  const rows = conn.all(
    'SELECT * FROM ddl_items WHERE student_id = ?' + (includeDone ? '' : " AND status = 'open'") + ' ORDER BY due_at',
    [studentId]
  );
  const out: Record<string, any>[] = [];
  for (const r of rows) {
    const due = new Date(Date.parse(r.due_at));
    const hours = (due.getTime() - nowMs) / 3600000;
    let level: string;
    if (r.status === 'done') level = 'done';
    else if (hours < 0) level = 'overdue';
    else if (hours < 24) level = 'urgent';
    else if (hours < 72) level = 'soon';
    else level = 'normal';
    out.push({ ...r, hours_left: round1(hours), level, due_label: dateLabel(due) });
  }
  return out;
}

export function examsUpcoming(conn: Conn, studentId: number, now: string): Record<string, any>[] {
  const nowDate = new Date(Date.parse(now));
  const rows = conn.all('SELECT * FROM exams WHERE student_id = ? ORDER BY exam_at', [studentId]);
  const out: Record<string, any>[] = [];
  for (const r of rows) {
    const dtMs = Date.parse(r.exam_at);
    if (!Number.isFinite(dtMs)) continue;
    const dt = new Date(dtMs);
    if (dt.getTime() < nowDate.getTime() - 3 * 3600000) continue;
    const dtDay = Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const nowDay = Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
    const days = Math.round((dtDay - nowDay) / 86400000);
    out.push({ ...r, days_left: days, date_label: dateLabel(dt) });
  }
  return out;
}